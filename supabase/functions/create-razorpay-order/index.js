import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, json, platformFeeRupees } from "../_shared/pay.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = req.headers.get("Authorization");
  if (!auth) return json({ error: "Sign in to pay" }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const rzpKey = Deno.env.get("RAZORPAY_KEY_ID");
  const rzpSecret = Deno.env.get("RAZORPAY_KEY_SECRET");
  if (!url || !anon || !service || !rzpKey || !rzpSecret) {
    return json({ error: "Payment is not configured yet" }, 500);
  }

  const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } } });
  const { data: { user }, error: userErr } = await userClient.auth.getUser();
  if (userErr || !user) return json({ error: "Sign in to pay" }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const rideId = body.ride_id;
  if (!rideId) return json({ error: "Missing ride_id" }, 400);

  const admin = createClient(url, service);

  const { data: pax, error: paxErr } = await admin
    .from("ride_passengers")
    .select("id, ride_id, user_id, status, left_at, fee_paid_at")
    .eq("ride_id", rideId)
    .eq("user_id", user.id)
    .is("left_at", null)
    .maybeSingle();
  if (paxErr) return json({ error: paxErr.message }, 400);
  if (!pax) return json({ error: "You are not on this ride" }, 400);
  if (pax.status !== "confirmed") {
    return json({ error: "Your booking must be confirmed before you can pay" }, 400);
  }

  const { data: ride, error: rideErr } = await admin
    .from("rides")
    .select("id, price, status")
    .eq("id", rideId)
    .single();
  if (rideErr || !ride) return json({ error: "That ride no longer exists" }, 400);
  if (ride.status === "cancelled") return json({ error: "This ride was cancelled" }, 400);

  const feeRupees = platformFeeRupees(ride.price);
  if (feeRupees === 0) {
    if (!pax.fee_paid_at) {
      await admin.from("ride_passengers").update({ fee_paid_at: new Date().toISOString() }).eq("id", pax.id);
    }
    return json({ already_paid: true, fee_rupees: 0, amount: 0 });
  }
  if (pax.fee_paid_at) return json({ already_paid: true, fee_rupees: feeRupees, amount: feeRupees * 100 });

  const { data: existing } = await admin
    .from("payments")
    .select("razorpay_order_id, amount_paise, status")
    .eq("passenger_id", pax.id)
    .eq("status", "created")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing?.razorpay_order_id && existing.amount_paise === amount) {
    return json({
      already_paid: false,
      order_id: existing.razorpay_order_id,
      amount: existing.amount_paise,
      key_id: rzpKey,
      fee_rupees: feeRupees,
    });
  }

  const amount = feeRupees * 100;
  const receipt = `pax_${pax.id.replace(/-/g, "").slice(0, 20)}`;
  const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(`${rzpKey}:${rzpSecret}`),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount,
      currency: "INR",
      receipt,
      notes: { passenger_id: pax.id, ride_id: rideId, user_id: user.id },
    }),
  });
  const order = await rzpRes.json();
  if (!rzpRes.ok) {
    return json({ error: order.error?.description || "Could not start payment" }, 502);
  }

  const { error: insErr } = await admin.from("payments").insert({
    passenger_id: pax.id,
    ride_id: rideId,
    user_id: user.id,
    amount_paise: amount,
    razorpay_order_id: order.id,
    status: "created",
  });
  if (insErr) return json({ error: insErr.message }, 400);

  return json({
    already_paid: false,
    order_id: order.id,
    amount,
    key_id: rzpKey,
    fee_rupees: feeRupees,
  });
});
