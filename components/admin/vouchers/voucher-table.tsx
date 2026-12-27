"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { toast } from "sonner";
import { ArchiveIcon, ArchiveRestoreIcon, FileDownIcon, MailIcon, SearchIcon, TrashIcon } from "lucide-react";
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  flexRender,
  type ColumnDef,
  type ColumnFiltersState,
} from "@tanstack/react-table";

import { setVoucherArchived } from "@/actions/vouchers";
import {
  VoucherForm,
  type VoucherPartnerOption,
  type VoucherContactOption,
  type VoucherRecord,
  type VoucherTemplateOption,
} from "./voucher-form";
import { PrintRunPdf } from "./print-run-pdf";
import { VoucherBatchForm } from "./voucher-batch-form";
import { VoucherSendDialog, type VoucherEmailTarget } from "./voucher-send-dialog";
import { VoucherDeleteDialog, type VoucherDeleteTarget } from "./voucher-delete-dialog";
import { DataTableToolbar } from "@/components/admin/data-table-toolbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  VOUCHER_STATUSES,
  VOUCHER_STATUS_BADGE_CLASSNAME,
  VOUCHER_STATUS_BADGE_VARIANT,
  VOUCHER_STATUS_LABELS,
  VOUCHER_TYPE_LABELS,
  type VoucherStatus,
} from "@/lib/vouchers/status";
import { useCan } from "@/components/admin/permissions-provider";

export type VoucherListItem = VoucherRecord & {
  partnerName: string | null;
  contactLabel: string | null;
  contactEmail: string | null;
  createdAt: string;
  isArchived: boolean;
};

const STATUS_FILTER_ALL = "all";

const STATUS_FILTER_ITEMS = {
  [STATUS_FILTER_ALL]: "All statuses",
  ...VOUCHER_STATUS_LABELS,
};

const VIEW_ITEMS = { active: "Active", archived: "Archived" };
type VoucherView = keyof typeof VIEW_ITEMS;

function voucherColumns({
  canUpdate,
  canDelete,
  busyId,
  onEmail,
  onToggleArchived,
  onDelete,
}: {
  canUpdate: boolean;
  canDelete: boolean;
  /** The voucher being archived or restored. */
  busyId: string | null;
  onEmail: (voucher: VoucherListItem) => void;
  onToggleArchived: (voucher: VoucherListItem) => void;
  onDelete: (voucher: VoucherListItem) => void;
}): ColumnDef<VoucherListItem>[] {
  return [
    {
      accessorKey: "voucherNo",
      header: "Voucher no.",
      cell: ({ row }) => <span className="font-medium whitespace-nowrap">{row.original.voucherNo}</span>,
    },
    {
      accessorKey: "title",
      header: "Title",
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.title}</p>
          <p className="text-sm text-muted-foreground">
            {row.original.valueLabel}
          </p>
        </div>
      ),
    },
    {
      accessorKey: "type",
      header: "Type",
      cell: ({ row }) => (
        <Badge variant="outline">{VOUCHER_TYPE_LABELS[row.original.type]}</Badge>
      ),
    },
    {
      id: "partner",
      header: "Partner",
      cell: ({ row }) => row.original.partnerName ?? "In-house",
    },
    {
      accessorKey: "code",
      header: "Partner code",
      cell: ({ row }) => row.original.code ?? "—",
    },
    {
      id: "contact",
      header: "Assigned to",
      cell: ({ row }) => row.original.contactLabel ?? "Unassigned",
    },
    {
      accessorKey: "status",
      header: "Status",
      filterFn: (row, columnId, filterValue) => {
        if (!filterValue || filterValue === STATUS_FILTER_ALL) return true;
        return row.getValue(columnId) === filterValue;
      },
      cell: ({ row }) => {
        const status = row.original.status;
        return (
          <Badge
            variant={VOUCHER_STATUS_BADGE_VARIANT[status]}
            className={VOUCHER_STATUS_BADGE_CLASSNAME[status]}
          >
            {VOUCHER_STATUS_LABELS[status]}
          </Badge>
        );
      },
    },
    {
      accessorKey: "expiresAt",
      header: "Expires",
      cell: ({ row }) =>
        row.original.expiresAt
          ? format(new Date(row.original.expiresAt), "MMM d, yyyy")
          : "—",
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const voucher = row.original;
        return (
          // Clicks here are for the buttons, not the edit dialog.
          <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            {voucher.templateId ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Open voucher ${voucher.voucherNo} PDF`}
                title="Open PDF"
                render={<a href={`/admin/vouchers/${voucher.id}/pdf`} target="_blank" rel="noreferrer" />}
              >
                <FileDownIcon />
              </Button>
            ) : (
              <span className="text-sm whitespace-nowrap text-muted-foreground">No design</span>
            )}
            {canUpdate && voucher.templateId && !voucher.isArchived ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Email voucher ${voucher.voucherNo}`}
                title="Email"
                onClick={() => onEmail(voucher)}
              >
                <MailIcon />
              </Button>
            ) : null}
            {canUpdate ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${voucher.isArchived ? "Restore" : "Archive"} voucher ${voucher.voucherNo}`}
                title={voucher.isArchived ? "Restore" : "Archive"}
                disabled={busyId === voucher.id}
                onClick={() => onToggleArchived(voucher)}
              >
                {voucher.isArchived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
              </Button>
            ) : null}
            {canDelete ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete voucher ${voucher.voucherNo}`}
                title="Delete"
                onClick={() => onDelete(voucher)}
              >
                <TrashIcon />
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];
}

export function VoucherTable({
  vouchers,
  partners,
  contacts,
  templates,
}: {
  vouchers: VoucherListItem[];
  partners: VoucherPartnerOption[];
  contacts: VoucherContactOption[];
  templates: VoucherTemplateOption[];
}) {
  const canCreate = useCan("vouchers", "create");
  const canUpdate = useCan("vouchers", "update");
  const canDelete = useCan("vouchers", "delete");
  const router = useRouter();
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<VoucherListItem | null>(
    null
  );
  const editingDesign = templates.find((t) => t.id === editingVoucher?.templateId);
  const [isBatchOpen, setIsBatchOpen] = useState(false);
  const [emailing, setEmailing] = useState<VoucherEmailTarget | null>(null);

  const [view, setView] = useState<VoucherView>("active");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<VoucherDeleteTarget | null>(null);

  async function toggleArchived(voucher: VoucherListItem) {
    setBusyId(voucher.id);
    try {
      const result = await setVoucherArchived(voucher.id, !voucher.isArchived);
      if (result.ok) {
        toast.success(`Voucher ${voucher.voucherNo} ${voucher.isArchived ? "restored" : "archived"}.`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  const columns = voucherColumns({
    canUpdate,
    canDelete,
    busyId,
    onToggleArchived: toggleArchived,
    onDelete: ({ id, voucherNo, title }) => setDeleting({ id, voucherNo, title }),
    onEmail: (voucher) =>
      setEmailing({
        id: voucher.id,
        voucherNo: voucher.voucherNo,
        title: voucher.title,
        valueLabel: voucher.valueLabel,
        contactEmail: voucher.contactEmail,
      }),
  });

  const shownVouchers = useMemo(
    () => vouchers.filter((v) => v.isArchived === (view === "archived")),
    [vouchers, view]
  );

  const table = useReactTable({
    data: shownVouchers,
    columns,
    state: { globalFilter, columnFilters },
    onGlobalFilterChange: setGlobalFilter,
    onColumnFiltersChange: setColumnFilters,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    globalFilterFn: (row, _columnId, filterValue) => {
      const q = String(filterValue).toLowerCase();
      return (
        row.original.voucherNo.toLowerCase().includes(q) ||
        row.original.title.toLowerCase().includes(q) ||
        (row.original.code?.toLowerCase().includes(q) ?? false) ||
        (row.original.partnerName?.toLowerCase().includes(q) ?? false) ||
        (row.original.contactLabel?.toLowerCase().includes(q) ?? false)
      );
    },
  });

  const rows = table.getRowModel().rows;
  const hasVouchers = shownVouchers.length > 0;
  const hasNoMatches = hasVouchers && rows.length === 0;

  const statusFilterValue =
    (table.getColumn("status")?.getFilterValue() as VoucherStatus | undefined) ??
    STATUS_FILTER_ALL;

  function handleMutationSuccess() {
    setIsCreateOpen(false);
    setEditingVoucher(null);
    router.refresh();
  }

  function handleClearFilters() {
    setGlobalFilter("");
    setColumnFilters([]);
  }

  return (
    <div className="flex flex-col gap-4">
      <DataTableToolbar>
        <div className="relative flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            placeholder="Search by voucher no., title, code, partner, or contact..."
            className="pl-8"
          />
        </div>
        <Select
          items={STATUS_FILTER_ITEMS}
          value={statusFilterValue}
          onValueChange={(value) =>
            table
              .getColumn("status")
              ?.setFilterValue(value === STATUS_FILTER_ALL ? undefined : value)
          }
        >
          <SelectTrigger className="w-full sm:w-48">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={STATUS_FILTER_ALL}>All statuses</SelectItem>
            {VOUCHER_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {VOUCHER_STATUS_LABELS[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select items={VIEW_ITEMS} value={view} onValueChange={(value) => setView(value as VoucherView)}>
          <SelectTrigger className="w-full sm:w-32" aria-label="Active or archived">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(VIEW_ITEMS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canCreate ? (
          <Dialog
            open={isBatchOpen}
            onOpenChange={(open) => {
              setIsBatchOpen(open);
              if (!open) router.refresh();
            }}
          >
            <DialogTrigger render={<Button variant="outline" />}>Generate Vouchers</DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>Generate Vouchers</DialogTitle>
                <DialogDescription>
                  A print run of new vouchers on one design, as one PDF.
                </DialogDescription>
              </DialogHeader>
              {isBatchOpen ? (
                <VoucherBatchForm
                  partners={partners}
                  templates={templates}
                  onDone={() => {
                    setIsBatchOpen(false);
                    router.refresh();
                  }}
                />
              ) : null}
            </DialogContent>
          </Dialog>
        ) : null}
        {canCreate ? (
          <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
            <DialogTrigger render={<Button />}>Add Voucher</DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>Add Voucher</DialogTitle>
              </DialogHeader>
              <VoucherForm
                mode="create"
                partners={partners}
                contacts={contacts}
                templates={templates}
                onSuccess={handleMutationSuccess}
              />
            </DialogContent>
          </Dialog>
        ) : null}
      </DataTableToolbar>

      {view === "archived" && !hasVouchers ? (
        <p className="rounded-xl bg-card p-8 text-muted-foreground ring-1 ring-foreground/10">
          No archived vouchers.
        </p>
      ) : hasNoMatches ? (
        <div className="flex flex-col items-start gap-3 rounded-xl bg-card p-8 ring-1 ring-foreground/10">
          <h2 className="font-heading text-[20px] leading-[1.2] font-semibold">
            No vouchers match your search
          </h2>
          <p className="text-base leading-[1.5] text-muted-foreground">
            Try a different title, code, partner, contact, or status.
          </p>
          <Button variant="secondary" onClick={handleClearFilters}>
            Clear filters
          </Button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <TableHead key={header.id}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext()
                          )}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow
                  key={row.id}
                  className={canUpdate ? "cursor-pointer hover:bg-muted/50" : undefined}
                  onClick={canUpdate ? () => setEditingVoucher(row.original) : undefined}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog
        open={editingVoucher !== null}
        onOpenChange={(open) => !open && setEditingVoucher(null)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Voucher {editingVoucher?.voucherNo}</DialogTitle>
            {editingVoucher?.batchId ? (
              <DialogDescription>Part of a print run.</DialogDescription>
            ) : null}
          </DialogHeader>
          {editingVoucher?.batchId && editingDesign ? (
            <details className="rounded-lg border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium">Print the whole print run</summary>
              <div className="pt-3">
                <PrintRunPdf key={editingVoucher.id} batchId={editingVoucher.batchId} design={editingDesign} />
              </div>
            </details>
          ) : null}
          {editingVoucher && (
            <VoucherForm
              mode="edit"
              voucher={editingVoucher}
              partners={partners}
              contacts={contacts}
              templates={templates}
              onSuccess={handleMutationSuccess}
            />
          )}
        </DialogContent>
      </Dialog>

      <VoucherDeleteDialog voucher={deleting} onClose={() => setDeleting(null)} />

      <VoucherSendDialog voucher={emailing} onOpenChange={(open) => !open && setEmailing(null)} />
    </div>
  );
}
