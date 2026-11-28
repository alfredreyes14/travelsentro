import type { Metadata } from "next";
import Link from "next/link";
import { format } from "date-fns";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/admin/page-header";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ACTIVITY_ACTIONS,
  ACTIVITY_LABELS,
  isActivityAction,
  type ActivityAction,
} from "@/lib/privacy/activity-actions";
import { cn } from "@/lib/utils";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Activity Log | TravelSentro Admin",
};

const PAGE_SIZE = 50;

type Details = Record<string, unknown>;

function num(details: Details, key: string): number {
  return Number(details[key] ?? 0);
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Plain-language extra detail for an entry; counts only, never customer data. */
function describe(action: ActivityAction, details: Details): string | null {
  switch (action) {
    case "bulk_email":
    case "bulk_sms": {
      const kind = details.follow_up ? "follow-up, " : "";
      return `${kind}${num(details, "sent")} sent, ${num(details, "failed")} failed`;
    }
    case "delete_lead":
    case "auto_cleanup": {
      const parts = [
        count(num(details, "inquiries"), "inquiry", "inquiries"),
        count(num(details, "messages"), "message", "messages"),
        count(num(details, "documents"), "document", "documents"),
      ];
      const quotes = num(details, "quotes_deleted");
      const statements = num(details, "statements_deleted");
      const keptQuotes = num(details, "quotes_kept");
      const keptStatements = num(details, "statements_kept");
      if (quotes) parts.push(count(quotes, "quote", "quotes"));
      if (statements) parts.push(count(statements, "statement", "statements"));
      const kept = [
        keptQuotes ? count(keptQuotes, "quote", "quotes") : null,
        keptStatements ? count(keptStatements, "statement", "statements") : null,
      ].filter(Boolean);
      return `Removed ${parts.join(", ")}${kept.length ? `; kept ${kept.join(", ")}` : ""}`;
    }
    default:
      return null;
  }
}

function href(action: ActivityAction | null, page: number) {
  const params = new URLSearchParams();
  if (action) params.set("action", action);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/admin/activity?${query}` : "/admin/activity";
}

/**
 * Who opened, downloaded, bulk-messaged or deleted which customers. Admins
 * only (the page and RLS). Entries can't be edited or removed by anyone.
 */
export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; page?: string }>;
}) {
  await requireAdminOrRedirect();

  const params = await searchParams;
  const action = isActivityAction(params.action) ? params.action : null;
  const page = Math.max(1, Math.floor(Number(params.page)) || 1);

  const supabase = await createClient();
  let query = supabase
    .from("activity_log")
    .select("id, created_at, actor_name, actor_id, action, contact_ids, details", { count: "exact" })
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (action) query = query.eq("action", action);

  const { data: rows, count, error } = await query;
  if (error) logError("Failed to load the activity log", error);

  // Current names for single-customer entries; a deleted customer has none.
  const ids = [
    ...new Set((rows ?? []).filter((r) => r.contact_ids.length === 1).map((r) => r.contact_ids[0])),
  ];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const { data: contacts, error: contactsError } = await supabase
      .from("contacts")
      .select("id, name")
      .in("id", ids);
    if (contactsError) logError("Failed to load customer names for the activity log", contactsError);
    for (const contact of contacts ?? []) names.set(contact.id, contact.name);
  }

  const total = count ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Activity Log"
        description="Who opened, downloaded, bulk-messaged or deleted customer records. Entries can't be edited or removed."
      />

      <nav aria-label="Filter by action" className="flex flex-wrap gap-2">
        {[null, ...ACTIVITY_ACTIONS].map((a) => (
          <Link
            key={a ?? "all"}
            href={href(a, 1)}
            aria-current={a === action ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1.5 text-sm",
              a === action
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-background hover:bg-muted"
            )}
          >
            {a ? ACTIVITY_LABELS[a] : "All"}
          </Link>
        ))}
      </nav>

      <Card className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>What</TableHead>
              <TableHead>Customer</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(rows ?? []).length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                  Nothing recorded yet.
                </TableCell>
              </TableRow>
            ) : null}
            {(rows ?? []).map((row) => {
              const rowAction = isActivityAction(row.action) ? row.action : null;
              const details = (row.details ?? {}) as Details;
              const single = row.contact_ids.length === 1 ? row.contact_ids[0] : null;
              const name = single ? names.get(single) : undefined;
              return (
                <TableRow key={row.id} data-testid="activity-row">
                  <TableCell className="whitespace-nowrap">
                    {format(new Date(row.created_at), "MMM d, yyyy h:mm a")}
                  </TableCell>
                  <TableCell>
                    {row.actor_name ?? (row.actor_id ? "A staff member" : "Automatic")}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span>{rowAction ? ACTIVITY_LABELS[rowAction] : row.action}</span>
                      {rowAction && describe(rowAction, details) ? (
                        <span className="text-sm text-muted-foreground">
                          {describe(rowAction, details)}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    {single ? (
                      name ? (
                        <Link href={`/admin/crm/${single}`} className="text-primary underline-offset-2 hover:underline">
                          {name}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">Deleted customer</span>
                      )
                    ) : row.contact_ids.length > 1 ? (
                      `${row.contact_ids.length} customers`
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      {lastPage > 1 ? (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            Page {page} of {lastPage} ({total} entries)
          </span>
          <div className="flex gap-3">
            {page > 1 ? <Link href={href(action, page - 1)}>Newer</Link> : null}
            {page < lastPage ? <Link href={href(action, page + 1)}>Older</Link> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
