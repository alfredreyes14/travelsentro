export const VOUCHER_TYPES = ["digital", "physical"] as const;

export type VoucherType = (typeof VOUCHER_TYPES)[number];

export const VOUCHER_TYPE_LABELS: Record<VoucherType, string> = {
  digital: "E-voucher",
  physical: "Physical",
};

export const VOUCHER_STATUSES = [
  "available",
  "assigned",
  "redeemed",
  "expired",
  "void",
] as const;

export type VoucherStatus = (typeof VOUCHER_STATUSES)[number];

export const VOUCHER_STATUS_LABELS: Record<VoucherStatus, string> = {
  available: "Available",
  assigned: "Assigned",
  redeemed: "Redeemed",
  expired: "Expired",
  void: "Void",
};

export const VOUCHER_STATUS_BADGE_VARIANT: Record<
  VoucherStatus,
  "default" | "outline" | "secondary" | "destructive"
> = {
  available: "outline",
  assigned: "default",
  redeemed: "secondary",
  expired: "destructive",
  void: "destructive",
};

// Redeemed's green is a utility-class override on the `secondary` variant,
// not a new badge.tsx cva variant: one status doesn't justify growing the
// shared Badge component.
export const VOUCHER_STATUS_BADGE_CLASSNAME: Partial<
  Record<VoucherStatus, string>
> = {
  redeemed: "bg-green-600 text-white border-transparent hover:bg-green-600/90",
};

/** What makes a voucher count as issued (already with a customer). */
export type VoucherIssueReason = "assigned" | "redeemed" | "emailed" | "on_soa";

export const VOUCHER_ISSUE_REASON_LABELS: Record<VoucherIssueReason, string> = {
  assigned: "It is assigned to a customer.",
  redeemed: "It has been redeemed.",
  emailed: "It was emailed to a customer.",
  on_soa: "It is used as a discount on an SOA.",
};
