"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { FileDownIcon, MailIcon, SearchIcon } from "lucide-react";
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  flexRender,
  type ColumnDef,
  type ColumnFiltersState,
} from "@tanstack/react-table";

import {
  VoucherForm,
  type VoucherPartnerOption,
  type VoucherContactOption,
  type VoucherRecord,
  type VoucherTemplateOption,
} from "./voucher-form";
import { VoucherBatchForm } from "./voucher-batch-form";
import { VoucherSendDialog, type VoucherEmailTarget } from "./voucher-send-dialog";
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
};

const STATUS_FILTER_ALL = "all";

const STATUS_FILTER_ITEMS = {
  [STATUS_FILTER_ALL]: "All statuses",
  ...VOUCHER_STATUS_LABELS,
};

function voucherColumns({
  canUpdate,
  onEmail,
}: {
  canUpdate: boolean;
  onEmail: (voucher: VoucherListItem) => void;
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
        if (!voucher.templateId) {
          return <span className="text-sm whitespace-nowrap text-muted-foreground">No design</span>;
        }
        return (
          // Clicks here open the PDF or email dialog, not the edit dialog.
          <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Open voucher ${voucher.voucherNo} PDF`}
              title="Open PDF"
              render={<a href={`/admin/vouchers/${voucher.id}/pdf`} target="_blank" rel="noreferrer" />}
            >
              <FileDownIcon />
            </Button>
            {canUpdate ? (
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
  const router = useRouter();
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<VoucherListItem | null>(
    null
  );
  const [isBatchOpen, setIsBatchOpen] = useState(false);
  const [emailing, setEmailing] = useState<VoucherEmailTarget | null>(null);

  const columns = voucherColumns({
    canUpdate,
    onEmail: (voucher) =>
      setEmailing({
        id: voucher.id,
        voucherNo: voucher.voucherNo,
        title: voucher.title,
        valueLabel: voucher.valueLabel,
        contactEmail: voucher.contactEmail,
      }),
  });

  const table = useReactTable({
    data: vouchers,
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
  const hasVouchers = vouchers.length > 0;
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

      {hasNoMatches ? (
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
              <DialogDescription>
                Part of a print run.{" "}
                <a
                  className="underline"
                  href={`/admin/vouchers/batches/${editingVoucher.batchId}/pdf`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open the whole print run as a PDF
                </a>
                .
              </DialogDescription>
            ) : null}
          </DialogHeader>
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

      <VoucherSendDialog voucher={emailing} onOpenChange={(open) => !open && setEmailing(null)} />
    </div>
  );
}
