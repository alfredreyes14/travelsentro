import type { SupabaseClient } from "@supabase/supabase-js";
import {
  Document,
  Page,
  View,
  Text,
  Image,
  StyleSheet,
  renderToBuffer,
} from "@react-pdf/renderer";

import {
  PAYMENT_METHOD_LABELS,
  SOA_LINE_SECTIONS,
  type PaymentMethod,
  type SoaLineSection,
  type SoaPayment,
  type SoaPrintValues,
} from "@/components/admin/soa/soa-form-schema";
import {
  RECEIPT_PAYMENT_COLUMNS,
  receiptToPayment,
  sortPayments,
} from "@/lib/receipts/receipt-row";
import { CONTACT_ADDRESS, CONTACT_EMAIL } from "@/lib/constants";
import {
  applyPaymentsToInstallments,
  computeNextDueDate,
  computeSoaTotals,
  discountLabel,
  formatAmount,
  isPricedLine,
  taxLabel,
  feeLabel,
  type InstallmentStatus,
} from "@/lib/soa/totals";
import { pesoAmountInWords } from "@/lib/soa/amount-in-words";
import type { PaymentOptionForPdf } from "@/lib/payment-options/schema";
import { formatWhatsAppNumberForDisplay } from "@/lib/whatsapp";
import type { Database, Tables } from "@/types/database";
import { logError } from "@/lib/log";

export type SoaPdfData = {
  soaNo: string;
  quoteNo?: string | null;
  values: SoaPrintValues;
  /** A cancelled SOA prints with "CANCELLED" in its title. */
  cancelled?: boolean;
  /** From the Payment Options page; printed while there's a balance. */
  paymentOptions?: PaymentOptionForPdf[];
  /** Rendered from unsaved form values: marked so it can't pass for the real SOA. */
  preview?: boolean;
};

/** "GCash · Ref 1234" -- how a payment's method and reference print. */
export function paymentNote(payment: Partial<SoaPayment>): string {
  const method = payment.method ? PAYMENT_METHOD_LABELS[payment.method as PaymentMethod] : "";
  const reference = payment.reference?.trim() ? `Ref ${payment.reference.trim()}` : "";
  return [method, reference].filter(Boolean).join(" · ");
}

/**
 * A statement row plus the number of its linked quote and its ARs (oldest
 * first), for printing.
 */
export type StatementForPdf = Tables<"statements"> & {
  quoteNo: string | null;
  payments: SoaPayment[];
};

const INSTALLMENT_STATUS_LABELS: Record<InstallmentStatus, string> = {
  paid: "Paid",
  partial: "Partly paid",
  unpaid: "Unpaid",
};

// "PHP" text, not "₱": react-pdf's built-in Helvetica has no ₱ glyph (same
// convention as itinerary-pdf.tsx).
function php(amount: number): string {
  return amount < 0 ? `-PHP ${formatAmount(-amount)}` : `PHP ${formatAmount(amount)}`;
}

// Stored dates are plain YYYY-MM-DD; format in UTC so the server's own time
// zone can never shift them by a day.
/**
 * "Downpayment · November 1, 2026 · AR 2026-000005 · GCash" -- one string,
 * with a non-breaking space so "AR" and its number never wrap apart. The
 * AR's "for" text leads when it has one.
 */
export function paymentLabel(payment: SoaPayment): string {
  const note = paymentNote(payment);
  const purpose = payment.purpose?.trim();
  return `${purpose ? `${purpose} · ` : ""}${formatDate(payment.date)} · AR\u00A0${payment.receiptNo}${note ? ` · ${note}` : ""}`;
}

function formatDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-PH", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** "Nov 28, 2026" -- for labels where the long form is too wide. */
function formatShortDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-PH", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** One <Text> per line: "\n" inside a single Text renders with a double gap. */
function Lines({ text, style }: { text: string; style: (typeof styles)[keyof typeof styles] }) {
  return (
    <>
      {text.split("\n").map((line, index) => (
        <Text key={index} style={style}>
          {line.trim() || " "}
        </Text>
      ))}
    </>
  );
}

function formatQuantity(quantity: number): string {
  return quantity.toLocaleString("en-PH", { maximumFractionDigits: 2 });
}

const SECTION_HEADINGS: Record<SoaLineSection, string> = {
  inclusion: "INCLUSIONS:",
  exclusion: "EXCLUSIONS:",
};

const NAVY = "#021f4a";
const ORANGE = "#f49314";
const MUTED = "#6b7280";
const BORDER = "#d1d5db";

// Payment schedule columns (same 503pt of row width).
const SCHED = { due: 110, amount: 100, status: 80 };
const SCHED_DESC_WIDTH = 503 - SCHED.due - SCHED.amount - SCHED.status;

// Fixed column widths: a flex:1 <Text> in a row gets mis-measured by
// react-pdf's layout engine and inflates row height. 595pt A4 - 80pt page
// padding - 12pt row padding = 503pt of columns.
const COL = { qty: 60, unit: 88, amount: 96 };
const DESC_WIDTH = 503 - COL.qty - COL.unit - COL.amount;

const styles = StyleSheet.create({
  page: {
    paddingTop: 30,
    paddingBottom: 80,
    paddingHorizontal: 40,
    fontSize: 10,
    fontFamily: "Helvetica",
    color: "#1a1a1a",
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 20,
  },
  // The public site's logo (with tagline), 1600x386.
  logo: { width: 190 },
  docTitle: {
    fontSize: 16,
    fontFamily: "Helvetica-Bold",
    color: NAVY,
    textAlign: "right",
    marginBottom: 6,
  },
  metaLine: { flexDirection: "row", justifyContent: "flex-end", marginBottom: 2 },
  metaLabel: { color: MUTED, width: 70, textAlign: "right", marginRight: 8 },
  metaValue: { fontFamily: "Helvetica-Bold", minWidth: 90, textAlign: "right" },
  partiesRow: { flexDirection: "row", gap: 24, marginBottom: 18 },
  party: { flex: 1 },
  sectionLabel: {
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    color: MUTED,
    letterSpacing: 1,
    marginBottom: 4,
  },
  billToName: { fontSize: 12, fontFamily: "Helvetica-Bold", marginBottom: 2 },
  paragraph: { marginBottom: 2 },
  tableHeader: {
    flexDirection: "row",
    backgroundColor: NAVY,
    color: "#ffffff",
    fontFamily: "Helvetica-Bold",
    fontSize: 9,
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderBottomWidth: 0.5,
    borderBottomColor: BORDER,
  },
  colDesc: { width: DESC_WIDTH, paddingRight: 8 },
  colQty: { width: COL.qty, textAlign: "right" },
  colUnit: { width: COL.unit, textAlign: "right" },
  colAmount: { width: COL.amount, textAlign: "right" },
  qtyCell: { width: COL.qty, alignItems: "flex-end" },
  previewMark: {
    fontSize: 9,
    fontFamily: "Helvetica-Bold",
    color: "#dc2626",
    textAlign: "right",
    letterSpacing: 1,
    marginBottom: 6,
  },
  // Red tag after an exclusion staff marked optional.
  optionalTag: { color: "#dc2626", fontFamily: "Helvetica-Bold" },
  unitLabel: { fontSize: 8, fontFamily: "Helvetica-Oblique", color: MUTED },
  headingRow: {
    flexDirection: "row",
    paddingTop: 8,
    paddingBottom: 4,
    paddingHorizontal: 6,
    borderBottomWidth: 0.5,
    borderBottomColor: BORDER,
    backgroundColor: "#f3f4f6",
  },
  headingText: { fontFamily: "Helvetica-Bold", color: NAVY, width: 503 },
  textRow: { flexDirection: "row", paddingVertical: 3, paddingHorizontal: 6 },
  // Text and notes run across the price columns too.
  textCell: { width: 503 },
  noteCell: { width: 503, fontSize: 8, fontFamily: "Helvetica-Oblique", color: MUTED },
  description: { fontSize: 11, fontFamily: "Helvetica-Bold", color: NAVY, marginBottom: 2 },
  paymentOptions: { marginTop: 24 },
  paymentOptionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  paymentOption: {
    width: 247,
    borderWidth: 0.5,
    borderColor: BORDER,
    borderLeftWidth: 3,
    borderLeftColor: ORANGE,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  paymentOptionName: { fontFamily: "Helvetica-Bold", marginBottom: 2 },
  paymentOptionDetail: { fontSize: 9, color: MUTED },
  summary: { marginTop: 12, marginLeft: "auto", width: 300 },
  summaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 3,
    paddingHorizontal: 6,
  },
  summaryLabel: { flex: 1, paddingRight: 8 },
  summaryValue: { textAlign: "right" },
  discountValue: { textAlign: "right", color: "#b91c1c" },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 5,
    paddingHorizontal: 6,
    borderTopWidth: 1,
    borderTopColor: NAVY,
    marginTop: 2,
    fontFamily: "Helvetica-Bold",
  },
  balanceRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 8,
    paddingHorizontal: 6,
    marginTop: 6,
    backgroundColor: ORANGE,
    color: "#ffffff",
    fontFamily: "Helvetica-Bold",
    fontSize: 12,
  },
  amountInWords: {
    fontFamily: "Helvetica-Oblique",
    paddingVertical: 4,
    paddingHorizontal: 6,
    marginBottom: 4,
  },
  // Long "For" text wraps instead of running off the page.
  wrapValue: { maxWidth: "75%", textAlign: "right" },
  subLabel: {
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    color: MUTED,
    letterSpacing: 1,
    marginTop: 8,
    paddingHorizontal: 6,
  },
  remarks: { marginTop: 24 },
  schedule: { marginTop: 24 },
  schedDue: { width: SCHED.due },
  schedDesc: { width: SCHED_DESC_WIDTH, paddingRight: 8 },
  schedAmount: { width: SCHED.amount, textAlign: "right" },
  schedStatus: { width: SCHED.status, textAlign: "right" },
  schedPaid: { width: SCHED.status, textAlign: "right", color: "#15803d" },
  footer: { position: "absolute", bottom: 0, left: 0, right: 0 },
  footerBar: {
    backgroundColor: NAVY,
    color: "#ffffff",
    paddingVertical: 10,
    paddingHorizontal: 40,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8,
  },
  footerStripe: { height: 6, backgroundColor: ORANGE },
  pageNumber: {
    position: "absolute",
    bottom: 44,
    right: 40,
    fontSize: 8,
    color: MUTED,
  },
});

export function SoaPdfDocument({ data, logoSrc }: { data: SoaPdfData; logoSrc: string }) {
  const { soaNo, quoteNo, values, cancelled, preview } = data;
  const taxes = values.taxes ?? [];
  const fees = values.fees ?? [];
  const totals = computeSoaTotals(values);
  const installments = values.installments ?? [];
  const progress = applyPaymentsToInstallments(installments, totals.totalPaid, totals.total);
  const schedule = installments
    .map((installment, index) => ({ installment, status: progress[index].status }))
    .sort((a, b) => a.installment.dueDate.localeCompare(b.installment.dueDate));
  const nextDue =
    installments.length > 0
      ? computeNextDueDate({
          installments,
          dueDate: values.dueDate,
          balance: totals.balance,
          totalPaid: totals.totalPaid,
        })
      : null;
  const hasAdjustments =
    values.discounts.length > 0 ||
    values.payments.length > 0 ||
    taxes.length > 0 ||
    fees.length > 0 ||
    totals.serviceCharge > 0;
  const balanceDueDate = totals.balance > 0 ? (nextDue ?? (values.dueDate || null)) : null;
  const balanceLabel =
    totals.balance < 0
      ? "CREDIT BALANCE"
      : balanceDueDate
        ? `BALANCE DUE ${formatShortDate(balanceDueDate)}`
        : "BALANCE DUE";
  // Lines grouped under INCLUSIONS: / EXCLUSIONS:, each in the order entered.
  const sections = SOA_LINE_SECTIONS.map((section) => ({
    section,
    lines: values.lineItems
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item.section === section),
  })).filter(({ lines }) => lines.length > 0);
  // A plain list of charges (e.g. a previous SOA, or one saved before
  // sections existed) prints without the headings, as it always did.
  const showHeadings = !values.lineItems.every(
    (item) => item.section === "inclusion" && isPricedLine(item)
  );
  const paymentOptions = totals.balance > 0 ? (data.paymentOptions ?? []) : [];

  return (
    <Document title={`${soaNo} – ${values.billToName}`}>
      <Page size="A4" style={styles.page}>
        <View style={styles.headerRow}>
          <Image src={logoSrc} style={styles.logo} />
          <View>
            <Text style={styles.docTitle}>
              {cancelled ? "STATEMENT OF ACCOUNT – CANCELLED" : "STATEMENT OF ACCOUNT"}
            </Text>
            {preview ? (
              <Text style={styles.previewMark}>PREVIEW – NOT SAVED</Text>
            ) : null}
            <View style={styles.metaLine}>
              <Text style={styles.metaLabel}>SOA No.</Text>
              <Text style={styles.metaValue}>{soaNo}</Text>
            </View>
            <View style={styles.metaLine}>
              <Text style={styles.metaLabel}>Date</Text>
              <Text style={styles.metaValue}>{formatDate(values.issueDate)}</Text>
            </View>
            {values.dueDate ? (
              <View style={styles.metaLine}>
                <Text style={styles.metaLabel}>Due date</Text>
                <Text style={styles.metaValue}>{formatDate(values.dueDate)}</Text>
              </View>
            ) : null}
            {nextDue ? (
              <View style={styles.metaLine}>
                <Text style={styles.metaLabel}>Next payment</Text>
                <Text style={styles.metaValue}>{formatDate(nextDue)}</Text>
              </View>
            ) : null}
            {values.travelStart ? (
              <View style={styles.metaLine}>
                <Text style={styles.metaLabel}>Travel</Text>
                <Text style={styles.metaValue}>
                  {formatDate(values.travelStart)}
                  {values.travelEnd && values.travelEnd !== values.travelStart
                    ? ` – ${formatDate(values.travelEnd)}`
                    : ""}
                </Text>
              </View>
            ) : null}
            {quoteNo ? (
              <View style={styles.metaLine}>
                <Text style={styles.metaLabel}>Quote No.</Text>
                <Text style={styles.metaValue}>{quoteNo}</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.partiesRow}>
          <View style={styles.party}>
            <Text style={styles.sectionLabel}>BILL TO</Text>
            <Text style={styles.billToName}>{values.billToName}</Text>
            {values.billToDetails ? (
              <Lines text={values.billToDetails} style={styles.paragraph} />
            ) : null}
          </View>
          {values.description ? (
            <View style={styles.party}>
              <Text style={styles.sectionLabel}>DESCRIPTION</Text>
              <Text style={styles.description}>{values.description}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.tableHeader}>
          <Text style={styles.colDesc}>DESCRIPTION</Text>
          <Text style={styles.colQty}>QTY</Text>
          <Text style={styles.colUnit}>UNIT PRICE</Text>
          <Text style={styles.colAmount}>AMOUNT</Text>
        </View>
        {sections.map(({ section, lines }) => (
          <View key={section}>
            {showHeadings ? (
              <View style={styles.headingRow} wrap={false} minPresenceAhead={30}>
                <Text style={styles.headingText}>{SECTION_HEADINGS[section]}</Text>
              </View>
            ) : null}
            {lines.map(({ item, index }) => {
              if (item.kind === "note" || !isPricedLine(item)) {
                return (
                  <View key={index} style={styles.textRow} wrap={false}>
                    <Text style={item.kind === "note" ? styles.noteCell : styles.textCell}>
                      {item.description}
                      {item.optional ? <Text style={styles.optionalTag}> *OPTIONAL</Text> : null}
                    </Text>
                  </View>
                );
              }
              return (
                <View key={index} style={styles.tableRow} wrap={false}>
                  <Text style={styles.colDesc}>
                    {item.description}
                    {item.optional ? <Text style={styles.optionalTag}> *OPTIONAL</Text> : null}
                  </Text>
                  <View style={styles.qtyCell}>
                    <Text>{formatQuantity(item.quantity ?? 0)}</Text>
                    {item.unitLabel ? <Text style={styles.unitLabel}>{item.unitLabel}</Text> : null}
                  </View>
                  <Text style={styles.colUnit}>{formatAmount(item.unitPrice ?? 0)}</Text>
                  <Text style={styles.colAmount}>{formatAmount(totals.lineAmounts[index])}</Text>
                </View>
              );
            })}
          </View>
        ))}

        <View style={styles.summary} wrap={false}>
          {hasAdjustments ? (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Subtotal</Text>
              <Text style={styles.summaryValue}>{php(totals.subtotal)}</Text>
            </View>
          ) : null}

          {values.discounts.map((discount, index) => (
            <View key={index} style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>{discountLabel(discount)}</Text>
              <Text style={styles.discountValue}>
                {php(-totals.discountAmounts[index])}
              </Text>
            </View>
          ))}

          {taxes.length > 0 && values.discounts.length > 0 ? (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Amount before tax</Text>
              <Text style={styles.summaryValue}>{php(totals.taxableAmount)}</Text>
            </View>
          ) : null}
          {taxes.map((tax, index) => (
            <View key={tax.taxId} style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Add: {taxLabel(tax)}</Text>
              <Text style={styles.summaryValue}>{php(totals.taxAmounts[index])}</Text>
            </View>
          ))}
          {fees.map((fee, index) => (
            <View key={fee.feeId} style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Add: {feeLabel(fee, values.pax)}</Text>
              <Text style={styles.summaryValue}>{php(totals.feeAmounts[index])}</Text>
            </View>
          ))}

          {totals.serviceCharge > 0 ? (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Service Charge</Text>
              <Text style={styles.summaryValue}>{php(totals.serviceCharge)}</Text>
            </View>
          ) : null}

          <View style={styles.totalRow}>
            <Text style={styles.summaryLabel}>Total Amount</Text>
            <Text style={styles.summaryValue}>{php(totals.total)}</Text>
          </View>

          {values.payments.length > 0 ? (
            <>
              <Text style={styles.subLabel}>PAYMENTS RECEIVED</Text>
              {values.payments.map((payment, index) => (
                <View key={index} style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>{paymentLabel(payment)}</Text>
                  <Text style={styles.summaryValue}>{php(-payment.amount)}</Text>
                </View>
              ))}
            </>
          ) : null}

          <View style={styles.balanceRow}>
            <Text>{balanceLabel}</Text>
            <Text>{php(Math.abs(totals.balance))}</Text>
          </View>
        </View>

        {installments.length > 0 ? (
          <View style={styles.schedule} wrap={false}>
            <Text style={styles.sectionLabel}>PAYMENT SCHEDULE</Text>
            <View style={styles.tableHeader}>
              <Text style={styles.schedDue}>DUE DATE</Text>
              <Text style={styles.schedDesc}>DESCRIPTION</Text>
              <Text style={styles.schedAmount}>AMOUNT</Text>
              <Text style={styles.schedStatus}>STATUS</Text>
            </View>
            {schedule.map(({ installment, status }, index) => (
              <View key={index} style={styles.tableRow}>
                <Text style={styles.schedDue}>{formatDate(installment.dueDate)}</Text>
                <Text style={styles.schedDesc}>
                  {installment.label || `Installment ${index + 1}`}
                </Text>
                <Text style={styles.schedAmount}>{formatAmount(installment.amount)}</Text>
                <Text style={status === "paid" ? styles.schedPaid : styles.schedStatus}>
                  {INSTALLMENT_STATUS_LABELS[status]}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {values.paymentTerms?.trim() ? (
          <View style={styles.remarks} wrap={false}>
            <Text style={styles.sectionLabel}>PAYMENT TERMS</Text>
            <Lines text={values.paymentTerms.trim()} style={styles.paragraph} />
          </View>
        ) : null}

        {values.remarks ? (
          <View style={styles.remarks} wrap={false}>
            <Text style={styles.sectionLabel}>REMARKS</Text>
            <Lines text={values.remarks} style={styles.paragraph} />
          </View>
        ) : null}

        {paymentOptions.length > 0 ? (
          <View style={styles.paymentOptions} wrap={false}>
            <Text style={styles.sectionLabel}>PAYMENT OPTIONS</Text>
            <View style={styles.paymentOptionGrid}>
              {paymentOptions.map((option, index) => (
                <View key={index} style={styles.paymentOption}>
                  <Text style={styles.paymentOptionName}>{option.name}</Text>
                  {option.accountName ? <Text>{option.accountName}</Text> : null}
                  {option.accountNumber ? <Text>{option.accountNumber}</Text> : null}
                  {option.details ? (
                    <Lines text={option.details} style={styles.paymentOptionDetail} />
                  ) : null}
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <Text
          style={styles.pageNumber}
          fixed
          render={({ pageNumber, totalPages }) =>
            totalPages > 1 ? `Page ${pageNumber} of ${totalPages}` : ""
          }
        />
        <View style={styles.footer} fixed>
          <View style={styles.footerBar}>
            <Text>{formatWhatsAppNumberForDisplay()}</Text>
            <Text>{CONTACT_EMAIL}</Text>
            <Text>{CONTACT_ADDRESS}</Text>
          </View>
          <View style={styles.footerStripe} />
        </View>
      </Page>
    </Document>
  );
}

export type ReceiptPdfData = {
  receiptNo: string;
  soaNo: string;
  /** The original number for a previous SOA, printed instead when set. */
  originalNo: string | null;
  billToName: string;
  billToDetails?: string | null;
  payment: SoaPayment;
};

// Half a short bond (letter) sheet, landscape: 8.5 x 5.5 in, the usual
// size of a printed receipt booklet in the Philippines.
const RECEIPT_PAGE_SIZE: [number, number] = [612, 396];

// Wrap whole words only: no "Hun-dred" in the amount in words.
const noHyphens = (word: string) => [word];

const receiptStyles = StyleSheet.create({
  // A little letter spacing throughout so the text breathes.
  page: {
    ...styles.page,
    paddingTop: 24,
    paddingBottom: 56,
    paddingHorizontal: 36,
    letterSpacing: 0.4,
  },
  headerRow: { ...styles.headerRow, marginBottom: 14 },
  logo: { width: 150 },
  body: { flexDirection: "row", gap: 24, marginTop: 16 },
  party: { flex: 1 },
  amount: { width: 290 },
  balanceRow: { ...styles.balanceRow, marginTop: 0 },
  // Sits just above the footer bar.
  note: { position: "absolute", bottom: 40, left: 36, right: 36, fontSize: 9, color: MUTED },
  footerBar: { ...styles.footerBar, paddingVertical: 8, paddingHorizontal: 36, fontSize: 7 },
  footerStripe: { height: 4, backgroundColor: ORANGE },
});

/**
 * Acknowledgement Receipt for one payment. Deliberately not titled
 * "Official Receipt" or "Invoice": those must be BIR-registered.
 * Shows only the amount received -- the SOA total and balance are left
 * off on purpose (they belong on the SOA).
 */
export function ReceiptPdfDocument({ data, logoSrc }: { data: ReceiptPdfData; logoSrc: string }) {
  const note = paymentNote(data.payment);
  const purpose = data.payment.purpose?.trim();
  const statementNo = data.originalNo ?? data.soaNo;
  return (
    <Document title={`${data.receiptNo} – ${data.billToName}`}>
      <Page size={RECEIPT_PAGE_SIZE} style={receiptStyles.page}>
        <View style={receiptStyles.headerRow}>
          <Image src={logoSrc} style={receiptStyles.logo} />
          <View>
            <Text style={styles.docTitle}>ACKNOWLEDGEMENT RECEIPT</Text>
            <View style={styles.metaLine}>
              <Text style={styles.metaLabel}>Receipt No.</Text>
              <Text style={styles.metaValue}>{data.receiptNo}</Text>
            </View>
            <View style={styles.metaLine}>
              <Text style={styles.metaLabel}>Date paid</Text>
              <Text style={styles.metaValue}>{formatDate(data.payment.date)}</Text>
            </View>
            <View style={styles.metaLine}>
              <Text style={styles.metaLabel}>For SOA No.</Text>
              <Text style={styles.metaValue}>{statementNo}</Text>
            </View>
          </View>
        </View>

        <View style={receiptStyles.body} wrap={false}>
          <View style={receiptStyles.party}>
            <Text style={styles.sectionLabel}>RECEIVED FROM</Text>
            <Text style={styles.billToName}>{data.billToName}</Text>
            {data.billToDetails ? (
              <Lines text={data.billToDetails} style={styles.paragraph} />
            ) : null}
          </View>

          <View style={receiptStyles.amount}>
            <View style={receiptStyles.balanceRow}>
              <Text>AMOUNT RECEIVED</Text>
              <Text>{php(data.payment.amount)}</Text>
            </View>
            <Text style={styles.amountInWords} hyphenationCallback={noHyphens}>
              {pesoAmountInWords(data.payment.amount)}
            </Text>
            {purpose ? (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>For</Text>
                <Text style={styles.wrapValue} hyphenationCallback={noHyphens}>
                  {purpose}
                </Text>
              </View>
            ) : null}
            {note ? (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Paid by</Text>
                <Text style={styles.summaryValue}>{note}</Text>
              </View>
            ) : null}
          </View>
        </View>

        <Text style={receiptStyles.note} fixed>
          This acknowledges payment received. It is not an Official Receipt or Invoice.
        </Text>

        <View style={styles.footer} fixed>
          <View style={receiptStyles.footerBar}>
            <Text>{formatWhatsAppNumberForDisplay()}</Text>
            <Text>{CONTACT_EMAIL}</Text>
            <Text>{CONTACT_ADDRESS}</Text>
          </View>
          <View style={receiptStyles.footerStripe} />
        </View>
      </Page>
    </Document>
  );
}

export async function renderReceiptPdf(data: ReceiptPdfData, logoSrc: string): Promise<Buffer> {
  return renderToBuffer(<ReceiptPdfDocument data={data} logoSrc={logoSrc} />);
}

export async function renderSoaPdf(data: SoaPdfData, logoSrc: string): Promise<Buffer> {
  return renderToBuffer(<SoaPdfDocument data={data} logoSrc={logoSrc} />);
}

/** RLS (SOA View) decides visibility; unauthorized callers get null. */
export async function fetchSoaForPdf(
  supabase: SupabaseClient<Database>,
  id: string
): Promise<StatementForPdf | null> {
  const [{ data, error }, receiptsResult] = await Promise.all([
    supabase.from("statements").select("*, quote:quotes(quote_no)").eq("id", id).maybeSingle(),
    supabase
      .from("receipts")
      .select(RECEIPT_PAYMENT_COLUMNS)
      .eq("statement_id", id)
      .is("deleted_at", null),
  ]);

  if (error || receiptsResult.error) {
    logError("fetchSoaForPdf failed", error ?? receiptsResult.error);
    return null;
  }
  if (!data) return null;

  // To-one join; normalize whatever shape the client returns.
  const { quote, ...row } = data as typeof data & {
    quote: { quote_no: string } | Array<{ quote_no: string }> | null;
  };
  const linked = Array.isArray(quote) ? quote[0] : quote;
  return {
    ...(row as Tables<"statements">),
    quoteNo: linked?.quote_no ?? null,
    payments: sortPayments((receiptsResult.data ?? []).map(receiptToPayment)),
  };
}

/** An AR with what it prints from its SOA. RLS (SOA View) decides visibility. */
export type ReceiptForPdf = ReceiptPdfData & {
  receiptId: string;
  statementId: string;
  contactId: string | null;
  /** The AR is soft-deleted (it can still be viewed, not emailed). */
  deleted: boolean;
};

export async function fetchReceiptForPdf(
  supabase: SupabaseClient<Database>,
  id: string
): Promise<ReceiptForPdf | null> {
  const { data, error } = await supabase
    .from("receipts")
    .select(
      `${RECEIPT_PAYMENT_COLUMNS}, statement_id, deleted_at, statement:statements(soa_no, original_no, bill_to_name, bill_to_details, contact_id)`
    )
    .eq("id", id)
    .maybeSingle();

  if (error) {
    logError("fetchReceiptForPdf failed", error);
    return null;
  }
  if (!data) return null;

  // To-one join; normalize whatever shape the client returns.
  const { statement, ...row } = data as typeof data & {
    statement: StatementPart | StatementPart[] | null;
  };
  const soa = Array.isArray(statement) ? statement[0] : statement;
  if (!soa) return null;

  return {
    receiptId: row.id,
    statementId: row.statement_id,
    contactId: soa.contact_id,
    deleted: row.deleted_at !== null,
    receiptNo: row.receipt_no,
    soaNo: soa.soa_no,
    originalNo: soa.original_no,
    billToName: soa.bill_to_name,
    billToDetails: soa.bill_to_details,
    payment: receiptToPayment(row),
  };
}

type StatementPart = Pick<
  Tables<"statements">,
  "soa_no" | "original_no" | "bill_to_name" | "bill_to_details" | "contact_id"
>;
