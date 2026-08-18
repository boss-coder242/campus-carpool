import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import { useTableRealtime } from "./useTableRealtime";

/*
  In-app notices for the events that would otherwise need push/email:
    driver — someone took or requested a seat on a ride you posted
    rider  — the driver accepted or declined your pending booking
  Relies on ride_passengers RLS (own row, or driver of that ride).
*/

const TTL = 7000;

export default function LiveNotices() {
  const [userId, setUserId] = useState(null);
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, []);

  function push(text) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((t) => [...t, { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), TTL);
  }

  useTableRealtime(userId ? ["ride_passengers"] : [], (payload) => {
    if (!userId) return;
    const row = payload.new ?? {};
    const old = payload.old ?? {};
    const mine = row.user_id === userId;

    if (payload.eventType === "INSERT" && !mine) {
      push(row.status === "pending"
        ? "A student requested a seat. Open My Rides to accept or decline."
        : "A student took a seat on one of your rides.");
      return;
    }

    if (payload.eventType === "UPDATE" && mine) {
      if (old.status === "pending" && row.status === "confirmed") {
        push("Your seat was approved. Check My Rides for the driver's number.");
      } else if (row.status === "declined") {
        push("The driver declined your seat request. The hold is released.");
      }
      return;
    }

    if (payload.eventType === "UPDATE" && !mine && row.left_at && !old.left_at
      && row.status !== "declined") {
      push("A passenger left. That seat is free again.");
    }
  });

  if (toasts.length === 0) return null;

  return (
    <div className="ln-stack" aria-live="polite">
      <style>{css}</style>
      {toasts.map((t) => (
        <div key={t.id} className="ln-toast">{t.text}</div>
      ))}
    </div>
  );
}

const css = `
.ln-stack{position:fixed;top:14px;left:12px;right:12px;z-index:80;
  display:flex;flex-direction:column;gap:8px;pointer-events:none;
  max-width:420px;margin:0 auto}
.ln-toast{background:var(--surface);border:1px solid var(--border-strong);
  border-left:3px solid var(--green);color:var(--text);
  border-radius:var(--radius-sm);padding:13px 15px;font-size:13.5px;
  line-height:1.45;box-shadow:var(--shadow);animation:lnIn .2s ease}
@keyframes lnIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
`;
