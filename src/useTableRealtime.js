import { useEffect, useRef } from "react";
import { supabase } from "./supabaseClient";

/*
  Subscribe to postgres_changes on one or more public tables.
  Handler is kept in a ref so the channel isn't torn down on every render.
  Debounce is the caller's job — this fires once per WAL event.
*/
export function useTableRealtime(tables, handler) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const key = tables.join(",");

  useEffect(() => {
    const list = key ? key.split(",") : [];
    if (!list.length) return undefined;

    const channel = supabase.channel(`live:${key}`);
    for (const table of list) {
      channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table },
        (payload) => handlerRef.current(payload),
      );
    }
    channel.subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [key]);
}

export function debounce(fn, ms) {
  let t;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}
