-- ============================================================
-- 13_platform_fee
-- Rider pays 10% of the seat price (min ₹1) after the booking is
-- confirmed; only then get_ride_contacts reveals the driver's phone.
-- Drivers are not charged. ₹0 rides skip the fee.
-- Payments are written only by Edge Functions (service role).
-- ============================================================

alter table public.ride_passengers
  add column if not exists fee_paid_at timestamptz;

create table if not exists public.payments (
  id                  uuid primary key default gen_random_uuid(),
  passenger_id        uuid not null references public.ride_passengers(id) on delete cascade,
  ride_id             uuid not null references public.rides(id) on delete cascade,
  user_id             uuid not null references public.users(id) on delete cascade,
  amount_paise        integer not null check (amount_paise > 0),
  razorpay_order_id   text unique,
  razorpay_payment_id text,
  status              text not null default 'created'
                      check (status in ('created', 'paid', 'failed')),
  created_at          timestamptz not null default now()
);

create unique index if not exists payments_one_paid_per_passenger
  on public.payments (passenger_id) where status = 'paid';

create index if not exists payments_user_idx on public.payments (user_id);

-- rupees: max(1, round(price * 0.10)) when price > 0, else 0
create or replace function public.platform_fee_rupees(p_price numeric)
returns integer
language sql
immutable
as $$
  select case
    when coalesce(p_price, 0) <= 0 then 0
    else greatest(1, round(p_price * 0.10)::integer)
  end;
$$;

revoke all on function public.platform_fee_rupees(numeric) from public, anon;
grant execute on function public.platform_fee_rupees(numeric) to authenticated, service_role;

alter table public.payments enable row level security;

drop policy if exists "payments_select_own" on public.payments;
create policy "payments_select_own"
  on public.payments for select
  to authenticated
  using (user_id = auth.uid());

-- no insert/update/delete for authenticated — Edge Functions use service role.

-- ============================================================
-- get_ride_contacts() — driver: confirmed passengers (unchanged).
-- passenger: confirmed + (fee paid or free ride). Pending riders
-- no longer see the driver's number.
-- ============================================================
create or replace function public.get_ride_contacts(p_ride_id uuid)
returns table (id uuid, name text, phone text, role text)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_user      uuid := auth.uid();
  v_ride      public.rides;
  v_is_driver boolean;
  v_pax       public.ride_passengers;
begin
  if v_user is null then raise exception 'Sign in to view ride contacts'; end if;

  select * into v_ride from public.rides where id = p_ride_id;
  if not found then raise exception 'That ride no longer exists'; end if;

  v_is_driver := (v_ride.driver_id = v_user);

  if v_is_driver then
    return query
      select u.id, u.name, u.phone, 'passenger'::text
      from public.ride_passengers rp
      join public.users u on u.id = rp.user_id
      where rp.ride_id = p_ride_id and rp.left_at is null and rp.status = 'confirmed'
      order by rp.joined_at;
    return;
  end if;

  select * into v_pax from public.ride_passengers
    where ride_id = p_ride_id and user_id = v_user and left_at is null;

  if not found then
    raise exception 'You can only see contacts for a ride you are on';
  end if;
  if v_pax.status <> 'confirmed' then
    raise exception 'Your booking must be confirmed before you can see the driver''s number';
  end if;
  if v_ride.price > 0 and v_pax.fee_paid_at is null then
    raise exception 'Pay the platform fee to see the driver''s number';
  end if;

  return query
    select u.id, u.name, u.phone, 'driver'::text
    from public.users u where u.id = v_ride.driver_id;
end;
$$;

revoke all on function public.get_ride_contacts(uuid) from public, anon;
grant execute on function public.get_ride_contacts(uuid) to authenticated;

grant select, insert, update on public.payments to service_role;
grant update on public.ride_passengers to service_role;
