# Data retention policy

How long TravelSentro keeps each kind of record, and how it is deleted.
Required by the Data Privacy Act (RA 10173) and NPC Circular 2023-06:
personal data is kept only as long as needed, on a written schedule.

Keep this file, the public privacy policy (`app/(public)/privacy-policy/page.tsx`)
and the code constants named below in sync. Review it once a year or when a
new kind of record is added.

## Customer records

| Record | Kept for | How it is deleted |
|---|---|---|
| Lost leads (inquiry, contact details, messages, notes) | The period an admin picks on Settings → Data Clean-up (3–120 months after the lead went Lost with no further contact). Off until picked. | Nightly clean-up (`/api/cron/lead-cleanup`, `lib/privacy/erase.ts`) |
| Any customer, on request | Until they ask | An admin uses "Delete customer" on the lead |
| Passport copies and visa documents | 30 days after the trip ends (`TRAVEL_DOCUMENT_KEEP_DAYS`) | Nightly clean-up |
| Confirmed or cancelled bookings (quotes, statements, payments) | Kept for accounting and tax, with the name and contact details removed when the customer is deleted | Not deleted |
| Inquiry form spam check (scrambled IP address) | Up to 1 day | Automatic |

## Logs (Settings → Logs)

| Log | Kept for | How it is deleted |
|---|---|---|
| Activity log: who opened, downloaded, bulk-messaged or deleted customer records. Holds record IDs, no names, emails or phone numbers. | 180 days (`ACTIVITY_LOG_RETENTION_DAYS`) | Nightly clean-up (`lib/logs/retention.ts`) |
| Daily follow-up runs | 30 days (`RUN_LOG_RETENTION_DAYS`) | Nightly clean-up |
| Meta lead syncs | 30 days (`RUN_LOG_RETENTION_DAYS`) | Nightly clean-up |
| Follow-ups sent to leads ("Every follow-up") | Hidden from the log 30 days after a lead's last follow-up (`FOLLOW_UP_LOG_VISIBLE_DAYS`). Never deleted from here: they are part of the lead's record and are deleted with it. | Deleted with the lead |

The date of the last clean-up that deleted a lead is kept on its own
(`privacy_settings.last_cleanup_erased_at`), so the Data Clean-up page still
shows it after the activity log entry is gone.

## Server logs

Error logs on Vercel never contain names, emails, phone numbers or message
text (`lib/log.ts`). Vercel keeps them for its own plan's log period.
