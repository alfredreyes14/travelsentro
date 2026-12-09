/** Settings shared by playwright.config.ts and the tests. */
export const PORT = 3100;
export const MOCK_URL = "http://127.0.0.1:4010";
const MOCK = MOCK_URL;

export const E2E_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: process.env.SUPABASE_URL ?? "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? "",
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
  // Required by next.config.ts; the tests never load stored images.
  NEXT_PUBLIC_R2_PUBLIC_URL: "https://images.e2e.invalid",
  // Production behaviour (Meta lead/Messenger syncs only run there), but
  // every outside service is the fake one.
  VERCEL_ENV: "production",
  CRON_SECRET: "e2e-cron-secret",
  // On in production only when set; e2e/payment-reminders.spec.ts tests it.
  PAYMENT_REMINDERS_ENABLED: "true",
  UNSUBSCRIBE_TOKEN_SECRET: "e2e-unsubscribe-secret",
  RESEND_API_KEY: "re_e2e_fake",
  RESEND_BASE_URL: `${MOCK}/resend`,
  RESEND_FROM_EMAIL: "TravelSentro <test@example.com>",
  SEMAPHORE_API_KEY: "e2e-fake",
  SEMAPHORE_SENDER_NAME: "TEST",
  SEMAPHORE_ENDPOINT: `${MOCK}/semaphore`,
  META_GRAPH_URL: `${MOCK}/graph`,
  MESSENGER_PAGE_ACCESS_TOKEN: "e2e-fake-page-token",
  MESSENGER_APP_SECRET: "e2e-fake-app-secret",
  // Spam protection is on, checked against the fake siteverify. The site key
  // is Cloudflare's public always-pass test key; the tests replace the
  // widget script with a fake one (e2e/inquiries.spec.ts).
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
  TURNSTILE_SECRET_KEY: "e2e-turnstile-secret",
  TURNSTILE_VERIFY_URL: `${MOCK}/turnstile/siteverify`,
  // Private documents go to the fake S3 in e2e/mock-server.ts.
  R2_ENDPOINT: `${MOCK}/s3`,
  R2_ACCOUNT_ID: "e2e",
  R2_ACCESS_KEY_ID: "e2e-fake",
  R2_SECRET_ACCESS_KEY: "e2e-fake",
  R2_BUCKET_NAME: "e2e-media",
  R2_PRIVATE_BUCKET_NAME: "e2e-private",
};

