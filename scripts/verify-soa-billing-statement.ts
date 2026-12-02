/**
 * Offline proof that the SOA maker can hold a full billing statement:
 * headings / text lines / notes in the line items, unit labels, a
 * description, a service charge, payment purposes, payment options, and a
 * quote filling the SOA in. No Supabase, no network.
 *
 * Run via `npm run verify:soa-billing`. Pass --out <file.pdf> to also save
 * the sample PDF for a visual check.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  soaFormSchema,
  type SoaFormValues,
  type SoaPayment,
} from "../components/admin/soa/soa-form-schema";
import { computeSoaTotals } from "../lib/soa/totals";
import { soaRowToFormValues, soaValuesToRow, type SoaContentRow } from "../lib/soa/soa-row";
import { mapQuoteToSoa, type QuoteForSoa } from "../lib/soa/quote-mapping";
import { renderSoaPdf } from "../lib/pdf/soa-pdf";

type CheckResult = { name: string; pass: boolean; detail: string };
const results: CheckResult[] = [];
const record = (name: string, pass: boolean, detail: string) =>
  results.push({ name, pass, detail });

/** The Shanghai + Beijing billing statement, as entered in the SOA maker. */
export const BILLING_SAMPLE: SoaFormValues = {
  billToName: "Ms. Ricarose Dionisio",
  billToDetails: "Metro Manila",
  contactId: "",
  quoteId: "",
  description: "Shanghai + Beijing Twin Cities",
  issueDate: "2026-11-30",
  dueDate: "2026-12-01",
  serviceType: "tour_package",
  packageId: "",
  travelStart: "2026-12-12",
  travelEnd: "2026-12-17",
  pax: 3,
  lineItems: [
    { kind: "heading", description: "INCLUSIONS:" },
    { kind: "item", description: "Shanghai + Beijing Twin Cities – Adult", quantity: 1, unitPrice: 51935, unitLabel: "Adults" },
    { kind: "text", description: "*Economic airfare via Philippine Airlines" },
    { kind: "text", description: "*23 kg check-in baggage | 7 kg hand carry" },
    { kind: "text", description: "*5 nights room accommodation based on twin sharing" },
    { kind: "text", description: "*Daily hotel breakfast" },
    { kind: "text", description: "*Bullet train from Shanghai to Beijing" },
    { kind: "item", description: "Child with bed", quantity: 1, unitPrice: 62335, unitLabel: "" },
    { kind: "item", description: "Child without bed", quantity: 1, unitPrice: 56485, unitLabel: "" },
    { kind: "note", description: "*Compulsory shopping tour (Chinese Tea Museum, Jade Store, Foot Massage, jewelry)" },
    { kind: "heading", description: "EXCLUSIONS:" },
    { kind: "text", description: "*Personal expenses (telephone calls, etc.)" },
    { kind: "item", description: "*Philippine Travel Tax", quantity: 3, unitPrice: 1620, unitLabel: "" },
    { kind: "item", description: "*Group visa", quantity: 3, unitPrice: 3250, unitLabel: "" },
    { kind: "item", description: "*Tips for Driver/Guide: 60/PAX", quantity: 3, unitPrice: 3900, unitLabel: "" },
    { kind: "text", description: "*Travel Insurance (Optional)" },
    { kind: "item", description: "*Optional tours: Disneyland Whole Day Ticket = $120 / PERSON", quantity: 3, unitPrice: 7800, unitLabel: "" },
    { kind: "item", description: "*Fuel surcharge: USD 22/PAX (subject to change)", quantity: 3, unitPrice: 1430, unitLabel: "" },
    { kind: "text", description: "*Single supplement: USD 190/PAX" },
    { kind: "text", description: "*Anything not mentioned in the above inclusions." },
    { kind: "note", description: "Airline conversion rate: $1 = PHP 65 (as of 11/27/26) | Subject to change" },
  ],
  discounts: [{ source: "discount", label: "Special Discount", type: "amount", value: 13000, voucherId: "", voucherCode: "" }],
  serviceCharge: undefined,
  installments: [],
  taxes: [],
  remarks: "",
};

/** The downpayment, as the AR linked to the SOA. */
export const BILLING_SAMPLE_ARS: SoaPayment[] = [
  {
    receiptId: "r-1",
    receiptNo: "2026-000001",
    date: "2026-11-28",
    amount: 50000,
    method: "bank_transfer",
    reference: "",
    purpose: "Downpayment",
  },
];

function checkSampleTotals(): void {
  const t = computeSoaTotals({ ...BILLING_SAMPLE, payments: BILLING_SAMPLE_ARS });
  // Same figures as the printed statement.
  record(
    "sample: subtotal 224,755 - discount 13,000 - downpayment AR 50,000 = 161,755",
    t.subtotal === 224755 && t.totalDiscount === 13000 && t.totalPaid === 50000 && t.balance === 161755,
    JSON.stringify({ subtotal: t.subtotal, discount: t.totalDiscount, paid: t.totalPaid, balance: t.balance })
  );
  record(
    "headings, text lines and notes count as 0",
    t.lineAmounts[0] === 0 && t.lineAmounts[2] === 0 && t.lineAmounts[9] === 0 && t.lineAmounts[1] === 51935,
    JSON.stringify(t.lineAmounts)
  );
  record("sample passes the form schema", soaFormSchema.safeParse(BILLING_SAMPLE).success, "checked");
}

function checkLineRules(): void {
  const base = BILLING_SAMPLE;
  const bad = [
    ["only text lines", { ...base, lineItems: [{ kind: "text", description: "x" }] }],
    ["priced item with no price", { ...base, lineItems: [{ kind: "item", description: "x", quantity: 1 }] }],
    ["priced item with no qty", { ...base, lineItems: [{ kind: "item", description: "x", unitPrice: 5 }] }],
    ["blank heading", { ...base, lineItems: [...base.lineItems, { kind: "heading", description: " " }] }],
    ["negative service charge", { ...base, serviceCharge: -1 }],
  ] as const;
  const accepted = bad.filter(([, v]) => soaFormSchema.safeParse(v).success).map(([n]) => n);
  // A line saved before kinds existed (no kind) is still a priced item.
  const legacy = soaFormSchema.safeParse({
    ...base,
    lineItems: [{ description: "Tour", quantity: 2, unitPrice: 1000 }],
  });
  record(
    "schema: text lines need no price, priced items do, old rows still parse",
    accepted.length === 0 && legacy.success && computeSoaTotals(legacy.data!).subtotal === 2000,
    accepted.length ? `accepted: ${accepted.join(", ")}` : "all rejected, legacy accepted"
  );
}

function checkRoundTrip(): void {
  const row = soaValuesToRow(BILLING_SAMPLE);
  const stored = JSON.parse(JSON.stringify(row)) as SoaContentRow;
  const back = soaRowToFormValues(stored);
  const storedLines = stored.line_items as Array<Record<string, unknown>>;
  record(
    "line kinds, unit labels and description survive the row round trip",
    back.lineItems.length === BILLING_SAMPLE.lineItems.length &&
      back.lineItems.every((l, i) => (l.kind ?? "item") === (BILLING_SAMPLE.lineItems[i].kind ?? "item")) &&
      back.lineItems[1].unitLabel === "Adults" &&
      back.description === "Shanghai + Beijing Twin Cities" &&
      // Text lines are stored without qty/price; items without a kind.
      JSON.stringify(storedLines[0]) === '{"kind":"heading","description":"INCLUSIONS:"}' &&
      !("kind" in storedLines[1]) &&
      soaFormSchema.safeParse(back).success,
    JSON.stringify(storedLines.slice(0, 2))
  );
}

function checkServiceCharge(): void {
  const values = { ...BILLING_SAMPLE, serviceCharge: 1500, taxes: [{ taxId: "t", name: "VAT", rate: 12 }] };
  const t = computeSoaTotals(values);
  const row = soaValuesToRow(values);
  const back = soaRowToFormValues(JSON.parse(JSON.stringify(row)) as SoaContentRow);
  // VAT on (224,755 - 13,000) = 25,410.60; service charge isn't taxed.
  const totalOk = t.totalTax === 25410.6 && t.total === 211755 + 25410.6 + 1500;
  // Stored parts still add up: total = subtotal - discount + tax.
  const partsOk =
    Math.round((row.subtotal_amount! - row.discount_amount! + row.tax_amount!) * 100) ===
      Math.round(row.total_amount! * 100) &&
    row.service_charge === 1500 &&
    row.subtotal_amount === 224755 + 1500;
  record(
    "service charge: added after tax, untaxed, kept inside stored subtotal",
    totalOk && partsOk && back.serviceCharge === 1500,
    JSON.stringify({ total: t.total, tax: t.totalTax, sub: row.subtotal_amount, sc: row.service_charge })
  );
  const none = soaValuesToRow(BILLING_SAMPLE);
  record(
    "no service charge stores 0 and reads back blank",
    none.service_charge === 0 &&
      soaRowToFormValues(JSON.parse(JSON.stringify(none))).serviceCharge === undefined,
    String(none.service_charge)
  );
}

const QUOTE: QuoteForSoa = {
  title: "Shanghai + Beijing Twin Cities",
  customerName: "Ricarose Dionisio",
  contactId: "c-1",
  source: "package",
  sourcePackageId: "pkg-1",
  pricePerPax: 51935,
  durationLabel: "6D5N",
  remarks: "Rates subject to change.",
  travelDates: [{ dateFrom: "2026-12-12", dateTo: "2026-12-17", additionalFee: 2000 }],
  inclusions: [{ label: "Economic airfare via Philippine Airlines" }, { label: " " }],
  exclusions: [{ label: "Group visa" }],
};

function checkQuoteMapping(): void {
  const p = mapQuoteToSoa(QUOTE, 3);
  const kinds = p.lineItems.map((l) => l.kind).join(",");
  record(
    "quote -> SOA: description, dates, package, line layout",
    p.description === "Shanghai + Beijing Twin Cities (6D5N)" &&
      p.travelStart === "2026-12-12" &&
      p.travelEnd === "2026-12-17" &&
      p.packageId === "pkg-1" &&
      p.serviceType === "tour_package" &&
      p.billToName === "Ricarose Dionisio" &&
      p.remarks === "Rates subject to change." &&
      kinds === "heading,item,item,text,heading,text" &&
      p.lineItems[1].quantity === 3 &&
      p.lineItems[1].unitPrice === 51935 &&
      p.lineItems[2].unitPrice === 2000,
    JSON.stringify(p)
  );
  const many = mapQuoteToSoa({
    ...QUOTE,
    travelDates: [...QUOTE.travelDates, { dateFrom: "2027-01-05", dateTo: "2027-01-10" }],
    inclusions: [],
    exclusions: [],
    source: "manual",
    sourcePackageId: null,
  });
  record(
    "quote -> SOA: several date ranges leave dates blank; no fee line; pax defaults to 1",
    many.travelStart === "" &&
      many.serviceType === "" &&
      many.lineItems.length === 1 &&
      many.lineItems[0].quantity === 1,
    JSON.stringify(many.lineItems)
  );
  const filled = { ...BILLING_SAMPLE, lineItems: p.lineItems };
  record(
    "a quote-filled SOA passes the form schema",
    soaFormSchema.safeParse(filled).success,
    "checked"
  );
}

async function checkPdf(outPath: string | undefined): Promise<void> {
  const logo = join(process.cwd(), "public", "logo.png");
  const buffer = await renderSoaPdf(
    {
      soaNo: "SOA-023348",
      quoteNo: "TSQ-000101",
      values: { ...BILLING_SAMPLE, payments: BILLING_SAMPLE_ARS },
      paymentOptions: [
        { name: "BDO", accountName: "TravelSentro Travel and Tours", accountNumber: "0012-3456-7890", details: "Savings · BGC branch" },
        { name: "GCash", accountName: "TravelSentro", accountNumber: "0920 535 1673", details: "Send proof of payment on Messenger." },
      ],
    },
    logo
  );
  if (outPath) writeFileSync(outPath, buffer);
  record(
    "the billing statement renders as a PDF",
    buffer.subarray(0, 5).toString("ascii") === "%PDF-" && buffer.length > 1000,
    `length=${buffer.length}`
  );
}

async function main(): Promise<void> {
  checkSampleTotals();
  checkLineRules();
  checkRoundTrip();
  checkServiceCharge();
  checkQuoteMapping();
  const outIndex = process.argv.indexOf("--out");
  await checkPdf(outIndex > -1 ? process.argv[outIndex + 1] : undefined);

  console.log("\nverify-soa-billing-statement\n");
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}\n      ${r.detail}`);
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed.\n`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error("verify-soa-billing-statement failed:", error);
  process.exit(1);
});
