/** What identifies an SOA's customer. */
export type SoaCustomer = { contactId: string | null; billToName: string };

/**
 * Whether two SOAs are for the same customer: the same CRM contact, or,
 * if either has no contact, the same Bill-to name (case and spaces
 * ignored). Two different contacts never match. An AR can only move
 * between SOAs for the same customer. Mirrors the database's
 * statements_same_customer().
 */
export function sameCustomer(a: SoaCustomer, b: SoaCustomer): boolean {
  if (a.contactId && b.contactId) return a.contactId === b.contactId;
  return a.billToName.trim().toLowerCase() === b.billToName.trim().toLowerCase();
}
