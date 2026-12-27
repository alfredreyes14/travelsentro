/**
 * Pure-logic proof for lib/payment-reminders/schedule.ts: which reminder is
 * due on which day, how much each one asks for, and the default wording.
 * Same CheckResult/PASS-FAIL shape as scripts/verify-follow-ups.ts. No
 * network or Supabase access.
 *
 * Run via `npm run verify:payment-reminders`.
 */
import {
  amountDueNow,
  daysBetween,
  reminderEmailText,
  reminderStepFor,
  reminderTone,
} from "../lib/payment-reminders/schedule";

type CheckResult = { name: string; pass: boolean; detail: string };
const results: CheckResult[] = [];

function check(name: string, actual: unknown, expected: unknown) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({
    name,
    pass,
    detail: pass ? `got ${JSON.stringify(actual)}` : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  });
}

// ---------------------------------------------------------------- days
check("same day", daysBetween("2026-12-10", "2026-12-10"), 0);
check("3 days before", daysBetween("2026-12-10", "2026-12-07"), -3);
check("across a month", daysBetween("2026-11-30", "2026-12-03"), 3);
check("across a year", daysBetween("2026-12-30", "2027-01-02"), 3);

// ---------------------------------------------------------------- steps
const due = "2026-12-10";
check("4 days before: nothing yet", reminderStepFor(due, "2026-12-06"), null);
check("3 days before: before", reminderStepFor(due, "2026-12-07"), "before");
check("1 day before: before (catch-up)", reminderStepFor(due, "2026-12-09"), "before");
check("on the day: due", reminderStepFor(due, "2026-12-10"), "due");
check("2 days late: due (catch-up)", reminderStepFor(due, "2026-12-12"), "due");
check("3 days late: after", reminderStepFor(due, "2026-12-13"), "after");
check("10 days late: after (catch-up)", reminderStepFor(due, "2026-12-20"), "after");
check("11 days late: stop", reminderStepFor(due, "2026-12-21"), null);

check("tone before", reminderTone(due, "2026-12-01"), "before");
check("tone due", reminderTone(due, "2026-12-10"), "due");
check("tone after", reminderTone(due, "2027-01-30"), "after");

// ---------------------------------------------------------------- amounts
const schedule = [
  { dueDate: "2026-12-01", amount: 5000 },
  { dueDate: "2026-12-10", amount: 10000 },
  { dueDate: "2027-01-10", amount: 15000 },
];
check(
  "no schedule: whole balance",
  amountDueNow({ installments: [], totalPaid: 1000, balance: 9000, nextDueDate: due, today: "2026-12-07" }),
  9000
);
check(
  "before: just the next payment",
  amountDueNow({ installments: schedule, totalPaid: 5000, balance: 25000, nextDueDate: due, today: "2026-12-07" }),
  10000
);
check(
  "partly paid payment: what's left of it",
  amountDueNow({ installments: schedule, totalPaid: 8000, balance: 22000, nextDueDate: due, today: "2026-12-07" }),
  7000
);
check(
  "overdue: everything due so far",
  amountDueNow({ installments: schedule, totalPaid: 0, balance: 30000, nextDueDate: "2026-12-01", today: "2026-12-11" }),
  15000
);
check(
  "never more than the balance",
  amountDueNow({ installments: schedule, totalPaid: 0, balance: 4000, nextDueDate: "2026-12-01", today: "2026-12-01" }),
  4000
);
check(
  "SOA due date outside the schedule: balance",
  amountDueNow({ installments: schedule, totalPaid: 30000, balance: 500, nextDueDate: "2027-02-01", today: "2027-02-01" }),
  500
);
check(
  "centavos stay exact",
  amountDueNow({
    installments: [{ dueDate: due, amount: 0.1 }, { dueDate: due, amount: 0.2 }],
    totalPaid: 0,
    balance: 0.3,
    nextDueDate: due,
    today: due,
  }),
  0.3
);

// ---------------------------------------------------------------- wording
const before = reminderEmailText({ soaNo: "SOA-26-100012", dueDate: due, today: "2026-12-07", amountDue: 10000, balance: 25000 });
check("before subject", before.subject, "Payment reminder: SOA-26-100012 is due on December 10, 2026");
check("before names the amount and date", before.message.startsWith("This is a friendly reminder that your payment of ₱10,000.00 for Statement of Account SOA-26-100012 is due on December 10, 2026."), true);
check("shows the remaining balance when it's more", before.message.includes("Your total remaining balance is ₱25,000.00."), true);
check("says to disregard if already paid", before.message.includes("If you've already paid, please disregard this reminder"), true);

const today = reminderEmailText({ soaNo: "SOA-26-100012", dueDate: due, today: due, amountDue: 9000, balance: 9000 });
check("due subject", today.subject, "Payment due today: SOA-26-100012");
check("no balance line when it's the same amount", today.message.includes("remaining balance"), false);

const late = reminderEmailText({ soaNo: "SOA-26-100012", dueDate: due, today: "2026-12-13", amountDue: 9000, balance: 9000 });
check("after subject", late.subject, "Overdue payment: SOA-26-100012");
check("after wording", late.message.startsWith("Our records show that your payment of ₱9,000.00 for Statement of Account SOA-26-100012 was due on December 10, 2026."), true);

let allPass = true;
for (const r of results) {
  if (!r.pass) allPass = false;
  console.log(`[${r.pass ? "PASS" : "FAIL"}] ${r.name} -- ${r.detail}`);
}
console.log(
  `\n${allPass ? "PASS" : "FAIL"}: ${results.filter((r) => r.pass).length}/${results.length} checks passed\n`
);
if (!allPass) process.exit(1);
