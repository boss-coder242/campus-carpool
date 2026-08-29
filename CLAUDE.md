# Campus Carpool

Ride-sharing app for Chitkara University students. React + Vite + Supabase.
Students post rides (e.g. Main Gate → Panchkula) and other students claim seats.

## Stack

- **Frontend:** React 18, Vite, plain JSX (no TypeScript), inline `<style>` blocks per component — no CSS framework
- **Backend:** Supabase (Postgres + Auth + RLS). Project: "Chitkara car pool"
- **Lint:** oxlint (`npm run lint`)
- **Env:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` in `.env` (gitignored).
  Optional: `VITE_RAZORPAY_KEY_ID` (Checkout also receives `key_id` from the
  create-order function). Server-only Edge Function secrets:
  `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.

## Auth

Supabase email OTP (6-digit code, not magic link — the email template must
contain `{{ .Token }}`).

Signups restricted to `@chitkara.edu.in`. **Enforced server-side** by the
`enforce_chitkara_domain` trigger on `auth.users`, which fires before the auth
user is created. The frontend check in `isAllowedEmail()` is only for instant
feedback — it is not the security boundary.

Flow: email → OTP verify → profile setup (name, phone, branch, year) → app.
`AuthFlow.jsx` wraps the whole app and only renders children once the profile
is complete.

## Database

Migrations are saved in the Supabase SQL Editor with numbered names, and
mirrored in `supabase/migrations/`. Run in order:

| File | Contents |
|---|---|
| `01_users_table_and_auth_rls` | users table, domain trigger, profile auto-create, RLS |
| `02_verify_triggers_and_policies` | verification SELECTs (not a schema change) |
| `03_rides_table_and_rls` | rides table, seat init, status sync, RLS |
| `04_ride_passengers_and_rls` | join/leave RPCs, public_profiles view, RLS |
| `05_ratings_table_and_rls` | ratings table, rate_user RPC, recalc trigger, RLS |
| `06_reports_table_and_rls` | reports table, insert-own / select-own RLS |
| `07_gender_and_women_only` | users.gender, rides.women_only, women-only enforcement |
| `08_ride_contacts_rpc` | get_ride_contacts RPC — scoped phone reveal to co-riders |
| `09_ride_requests_and_rls` | ride_requests table + RLS — the reverse board |
| `10_vehicle_and_public_profile` | rides.car_model/car_color, public_profiles.created_at |
| `11_booking_approval_and_reviews` | instant_book, passenger status, respond_booking, review comments |
| `12_realtime_publication` | replica identity + supabase_realtime for live seats/bookings |
| `13_platform_fee` | rider 10% fee, payments table, contacts gated until paid |
| `99_scratch_debug` | throwaway queries — reuse, never rename |

### Schema

```
users             id, email, phone, name, branch, year, gender,
                  rating_avg, rating_count, created_at
rides             id, driver_id, "from", "to", date, time,
                  seats_total, seats_left, price, note, status,
                  women_only, car_model, car_color, instant_book, created_at
ride_passengers   id, ride_id, user_id, joined_at, left_at, status, fee_paid_at
ride_requests     id, rider_id, "from", "to", date, time, seats_needed,
                  note, status, created_at
ratings           id, ride_id, rater_id, rated_id, stars, created_at
reports           id, reporter_id, reported_id, reason, ride_id, created_at
payments          id, passenger_id, ride_id, user_id, amount_paise,
                  razorpay_order_id, razorpay_payment_id, status, created_at
```

`rides.status` is one of `open | full | completed | cancelled`.

## Conventions — read before touching the DB or data layer

- **Never let the client write `email`, `rating_avg`, `rating_count`, `created_at`.**
  The `protect_user_columns` trigger silently reverts self-edits to those columns.
  Same idea on rides: `protect_ride_columns` freezes `driver_id` and `created_at`.
- **Seats change only through `join_ride()` / `leave_ride()` RPCs.** These are
  `security definer` and lock the ride row with `FOR UPDATE`, so two students
  tapping Join at the same instant can't both take the last seat. There are no
  INSERT/UPDATE policies on `ride_passengers` — the RPCs are the only path.
  Their `raise exception` strings are written to be shown to users verbatim.
- **Read driver info from the `public_profiles` view, never from `users`.**
  RLS on `users` locks each row to its owner, so a passenger literally cannot
  read the driver's name. The view exposes id/name/branch/year/rating only —
  no email, no phone.
- **Phone is revealed only through `get_ride_contacts(ride)`.** Phone stays out
  of `public_profiles`; this `security definer` RPC is the one scoped path —
  the driver gets confirmed passengers' numbers; a passenger gets the driver's
  only after the booking is `confirmed` and the 10% platform fee is paid
  (₹0 rides skip the fee). MyRides surfaces it as call/WhatsApp.
- **`rides.from` and `rides.to` are reserved SQL keywords.** Quote them in raw
  SQL (`"from"`). The JS client is fine with `.select('from, to')`.
- **Rides are never deleted, only cancelled** (`status = 'cancelled'`), so
  passengers who already joined don't have rides vanish. No delete policy exists.
- Terminal statuses (`completed`, `cancelled`) win over the auto open/full sync.
- **`users.gender` is private** — own-row RLS only, never added to
  `public_profiles`. It exists solely to gate opt-in women-only rides.
  Values: `female | male | na` (na = prefer not to say).
- **Women-only rides are enforced server-side, not in the UI.** A woman opts
  a ride in at post time (`rides.women_only`). The `enforce_women_only_post`
  trigger blocks a non-woman from posting/flipping one on, and `join_ride()`
  rejects a non-woman trying to join (`'This ride is reserved for women'`).
  The Post toggle and feed filter are convenience; the triggers are the
  boundary. Caveat: gender is self-set and editable, so true enforcement
  needs ID verification (future work).

## Files

```
src/
  supabaseClient.js   Supabase client + isAllowedEmail() + ALLOWED_DOMAIN
  useTableRealtime.js postgres_changes hook + debounce
  LiveNotices.jsx     in-app toasts for joins / booking replies
  Landing.jsx         pre-login marketing splash — decorative, all CTAs lead into AuthFlow
  AuthFlow.jsx        landing + 3-step auth gate, wraps the app
  App.jsx             <AuthFlow><Shell/></AuthFlow> — bottom tab-bar shell
  RidesFeed.jsx       browse open rides, search/filter, join/leave (Rides tab)
  UserProfile.jsx     tappable public profile modal (reads public_profiles only)
  locations.js        CAMPUS_LOCATIONS presets for datalist autocomplete
  PostRide.jsx        post-a-ride form, inserts into rides (Post tab)
  MyRides.jsx         driving + riding, cancel/complete/leave, rate, report, pay fee
  platformFee.js      10% fee helper + Razorpay Checkout loader
  Profile.jsx         view/edit own profile + rating, sign out
supabase/migrations/  the numbered .sql files
supabase/functions/   create-razorpay-order, verify-razorpay-payment, razorpay-webhook
```

Navigation is a 4-tab bottom bar in `App.jsx` (Shell): Rides / Post /
My Rides / Profile. Each screen owns its layout via an inline `<style>` block.

## Known issues / watch for

- If a `.select()` with an embedded `driver:public_profiles!driver_id (...)`
  join errors with "Could not find a relationship", PostgREST can't infer the
  FK through the view — fetch drivers in a separate query instead.
- Supabase free tier sends ~2 auth emails/hour. Swap in custom SMTP (Resend)
  under Auth → SMTP Settings before real students use this.
- OTP codes expire after 1 hour by default.

## Ride requests (the reverse board)

`ride_requests` is the mirror of `rides`: a student posts where they *want* to
go and drivers come to them. Plain RLS (no RPC) — insert-own, update-own,
select-all. `status` is `open | fulfilled | cancelled`; like rides they're
never deleted. `time` is nullable, meaning "flexible".

Flow: **Post tab** has an `I'm driving / I need a ride` switch (`mode` in
`PostRide.jsx`). **Rides tab** has a `Rides offered / Ride requests` switch.
Tapping *Offer a ride* on someone's request lifts `{from,to,date}` up to
`App.jsx` (`prefill`), flips to the Post tab and fills the form. Riders manage
their own requests from **My Rides → My ride requests**.

Riders on request cards are fetched in a **separate** `public_profiles` query,
not an embedded join — PostgREST can't reliably infer the FK through the view.

## Booking approval (instant vs request-to-book)

`rides.instant_book` (default **true**) decides what `join_ride()` does:

- `true`  → passenger row is created `confirmed`, exactly as before.
- `false` → row is created `pending`; the driver accepts or declines with
  **`respond_booking(passenger_id, accept)`**.

**The seat is held either way** — `join_ride()` decrements `seats_left` even
for a pending booking, so two students can't be promised the same seat.
Declining sets `status='declined'` + `left_at=now()` (freeing the partial
unique index so they may request again) and returns the seat.

`ride_passengers.status` is `pending | confirmed | declined`. Anything that
means "really on this ride" must filter `status = 'confirmed'` —
`get_ride_contacts()` and `rate_user()` both do. A pending rider cannot see
the driver's number. After confirm they pay a **10% platform fee** (min ₹1;
free seats skip it) via Razorpay; `fee_paid_at` is set by Edge Functions
only. The listed price is still settled with the driver off-app.

## Platform fee (rider 10%)

- Formula: `max(1, round(price * 0.10))` rupees when `price > 0`.
- Charge once per confirmed `ride_passengers` row, after accept / instant book.
- Drivers are not charged. `payments` has select-own RLS; no client writes.
- Deploy: run `13_platform_fee.sql`, `supabase functions deploy` (webhook with
  `--no-verify-jwt`), set Razorpay secrets, point the Razorpay webhook at
  `/functions/v1/razorpay-webhook` (`payment.captured`).

## Ratings & reports (built)

- **`rate_user(p_ride_id, p_rated_id, p_stars, p_comment)`** is the only write
  path into `ratings` (mirrors join/leave). It enforces: ride is `completed`,
  both parties were `confirmed` on it, no self-rating, once per (ride, rater,
  rated). `p_comment` is the optional written review. Reviews are read back
  through the **`public_reviews`** view, which exposes stars/comment/date plus
  the rater's *name* only — never their email, phone or gender. The
  `recalc_user_rating` trigger recomputes `rating_avg` / `rating_count` — it's
  `security definer` so it bypasses both `users` RLS and `protect_user_columns`
  (which only freezes a user's edits to their *own* row).
- **`reports`** is a plain insert (no RPC): `reports_insert_own` lets you file
  as yourself about someone else; `reports_select_own` means you only read your
  own reports. Immutable — no update/delete. Review out of band (service role).

## Next up

1. Admin/moderation view over `reports` (service-role dashboard, not client).
2. Push/email notification when your ride fills or someone joins (in-app toasts already fire on join/approval).
3. ID verification for women-only rides — gender is currently self-set.

## Style notes

**Dark premium (Uber-style).** The design system lives in `src/index.css` as
CSS variables — components must reference `var(--…)`, never hard-coded hex.

- Surfaces: `--bg #0a0a0b`, `--surface #151517`, `--surface-2 #1c1c1f`,
  `--surface-3 #232327`, `--border #26262a`, `--border-strong #3a3a40`
- Text: `--text #fff`, `--text-2 #a1a1aa`, `--text-3 #71717a`
- **Primary action is white-on-black** (`--accent` / `--accent-fg`) — not a
  colour. Colour is reserved for status only: `--green` (open/success),
  `--amber` (full/ratings), `--blue` (completed), `--red` (cancel/danger),
  `--pink` (women-only).
- Radii `--radius 16px` / `--radius-sm 10px` / `--radius-pill`.
- Type is bold and tight: headings 700–800 weight, `letter-spacing:-.03em`.

`index.css` also ships shared primitives (`.cc-btn`, `.cc-card`, `.cc-badge`,
`.cc-page`, `.cc-modal`, global `input/select/textarea`). Prefer these over
new per-component styles; each screen's inline `<style>` should only hold
layout specific to that screen.
Keep responses and code concise — prefer mechanism over explanation.
