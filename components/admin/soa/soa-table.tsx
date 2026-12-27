"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format, parseISO } from "date-fns";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  EyeIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import { deleteSoa } from "@/actions/soa";
import { todayInManila, type SoaKind } from "./soa-form-schema";
import { CLIENT_TYPE_LABELS, toClientType } from "@/lib/crm/stage";
import { formatPeso } from "@/lib/soa/totals";
import { SOA_STATUSES, SOA_STATUS_LABELS, type SoaStatus } from "@/lib/soa/status";
import { STATUS_BADGE } from "./soa-status-card";
import { RestoreButton } from "./deleted-notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCan } from "@/components/admin/permissions-provider";
import { formatSoaNo } from "@/lib/soa/soa-number";

export type SoaListItem = {
  id: string;
  soaNo: string;
  kind: SoaKind;
  originalNo: string | null;
  billToName: string;
  contact: { id: string; name: string; clientType: string } | null;
  status: SoaStatus;
  issueDate: string;
  total: number;
  paid: number;
  balance: number;
  nextDueDate: string | null;
  /** Soft-deleted: shown only under the Deleted filter. */
  deletedAt: string | null;
  deletedByName: string | null;
  /** The original attached to a previous SOA; Word and Excel can't be viewed. */
  attachment: "viewable" | "download-only" | null;
};

type SoaFilter = SoaStatus | "all" | "deleted";

const PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 25;

export function BalanceCell({ balance }: { balance: number }) {
  if (balance === 0) return <span className="text-green-700 dark:text-green-400">Paid</span>;
  if (balance < 0) return <span>{formatPeso(-balance)} credit</span>;
  return <span>{formatPeso(balance)}</span>;
}

/** The next payment's due date, flagged when it has passed. */
export function NextDueCell({ date }: { date: string | null }) {
  if (!date) return <span className="text-muted-foreground">—</span>;
  const overdue = date < todayInManila();
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5 tabular-nums">
      <span className={overdue ? "text-destructive" : undefined}>
        {format(parseISO(date), "MMM d, yyyy")}
      </span>
      {overdue ? (
        <Badge variant="destructive" className="text-[11px]">
          Overdue
        </Badge>
      ) : null}
    </span>
  );
}

export function SoaTable({ statements }: { statements: SoaListItem[] }) {
  const canDelete = useCan("soa", "delete");
  const canUpdate = useCan("soa", "update");
  const router = useRouter();
  const [pendingDelete, setPendingDelete] = useState<SoaListItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<SoaFilter>("all");
  const live = statements.filter((s) => !s.deletedAt);
  const deleted = statements.filter((s) => s.deletedAt);
  const matches = (value: SoaFilter) =>
    value === "deleted"
      ? deleted
      : value === "all"
        ? live
        : live.filter((s) => s.status === value);
  const shown = matches(statusFilter);

  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const total = shown.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  // Clamp: a delete can empty the last page.
  const page = Math.min(pageIndex, pageCount - 1);
  const pageRows = shown.slice(page * pageSize, (page + 1) * pageSize);
  const firstRow = total === 0 ? 0 : page * pageSize + 1;
  const lastRow = Math.min(total, (page + 1) * pageSize);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      const result = await deleteSoa(pendingDelete.id);
      if (result.ok) toast.success(`${formatSoaNo(pendingDelete.soaNo)} deleted. It can be restored from Deleted.`);
      else toast.error(result.error);
    } catch {
      toast.error("Something went wrong deleting that statement. Please try again.");
    } finally {
      setIsDeleting(false);
      setPendingDelete(null);
    }
  }

  if (statements.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
        No statements yet. Create one with <span className="font-medium">New SOA</span>, or
        record an older one with <span className="font-medium">Add Previous SOA</span>.
      </p>
    );
  }

  const filters: SoaFilter[] = ["all", ...SOA_STATUSES, ...(deleted.length > 0 ? ["deleted" as const] : [])];

  return (
    <>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {filters.map((value) => {
          const count = matches(value).length;
          return (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={statusFilter === value ? "default" : "outline"}
              aria-pressed={statusFilter === value}
              onClick={() => {
                setStatusFilter(value);
                setPageIndex(0);
              }}
            >
              {value === "all" ? "All" : value === "deleted" ? "Deleted" : SOA_STATUS_LABELS[value]} ({count})
            </Button>
          );
        })}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>SOA no.</TableHead>
            <TableHead>Bill to</TableHead>
            <TableHead>CRM contact</TableHead>
            <TableHead>Date</TableHead>
            <TableHead className="text-right">Total amount</TableHead>
            <TableHead className="text-right">Paid</TableHead>
            <TableHead className="text-right">Balance</TableHead>
            <TableHead className="text-right">Next due</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pageRows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                No statements match this filter.
              </TableCell>
            </TableRow>
          ) : null}
          {pageRows.map((soa) => (
            <TableRow
              key={soa.id}
              className="cursor-pointer"
              onClick={(event) => {
                // Links, buttons and text selection keep their own behaviour.
                const target = event.target as HTMLElement;
                if (target.closest("a, button, [role='button']")) return;
                if (window.getSelection()?.toString()) return;
                const href = `/admin/soa/${soa.id}`;
                if (event.metaKey || event.ctrlKey) window.open(href, "_blank", "noopener");
                else router.push(href);
              }}
            >
              <TableCell>
                <div className="flex flex-col gap-1">
                  <span className="font-mono whitespace-nowrap">{formatSoaNo(soa.soaNo)}</span>
                  <span className="flex flex-wrap items-center gap-1">
                    <Badge variant={STATUS_BADGE[soa.status]}>{SOA_STATUS_LABELS[soa.status]}</Badge>
                    {soa.kind === "previous" ? <Badge variant="outline">Previous</Badge> : null}
                  </span>
                  {soa.kind === "previous" && soa.originalNo ? (
                    <span className="text-xs text-muted-foreground">{soa.originalNo}</span>
                  ) : null}
                  {soa.deletedAt ? (
                    <span className="text-xs text-destructive">
                      Deleted {format(parseISO(soa.deletedAt), "MMM d, yyyy")}
                      {soa.deletedByName ? ` by ${soa.deletedByName}` : ""}
                    </span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell>
                <Link href={`/admin/soa/${soa.id}`} className="font-medium hover:underline">
                  {soa.billToName}
                </Link>
              </TableCell>
              <TableCell>
                {soa.contact ? (
                  <Link
                    href={`/admin/crm/${soa.contact.id}`}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {soa.contact.name}
                    <span className="ml-1 text-xs whitespace-nowrap text-muted-foreground">
                      {CLIENT_TYPE_LABELS[toClientType(soa.contact.clientType)]}
                    </span>
                  </Link>
                ) : (
                  <span className="text-muted-foreground">Not linked</span>
                )}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {format(parseISO(soa.issueDate), "MMM d, yyyy")}
              </TableCell>
              <TableCell className="text-right whitespace-nowrap tabular-nums">
                {formatPeso(soa.total)}
              </TableCell>
              <TableCell className="text-right whitespace-nowrap tabular-nums">
                {formatPeso(soa.paid)}
              </TableCell>
              <TableCell className="text-right whitespace-nowrap tabular-nums">
                <BalanceCell balance={soa.balance} />
              </TableCell>
              <TableCell className="text-right whitespace-nowrap">
                <NextDueCell date={soa.nextDueDate} />
              </TableCell>
              <TableCell>
                <div className="flex justify-end gap-1">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          nativeButton={false}
                          render={<Link href={`/admin/soa/${soa.id}`} />}
                        />
                      }
                    >
                      <PencilIcon />
                      <span className="sr-only">
                        {canUpdate && !soa.deletedAt ? "Edit" : "Open"}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {canUpdate && !soa.deletedAt ? "Edit" : "Open (read-only)"}
                    </TooltipContent>
                  </Tooltip>
                  {soa.attachment !== "download-only" ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            nativeButton={false}
                            render={
                              <a href={`/admin/soa/${soa.id}/pdf`} target="_blank" rel="noopener" />
                            }
                          />
                        }
                      >
                        <EyeIcon />
                        <span className="sr-only">View</span>
                      </TooltipTrigger>
                      <TooltipContent>{soa.attachment ? "View attached document" : "View PDF"}</TooltipContent>
                    </Tooltip>
                  ) : null}
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          nativeButton={false}
                          render={<a href={`/admin/soa/${soa.id}/pdf?download=1`} download />}
                        />
                      }
                    >
                      <DownloadIcon />
                      <span className="sr-only">Download</span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {soa.attachment ? "Download attached document" : "Download PDF"}
                    </TooltipContent>
                  </Tooltip>
                  {soa.deletedAt ? (
                    <RestoreButton kind="soa" id={soa.id} label={formatSoaNo(soa.soaNo)} iconOnly />
                  ) : canDelete ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setPendingDelete(soa)}
                          />
                        }
                      >
                        <Trash2Icon />
                        <span className="sr-only">Delete</span>
                      </TooltipTrigger>
                      <TooltipContent>Delete</TooltipContent>
                    </Tooltip>
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Showing {firstRow}–{lastRow} of {total} statement{total === 1 ? "" : "s"}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Rows per page</span>
          <Select
            items={Object.fromEntries(PAGE_SIZES.map((size) => [String(size), String(size)]))}
            value={String(pageSize)}
            onValueChange={(value) => {
              setPageSize(Number(value));
              setPageIndex(0);
            }}
          >
            <SelectTrigger size="sm" className="w-18" aria-label="Rows per page">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-sm text-muted-foreground">
            Page {page + 1} of {pageCount}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => setPageIndex(page - 1)}
            disabled={page === 0}
          >
            <ChevronLeftIcon />
            <span className="sr-only">Previous page</span>
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => setPageIndex(page + 1)}
            disabled={page >= pageCount - 1}
          >
            <ChevronRightIcon />
            <span className="sr-only">Next page</span>
          </Button>
        </div>
      </div>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && !isDeleting && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {pendingDelete ? formatSoaNo(pendingDelete.soaNo) : ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              The statement for {pendingDelete?.billToName} is moved to Deleted: it is hidden
              from the lists and the sales dashboard but kept on record, with its number, file
              and email history, and can be restored. A statement with receipts can&apos;t be
              deleted: cancel it instead.
              {pendingDelete?.status === "confirmed"
                ? " This is a confirmed sale: deleting it takes it off the sales dashboard. If the booking fell through, use Cancel on the statement instead."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={isDeleting} onClick={confirmDelete}>
              {isDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
