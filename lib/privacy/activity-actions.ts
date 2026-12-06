/**
 * Activity log action names and labels. Shared by server and client code;
 * the same list is the activity_log.action check constraint
 * (supabase/migrations/20261129120000_customer_privacy.sql).
 */

export const ACTIVITY_ACTIONS = [
  "view_lead",
  "download_document",
  "download_statement",
  "bulk_email",
  "bulk_sms",
  "delete_lead",
  "auto_cleanup",
  "request_documents",
  "customer_upload",
  "travel_documents_cleanup",
] as const;

export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

/** Actions staff sessions log themselves (the others are logged by the database). */
export type LoggedAction = Exclude<
  ActivityAction,
  "delete_lead" | "auto_cleanup" | "customer_upload" | "travel_documents_cleanup"
>;

export const ACTIVITY_LABELS: Record<ActivityAction, string> = {
  view_lead: "Opened a lead",
  download_document: "Opened a document",
  download_statement: "Opened a statement",
  bulk_email: "Bulk email",
  bulk_sms: "Bulk SMS",
  delete_lead: "Deleted a customer",
  auto_cleanup: "Automatic clean-up",
  request_documents: "Requested documents",
  customer_upload: "Customer uploaded a document",
  travel_documents_cleanup: "Travel documents deleted",
};

export function isActivityAction(value: unknown): value is ActivityAction {
  return typeof value === "string" && (ACTIVITY_ACTIONS as readonly string[]).includes(value);
}
