<!-- impeccable:product-schema 1 -->

# Product

## Platform

web

## Users

Primary: owner-operators of small Malaysian food businesses: warung, kedai makan,
cafes and food stalls. They work at the counter themselves. They run a tablet at the
counter and a second screen in the kitchen.

Secondary: the staff they add to the same account (cashier, kitchen), who take orders
and move them along under the owner's plan limits.

Their scene: a hot, bright, busy counter with a queue in front of it, one hand on the
tablet, the other on a cash box. Speed matters more than elegance. The kitchen screen
is read from one to three metres away with wet or oily hands, and it must be readable
in glare.

## Product Purpose

Bizzku takes an order at the counter, sends it to the kitchen screen, and collects the
money. It also takes orders from a QR code on the table and from a pickup link, and it
keeps a record of what sold and what each staff member did.

Success: a cashier can serve a customer without leaving the order screen, and an unpaid
customer order never reaches the kitchen.

## Positioning

One small shop runs cash, table QR and pickup orders in one app on one subscription,
with the kitchen screen and the money record included. Neighbours sell these as
separate add-ons or as hardware.

## Operating Context

- Cash and online (card/QR) payment are recorded at the counter; payment is a counter
  event, not a customer checkout.
- A table QR order is held until the counter confirms it, so unpaid food never reaches
  the kitchen.
- The kitchen board shows new, cooking and ready tickets; staff move a ticket forward.
- The owner sets the menu, categories, add-ons, photos, staff and plan.
- Works on tablet and phone at the counter, and on a large screen in the kitchen.
- Times are Asia/Kuala_Lumpur. Money is Malaysian Ringgit, stored as integer sen and
  shown as RM 12.50.

## Capabilities and Constraints

Confirmed screens: landing, pricing, sign in (email with Google and Apple), sign up,
password reset, two-factor gate, business setup, cashier (POS), kitchen board, orders of
the day, sales (paid money by day, month and year), menu editor with photo import and
add-ons, tables and their QR codes, audit log, settings and plan.

The staff console at `/admin` has its own email sign in, then the 6-digit code. It lists
every business with today's orders and sales, sorts on every column, and has a Sales tab
for the whole platform. Paid plans and the most chosen plan show as counts.

Technical constraints: React + Vite + TypeScript, Supabase (Postgres with row level
security everywhere), TanStack Query, BoardUI parts for form and overlay behaviour.
Plan limits are enforced in the server and in the database. Offline use is limited to a
banner and a service worker cache.

Terminology kept as is: order, ticket, table, add-on, plan, cashier, kitchen.

## Brand Commitments

- Name: Bizzku. Voice: plain, warm, direct Malaysian English. Short sentences. No hype,
  no emoji, no exclamation marks.
- Never use an em dash. Never invent testimonials, customer counts, prices or benchmarks.
- Brand kit v1.0 (December 2026): Bizz Blue, Bizz Yellow, Midnight, Cloud, Lavender,
  Slate and Alert Red. Bricolage Grotesque draws headlines and DM Sans the body. Use
  the supplied wordmark and monogram files; never retype the wordmark.

## Evidence on Hand

Real content in the repo: the bilingual-free English copy in `src/lib/i18n/en.ts`, the
three plan limits in the pricing page and database, brand wordmark and monogram SVG in
`public/brand/`. No customer logos, photos or testimonials exist; none may be invented.
Sample menu data shown on the landing page is synthetic and must stay labelled as a
sample.

## Product Principles

1. The counter comes first: every screening decision starts at the cashier screen.
2. Reading distance sets the scale: the kitchen screen is legible from three metres.
3. No unpaid food in the kitchen: an order is confirmed before it leaves the counter.
4. One screen, one job: each screen answers one question and offers one main action.
5. Numbers must be exact: money, counts and times are shown plainly and never rounded
   for looks.

## Accessibility & Inclusion

Body text at least 4.5:1 contrast, large text at least 3:1, in both light and dark themes.
Touch targets at least 44 px on the cashier and kitchen screens. Full keyboard use and
visible focus. Respect `prefers-reduced-motion`.
