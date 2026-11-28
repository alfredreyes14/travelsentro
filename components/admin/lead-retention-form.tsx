"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updateLeadRetention } from "@/actions/privacy";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const OFF = "off";

/**
 * Settings -> Data Clean-up. `candidates` is how many Lost leads each
 * choice would remove at the next nightly run, so the effect is visible
 * before saving.
 */
export function LeadRetentionForm({
  current,
  choices,
  candidates,
}: {
  current: number | null;
  choices: readonly number[];
  candidates: Record<number, number>;
}) {
  const router = useRouter();
  const [value, setValue] = useState<string>(current === null ? OFF : String(current));
  const [isPending, startTransition] = useTransition();

  const items: Record<string, string> = {
    [OFF]: "Off (keep every lead)",
    ...Object.fromEntries(choices.map((m) => [String(m), `${m} months`])),
  };
  const months = value === OFF ? null : Number(value);
  const changed = months !== current;
  const affected = months === null ? 0 : (candidates[months] ?? 0);

  function save() {
    startTransition(async () => {
      try {
        const result = await updateLeadRetention(months);
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(months === null ? "Automatic clean-up turned off." : "Clean-up period saved.");
        router.refresh();
      } catch {
        toast.error("Something went wrong saving the clean-up setting. Please try again.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-2 text-sm">
        <span className="font-semibold">Delete Lost leads after</span>
        <Select items={items} value={value} onValueChange={(v) => setValue(String(v))} disabled={isPending}>
          <SelectTrigger aria-label="Delete Lost leads after" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(items).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <p className="text-sm text-muted-foreground" data-testid="cleanup-preview">
        {months === null
          ? "No leads are deleted automatically."
          : affected === 0
            ? `No lead has been Lost and quiet for ${months} months yet, so nothing would be deleted tonight.`
            : `${affected} ${affected === 1 ? "lead" : "leads"} would be deleted tonight (Lost and quiet for ${months}+ months).`}
      </p>

      <div>
        <Button onClick={save} disabled={!changed || isPending}>
          {isPending ? "Saving..." : "Save"}
        </Button>
      </div>
    </div>
  );
}
