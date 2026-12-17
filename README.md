# Bizzku

Multi-tenant point of sale, kitchen display and table ordering for small food
businesses in Malaysia.

One repository, one web codebase. Every route is lazy-loaded, so a customer on
`/t/:tableToken` never downloads the cashier, kitchen, settings or admin code.

## Stack

- React 19, TypeScript, Vite, Tailwind CSS v4
- Supabase: Postgres, Auth, Realtime, Storage, Vault and Edge Functions
- BoardUI (source-owned React Aria components) for forms and overlays
- TanStack Query, React Router, React Hook Form + Zod
- No global store: server state lives in the query cache
- Cloudflare Pages for hosting, Capacitor for the Android tablet shell
- Vitest, Playwright and pgTAP for tests

## Status

| Phase | Scope                                                  | State     |
| ----- | ------------------------------------------------------ | --------- |
| 1     | Repository, schema, migrations, auth, roles, RLS       | Done      |
| 2     | Free POS: menu, cashier, kitchen display, cash marking | Done      |
| 3     | Order status QR and status page                        | Done      |
| 4     | Subscription, plan enforcement, admin panel            | Done      |
| 5     | Table ordering and online payments                     | Done      |
| 6     | Pre-order and AI menu import                           | Done      |
| 7     | PWA polish, end-to-end tests, Capacitor, deploy        | In review |

## Requirements

- Node 22 or newer
- pnpm 12 (`npm i -g pnpm@12`)
- Docker Desktop, for the local Supabase stack
- Supabase CLI (`npm i -g supabase`)

## Local setup

1. `pnpm install`: installs the pinned dependency tree from `pnpm-lock.yaml`.
2. `supabase start`: starts Postgres, Auth, Realtime, Storage and the API in
   Docker. The first run downloads images, so it takes a few minutes.
3. `supabase db reset`: runs every migration in `supabase/migrations` plus the
   seed.
4. `cp .env.example .env` and paste the values that `supabase start` printed:
   `VITE_SUPABASE_URL` (API URL) and `VITE_SUPABASE_PUBLISHABLE_KEY`
   (publishable key). The browser needs the API address and a low-privilege
   key. RLS decides access.
5. `pnpm dev`: serves the app at http://localhost:5173.

## Checks

| Command             | What it proves                                                          |
| ------------------- | ----------------------------------------------------------------------- |
| `pnpm typecheck`    | TypeScript strict passes                                                |
| `pnpm lint`         | ESLint passes                                                           |
| `pnpm format:check` | Prettier formatting passes                                              |
| `pnpm test`         | Unit tests (money helpers)                                              |
| `pnpm build`        | Production build, route chunks, service worker and manifest             |
| `pnpm e2e`          | Playwright: sell a dish for cash and see it in the kitchen              |
| `supabase test db`  | pgTAP: tenant isolation, roles, pay gate, order numbers, counter orders |

`supabase test db` needs the local stack running. CI runs every check in
`.github/workflows/ci.yml`.

pgTAP suites cover the tenant rules (`01`–`06`), then phase 5 adds
`07_table_ordering.test.sql` (table token menu, price authority, held orders,
one-shot payment release, gateway key rules), phase 6 adds
`08_preorder_ai.test.sql` (pickup slots, pickup orders, kitchen gate, AI import
quota), and phase 7 adds `09_cancel_and_audit.test.sql` (cancel rules, cash
refund, audit rows). The latest migration adds staff clock in/clock out on
shifts.

`pnpm e2e` needs the local stack and `.env`. Each run creates one new business
through the Admin API, so it never touches your own data. The local config uses
the Chrome already on the machine; CI installs Chromium instead.

## Data model and security

- Every tenant table has `business_id` and RLS. No policy means no access.
- `public.has_role(business_id, roles)` is the only membership check. It is
  `security definer`, so clients never read `memberships` directly.
- Platform admin access needs a row in `platform_admins` **and** an MFA session
  (`aal = aal2` in the JWT). Responses without it are refused by the database.
- The browser only holds the publishable key. Secret keys, gateway keys and the
  Gemini key live in Edge Function secrets or Vault.
- Money is integer sen. Order totals are recalculated by a trigger from lines.
- A customer order link (`/o/:token`) never touches tables. It calls
  `get_public_order(token)`, which reads one order by its 32-character random
  token and returns no ids, staff names or payment details.
- Every customer order goes through `_insert_order_lines`, so the menu is the
  single price authority for table and pickup orders.
- `order_number` comes from `next_order_number()`, one atomic statement per
  business per Kuala Lumpur business day. Clients cannot call it.
- Customer orders (`table`, `pickup`, `preorder`) start as `awaiting_payment`.
  The kitchen cannot see them, and a trigger refuses to move one to `new` until
  `payment_status = 'paid'`. Payment at the counter is the cashier's release.
- A table QR carries a 32-character random token. `get_table_menu` and
  `place_table_order` read by that token only, and neither returns an order id.
- A customer order is marked paid only by the service role, inside
  `apply_order_payment`, after a checksum check. The browser cannot do it.
- One private Realtime channel per business, named `business:<uuid>`. A policy
  on `realtime.messages` checks `has_role()` for the topic. Row changes still
  pass through the `orders` RLS policy, so an unpaid table order never reaches
  a kitchen screen.

## Plans and billing

| Plan | What it gives                                                                                 |
| ---- | --------------------------------------------------------------------------------------------- |
| Free | Unlimited menu items and orders. 1 AI menu import each month. No online payments.             |
| Pro  | Unlimited menu and orders. 5 AI imports each month. Card and FPX payments on customer orders. |

Prices live in `public.plan_prices` (RM 39 a month, RM 390 a year by default).
Change the row, not the code. A business is on Pro while `subscriptions.paid_until`
is in the future; `business_plan()` reads that one date, and RLS uses it.

To try the Bayarcash checkout, put your sandbox keys in
`supabase/functions/.env`:

```
BAYARCASH_PAT=...
BAYARCASH_SECRET_KEY=...
BAYARCASH_PORTAL_KEY=...
BAYARCASH_ENV=sandbox
APP_ORIGIN=http://localhost:5173
```

`BAYARCASH_SECRET_KEY` also verifies every callback. Without the three keys the
Pay button replies with a clear error and nothing is charged.

A platform admin needs a row in `platform_admins` and a second factor. Add
yourself after your first sign-in:

```sql
insert into public.platform_admins (user_id)
select id from auth.users where email = 'you@example.com';
```

Then open `/admin`. The page shows a QR code; scan it with an authenticator app.
Until the six-digit code is accepted, the database refuses admin calls, because
`is_platform_admin()` needs `aal2` in the token.

## Table ordering and online payment

A table QR opens `/t/<table token>`. The page reads the menu through
`get_table_menu(token)`; no tables are readable with the anonymous key. The
customer picks food, and `place_table_order(token, lines, note, requestId)`
creates the order. The database reads every price from the menu, assigns the
daily number, and keeps the order `awaiting_payment` and unpaid.

Online payment needs three things: the Pro plan, an active business and the
business's own Bayarcash keys. Save them once in Settings; they go to Vault and
the browser can never read them back. `order-checkout` then:

1. finds the order by its link token and refuses anything but a held order,
2. writes a `payments` row with `provider_ref = ord_<random>` before the redirect,
3. asks Bayarcash for a payment intent with the business's keys,
4. returns the checkout URL. The return URL is the order status page.

`bayarcash-callback` verifies the checksum, then calls `apply_order_payment`.
That one statement marks the payment paid and moves the order to `new`. It is
safe to replay; a `sub_` reference is handled the same way for Pro invoices.

Without keys the customer sees "pay at the counter". A cashier still releases
the order with **Cash paid** on the Orders screen.

To try it locally you need a Bayarcash sandbox account per business. The
callback itself can be tested with the local secret key as in phase 4.

## Pre-order pickup and AI menu import

A shop on Pro can take pickup orders. The owner turns it on in **Settings**,
then shares `/p/<business slug>`. Pickup opens only when the shop also has
Bayarcash keys, because a pickup order is paid online. There is no counter to
pay at, so the order is held until the payment callback arrives.

The page shows 15-minute slots between the opening and closing time, at least
the prep time ahead. `place_pickup_order` checks the slot again, reads every
price from the menu, and stores the pickup time and contact. The order still
starts `awaiting_payment` and unpaid, so the kitchen cannot see it. The status
page and the kitchen card show the pickup time.

The same page holds the AI menu import. **Menu → Import from a photo** sends a
photo of a printed menu to the `menu-import` function, which asks Gemini for
JSON rows. The owner removes bad rows, then adds the rest. Nothing is saved
before that.

Plan limits are enforced in the database, not the screen. `reserve_ai_import`
takes one import for this month in one locked step (Free: 1, Pro: 5). The
function gives it back with `refund_ai_import` if Gemini fails. The browser
cannot call the refund.

Add a Gemini key to `supabase/functions/.env`:

```
GEMINI_API_KEY=...
# Optional. The default is gemini-3.5-flash-lite.
GEMINI_MODEL=gemini-3.5-flash-lite
```

The function calls `POST /v1beta/models/{model}:generateContent` with the image
inline, `responseMimeType: application/json` and a `responseJsonSchema`, as in
the Gemini API reference. Without a key the import button replies with a clear
error and no import is used.

## Shifts

Shift log stores `clock_in` and `clock_out` times per staff member. Ship it with
the migration `supabase/migrations/20261218000300_shift_clock.sql`:

```
supabase db push --remote --yes
```

## PWA, deploy and packaging

`vite-plugin-pwa` adds `manifest.webmanifest` and `sw.js` at build time. After
`pnpm build`, open `pnpm preview` on a phone and choose **Add to Home screen**.
The app opens full screen and the app shell loads offline. Data does not: every
price and order is checked by the database, so a save needs a connection. The
header says so when the browser is offline.

A new deploy replaces the old service worker on the next visit. The icons are
the Brand Kit monogram files in `public/` (`icon-192.png`, `icon-512.png`,
`maskable-512.png`, `favicon.ico`, `favicon.svg`, `apple-touch-icon.png`).

### Cloudflare Pages

`wrangler.jsonc` names the Pages project and points at `dist`.
`public/_redirects` sends every path to `index.html`, so deep links work.
`public/_headers` adds security headers and long cache for `/assets`.

```
pnpm deploy          # production
pnpm deploy:preview  # preview branch
```

Each script builds, then uploads `dist`. Vite inlines every `VITE_` value at
build time. `.env` holds the local stack values and `.env.production` holds the
hosted ones, so a deploy build reads the right three:
`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_APP_ORIGIN`.
Point the Supabase Auth site URL and redirect allow list at your Pages domain.

Change `name` in `wrangler.jsonc` and `--project-name` in `package.json` if you
deploy under a different Pages project.

### Supabase

```
supabase login
supabase link --project-ref <your-project-ref>
supabase db push --remote --yes          # later schema changes
supabase functions deploy --remote --yes # later function changes
```

Set `APP_ORIGIN` to your app URL. Set `BAYARCASH_PAT`, `BAYARCASH_SECRET_KEY`,
`BAYARCASH_PORTAL_KEY`, `BAYARCASH_ENV` and `GEMINI_API_KEY` as Edge Function
secrets. Until they exist, Pro checkout and AI menu import reply with a clear
error. The browser only ever gets the publishable key.

Apply `20261218000300_shift_clock.sql` to a hosted project before releasing the
clock in/clock out UI.

### Android tablet (Capacitor)

`capacitor.config.ts` points at `dist` with the app id `com.dapurly.app`.

```
pnpm build
pnpm add @capacitor/android
npx cap add android
npx cap sync
npx cap open android
```

Building the APK needs Android Studio and the Android SDK on your machine.
`android/` stays out of git.

## Brand and design system

The whole app uses the Bizzku palette: Cloud `#F4F4FE` page ground, Bizz Blue
`#2A3AFF` for controls and navigation, Bizz Yellow `#FFE35B` for accents,
Midnight `#0F0F31` for text, Slate `#53557A` for secondary text, Lavender
`#E4E6FD` for quiet panels, and Alert Red `#C22B38` for danger only.

- Tokens live at the top of `src/styles/index.css`. Screens use the token names
  (`text-ink`, `bg-primary`, `bg-paper`), never literal colours.
- Bricolage Grotesque sets headings and DM Sans sets body text. Both load from
  Google Fonts and are cached by the service worker.
- The wordmark and monogram are supplied files in `public/brand/` and `public/`.
  Never retype the name in a font.
- Dark mode flips the same tokens via `.dark` on `<html>`. The choice is saved
  in the browser in `src/lib/theme-provider.tsx`; first visit follows the device
  setting. `ThemeToggle` sits in the app header, landing header, sign-in screens
  and customer pages.
- BoardUI supplies the form and overlay parts (input, switch, modal, chip, plus
  select and tabs source). Installed source lives in `src/components/base` with
  BoardUI tokens re-tinted in `src/styles/index.css` to the Bizzku palette in
  both themes. Add another with `npx boardui@latest add <name>`.
- BoardUI text tokens carry no alpha, so both themes keep readable contrast.
- `DESIGN.md` records the full visual system.

### App screens

The whole `/app` shell fills the window: the header stays on top, the side menu
runs full height, and the content area takes the rest. Each screen scrolls
inside that area, so the page itself never moves. The cashier goes one step
further: its dish grid and basket column scroll on their own, and the grid adds
columns on wide screens.

## Folder map

```
src/routes/public     landing, pricing, auth screens
src/routes/app        cashier, kitchen, orders, menu, tables, settings, shifts
src/routes/customer   /t/:tableToken, /p/:businessSlug, /o/:orderToken
src/routes/admin      /admin
src/lib               supabase client, money, KL time, i18n catalog
src/components/base   BoardUI source components
src/styles            theme tokens, landing styles, typography
supabase/migrations   schema, functions, RLS, guards, storage
supabase/tests        pgTAP policy tests
supabase/functions    edge functions (checkout, callbacks, AI import)
e2e                   Playwright browser flows
public                icons, brand assets, PWA assets, Cloudflare headers
```

## Trademarks

Bizzku™ and the Bizzku name, wordmark, "bz" monogram, app icon, colour palette
(Bizz Blue, Bizz Yellow, Cloud, Midnight, Lavender) and the tagline **"Sell
more, stress less."** are trademarks and brand assets of Bizzku and its owner.
All rights reserved.

- The source code in this repository is provided for development and review of
  the Bizzku product. No trademark licence is granted with it.
- Do not use the Bizzku name, logos or brand assets in a fork, a competing
  product, a demo, or any way that suggests endorsement or partnership without
  written permission.
- The logo files in `public/brand/` and the app icons are the official supplied
  assets. Do not recolour, redraw, stretch or retype them. Keep their clear
  space.
- Third-party product names (Supabase, Cloudflare, Bayarcash, Google Gemini,
  BoardUI, Astryx, Capacitor) are trademarks of their respective owners and are
  used only to describe integrations.
