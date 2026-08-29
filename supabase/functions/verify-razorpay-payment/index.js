import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, json, hmacSha256Hex, timingSafeEqual, markPassengerPaid } from "../_shared/pay.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = req.headers.get("Authorization");
  if (!auth) return json({ error: "Sign in to pay" }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const rzpSecret = Deno.env.get("RAZORPAY_KEY_SECRET");
  if (!url || !anon || !service || !rzpSecret) {
    return json({ error: "Payment is not configured yet" }, 500);
  }

  const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } } });
  const { data: { user }, error: userErr } = await userClient.auth.getUser();
  if (userErr || !user) return json({ error: "Sign in to pay" }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const orderId = body.razorpay_order_id;
  const paymentId = body.razorpay_payment_id;
  const signature = body.razorpay_signature;
  if (!orderId || !paymentId || !signature) return json({ error: "Missing payment fields" }, 400);

  const expected = await hmacSha256Hex(rzpSecret, `${orderId}|${paymentId}`);
  if (!timingSafeEqual(signature, expected)) return json({ error: "Could not verify payment" }, 400);

  const admin = createClient(url, service);
  const { data: pay } = await admin
    .from("payments")
    .select("user_id")
    .eq("razorpay_order_id", orderId)
    .maybeSingle();
  if (!pay || pay.user_id !== user.id) return json({ error: "That payment is not yours" }, 403);

  const result = await markPassengerPaid(admin, { orderId, paymentId });
  if (!result.ok) return json({ error: "Unknown order" }, 400);
  return json({ ok: true });
});
