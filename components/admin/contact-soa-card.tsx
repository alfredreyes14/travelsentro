"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";

import { linkSoaToContact, unlinkSoaFromContact } from "@/actions/soa";
import { BalanceCell, NextDueCell } from "@/components/admin/soa/soa-table";
import { formatPeso } from "@/lib/soa/totals";
import { SOA_STATUS_LABELS, type SoaStatus } from "@/lib/soa/status";
import { STATUS_BADGE } from "@/components/admin/soa/soa-status-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCan } from "@/components/admin/permissions-provider";

const SOA_ERROR_MESSAGE =
  "Something went wrong updating that statement. Please try again.";

export type ContactSoa = {
  id: string;
  soaNo: string;
  isPrevious: boolean;
  status: SoaStatus;
  originalNo: string | null;
  issueDate: string;
  total: number;
  balance: number;
  nextDueDate: string | null;
};

export type UnlinkedSoa = {
  id: string;
  soaNo: string;
  originalNo: string | null;
  billToName: string;
  total: number;
};

/**
 * The SOAs billed to one contact (B2C or B2B), with their totals. Rendered
 * only for viewers with SOA View (the page decides), since
 * statements aren't readable without it.
 */
export function ContactSoaCard({
  contactId,
  statements,
  unlinkedStatements,
}: {
  contactId: string;
  statements: ContactSoa[];
  unlinkedStatements: UnlinkedSoa[];
}) {
  const canCreate = useCan("soa", "create");
  const canUpdate = useCan("soa", "update");
  const [isLinkOpen, setIsLinkOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [isPending, startTransition] = useTransition();

  const previousSoaHref = `/admin/soa/new?kind=previous&contactId=${contactId}`;
  const query = search.trim().toLowerCase();
  const matches = unlinkedStatements.filter((soa) =>
    [soa.soaNo, soa.originalNo, soa.billToName].some((value) =>
      value?.toLowerCase().includes(query)
    )
  );

  const billed = statements.reduce((sum, soa) => sum + soa.total, 0);
  const outstanding = statements.reduce((sum, soa) => sum + Math.max(soa.balance, 0), 0);

  function run(action: () => Promise<{ ok: true } | { ok: false; error: string }>, success: string) {
    startTransition(async () => {
      try {
        const result = await action();
        if (result.ok) {
          toast.success(success);
          setIsLinkOpen(false);
          setSearch("");
        } else {
          toast.error(result.error);
        }
      } catch {
        toast.error(SOA_ERROR_MESSAGE);
      }
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>Statements of Account</CardTitle>
        <div className="flex flex-wrap gap-2">
          {canUpdate ? (
            <Button variant="secondary" size="sm" onClick={() => setIsLinkOpen(true)}>
              Add older SOA
            </Button>
          ) : canCreate ? (
            // Can't link (no SOA Edit), so the only way in is recording one.
            <Button
              variant="secondary"
              size="sm"
              nativeButton={false}
              render={<Link href={previousSoaHref} />}
            >
              Add older SOA
            </Button>
          ) : null}
          {canCreate ? (
            <Button
              size="sm"
              nativeButton={false}
              render={<Link href={`/admin/soa/new?contactId=${contactId}`} />}
            >
              New SOA
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {statements.length === 0 ? (
          <p className="text-muted-foreground">No statements linked to this contact yet.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <span>
                Total billed <span className="font-semibold tabular-nums">{formatPeso(billed)}</span>
              </span>
              <span>
                Outstanding{" "}
                <span className="font-semibold tabular-nums">{formatPeso(outstanding)}</span>
              </span>
            </div>
            <ul className="flex flex-col divide-y divide-border">
              {statements.map((soa) => (
                <li key={soa.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                  <Link
                    href={`/admin/soa/${soa.id}`}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {soa.soaNo}
                  </Link>
                  <Badge variant={STATUS_BADGE[soa.status]}>{SOA_STATUS_LABELS[soa.status]}</Badge>
                  {soa.isPrevious ? (
                    <Badge variant="outline">
                      Previous{soa.originalNo ? ` · ${soa.originalNo}` : ""}
                    </Badge>
                  ) : null}
                  <span className="text-muted-foreground">
                    {format(parseISO(soa.issueDate), "MMM d, yyyy")}
                  </span>
                  <span className="ml-auto tabular-nums">{formatPeso(soa.total)}</span>
                  <span className="tabular-nums">
                    <BalanceCell balance={soa.balance} />
                  </span>
                  {soa.nextDueDate ? (
                    <span className="text-muted-foreground">
                      Next due <NextDueCell date={soa.nextDueDate} />
                    </span>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    nativeButton={false}
                    render={<a href={`/admin/soa/${soa.id}/pdf`} target="_blank" rel="noopener" />}
                  >
                    View
                  </Button>
                  {canUpdate ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isPending}
                      onClick={() =>
                        run(() => unlinkSoaFromContact(soa.id, contactId), `${soa.soaNo} unlinked.`)
                      }
                    >
                      Unlink
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>

      <Dialog open={isLinkOpen} onOpenChange={setIsLinkOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add an older SOA</DialogTitle>
            <DialogDescription>
              First check whether it&apos;s already in the system: these SOAs
              aren&apos;t linked to any customer yet.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by SOA number or name..."
          />
          {matches.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {unlinkedStatements.length === 0
                ? "Every SOA in the system is already linked to a customer."
                : "No SOAs match your search."}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border text-sm">
              {matches.map((soa) => (
                <li key={soa.id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {soa.soaNo}
                      {soa.originalNo ? ` · ${soa.originalNo}` : ""}
                    </p>
                    <p className="truncate text-muted-foreground">
                      {soa.billToName} · {formatPeso(soa.total)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={isPending}
                    onClick={() =>
                      run(() => linkSoaToContact(soa.id, contactId), `${soa.soaNo} linked.`)
                    }
                  >
                    Link
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {canCreate ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-sm">
              <span className="text-muted-foreground">Not in the list?</span>
              <Button
                variant="secondary"
                size="sm"
                nativeButton={false}
                render={<Link href={previousSoaHref} />}
              >
                Record a previous SOA
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
