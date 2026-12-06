/** SOA status. Only confirmed SOAs count as sales. */
export const SOA_STATUSES = ["issued", "confirmed", "cancelled"] as const;
export type SoaStatus = (typeof SOA_STATUSES)[number];

export const SOA_STATUS_LABELS: Record<SoaStatus, string> = {
  issued: "Issued",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
};

export function toSoaStatus(value: string | null | undefined): SoaStatus {
  return value === "confirmed" || value === "cancelled" ? value : "issued";
}
