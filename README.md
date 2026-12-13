This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

### Poster import (Claude vision)

The admin package screen can pre-fill a new package from a marketing poster
image. Requires:

| Variable | Required | Default | Notes |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | yes | — | Without it the button returns "Poster import isn't configured yet." |
| `POSTER_EXTRACTION_MODEL` | no | `claude-opus-5` | Set to `claude-haiku-4-5` for ~5x lower cost per poster, at some accuracy cost on cluttered posters. |

Roughly $0.08 (~₱4.50) per poster on the default model. The button appears
only on a package that has never been saved. Nothing is written to the
database by the import — it fills the form, and the admin saves as usual.

Verify the mapping rules offline (no API calls, no key needed):

    npm run verify:poster-extraction

Check a real poster end to end (one billed API call, needs `ANTHROPIC_API_KEY`
in `.env.local`):

    npm run verify:poster-extraction:live -- ./poster.jpg

### Package photo watermark check (Claude vision)

Every photo uploaded on the package Photos tab is checked for third-party
watermarks (stock-photo marks, photographer copyrights, other agencies'
logos or handles) before it is stored; watermarked photos are rejected with
a toast naming what was found. TravelSentro's own logo is allowed.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | yes | — | Shared with poster import. |
| `WATERMARK_CHECK_MODEL` | no | `claude-opus-5-5` | Must accept `output_config.effort` (so not `claude-haiku-4-5`). |

The check fails open: if it can't run (no key, out of credits, API error),
the photo uploads anyway and the reason is logged server-side.

### Lead follow-ups (email + SMS)

Follow-ups nudge B2C leads back into a chat. A follow-up is not a stage:
it's something the system does *at* a stage. The B2C funnel stays
New → Inquiry → Quotation → Confirmation / Lost.

| Sequence | Runs while the lead is at | Angles (one per follow-up) | A tap on the chat button |
|---|---|---|---|
| **No reply yet** | New | group size & dates · dates fill up · help choosing · last check-in | moves them to **Inquiry** |
| **Quote follow-up** | Quotation | send passport copies to reserve · slots are limited · questions before booking · last check-in | stops the emails; they stay at **Quotation** |

- **Schedule:** gaps of 1, 3, 5 and 10 days from the previous follow-up
  (counting from when the lead entered the stage), so day 1, 4, 9 and 19.
  Leads are never moved to Lost automatically: after the 4th, the badge
  reads "All 4 follow-ups sent" and staff decide. A tap on an old link
  brings a Lost lead back.
- **Counting:** only follow-ups sent since the lead entered its current
  stage count, so moving a lead (e.g. New → Quotation) starts the next
  sequence fresh.
- **Links:** each email has "Chat with us on Messenger" and "Chat on
  WhatsApp" buttons; each text a Messenger link. Every link is personal
  (`/go/<token>`), so a tap is logged on the contact's Activity.
- **Badges:** "Following up 2 of 4", "All 4 follow-ups sent" or "Clicked to
  chat" next to the stage, in the CRM list and on the contact.
- **By hand:** "Follow Up" on a contact, or "Follow Up Selected" in the CRM
  list (each lead gets their own next message unless staff write one).
  These count toward the 4; after the 4th, extra angles take turns.
  Staff can follow up B2B contacts too (New/Contacted → Follow-up, a tap →
  Discovery); there's no automation for B2B.
- **Automatic:** daily cron at 02:00 UTC (10:00 AM Manila), B2C only, emails
  only. On the first run, leads already waiting at New/Quotation are emailed
  only if they came in during the 3 weeks before launch
  (`FOLLOW_UP_BACKLOG_DAYS`, default 21); after that, every lead that reaches
  New/Quotation is followed up as usual. On by default; `FOLLOW_UPS_ENABLED=false` stops it. Limits:
  `.env.local.example`. Copy and cadence: `lib/follow-ups/templates.ts`.
- **Payment reminders:** the same daily cron first emails customers about
  SOA payments: 3 days before the due date, on the day, and 3 days after
  (each once per due date), with the SOA attached. Only Confirmed SOAs with
  a balance; it goes to the last address the SOA was emailed to, else the
  contact's email. Staff can pause it per SOA, or send one by hand from the
  SOA page or the dashboard's due/overdue lists. Off by default;
  `PAYMENT_REMINDERS_ENABLED=true` starts it. Rules: `lib/payment-reminders/`.
- **Keep stages current:** the CRM can't see Messenger chats. A lead staff
  are chatting with but left at New still gets "No reply yet" emails.
- **SMS caveat:** Philippine telcos filter texts with links. Semaphore's A2P
  route delivers them with a registered sender name (`SEMAPHORE_SENDER_NAME`);
  never use link shorteners (Smart drops them). Test on Globe and Smart
  numbers before relying on it.

Verify the link/template logic offline: `npm run verify:follow-ups`.

### CRM ↔ Meta stage sync

Code: `lib/meta-sync`. Database: `supabase/migrations/20261116120000_meta_stage_sync.sql`.
Settings page: **Contacts → Messenger settings** (`/admin/crm/messenger`).

**Messenger → CRM** (works without Meta App Review)

Every 15 minutes the CRM reads new Messenger messages through the
Conversations API (`lib/meta-sync/poll.ts`).
- **Linking:** a chat links to its contact automatically when the lead's
  email or phone appears in it (the lead form's first message has both).
  If the lead isn't in the CRM yet, the chat keeps a hash of those details
  for 14 days and links as soon as the lead arrives. Otherwise staff link
  it by hand on the contact page, which also gets an **Open chat** button.
- **Replies:** a linked lead who writes again moves from New/Lost to
  **Inquiry**.
- **Quotes:** staff sending a picture in a linked chat (they quote with
  package posters) moves the lead to **Quotation**. So does creating or
  linking a quote for the lead in the CRM. Saved-reply phrases (Messenger
  settings) are an optional extra.

**Schedule:** Vercel Cron calls `/api/cron/messenger-sync` every 15
minutes (needs Vercel Pro; Hobby only runs crons once a day). Each run
first pulls the last day of Meta ad leads, then reads chats, so new leads
are in the CRM before their first message is read. It runs on production
only, and once more right before the daily follow-up emails.
Messenger settings shows when it last ran, so you can tell it's working.

**Inbox labels ↔ stage:** built, but Meta blocks labels on customers' chats
until the app passes App Review (Advanced Access to `pages_messaging`).
Turn on with `META_INBOX_LABELS_ENABLED=true` after approval. Check access
any time with `npm run check:messenger-access` (read-only, prints no
customer data).

**CRM stage → Meta Ads (Conversions API for CRM):** each stage a Meta
lead-ad lead reaches is sent with its lead ID, so Meta can show ads to
people like the ones who book. Needs `META_CRM_DATASET_ID` and
`META_CAPI_ACCESS_TOKEN`.

Stage changes queue jobs in `meta_outbox`. They're sent right after the
change and by the crons; parts that aren't configured are skipped.

Verify offline: `npm run verify:meta-sync`.

## Travel documents (passport copies, visa papers)

- **Request documents** (lead page, or an unmatched chat in the Messenger
  to-do): makes a private upload link to paste into the customer's chat or
  email. It works 7 days, for up to 20 photos/PDFs, and can be turned off.
  Files go straight to the private R2 bucket (`/upload/<token>`,
  `app/api/document-upload/*`), behind the Turnstile check and a 10-per-hour
  per-visitor limit. Only a hash of the link is stored.
- Each lead's **Travel documents** section lists them (staff can upload too)
  and holds the **Trip end date**. The nightly clean-up deletes travel
  documents 30 days after it, plus unfinished uploads left in storage.
- Checks: `scripts/verify-travel-documents.sql`, `e2e/travel-documents.spec.ts`
  (the e2e tests use a fake S3 in `e2e/mock-server.ts`, via `R2_ENDPOINT`).

## Customer privacy (admins only)

- **Delete customer** (lead page): erases the lead, inquiries, messages,
  notes, documents (from R2 too), quotes, statements and their Messenger
  chat row. Their Meta lead IDs are remembered (as hashes) so the Meta
  lead sync never re-imports them.
- **Activity Log** (`/admin/activity`): who opened a lead, opened a
  document or statement, bulk-messaged, or deleted customers. Append-only;
  holds IDs and counts, no names or contact details.
- **Data Clean-up** (`/admin/data-cleanup`): how long Lost leads are kept.
  Off until an admin picks a period. Vercel Cron calls
  `/api/cron/lead-cleanup` daily at 18:23 UTC (2:23 AM Manila) and erases
  up to 200 leads that have been Lost with no activity for that long.

Database checks: `psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f
scripts/verify-customer-privacy.sql` against a local `supabase start`.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
