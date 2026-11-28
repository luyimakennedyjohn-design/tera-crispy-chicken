# Table bookings: Tera Crispy Chicken (and later, any restaurant)

A small OpenTable-style booking system built for Uganda. Guests get confirmations by SMS, large groups pay a deposit by Mobile Money, and staff use a simple screen on a phone or tablet. The database supports many restaurants from the start. Tera Crispy Chicken is the first one.

| Page | URL | Who |
|---|---|---|
| `book/index.html` | teracrispychicken.com/book/ | Guests: book, view, cancel |
| `host/index.html` | teracrispychicken.com/host/ | Staff: today's list, seat, no-show, walk-ins, phone bookings, deposits |
| `index.html` | teracrispychicken.com | Menu site, now with a **Book a Table** button |

Both pages are static files, so they stay on GitHub Pages like the menu site. The backend is **Supabase** (hosted Postgres, auth and APIs). The free tier is enough to start.

## How it works

```
Guest phone ──► /book/ ──► Supabase RPC: get_availability / create_reservation
                                     │
                         Postgres (rules enforced here)
                                     │  Database Webhook on reservations
                                     ▼
                     Edge Function "notify" ──► Africa's Talking SMS
                     Edge Function "reminders" (every 15 min, ~3h before)
Staff tablet ──► /host/ ──► Supabase Auth + staff_* functions
```

- **Double-booking is impossible.** A Postgres exclusion constraint stops one table from holding two overlapping active bookings, even when requests arrive at the same moment (tested with 25 simultaneous requests).
- **Best-fit seating.** Each booking takes the smallest free table that fits the party.
- **Deposits** (default: groups of 8+, UGX 20,000). The booking is held for 60 minutes. The guest sends MoMo to the restaurant's number, using the booking code as the reference. Staff tap *Deposit received* to confirm it. If the hold lapses, the table is released automatically.
- **Guests need no account.** They manage a booking with its 6-letter code plus their phone number. Each phone can hold at most 3 upcoming bookings, which limits abuse.
- **Security.** Browsers can only *read* through row-level security. Every change goes through database functions that check who is calling. The anon key in `assets/booking-config.js` is meant to be public.

## Go live: about an hour

1. **Create a Supabase project** at supabase.com (pick the region closest to Uganda, e.g. `eu-west` or `ap-south`).
2. **Load the schema.** In the SQL editor, run `supabase/migrations/20261128000000_reservations.sql`, then `supabase/seed.sql`.
   Edit the seed first so it matches the real floor: table names and sizes, hours, and the deposit rule.
   (With the Supabase CLI instead: `supabase link`, then `supabase db push --workdir booking`.)
3. **Create staff logins.** Go to Authentication → Users → *Add user* (email and password). Then link each user to the restaurant:
   ```sql
   insert into restaurant_staff (restaurant_id, user_id, role)
   select r.id, u.id, 'owner' from restaurants r, auth.users u
   where r.slug = 'tera-crispy-chicken' and u.email = 'owner@example.com';
   ```
   Also turn off public sign-ups (Authentication → Providers → Email → disable "Allow new users to sign up").
4. **Connect the pages.** Put the Project URL and the `anon` public key in `assets/booking-config.js`. Until you do, `/book/` runs in a clearly labelled **demo mode** that saves nothing.
5. **Set up SMS** with [Africa's Talking](https://africastalking.com). Create an account and start with the `sandbox` username, then apply for a sender ID such as `TERA`:
   ```bash
   supabase secrets set AT_USERNAME=sandbox AT_API_KEY=... WEBHOOK_SECRET=$(openssl rand -hex 24) \
     BOOKING_PAGE_URL=https://teracrispychicken.com/book/   # optional: AT_SENDER_ID=TERA
   supabase functions deploy notify reminders --no-verify-jwt --workdir booking
   ```
   Without `AT_*` secrets, the functions only log the messages ("dry run").
6. **Trigger the SMS.** Go to Database → Webhooks → *Create*: table `reservations`, events Insert and Update, type *Supabase Edge Function* → `notify`, and add the HTTP header `x-webhook-secret: <WEBHOOK_SECRET>`.
7. **Schedule reminders.** Enable the `pg_cron` and `pg_net` extensions, then run:
   ```sql
   select cron.schedule('booking-reminders', '*/15 * * * *', $$
     select net.http_post('https://<project-ref>.supabase.co/functions/v1/reminders',
       headers => '{"x-webhook-secret":"<WEBHOOK_SECRET>"}'::jsonb)
   $$);
   ```
8. **Day to day.** Open `/host/` on the counter tablet and add it to the home screen. It refreshes every 20 seconds.

## Changing settings

All the settings are plain rows in the database (Supabase → Table editor):

- `restaurants`: deposit rule (`deposit_min_party`, `deposit_ugx`, `hold_minutes`), booking window (`max_days_ahead`), minimum notice (`min_lead_minutes`), largest online party (`max_party`).
- `dining_tables`: add, remove or deactivate tables. `min_seats` stops a party of 2 from taking the 12-seat family table online. Staff can still put anyone anywhere.
- `shifts`: per weekday (0 = Sunday), with first and last seating, slot spacing and how long a table is kept.
- `closures`: holidays and private events (no online bookings that day).

## Tests

```bash
cd booking && npm install
npm run test:db    # schema rules, availability, deposits, permissions, 25-request race
npm run test:sms   # SMS wording (Kampala time, under 160 characters)
npm run test:e2e   # Playwright drives /book/ and /host/ against the real schema
```
The database tests need Postgres 15+ installed locally. The e2e test uses `tests/e2e/server.mjs`, a test-only stand-in for Supabase's REST and auth APIs, so screenshots land in `tests/e2e/screenshots/`.

## Next steps (roughly in order)

1. **Automatic MoMo confirmation.** Collect deposits through Flutterwave or Pesapal (both support MTN and Airtel) and confirm them from a payment webhook instead of by hand.
2. **WhatsApp confirmations** through the WhatsApp Business Cloud API, alongside SMS.
3. **Combining tables** for large groups (e.g. T4+T5 for 8 people).
4. **Second restaurant.** Add a `restaurants` row, and make `/book/` take the restaurant from the URL (e.g. `?r=<slug>`) instead of from the config file. Then build a directory page to search by area and cuisine, which is where this becomes the marketplace.
5. **Guest history** (regulars, no-show count) and simple reports (covers per day, no-show rate).
