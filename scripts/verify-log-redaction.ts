/**
 * Offline proof that lib/log.ts keeps customer details out of the logs.
 * Feeds it the error shapes the app really logs (Supabase PostgrestError,
 * Resend error, Semaphore/Meta errors, a thrown Error with a cause) carrying
 * a fake customer's email, phone number, name and message, captures what
 * would be written to the console, and fails if any of it survives.
 *
 * Run via `npm run verify:log-redaction`. No network, no env vars.
 */
import { describeError, logError, logInfo, logWarn, redact } from "../lib/log";

type CheckResult = { name: string; pass: boolean; detail: string };

const EMAIL = "juan.delacruz+trip@example.com";
const PHONE_LOCAL = "0917 123 4567";
const PHONE_INTL = "+639171234567";
const NAME = "Juan Dela Cruz";
const MESSAGE = "Boracay for 4 people in March";
const PSID = "24781234567890123";
const CONTACT_ID = "3f2a1b9c-1234-4567-8901-abcdef012345";
const FORBIDDEN = [EMAIL, PHONE_LOCAL, PHONE_INTL, "9171234567", NAME, MESSAGE, PSID];

const captured: string[] = [];
const original = { error: console.error, warn: console.warn, log: console.log };
function capture(...args: unknown[]) {
  captured.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
}

const results: CheckResult[] = [];
function check(name: string, run: () => string) {
  captured.length = 0;
  console.error = capture;
  console.warn = capture;
  console.log = capture;
  let output = "";
  try {
    output = run() || captured.join("\n");
  } finally {
    console.error = original.error;
    console.warn = original.warn;
    console.log = original.log;
  }
  const leaked = FORBIDDEN.filter((value) => output.includes(value));
  results.push({
    name,
    pass: leaked.length === 0,
    detail: leaked.length === 0 ? output.slice(0, 200) : `leaked ${leaked.join(", ")} in: ${output}`,
  });
}

// 1. record_inquiry check-constraint failure: Postgres puts the whole row in `details`.
check("PostgrestError with the row in details", () => {
  logError("record_inquiry failed", {
    code: "23514",
    message: 'new row for relation "contacts" violates check constraint "contacts_phone_check"',
    details: `Failing row contains (${CONTACT_ID}, ${NAME}, ${EMAIL}, ${PHONE_LOCAL}, ${MESSAGE}).`,
    hint: null,
  });
  return "";
});

// 2. Unique violation: the value is in `details` as Key (...)=(...).
check("PostgrestError unique violation", () => {
  logError("createContact failed", {
    code: "23505",
    message: 'duplicate key value violates unique constraint "contacts_email_key"',
    details: `Key (lower(email))=(${EMAIL}) already exists.`,
  });
  return "";
});

// 3. Postgres quoting the bad input inside the message itself.
check("Postgres message quoting the input", () => {
  logError("updateContact failed", {
    code: "22P02",
    message: `invalid input syntax for type uuid: "${NAME} ${EMAIL}"`,
  });
  return "";
});

// 4. Resend error object with a recipient address in the message.
check("Resend error naming the recipient", () => {
  logError(
    "Auto-reply email failed",
    { name: "validation_error", statusCode: 422, message: `Invalid \`to\` field: ${EMAIL}` },
    { contactId: CONTACT_ID }
  );
  return "";
});

// 5. Semaphore error thrown as an Error echoing the number.
check("Semaphore Error echoing the number", () => {
  logError("sendIndividualSms: Semaphore send failed", new Error(`Semaphore API error: number ${PHONE_INTL} is invalid`));
  return "";
});

// 6. Meta Send API error body with a PSID, wrapped as a cause.
check("Error with a cause carrying a PSID", () => {
  const cause = new Error(`Messenger Send API error: 400 {"error":{"message":"No matching user ${PSID}"}}`);
  logError("Messenger auto-greeting failed", new Error("greeting failed", { cause }));
  return "";
});

// 7. A plain string reason (follow-up failure_reason) and a warn/info.
check("String reasons and info/warn context", () => {
  logError("Follow-up send failed", `Resend rejected ${EMAIL} (${PHONE_LOCAL})`, { contactId: CONTACT_ID });
  logWarn("Meta lead sync: new leads saved without a staff email", { alertsSkipped: 2 });
  logInfo("Meta lead sync", { added: 1, error: `First error: lead ${EMAIL} has no phone` });
  return "";
});

// 8. redact() itself, on Postgres detail text, in case a caller logs it as a string.
check("redact() on Postgres detail lines", () =>
  [
    redact(`Key (lower(email))=(${EMAIL}) already exists.`),
    redact(`Failing row contains (${CONTACT_ID}, ${NAME}, ${MESSAGE}).`),
  ].join("\n")
);

// IDs and useful diagnostics must survive.
check("Record IDs and error codes are kept", () => "");
{
  const described = describeError({
    code: "23505",
    message: 'duplicate key value violates unique constraint "contacts_email_key"',
  });
  const out = JSON.stringify(described);
  const kept = out.includes("23505") && out.includes("contacts_email_key");
  results[results.length - 1] = {
    name: "Error codes and constraint names are kept",
    pass: kept,
    detail: out,
  };
  const withId = redact(`Document link failed for ${CONTACT_ID}/abc.pdf, HTTP 404`);
  results.push({
    name: "UUIDs and short numbers are kept",
    pass: withId.includes(CONTACT_ID) && withId.includes("404"),
    detail: withId,
  });
}

let failed = 0;
for (const r of results) {
  if (!r.pass) failed += 1;
  original.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}\n      ${r.detail}`);
}
original.log(`\n${results.length - failed}/${results.length} checks passed`);
if (failed > 0) process.exit(1);
