export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-razorpay-signature",
};

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function platformFeeRupees(price) {
  const p = Number(price) || 0;
  if (p <= 0) return 0;
  return Math.max(1, Math.round(p * 0.10));
}

export async function hmacSha256Hex(secret, payload) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

export async function markPassengerPaid(admin, { orderId, paymentId }) {
  const { data: pay, error } = await admin
    .from("payments")
    .select("id, passenger_id, status")
    .eq("razorpay_order_id", orderId)
    .maybeSingle();
  if (error) throw error;
  if (!pay) return { ok: false, reason: "unknown_order" };
  if (pay.status === "paid") return { ok: true, already: true };

  const { error: upErr } = await admin
    .from("payments")
    .update({ status: "paid", razorpay_payment_id: paymentId ?? null })
    .eq("id", pay.id);
  if (upErr) throw upErr;

  const { error: paxErr } = await admin
    .from("ride_passengers")
    .update({ fee_paid_at: new Date().toISOString() })
    .eq("id", pay.passenger_id)
    .is("fee_paid_at", null);
  if (paxErr) throw paxErr;
  return { ok: true };
}
