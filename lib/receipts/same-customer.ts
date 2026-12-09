/** What identifies an SOA's customer: its CRM contact. */
export type SoaCustomer = { contactId: string | null };

/**
 * Whether two SOAs are for the same customer: both linked to the same CRM
 * contact. An AR can only move between SOAs for the same customer, so an
 * AR on an SOA without a contact can't move. Mirrors the database's
 * statements_same_customer().
 */
export function sameCustomer(a: SoaCustomer, b: SoaCustomer): boolean {
  return a.contactId !== null && a.contactId === b.contactId;
}
