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
  type SoaLineItem,
  type SoaLineSection,
  type SoaPayment,
} from "../components/admin/soa/soa-form-schema";
import { computeSoaTotals } from "../lib/soa/totals";
import {
  soaRowToFormValues,
  soaValuesToRow,
  storedLinesToValues,
  type SoaContentRow,
} from "../lib/soa/soa-row";
import { DEFAULT_SOA_EXCLUSION } from "../lib/soa/default-exclusion";
import { mapQuoteToSoa, type QuoteForSoa } from "../lib/soa/quote-mapping";
import { renderSoaPdf } from "../lib/pdf/soa-pdf";

type CheckResult = { name: string; pass: boolean; detail: string };
const results: CheckResult[] = [];
const record = (name: string, pass: boolean, detail: string) =>
  results.push({ name, pass, detail });

/** A line in a section: priced when qty and price are given. */
function line(
  section: SoaLineSection,
  description: string,
  quantity?: number,
  unitPrice?: number,
  unitLabel = ""
): SoaLineItem {
  return quantity === undefined
    ? { section, kind: "item", description, priced: false }
    : { section, kind: "item", description, priced: true, quantity, unitPrice, unitLabel };
}
const inc = (d: string, q?: number, p?: number, u?: string) => line("inclusion", d, q, p, u);
// An exclusion with a qty/price is one switched to "Add to total".
const exc = (d: string, q?: number, p?: number, u?: string) => line("exclusion", d, q, p, u);
const note = (section: SoaLineSection, description: string): SoaLineItem => ({
  section,
  kind: "note",
  description,
  priced: false,
});

/** The Shanghai + Beijing billing statement, as entered in the SOA maker. */
export const BILLING_SAMPLE: SoaFormValues = {
  billToName: "Ms. Ricarose Dionisio",
  billToDetails: "Metro Manila",
  contactId: "c-1",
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
    inc("Shanghai + Beijing Twin Cities – Adult", 1, 51935, "Adults"),
    inc("*Economic airfare via Philippine Airlines"),
    inc("*23 kg check-in baggage | 7 kg hand carry"),
    inc("*5 nights room accommodation based on twin sharing"),
    inc("*Daily hotel breakfast"),
    inc("*Bullet train from Shanghai to Beijing"),
    inc("Child with bed", 1, 62335),
    inc("Child without bed", 1, 56485),
    note("inclusion", "*Compulsory shopping tour (Chinese Tea Museum, Jade Store, Foot Massage, jewelry)"),
    exc("*Personal expenses (telephone calls, etc.)"),
    exc("*Philippine Travel Tax", 3, 1620),
    exc("*Group visa", 3, 3250),
    exc("*Tips for Driver/Guide: 60/PAX", 3, 3900),
    { ...exc("*Travel Insurance"), optional: true },
    exc("*Optional tours: Disneyland Whole Day Ticket = $120 / PERSON", 3, 7800),
    exc("*Fuel surcharge: USD 22/PAX (subject to change)", 3, 1430),
    exc("*Single supplement: USD 190/PAX"),
    exc("*Anything not mentioned in the above inclusions."),
    note("exclusion", "Airline conversion rate: $1 = PHP 65 (as of 11/27/26) | Subject to change"),
  ],
  discounts: [{ source: "discount", label: "Special Discount", type: "amount", value: 13000, voucherId: "", voucherCode: "" }],
  serviceCharge: undefined,
  installments: [],
  taxes: [],
  fees: [],
  remarks: "",
};

/** The downpayment, as the AR linked to the SOA. */
export const BILLING_SAMPLE_ARS: SoaPayment[] = [
  {
    receiptId: "r-1",
    receiptNo: "26-100001",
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
    "unpriced inclusions, exclusions not added, and notes count as 0",
    t.lineAmounts[0] === 51935 && t.lineAmounts[1] === 0 && t.lineAmounts[8] === 0 &&
      t.lineAmounts[9] === 0 && t.lineAmounts[10] === 4860,
    JSON.stringify(t.lineAmounts)
  );
  record("sample passes the form schema", soaFormSchema.safeParse(BILLING_SAMPLE).success, "checked");
}

function checkLineRules(): void {
  const base = BILLING_SAMPLE;
  const bad = [
    ["no line with a price", { ...base, lineItems: [inc("x"), exc("y"), note("inclusion", "z")] }],
    ["priced line with no price", { ...base, lineItems: [{ ...inc("x", 1, 1), unitPrice: undefined }] }],
    ["priced line with no qty", { ...base, lineItems: [{ ...inc("x", 1, 5), quantity: undefined }] }],
    ["blank note", { ...base, lineItems: [...base.lineItems, note("exclusion", " ")] }],
    ["no section", { ...base, lineItems: [{ kind: "item", description: "x", priced: true, quantity: 1, unitPrice: 1 }] }],
    ["negative service charge", { ...base, serviceCharge: -1 }],
  ] as const;
  const accepted = bad.filter(([, v]) => soaFormSchema.safeParse(v).success).map(([n]) => n);
  // Only an exclusion added to the total counts.
  const onlyExclusion = computeSoaTotals({ lineItems: [exc("Visa"), exc("Tax", 2, 100)], discounts: [] });
  record(
    "schema: a price is needed somewhere; priced lines need qty and price",
    accepted.length === 0 && onlyExclusion.subtotal === 200,
    accepted.length ? `accepted: ${accepted.join(", ")}` : "all rejected"
  );
}

function checkRoundTrip(): void {
  const row = soaValuesToRow(BILLING_SAMPLE);
  const stored = JSON.parse(JSON.stringify(row)) as SoaContentRow;
  const back = soaRowToFormValues(stored);
  const storedLines = stored.line_items as Array<Record<string, unknown>>;
  record(
    "sections, prices, unit labels and notes survive the row round trip",
    JSON.stringify(back.lineItems) === JSON.stringify(BILLING_SAMPLE.lineItems) &&
      back.description === "Shanghai + Beijing Twin Cities" &&
      // Unpriced lines are stored without qty/price.
      JSON.stringify(storedLines[1]) ===
        '{"section":"inclusion","description":"*Economic airfare via Philippine Airlines","priced":false}' &&
      soaFormSchema.safeParse(back).success,
    JSON.stringify(storedLines.slice(0, 2))
  );
}

function checkOptionalTag(): void {
  const row = soaValuesToRow({
    ...BILLING_SAMPLE,
    // An inclusion can't be optional; the flag is dropped on save.
    lineItems: [...BILLING_SAMPLE.lineItems, { ...inc("Hotel"), optional: true }],
  });
  const stored = row.line_items as Array<Record<string, unknown>>;
  const back = soaRowToFormValues(JSON.parse(JSON.stringify(row)) as SoaContentRow);
  const insurance = back.lineItems.find((l) => l.description === "*Travel Insurance");
  const hotel = back.lineItems.find((l) => l.description === "Hotel");
  const t = computeSoaTotals({ ...BILLING_SAMPLE, payments: BILLING_SAMPLE_ARS });
  record(
    "optional tag: kept on exclusions, dropped on inclusions, doesn't change the total",
    insurance?.optional === true &&
      hotel?.optional === undefined &&
      stored.filter((l) => l.optional === true).length === 1 &&
      t.subtotal === 224755,
    JSON.stringify({ insurance, hotel })
  );
}

function checkOlderRows(): void {
  // Saved before sections: plain items, and the headings / text lines
  // offered briefly before this.
  const lines = storedLinesToValues([
    { kind: "heading", description: "INCLUSIONS:" },
    { description: "Tour – Adult", quantity: 2, unitPrice: 1000 },
    { kind: "text", description: "Hotel" },
    { kind: "heading", description: "Day tours" },
    { kind: "heading", description: "EXCLUSIONS:" },
    { kind: "item", description: "Travel tax", quantity: 2, unitPrice: 1620 },
    { kind: "note", description: "Rates subject to change" },
  ]);
  const shape = lines.map((l) => `${l.section}:${l.kind}:${l.priced}:${l.description}`);
  const expected = [
    "inclusion:item:true:Tour – Adult",
    "inclusion:item:false:Hotel",
    "inclusion:item:false:Day tours",
    "exclusion:item:true:Travel tax",
    "exclusion:note:false:Rates subject to change",
  ];
  const plain = storedLinesToValues([{ description: "Tour", quantity: 2, unitPrice: 1000 }]);
  record(
    "older rows: headings set the section, text becomes unpriced, plain items stay priced",
    JSON.stringify(shape) === JSON.stringify(expected) &&
      computeSoaTotals({ lineItems: lines, discounts: [] }).subtotal === 2000 + 3240 &&
      plain[0].section === "inclusion" && plain[0].priced === true,
    JSON.stringify(shape)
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
  const layout = p.lineItems.map((l) => `${l.section}:${l.priced}`).join(",");
  record(
    "quote -> SOA: description, dates, package, line layout",
    p.description === "Shanghai + Beijing Twin Cities (6D5N)" &&
      p.travelStart === "2026-12-12" &&
      p.travelEnd === "2026-12-17" &&
      p.packageId === "pkg-1" &&
      p.serviceType === "tour_package" &&
      p.billToName === "Ricarose Dionisio" &&
      p.remarks === "Rates subject to change." &&
      layout === "inclusion:true,inclusion:true,inclusion:false,exclusion:false,exclusion:false" &&
      p.lineItems.at(-1)?.description === DEFAULT_SOA_EXCLUSION &&
      p.lineItems[0].quantity === 3 &&
      p.lineItems[0].unitPrice === 51935 &&
      p.lineItems[1].unitPrice === 2000,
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
      many.lineItems.length === 2 &&
      many.lineItems[1].description === DEFAULT_SOA_EXCLUSION &&
      many.lineItems[0].quantity === 1,
    JSON.stringify(many.lineItems)
  );
  const own = mapQuoteToSoa({
    ...QUOTE,
    exclusions: [{ label: "* anything not mentioned in the above inclusions" }, { label: "Group visa" }],
  });
  record(
    "a quote that already has the default exclusion doesn't repeat it; it goes last",
    own.lineItems
      .filter((l) => l.section === "exclusion")
      .map((l) => l.description)
      .join("|") === `Group visa|${DEFAULT_SOA_EXCLUSION}`,
    JSON.stringify(own.lineItems)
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
  checkOlderRows();
  checkOptionalTag();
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
