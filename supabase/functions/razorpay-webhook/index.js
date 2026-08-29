import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, json, hmacSha256Hex, timingSafeEqual, markPassengerPaid } from "../_shared/pay.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const secret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !url || !service) return json({ error: "Webhook is not configured" }, 500);

  const raw = await req.text();
  const sig = req.headers.get("x-razorpay-signature") ?? "";
  const expected = await hmacSha256Hex(secret, raw);
  if (!timingSafeEqual(sig, expected)) return json({ error: "Bad signature" }, 400);

  let event;
  try { event = JSON.parse(raw); } catch { return json({ error: "Invalid JSON" }, 400); }

  const type = event.event;
  if (type !== "payment.captured" && type !== "order.paid") {
    return json({ ok: true, ignored: type });
  }

  const entity = event.payload?.payment?.entity ?? event.payload?.order?.entity ?? {};
  const orderId = entity.order_id ?? entity.id;
  const paymentId = type === "payment.captured" ? entity.id : entity.payments?.[0] ?? null;
  if (!orderId) return json({ error: "No order id" }, 400);

  const admin = createClient(url, service);
  const result = await markPassengerPaid(admin, { orderId, paymentId });
  if (!result.ok && result.reason === "unknown_order") {
    return json({ ok: true, ignored: "unknown_order" });
  }
  return json({ ok: true });
});
