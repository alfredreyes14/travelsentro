/**
 * Offline proof for the SOA maker: totals math, row round trip, schema
 * rules, and that the PDF renders. No Supabase, no network.
 *
 * Run via `npm run verify:soa`. Pass --out <file.pdf> to also save the
 * sample PDF for a visual check.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { emptySoaValues, previousSoaFormSchema, soaFormSchema, soaFormSchemaFor } from "../components/admin/soa/soa-form-schema";
import {
  applyPaymentsToInstallments,
  computeNextDueDate,
  scheduleGap,
  computeSoaTotals,
  discountLabel,
  feeLabel,
} from "../lib/soa/totals";
import {
  previousSoaRowToFormValues,
  previousSoaToPrintValues,
  previousSoaValuesToRow,
  soaRowToFormValues,
  soaValuesToRow,
  type PreviousSoaContentRow,
  type SoaContentRow,
} from "../lib/soa/soa-row";
import { isSoaFileKey, isViewableSoaFile } from "../lib/soa/files";
import { soaEmailSchema } from "../lib/soa/email-schema";
import { renderReceiptPdf, renderSoaPdf } from "../lib/pdf/soa-pdf";
import { pesoAmountInWords } from "../lib/soa/amount-in-words";
import { computeProfit, costTotal } from "../lib/soa/costs";
import { SAMPLE, SAMPLE_PAYMENTS } from "./verify-soa-sample";
import { receiptFormSchema } from "../components/admin/receipts/receipt-form-schema";
import { receiptToPayment, receiptValuesToRow, sortPayments } from "../lib/receipts/receipt-row";
import {
  isBlankSoaLineItem,
  isUntouchedSoaLineItem,
  mapPosterToSoaLineItems,
} from "../lib/soa/poster-mapping";
import {
  DEFAULT_SOA_EXCLUSION,
  defaultExclusionLine,
  isDefaultExclusion,
  withDefaultExclusion,
} from "../lib/soa/default-exclusion";
import type { PosterExtraction } from "../lib/packages/poster-prompt";
import { convertPosterToPhp } from "../lib/packages/poster-currency";

type CheckResult = { name: string; pass: boolean; detail: string };
const results: CheckResult[] = [];
const record = (name: string, pass: boolean, detail: string) =>
  results.push({ name, pass, detail });

function checkTotals(): void {
  const t = computeSoaTotals({ ...SAMPLE, payments: SAMPLE_PAYMENTS });
  // 17999 + 6500 + 1350 = 25849; 10% = 2584.90; voucher 1000
  const ok =
    t.subtotal === 25849 &&
    t.discountAmounts[0] === 2584.9 &&
    t.discountAmounts[1] === 1000 &&
    t.total === 22264.1 &&
    t.totalPaid === 10000 &&
    t.balance === 12264.1;
  record("totals: lines, % of subtotal, fixed voucher, payments", ok, JSON.stringify(t));
}

function checkFloatSafety(): void {
  const t = computeSoaTotals({
    lineItems: [
      { quantity: 3, unitPrice: 0.1 },
      { quantity: 1, unitPrice: 0.2 },
    ],
    discounts: [],
    payments: [{ amount: 0.5 }],
  });
  record("totals are centavo-exact (no 0.1+0.2 drift)", t.subtotal === 0.5 && t.balance === 0, JSON.stringify(t));
}

function checkDiscountCap(): void {
  const t = computeSoaTotals({
    lineItems: [{ quantity: 1, unitPrice: 1000 }],
    discounts: [
      { type: "amount", value: 800 },
      { type: "amount", value: 500 },
      { type: "percent", value: 50 },
    ],
    payments: [{ amount: 300 }],
  });
  record(
    "discounts never push the total below 0; overpayment shows as negative balance",
    t.discountAmounts.join() === "800,200,0" && t.total === 0 && t.balance === -300,
    JSON.stringify(t)
  );
}

function checkHalfTypedForm(): void {
  const t = computeSoaTotals({
    lineItems: [{ quantity: 2, unitPrice: undefined }, { quantity: NaN, unitPrice: 5 }],
    discounts: [{ type: "percent" }],
    payments: [{}],
  });
  record("blank/NaN inputs count as 0 (live summary never shows NaN)", t.total === 0 && t.balance === 0, JSON.stringify(t));
}

function checkRoundTrip(): void {
  const row = JSON.parse(JSON.stringify(soaValuesToRow(SAMPLE))) as SoaContentRow;
  const back = soaRowToFormValues(row);
  const ok =
    soaFormSchema.safeParse(back).success &&
    JSON.stringify(computeSoaTotals(back)) === JSON.stringify(computeSoaTotals(SAMPLE)) &&
    back.discounts[1].voucherCode === "HTL-2026-001" &&
    back.contactId === "c-1" &&
    row.contact_id === "c-1";
  record("values survive soaValuesToRow -> JSON -> soaRowToFormValues", ok, JSON.stringify(back));
}

function checkVoucherFieldsDroppedOnPlainDiscount(): void {
  const row = soaValuesToRow({
    ...SAMPLE,
    discounts: [{ source: "discount", label: "x", type: "amount", value: 1, voucherId: "abc", voucherCode: "Z" }],
  });
  record(
    "plain discounts don't keep stale voucher fields",
    JSON.stringify(row.discounts) === '[{"source":"discount","label":"x","type":"amount","value":1}]',
    JSON.stringify(row.discounts)
  );
}

function checkSchemaRules(): void {
  const bad = [
    ["no line items", { ...SAMPLE, lineItems: [] }],
    ["percent over 100", { ...SAMPLE, discounts: [{ source: "discount", label: "x", type: "percent", value: 120 }] }],
    ["3 decimal places", { ...SAMPLE, lineItems: [{ section: "inclusion" as const, kind: "item" as const, priced: true, description: "x", quantity: 1, unitPrice: 1.005 }] }],
    ["due before issue", { ...SAMPLE, dueDate: "2026-11-01" }],
    ["blank bill-to", { ...SAMPLE, billToName: "  " }],
    ["zero quantity", { ...SAMPLE, lineItems: [{ section: "inclusion" as const, kind: "item" as const, priced: true, description: "x", quantity: 0, unitPrice: 1 }] }],
  ] as const;
  const accepted = bad.filter(([, v]) => soaFormSchema.safeParse(v).success).map(([n]) => n);
  record(
    "schema rejects invalid statements",
    accepted.length === 0 && soaFormSchema.safeParse(SAMPLE).success,
    accepted.length ? `accepted: ${accepted.join(", ")}` : "all rejected, sample accepted"
  );
}

function checkLabels(): void {
  const labels = SAMPLE.discounts.map(discountLabel);
  record(
    "discount labels name vouchers and percents",
    labels[0] === "Early bird – 10%" && labels[1] === "Voucher: Partner hotel voucher (HTL-2026-001)",
    JSON.stringify(labels)
  );
}

function checkStoredAmounts(): void {
  const row = soaValuesToRow(SAMPLE);
  record(
    "generated SOA stores its computed total; amount paid and next due come from its receipts (database)",
    row.total_amount === 22264.1 &&
      row.original_no === null &&
      !("amount_paid" in row) &&
      !("next_due_date" in row) &&
      !("payments" in row),
    JSON.stringify(Object.keys(row))
  );
}

const PREVIOUS = {
  billToName: "ABC Corp.",
  billToDetails: "",
  contactId: "c-1",
  quoteId: "",
  issueDate: "2025-08-01",
  dueDate: "2025-09-01",
  serviceType: "tour_package" as const,
  remarks: "",
  originalNo: "2025-0142",
  totalAmount: 154000.5,
};

const PREVIOUS_PAYMENTS = [
  { receiptId: "r-1", receiptNo: "25-100001", date: "2025-08-05", amount: 30000, method: "gcash" as const, reference: "123" },
  { receiptId: "r-2", receiptNo: "25-100002", date: "2025-08-20", amount: 20000 },
];

function checkPreviousRoundTrip(): void {
  const stored = JSON.parse(JSON.stringify(previousSoaValuesToRow(PREVIOUS)));
  const back = previousSoaRowToFormValues(stored as PreviousSoaContentRow);
  record(
    "previous SOA values survive the row round trip and keep their amounts",
    previousSoaFormSchema.safeParse(back).success &&
      back.totalAmount === 154000.5 &&
      !("amount_paid" in stored) &&
      back.originalNo === "2025-0142" &&
      JSON.stringify(stored.line_items) === "[]",
    JSON.stringify(back)
  );
}

function checkPreviousPrint(): void {
  const row = previousSoaValuesToRow(PREVIOUS) as unknown as PreviousSoaContentRow;
  const printed = previousSoaToPrintValues(row, PREVIOUS_PAYMENTS);
  const t = computeSoaTotals(printed);
  record(
    "a previous SOA prints with its own total, payment and balance",
    t.total === 154000.5 && t.totalPaid === 50000 && t.balance === 104000.5 &&
      soaFormSchema.safeParse(printed).success,
    JSON.stringify(t)
  );
}

function checkService(): void {
  const passes = (v: object) =>
    soaFormSchema.safeParse({ ...SAMPLE, ...v }).success &&
    previousSoaFormSchema.safeParse({ ...PREVIOUS, ...v }).success;
  const refused = (v: object) =>
    !soaFormSchema.safeParse({ ...SAMPLE, ...v }).success &&
    !previousSoaFormSchema.safeParse({ ...PREVIOUS, ...v }).success;
  record(
    "a service is required, and Other must be typed in",
    refused({ serviceType: "" }) &&
      refused({ serviceType: undefined }) &&
      refused({ serviceType: "other" }) &&
      refused({ serviceType: "other", serviceOther: "  " }) &&
      passes({ serviceType: "other", serviceOther: "Dummy ticket" }) &&
      passes({ serviceType: "visa_services" }),
    "checked"
  );
  const row = (serviceType: "other" | "visa_services") =>
    soaValuesToRow({ ...SAMPLE, serviceType, serviceOther: " Dummy ticket " }).service_other;
  record(
    "the typed service is kept only for Other",
    row("other") === "Dummy ticket" && row("visa_services") === null,
    `${row("other")} / ${row("visa_services")}`
  );
}

function checkPreviousSchema(): void {
  const bad = [
    ["missing total", { ...PREVIOUS, totalAmount: undefined }],
    ["negative total", { ...PREVIOUS, totalAmount: -1 }],
    ["3 decimal places", { ...PREVIOUS, totalAmount: 1.005 }],
  ] as const;
  const accepted = bad.filter(([, v]) => previousSoaFormSchema.safeParse(v).success).map(([n]) => n);
  record("previous SOA schema rejects bad amounts", accepted.length === 0, accepted.join(", ") || "all rejected");
}

function checkTaxes(): void {
  // Subtotal 2,000; 10% discount = 200; taxable 1,800; VAT 12% = 216.
  const values = {
    ...SAMPLE,
    lineItems: [{ section: "inclusion" as const, kind: "item" as const, priced: true, description: "Tour", quantity: 2, unitPrice: 1000 }],
    discounts: [{ source: "discount" as const, label: "Promo", type: "percent" as const, value: 10 }],
    taxes: [{ taxId: "vat", name: "VAT", rate: 12 }],
  };
  const t = computeSoaTotals(values);
  record(
    "a tax is worked out after discounts and added on top",
    t.taxableAmount === 1800 && t.totalTax === 216 && t.total === 2016,
    JSON.stringify(t)
  );

  const row = soaValuesToRow(values);
  record(
    "stored parts add up: total = subtotal - discount + tax",
    row.subtotal_amount === 2000 &&
      row.discount_amount === 200 &&
      row.tax_amount === 216 &&
      row.total_amount === 2016 &&
      Math.round(Number(row.subtotal_amount) * 100) -
        Math.round(Number(row.discount_amount) * 100) +
        Math.round(Number(row.tax_amount) * 100) ===
        Math.round(Number(row.total_amount) * 100),
    JSON.stringify({ s: row.subtotal_amount, d: row.discount_amount, t: row.tax_amount })
  );

  // Rounding: each tax rounds to the centavo on its own.
  const odd = computeSoaTotals({
    lineItems: [{ quantity: 1, unitPrice: 333.33 }],
    discounts: [],
    payments: [],
    taxes: [{ rate: 12 }, { rate: 0.5 }],
  });
  record(
    "taxes round per tax to the centavo",
    odd.taxAmounts[0] === 40 && odd.taxAmounts[1] === 1.67 && odd.total === 375,
    JSON.stringify(odd.taxAmounts)
  );

  const schedule = {
    ...values,
    installments: [{ dueDate: "2026-12-01", label: "", amount: 2000 }],
  };
  record(
    "installments must add up to the total including tax",
    !soaFormSchema.safeParse(schedule).success &&
      soaFormSchema.safeParse({
        ...schedule,
        installments: [{ dueDate: "2026-12-01", label: "", amount: 2016 }],
      }).success,
    "checked"
  );
}

const RECEIPT = {
  statementId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  receiptDate: "2026-11-01",
  amount: 5000,
  method: "gcash" as const,
  reference: "  123  ",
  purpose: "  Downpayment  ",
};

function checkReceipts(): void {
  const row = receiptValuesToRow(RECEIPT);
  const blanks = receiptValuesToRow({ ...RECEIPT, method: "", reference: "  ", purpose: " " });
  record(
    "receipt row: trimmed text, blanks stored as null",
    row.reference === "123" &&
      row.purpose === "Downpayment" &&
      row.method === "gcash" &&
      blanks.method === null &&
      blanks.reference === null &&
      blanks.purpose === null,
    JSON.stringify({ row, blanks })
  );

  const bad = [
    ["no SOA", { ...RECEIPT, statementId: "" }],
    ["zero amount", { ...RECEIPT, amount: 0 }],
    ["3 decimal places", { ...RECEIPT, amount: 1.005 }],
    ["no date", { ...RECEIPT, receiptDate: "" }],
    ["'For' over 200 characters", { ...RECEIPT, purpose: "x".repeat(201) }],
    ["unknown method", { ...RECEIPT, method: "bitcoin" }],
  ] as const;
  const accepted = bad.filter(([, v]) => receiptFormSchema.safeParse(v).success).map(([n]) => n);
  record(
    "receipt schema needs an SOA and a positive amount",
    accepted.length === 0 && receiptFormSchema.safeParse(RECEIPT).success,
    accepted.length ? `accepted: ${accepted.join(", ")}` : "all rejected, sample accepted"
  );

  const payment = receiptToPayment({
    id: "r",
    receipt_no: "26-100007",
    receipt_date: "2026-11-01",
    amount: 5000.5,
    method: "not-a-method",
    reference: null,
    purpose: "DP",
  });
  const sorted = sortPayments([
    { receiptId: "b", receiptNo: "2026-000002", date: "2026-11-02", amount: 1 },
    { receiptId: "c", receiptNo: "26-100003", date: "2026-11-01", amount: 1 },
    { receiptId: "a", receiptNo: "26-100001", date: "2026-11-01", amount: 1 },
  ]);
  record(
    "a receipt reads back as a payment; payments print oldest first",
    payment.amount === 5000.5 &&
      payment.method === "" &&
      payment.reference === "" &&
      payment.receiptNo === "26-100007" &&
      sorted.map((p) => p.receiptId).join() === "a,c,b",
    JSON.stringify({ payment, sorted: sorted.map((p) => p.receiptId) })
  );
}

function checkAmountInWords(): void {
  const cases: Array<[number, string]> = [
    [10000, "Ten Thousand Pesos Only"],
    [1, "One Peso Only"],
    [0.5, "Zero Pesos and 50/100 Only"],
    [10500.5, "Ten Thousand Five Hundred Pesos and 50/100 Only"],
    [100000, "One Hundred Thousand Pesos Only"],
    [1234567.89, "One Million Two Hundred Thirty-Four Thousand Five Hundred Sixty-Seven Pesos and 89/100 Only"],
    [2000015.05, "Two Million Fifteen Pesos and 05/100 Only"],
    [0.1 + 0.2, "Zero Pesos and 30/100 Only"],
  ];
  const wrong = cases.filter(([n, words]) => pesoAmountInWords(n) !== words);
  record(
    "peso amounts are written in words for the receipt",
    wrong.length === 0,
    wrong.length ? wrong.map(([n]) => `${n} -> ${pesoAmountInWords(n)}`).join("; ") : "checked"
  );
}

function checkCosts(): void {
  const p = computeProfit({ total: 2016, tax: 216, cost: 1200.4 });
  record(
    "profit = (total - taxes) - costs, in exact centavos",
    p.netSales === 1800 && p.profit === 599.6 && p.margin === 33.3 &&
      costTotal([{ description: "a", amount: 0.1 }, { description: "b", amount: 0.2 }]) === 0.3,
    JSON.stringify(p)
  );
}

async function checkReceiptPdf(): Promise<void> {
  const logo = join(process.cwd(), "public", "logo.png");
  const buffer = await renderReceiptPdf(
    {
      receiptNo: "26-100001",
      soaNo: "26-100001",
      originalNo: null,
      billToName: "Maria Santos",
      billToDetails: "maria@example.com",
      payment: {
        receiptId: "r",
        receiptNo: "26-100001",
        date: "2026-11-01",
        amount: 5000,
        method: "gcash",
        reference: "123",
        purpose: "Downpayment – Boracay 3D2N",
      },
    },
    logo
  );
  record(
    "renderReceiptPdf produces a well-formed PDF offline",
    buffer.subarray(0, 5).toString("ascii") === "%PDF-" && buffer.length > 1000,
    `length=${buffer.length}`
  );
}

function checkFileKeys(): void {
  const good = "statements/0f8fad5b-d9cb-469f-a165-70867728950e.pdf";
  const bad = [
    "contacts/0f8fad5b-d9cb-469f-a165-70867728950e.pdf",
    "statements/../x.pdf",
    "statements/0f8fad5b-d9cb-469f-a165-70867728950e/x.pdf",
  ];
  record(
    "SOA file keys only accept statements/{uuid}.{ext}",
    isSoaFileKey(good) && bad.every((k) => !isSoaFileKey(k)),
    "checked"
  );
}

function checkViewableFiles(): void {
  const view = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
  const download = [
    "application/msword",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "text/html",
    null,
  ];
  record(
    "PDFs and photos can be viewed; Word and Excel only downloaded",
    view.every(isViewableSoaFile) && !download.some(isViewableSoaFile),
    "checked"
  );
}

function checkEmailSchema(): void {
  const ok = soaEmailSchema.safeParse({ to: " Maria@Example.com ", subject: "SOA", message: "Hi" });
  const bad = soaEmailSchema.safeParse({ to: "not-an-email", subject: "SOA", message: "Hi" });
  record(
    "email form normalizes the address and rejects invalid ones",
    ok.success && ok.data.to === "maria@example.com" && !bad.success,
    JSON.stringify(ok.success ? ok.data : ok.error.issues)
  );
}

// SAMPLE totals 22,264.10 with 10,000 paid.
const EMPTY_POSTER: PosterExtraction = {
  name: null,
  currency: null,
  destinationName: null,
  pricePerPax: null,
  originalPricePerPax: null,
  durationLabel: null,
  remarks: null,
  travelDates: [],
  itinerary: [],
  inclusions: [],
  exclusions: [],
  bringItems: [],
};

function checkPosterMapping(): void {
  const items = mapPosterToSoaLineItems({
    ...EMPTY_POSTER,
    name: "Boracay Escape",
    durationLabel: "3D2N",
    pricePerPax: 5999,
    inclusions: ["Roundtrip airfare", "  ", "2 nights hotel"],
    exclusions: ["Travel tax"],
  });
  const expected = JSON.stringify([
    { section: "inclusion", kind: "item", description: "Boracay Escape (3D2N)", priced: true, quantity: 1, unitPrice: 5999, unitLabel: "" },
    { section: "inclusion", kind: "item", description: "Roundtrip airfare", priced: false },
    { section: "inclusion", kind: "item", description: "2 nights hotel", priced: false },
    { section: "exclusion", kind: "item", description: "Travel tax", priced: false },
    { section: "exclusion", kind: "item", description: "Anything not mentioned in the above inclusions.", priced: false },
  ]);
  record("poster -> line items", JSON.stringify(items) === expected, JSON.stringify(items));

  const noPrice = mapPosterToSoaLineItems({ ...EMPTY_POSTER, name: "Siargao 4D3N", durationLabel: "4D3N" });
  record(
    "poster without price leaves it blank; duration not repeated",
    noPrice.length === 2 && noPrice[0].description === "Siargao 4D3N" && noPrice[0].unitPrice === undefined,
    JSON.stringify(noPrice)
  );

  const nothing = mapPosterToSoaLineItems(EMPTY_POSTER);
  record("unreadable poster yields no items", nothing.length === 0, JSON.stringify(nothing));

  const blank = isBlankSoaLineItem({ description: " ", quantity: 1, unitPrice: undefined as unknown as number });
  const typed = isBlankSoaLineItem({ description: "Hotel", quantity: 1, unitPrice: undefined as unknown as number });
  const priced = isBlankSoaLineItem({ description: "", quantity: 1, unitPrice: 0 });
  record("blank starter row detection", blank && !typed && !priced, `blank=${blank} typed=${typed} priced=${priced}`);
}

function checkDefaultExclusion(): void {
  const fresh = emptySoaValues();
  record(
    "a new SOA starts with the default exclusion, unpriced; a priced line is still required",
    JSON.stringify(fresh.lineItems[1]) ===
      '{"section":"exclusion","kind":"item","description":"Anything not mentioned in the above inclusions.","priced":false}' &&
      fresh.lineItems.length === 2 &&
      !soaFormSchema.safeParse({ ...SAMPLE, lineItems: [defaultExclusionLine()] }).success,
    JSON.stringify(fresh.lineItems)
  );

  const exclusion = (description: string) => ({ ...defaultExclusionLine(), description });
  const same = [
    "*ANYTHING NOT MENTIONED IN THE ABOVE INCLUSIONS",
    "• Anything not mentioned  in the above inclusions.",
    " - anything not mentioned in the above inclusions. ",
  ];
  const once = mapPosterToSoaLineItems({ ...EMPTY_POSTER, name: "X", exclusions: [...same, "Visa"] });
  record(
    "a poster that already prints the line doesn't repeat it; it goes last",
    once.slice(1).map((l) => l.description).join("|") === `Visa|${DEFAULT_SOA_EXCLUSION}`,
    JSON.stringify(once)
  );
  record(
    "only an exclusion with those words counts as the line",
    same.every((text) => isDefaultExclusion(exclusion(text))) &&
      !isDefaultExclusion(exclusion("Anything not mentioned")) &&
      !isDefaultExclusion({ ...exclusion(DEFAULT_SOA_EXCLUSION), section: "inclusion" }),
    "checked"
  );

  // "Add below": the SOA's own copy and the poster's become one, last, as staff set it.
  const merged = withDefaultExclusion([
    exclusion("Tips"),
    { ...defaultExclusionLine(), optional: true },
    ...once,
  ]);
  record(
    "adding a poster below keeps one copy, last, with staff's settings",
    merged.filter(isDefaultExclusion).length === 1 && merged.at(-1)?.optional === true && merged.length === 4,
    JSON.stringify(merged)
  );

  record(
    "the starter lines alone don't ask to replace; anything typed or switched on does",
    fresh.lineItems.every(isUntouchedSoaLineItem) &&
      !isUntouchedSoaLineItem(exclusion("Visa")) &&
      !isUntouchedSoaLineItem({ ...defaultExclusionLine(), optional: true }) &&
      !isUntouchedSoaLineItem({ ...defaultExclusionLine(), priced: true }),
    "checked"
  );

  const saved = JSON.parse(JSON.stringify(soaValuesToRow(SAMPLE))) as SoaContentRow;
  record(
    "opening a saved SOA doesn't add the line",
    !soaRowToFormValues(saved).lineItems.some(isDefaultExclusion),
    "checked"
  );
}

const WITH_SCHEDULE = {
  ...SAMPLE,
  installments: [
    { dueDate: "2026-12-15", label: "Balance", amount: 12264.1 },
    { dueDate: "2026-11-01", label: "Downpayment", amount: 10000 },
  ],
};

function checkInstallments(): void {
  const t = computeSoaTotals({ ...WITH_SCHEDULE, payments: SAMPLE_PAYMENTS });
  const progress = applyPaymentsToInstallments(WITH_SCHEDULE.installments, 7000, t.total);
  record(
    "payments are applied to the earliest installment first",
    progress[1].paid === 7000 && progress[1].status === "partial" && progress[0].status === "unpaid",
    JSON.stringify(progress)
  );

  const next = computeNextDueDate({
    installments: WITH_SCHEDULE.installments,
    dueDate: WITH_SCHEDULE.dueDate,
    balance: t.balance,
    totalPaid: t.totalPaid,
  });
  const nextPaidUp = computeNextDueDate({
    installments: WITH_SCHEDULE.installments,
    dueDate: WITH_SCHEDULE.dueDate,
    balance: 0,
    totalPaid: t.total,
  });
  const nextNoSchedule = computeNextDueDate({
    installments: [],
    dueDate: "2026-11-20",
    balance: 5,
    totalPaid: 0,
  });
  record(
    "next due = first unpaid installment, the SOA due date without one, none once paid",
    next === "2026-12-15" && nextPaidUp === null && nextNoSchedule === "2026-11-20",
    JSON.stringify({ next, nextPaidUp, nextNoSchedule })
  );

  const row = soaValuesToRow(WITH_SCHEDULE);
  const stored = row.installments as Array<{ dueDate: string }>;
  record(
    "installments are stored by due date",
    stored[0].dueDate === "2026-11-01",
    JSON.stringify({ stored })
  );

  const short = {
    ...WITH_SCHEDULE,
    installments: [{ dueDate: "2026-12-15", label: "", amount: 100 }],
  };
  record(
    "a schedule that doesn't add up to the total is rejected",
    soaFormSchema.safeParse(WITH_SCHEDULE).success && !soaFormSchema.safeParse(short).success,
    "checked"
  );

  // An AR paid before the schedule: the schedule only has to cover the
  // balance, and the AR covers the unscheduled part first.
  // (SAMPLE has no customer, which the form needs, so one is set here.)
  const paid = 7000;
  const left = Math.round((t.total - paid) * 100) / 100;
  const full = { ...WITH_SCHEDULE, contactId: "c1" };
  const balanceOnly = {
    ...full,
    installments: [{ dueDate: "2026-12-15", label: "", amount: left }],
  };
  const shortOfBalance = {
    ...full,
    installments: [{ dueDate: "2026-12-15", label: "", amount: left - 1 }],
  };
  const overTotal = {
    ...full,
    installments: [{ dueDate: "2026-12-15", label: "", amount: t.total + 1 }],
  };
  record(
    "with an AR, a schedule covering just the balance is accepted; short or over is rejected",
    soaFormSchemaFor(paid).safeParse(balanceOnly).success &&
      soaFormSchemaFor(paid).safeParse(full).success &&
      !soaFormSchemaFor(paid).safeParse(shortOfBalance).success &&
      !soaFormSchemaFor(paid).safeParse(overTotal).success &&
      !soaFormSchema.safeParse(balanceOnly).success,
    "checked"
  );
  const balanceProgress = applyPaymentsToInstallments(balanceOnly.installments, paid, t.total);
  const balanceNext = computeNextDueDate({
    installments: balanceOnly.installments,
    dueDate: "",
    balance: left,
    totalPaid: paid,
  });
  record(
    "an AR paid before a balance-only schedule leaves its installment unpaid",
    balanceProgress[0].status === "unpaid" &&
      balanceProgress[0].remaining === left &&
      balanceNext === "2026-12-15",
    JSON.stringify({ balanceProgress, balanceNext })
  );
  const gap = scheduleGap({ installments: [], total: t.total, totalPaid: paid });
  const gapPart = scheduleGap({
    installments: [{ dueDate: "2026-12-15", amount: 5000 }],
    total: t.total,
    totalPaid: paid,
  });
  record(
    "a new installment defaults to the unscheduled balance",
    gap.unscheduledCents === Math.round(left * 100) &&
      gapPart.unscheduledCents === Math.round(left * 100) - 500000 &&
      scheduleGap({ installments: [], total: t.total, totalPaid: t.total }).unscheduledCents === 0,
    JSON.stringify({ gap, gapPart })
  );
}

async function checkPdf(outPath: string | undefined): Promise<void> {
  const logo = join(process.cwd(), "public", "logo.png");
  const buffer = await renderSoaPdf(
    {
      soaNo: "26-100001",
      quoteNo: "TSQ-000012",
      values: {
        ...WITH_SCHEDULE,
        payments: SAMPLE_PAYMENTS,
        travelStart: "2026-12-10",
        travelEnd: "2026-12-12",
        taxes: [],
        paymentTerms:
          "50% non-refundable downpayment upon booking.\nBalance due 30 days before departure.",
      },
    },
    logo
  );
  const signature = buffer.subarray(0, 5).toString("ascii");
  if (outPath) writeFileSync(outPath, buffer);
  record("renderSoaPdf produces a well-formed PDF offline", signature === "%PDF-" && buffer.length > 1000, `length=${buffer.length}`);
}

function checkFees(): void {
  // Subtotal 2,000; 10% discount = 200; after discounts 1,800; VAT 12% = 216.
  // Fees after taxes, untaxed: fixed 500 + 150 x 3 pax + 3% of 1,800 (54),
  // then a 100 service charge.
  const values = {
    ...SAMPLE,
    pax: 3,
    serviceCharge: 100,
    lineItems: [{ section: "inclusion" as const, kind: "item" as const, priced: true, description: "Tour", quantity: 2, unitPrice: 1000 }],
    discounts: [{ source: "discount" as const, label: "Promo", type: "percent" as const, value: 10 }],
    installments: [],
    taxes: [{ taxId: "vat", name: "VAT", rate: 12 }],
    fees: [
      { feeId: "svc", name: "Service fee", type: "fixed" as const, value: 500 },
      { feeId: "pp", name: "Handling", type: "per_pax" as const, value: 150 },
      { feeId: "card", name: "Card fee", type: "percent" as const, value: 3 },
    ],
  };
  const t = computeSoaTotals(values);
  record(
    "fees are added after taxes and aren't taxed",
    t.totalTax === 216 &&
      JSON.stringify(t.feeAmounts) === JSON.stringify([500, 450, 54]) &&
      t.totalFee === 1004 &&
      t.total === 3120,
    JSON.stringify({ tax: t.totalTax, fees: t.feeAmounts, total: t.total })
  );

  const row = soaValuesToRow(values);
  record(
    "stored parts add up: subtotal includes fees and service charge",
    row.fee_amount === 1004 &&
      row.subtotal_amount === 3104 &&
      Math.round(Number(row.subtotal_amount) * 100) -
        Math.round(Number(row.discount_amount) * 100) +
        Math.round(Number(row.tax_amount) * 100) ===
        Math.round(Number(row.total_amount) * 100),
    JSON.stringify({ s: row.subtotal_amount, f: row.fee_amount, total: row.total_amount })
  );

  const back = soaRowToFormValues(row as unknown as SoaContentRow);
  record(
    "fees survive the row round trip",
    JSON.stringify(back.fees) === JSON.stringify(values.fees),
    JSON.stringify(back.fees)
  );

  record(
    "a per-pax fee needs pax",
    !soaFormSchema.safeParse({ ...values, pax: undefined }).success &&
      soaFormSchema.safeParse(values).success,
    "checked"
  );

  record(
    "fee labels",
    feeLabel(values.fees[0], 3) === "Service fee" &&
      feeLabel(values.fees[1], 3) === "Handling (150.00 × 3 pax)" &&
      feeLabel(values.fees[2], 3) === "Card fee (3%)",
    [feeLabel(values.fees[1], 3), feeLabel(values.fees[2], 3)].join(" | ")
  );
}

function checkUsdPoster(): void {
  const usd: PosterExtraction = {
    ...EMPTY_POSTER,
    currency: "USD",
    pricePerPax: 199.99,
    originalPricePerPax: 249,
    travelDates: [{ dateFrom: "2027-01-01", dateTo: "2027-01-03", additionalFee: 20 }],
  };
  const converted = convertPosterToPhp(usd, 58.5);
  record(
    "USD poster prices are converted to PHP at the saved rate",
    converted.data.pricePerPax === 11699.42 &&
      converted.data.originalPricePerPax === 14566.5 &&
      converted.data.travelDates[0].additionalFee === 1170 &&
      converted.note !== null,
    JSON.stringify(converted.data.pricePerPax) + " | " + converted.note
  );

  const noRate = convertPosterToPhp(usd, null);
  record(
    "USD poster with no rate leaves prices blank",
    noRate.data.pricePerPax === null &&
      noRate.data.originalPricePerPax === null &&
      noRate.data.travelDates[0].additionalFee === null &&
      noRate.note !== null,
    String(noRate.note)
  );

  const php = convertPosterToPhp({ ...usd, currency: "PHP" }, 58.5);
  record(
    "PHP poster prices pass through untouched",
    php.data.pricePerPax === 199.99 && php.note === null,
    JSON.stringify(php.data.pricePerPax)
  );
}

async function main(): Promise<void> {
  checkTotals();
  checkFloatSafety();
  checkDiscountCap();
  checkHalfTypedForm();
  checkRoundTrip();
  checkVoucherFieldsDroppedOnPlainDiscount();
  checkSchemaRules();
  checkLabels();
  checkStoredAmounts();
  checkPreviousRoundTrip();
  checkPreviousPrint();
  checkPreviousSchema();
  checkService();
  checkFileKeys();
  checkViewableFiles();
  checkEmailSchema();
  checkInstallments();
  checkPosterMapping();
  checkDefaultExclusion();
  checkTaxes();
  checkFees();
  checkUsdPoster();
  checkReceipts();
  checkAmountInWords();
  checkCosts();
  await checkReceiptPdf();
  const outIndex = process.argv.indexOf("--out");
  await checkPdf(outIndex > -1 ? process.argv[outIndex + 1] : undefined);

  console.log("\nverify-soa\n");
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}\n      ${r.detail}`);
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed.\n`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error("verify-soa failed:", error);
  process.exit(1);
});
