"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArchiveRestoreIcon } from "lucide-react";
import { toast } from "sonner";

import { restoreReceipt } from "@/actions/receipts";
import { restoreSoa } from "@/actions/soa";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCan } from "@/components/admin/permissions-provider";

/**
 * Restores a soft-deleted SOA or receipt. Needs the SOA Delete permission
 * (the same one that deletes).
 */
export function RestoreButton({
  kind,
  id,
  label,
  size = "sm",
  iconOnly = false,
}: {
  kind: "soa" | "receipt";
  id: string;
  /** e.g. "SOA-000012" or "Receipt 2026-000003", for the toast. */
  label: string;
  size?: "sm" | "lg";
  /** Icon button with a tooltip, for table rows. */
  iconOnly?: boolean;
}) {
  const canRestore = useCan("soa", "delete");
  const router = useRouter();
  const [isRestoring, setIsRestoring] = useState(false);

  if (!canRestore) return null;

  async function restore() {
    setIsRestoring(true);
    try {
      const result = kind === "soa" ? await restoreSoa(id) : await restoreReceipt(id);
      if (result.ok) {
        toast.success(`${label} restored.`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong restoring it. Please try again.");
    } finally {
      setIsRestoring(false);
    }
  }

  if (iconOnly) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={isRestoring}
              onClick={restore}
            />
          }
        >
          <ArchiveRestoreIcon />
          <span className="sr-only">Restore</span>
        </TooltipTrigger>
        <TooltipContent>{isRestoring ? "Restoring..." : "Restore"}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Button type="button" variant="outline" size={size} disabled={isRestoring} onClick={restore}>
      <ArchiveRestoreIcon className="size-4" />
      {isRestoring ? "Restoring..." : "Restore"}
    </Button>
  );
}

/** The banner on a deleted SOA's or receipt's page: read-only until restored. */
export function DeletedNotice({
  kind,
  id,
  label,
  deletedLabel,
  note,
}: {
  kind: "soa" | "receipt";
  id: string;
  label: string;
  /** "Deleted Nov 30, 2026 by Ana". */
  deletedLabel: string;
  note?: string;
}) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex flex-col gap-1">
        <p className="font-semibold">{deletedLabel}</p>
        <p className="text-muted-foreground">
          It is kept on record and can be restored, but can&apos;t be changed while deleted.
          {note ? ` ${note}` : ""}
        </p>
      </div>
      <RestoreButton kind={kind} id={id} label={label} size="lg" />
    </div>
  );
}
