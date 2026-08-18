-- ============================================================
-- 12_realtime_publication
-- Live seat / booking updates via supabase_realtime.
-- Replica identity FULL so UPDATE/DELETE payloads include the
-- old row (needed for RLS filtering on postgres_changes).
-- Run this in the SQL editor after 11. Also confirm the tables
-- are toggled on under Database → Replication in the dashboard
-- if the publication alter is restricted on the project.
-- ============================================================

alter table public.rides replica identity full;
alter table public.ride_passengers replica identity full;
alter table public.ride_requests replica identity full;

do $$
declare
  t text;
begin
  foreach t in array array['rides', 'ride_passengers', 'ride_requests']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
