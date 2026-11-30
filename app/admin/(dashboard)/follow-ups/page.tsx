import type { Metadata } from "next";
import Link from "next/link";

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
  FOLLOW_UP_SEQUENCE_LABELS,
  FOLLOW_UP_STEP_COUNT,
  toFollowUpSequence,
} from "@/lib/follow-ups/templates";
import { cn } from "@/lib/utils";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Follow-up Log | TravelSentro Admin",
};

const PAGE_SIZE = 50;
const RUN_LIMIT = 60;

// The cron route gets at most 180 s. A run still 'running' well past that
// was killed before it could record its result.
const STALE_RUN_MS = 10 * 60 * 1000;

const VIEWS = ["sent", "runs"] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABELS: Record<View, string> = { sent: "Every follow-up", runs: "Daily automatic runs" };

const STATUSES = ["sent", "failed"] as const;
type Status = (typeof STATUSES)[number];
const STATUS_LABELS: Record<Status, string> = { sent: "Sent", failed: "Failed" };

const CHANNELS = ["email", "sms", "messenger"] as const;
type Channel = (typeof CHANNELS)[number];
const CHANNEL_LABELS: Record<Channel, string> = { email: "Email", sms: "SMS", messenger: "Messenger" };

const SENDERS = ["automated", "staff"] as const;
type Sender = (typeof SENDERS)[number];
const SENDER_LABELS: Record<Sender, string> = { automated: "Automated", staff: "Staff" };

type Filters = { view: View; status: Status | null; channel: Channel | null; sender: Sender | null; page: number };

function pick<T extends string>(values: readonly T[], value: string | undefined): T | null {
  return values.includes(value as T) ? (value as T) : null;
}

const dateTimeFormat = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  dateStyle: "medium",
  timeStyle: "short",
});

function href(filters: Filters, change: Partial<Filters>) {
  const next = { ...filters, page: 1, ...change };
  const params = new URLSearchParams();
  if (next.view !== "sent") params.set("view", next.view);
  if (next.status) params.set("status", next.status);
  if (next.channel) params.set("channel", next.channel);
  if (next.sender) params.set("sender", next.sender);
  if (next.page > 1) params.set("page", String(next.page));
  const query = params.toString();
  return query ? `/admin/follow-ups?${query}` : "/admin/follow-ups";
}

function Pill({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-full border px-3 py-1.5 text-sm",
        active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
      )}
    >
      {children}
    </Link>
  );
}

function FilterRow<T extends string>({
  label,
  values,
  labels,
  current,
  hrefFor,
}: {
  label: string;
  values: readonly T[];
  labels: Record<T, string>;
  current: T | null;
  hrefFor: (value: T | null) => string;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="w-16 text-sm text-muted-foreground">{label}</span>
      <Pill href={hrefFor(null)} active={current === null}>
        All
      </Pill>
      {values.map((value) => (
        <Pill key={value} href={hrefFor(value)} active={current === value}>
          {labels[value]}
        </Pill>
      ))}
    </nav>
  );
}

const BADGE: Record<string, { label: string; className: string }> = {
  sent: { label: "SENT", className: "border-green-200 bg-green-100 text-green-800" },
  success: { label: "SUCCESS", className: "border-green-200 bg-green-100 text-green-800" },
  partial: { label: "PARTIAL", className: "border-orange-200 bg-orange-100 text-orange-800" },
  failed: { label: "FAILED", className: "border-red-200 bg-red-100 text-red-800" },
  timed_out: { label: "DIDN'T FINISH", className: "border-red-200 bg-red-100 text-red-800" },
  skipped: { label: "SKIPPED", className: "border-slate-200 bg-slate-100 text-slate-700" },
  running: { label: "RUNNING", className: "border-blue-200 bg-blue-100 text-blue-800" },
};

function StatusBadge({ status }: { status: string }) {
  const badge = BADGE[status] ?? { label: status.toUpperCase(), className: "" };
  return (
    <span className={cn("inline-flex rounded-md border px-2 py-0.5 text-xs font-semibold", badge.className)}>
      {badge.label}
    </span>
  );
}

const SKIPPED_REASONS: Record<string, string> = {
  disabled: "Turned off (FOLLOW_UPS_ENABLED=false).",
  quota: "Today's email limit was already used up.",
};

/**
 * Every follow-up email/SMS/Messenger message, staff or automated, with its
 * result, and every daily automatic run. Admins only (the page and RLS).
 */
export default async function FollowUpLogPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; status?: string; channel?: string; sender?: string; page?: string }>;
}) {
  await requireAdminOrRedirect();

  const params = await searchParams;
  const filters: Filters = {
    view: pick(VIEWS, params.view) ?? "sent",
    status: pick(STATUSES, params.status),
    channel: pick(CHANNELS, params.channel),
    sender: pick(SENDERS, params.sender),
    page: Math.max(1, Math.floor(Number(params.page)) || 1),
  };

  const supabase = await createClient();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Follow-up Log"
        description="Every follow-up sent to a lead, and every daily automatic run, so you can check follow-ups are going out."
      />

      <nav aria-label="View" className="flex flex-wrap gap-2">
        {VIEWS.map((view) => (
          <Pill key={view} href={href(filters, { view, status: null, channel: null, sender: null })} active={filters.view === view}>
            {VIEW_LABELS[view]}
          </Pill>
        ))}
      </nav>

      {filters.view === "runs" ? (
        <RunsView supabase={supabase} />
      ) : (
        <SentView supabase={supabase} filters={filters} />
      )}
    </div>
  );
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function SentView({ supabase, filters }: { supabase: Supabase; filters: Filters }) {
  let query = supabase
    .from("messages")
    .select(
      "id, created_at, contact_id, channel, subject, status, failure_reason, sent_by, sent_by_name, follow_up_sequence, follow_up_step, click_count, contacts(name)",
      { count: "exact" }
    )
    .eq("kind", "follow_up")
    .order("created_at", { ascending: false })
    .range((filters.page - 1) * PAGE_SIZE, filters.page * PAGE_SIZE - 1);
  if (filters.status) query = query.eq("status", filters.status);
  if (filters.channel) query = query.eq("channel", filters.channel);
  if (filters.sender === "automated") query = query.is("sent_by", null);
  if (filters.sender === "staff") query = query.not("sent_by", "is", null);

  const { data, count, error } = await query;
  if (error) logError("Failed to load the follow-up log", error);

  const rows = (data ?? []) as unknown as {
    id: string;
    created_at: string;
    contact_id: string;
    channel: string;
    subject: string | null;
    status: string;
    failure_reason: string | null;
    sent_by: string | null;
    sent_by_name: string | null;
    follow_up_sequence: string | null;
    follow_up_step: number | null;
    click_count: number;
    contacts: { name: string } | null;
  }[];

  const total = count ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <div className="flex flex-col gap-2">
        <FilterRow
          label="Result"
          values={STATUSES}
          labels={STATUS_LABELS}
          current={filters.status}
          hrefFor={(status) => href(filters, { status })}
        />
        <FilterRow
          label="Channel"
          values={CHANNELS}
          labels={CHANNEL_LABELS}
          current={filters.channel}
          hrefFor={(channel) => href(filters, { channel })}
        />
        <FilterRow
          label="Sent by"
          values={SENDERS}
          labels={SENDER_LABELS}
          current={filters.sender}
          hrefFor={(sender) => href(filters, { sender })}
        />
      </div>

      <p className="text-sm text-muted-foreground">
        SENT means the email or SMS provider accepted the message. It doesn&apos;t confirm it reached the inbox.
      </p>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t load the follow-up log. Please refresh the page.
        </p>
      ) : null}

      <Card className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Lead</TableHead>
              <TableHead>Follow-up</TableHead>
              <TableHead>Sent by</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="text-right">Clicks</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  No follow-ups match.
                </TableCell>
              </TableRow>
            ) : null}
            {rows.map((row) => {
              const sequence = toFollowUpSequence(row.follow_up_sequence);
              const step = row.follow_up_step ?? 0;
              return (
                <TableRow key={row.id} data-testid="follow-up-log-row">
                  <TableCell className="whitespace-nowrap">
                    {dateTimeFormat.format(new Date(row.created_at))}
                  </TableCell>
                  <TableCell>
                    {row.contacts?.name ? (
                      <Link
                        href={`/admin/crm/${row.contact_id}`}
                        className="text-primary underline-offset-2 hover:underline"
                      >
                        {row.contacts.name}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">Deleted customer</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span>
                        {CHANNEL_LABELS[row.channel as Channel] ?? row.channel} ·{" "}
                        {FOLLOW_UP_SEQUENCE_LABELS[sequence]} ·{" "}
                        {step <= FOLLOW_UP_STEP_COUNT ? `${step} of ${FOLLOW_UP_STEP_COUNT}` : `#${step}`}
                      </span>
                      {row.subject ? (
                        <span className="max-w-xs truncate text-sm text-muted-foreground">{row.subject}</span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    {row.sent_by ? row.sent_by_name ?? "A staff member" : "Automated"}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge status={row.status} />
                      {row.status === "failed" ? (
                        <span className="max-w-xs text-sm text-muted-foreground">
                          {row.failure_reason ?? "No reason recorded."}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">{row.click_count}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      {lastPage > 1 ? (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            Page {filters.page} of {lastPage} ({total} follow-ups)
          </span>
          <div className="flex gap-3">
            {filters.page > 1 ? <Link href={href(filters, { page: filters.page - 1 })}>Newer</Link> : null}
            {filters.page < lastPage ? <Link href={href(filters, { page: filters.page + 1 })}>Older</Link> : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

async function RunsView({ supabase }: { supabase: Supabase }) {
  const { data, error } = await supabase
    .from("follow_up_runs")
    .select("id, status, started_at, finished_at, due, sent, failed, daily_limit, skipped_reason, error")
    .order("started_at", { ascending: false })
    .limit(RUN_LIMIT);
  if (error) logError("Failed to load the follow-up run log", error);

  const now = new Date().getTime();
  const runs = (data ?? []).map((run) => ({
    ...run,
    status:
      run.status === "running" && now - new Date(run.started_at).getTime() > STALE_RUN_MS
        ? "timed_out"
        : (run.status as string),
  }));

  return (
    <>
      <p className="text-sm text-muted-foreground">
        The automatic run happens once a day at about 9:07 AM (Manila time), on the live site only. A
        missing day means it didn&apos;t run.
      </p>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t load the run log. Please refresh the page.
        </p>
      ) : null}

      <Card className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="text-right">Due</TableHead>
              <TableHead className="text-right">Sent</TableHead>
              <TableHead className="text-right">Failed</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  No runs recorded yet.
                </TableCell>
              </TableRow>
            ) : null}
            {runs.map((run) => {
              const finished = !["running", "timed_out"].includes(run.status);
              const details =
                run.status === "skipped"
                  ? SKIPPED_REASONS[run.skipped_reason ?? ""] ?? "Skipped."
                  : run.status === "timed_out"
                    ? "Stopped before finishing (time limit or crash). Check the Every follow-up tab for what went out."
                    : run.error
                      ? run.error
                      : finished && run.due === 0
                        ? "No follow-ups were due."
                        : run.daily_limit
                          ? `Daily limit: ${run.daily_limit}`
                          : null;
              return (
                <TableRow key={run.id} data-testid="follow-up-run-row">
                  <TableCell className="whitespace-nowrap">
                    {dateTimeFormat.format(new Date(run.started_at))}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={run.status} />
                  </TableCell>
                  <TableCell className="text-right">{finished ? run.due : "—"}</TableCell>
                  <TableCell className="text-right">{finished ? run.sent : "—"}</TableCell>
                  <TableCell className="text-right">{finished ? run.failed : "—"}</TableCell>
                  <TableCell className="max-w-sm text-sm text-muted-foreground">{details ?? "—"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      <p className="text-sm text-muted-foreground">
        Failed sends: open the Every follow-up tab and filter by Failed to see each reason.
      </p>
    </>
  );
}
