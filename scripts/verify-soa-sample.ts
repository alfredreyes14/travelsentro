/** A filled-in SOA used by verify-soa.ts. */
import type { SoaFormValues, SoaPayment } from "../components/admin/soa/soa-form-schema";

export const SAMPLE: SoaFormValues = {
  billToName: "Maria Santos",
  billToDetails: "maria@example.com\n0917 123 4567",
  contactId: "c-1",
  quoteId: "",
  issueDate: "2026-11-06",
  dueDate: "2026-11-20",
  serviceType: "tour_package",
  lineItems: [
    { section: "inclusion", kind: "item", priced: true, description: "Coron 3D2N package – Adult", quantity: 2, unitPrice: 8999.5 },
    { section: "inclusion", kind: "item", priced: true, description: "Coron 3D2N package – Child", quantity: 1, unitPrice: 6500 },
    { section: "inclusion", kind: "item", priced: true, description: "Travel insurance", quantity: 3, unitPrice: 450 },
  ],
  discounts: [
    { source: "discount", label: "Early bird", type: "percent", value: 10 },
    {
      source: "voucher",
      label: "Partner hotel voucher",
      type: "amount",
      value: 1000,
      voucherId: "",
      voucherCode: "HTL-2026-001",
    },
  ],
  installments: [],
  taxes: [],
  fees: [],
  remarks: "BDO Savings 0012-3456-7890 (TravelSentro Travel and Tours)\nGCash 0917 000 0000\nPlease send proof of payment on Messenger.",
};

/** SAMPLE's Acknowledgement Receipts (payments live in the receipts table). */
export const SAMPLE_PAYMENTS: SoaPayment[] = [
  { receiptId: "r-1", receiptNo: "26-100001", date: "2026-11-01", amount: 10000, method: "gcash" },
];
