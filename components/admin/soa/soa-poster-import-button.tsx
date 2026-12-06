"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { Loader2Icon, SparklesIcon } from "lucide-react";
import { toast } from "sonner";

import { extractSoaLineItemsFromPoster } from "@/actions/soa-poster";
import type { SoaLineItem } from "./soa-form-schema";
import {
  ACCEPTED_POSTER_MIME_TYPES,
  MAX_POSTER_BYTES,
  isAcceptedMimeType,
  OVERSIZED_POSTER_MESSAGE,
  POSTER_PREP_FAILED_MESSAGE,
  UNSUPPORTED_POSTER_MESSAGE,
} from "@/lib/packages/poster-upload-limits";
import { preparePosterForUpload } from "@/lib/packages/compress-poster-image";
import { Button } from "@/components/ui/button";
import { useNavigationBlocker } from "@/components/admin/navigation-guard";

const GENERIC_ERROR_MESSAGE = "Something went wrong reading that poster. Please try again.";

export type SoaPosterImport = { lineItems: SoaLineItem[]; description: string };

/**
 * Optional AI helper at the top of the SOA: reads one tour poster and
 * hands back the package price, every inclusion and every exclusion.
 * Never saves -- `onImport` puts them in the form for the admin to review.
 */
export function SoaPosterImportButton({
  onImport,
}: {
  onImport: (imported: SoaPosterImport) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isExtracting, setIsExtracting] = useState(false);

  useNavigationBlocker({
    when: isExtracting,
    title: "Still reading the poster",
    description:
      "This poster hasn't finished processing. If you leave now the import is cancelled and no line items are added.",
    confirmLabel: "Leave anyway",
  });

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // picking the same file twice still fires onChange
    if (!file) return;

    if (!isAcceptedMimeType(file.type)) {
      toast.error(UNSUPPORTED_POSTER_MESSAGE);
      return;
    }
    if (file.size > MAX_POSTER_BYTES) {
      toast.error(OVERSIZED_POSTER_MESSAGE);
      return;
    }

    setIsExtracting(true);
    try {
      let prepared: Awaited<ReturnType<typeof preparePosterForUpload>>;
      try {
        prepared = await preparePosterForUpload(file);
      } catch {
        toast.error(POSTER_PREP_FAILED_MESSAGE);
        return;
      }

      const result = await extractSoaLineItemsFromPoster({
        base64: prepared.base64,
        mimeType: prepared.mimeType,
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }

      const items = result.lineItems ?? [];
      if (items.length === 0) {
        toast.warning(
          "No package, inclusions or exclusions could be read from that poster. Try a clearer image, or add the items by hand."
        );
        return;
      }

      onImport({ lineItems: items, description: result.description ?? "" });
      if (result.currencyNote) {
        // Long enough to read: the admin needs to check the converted prices.
        toast.info(result.currencyNote, { duration: 15_000 });
      }
    } catch {
      toast.error(GENERIC_ERROR_MESSAGE);
    } finally {
      setIsExtracting(false);
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_POSTER_MIME_TYPES.join(",")}
        className="hidden"
        onChange={handleFileChange}
      />
      <Button
        type="button"
        variant="secondary"
        disabled={isExtracting}
        aria-busy={isExtracting}
        onClick={() => inputRef.current?.click()}
      >
        {isExtracting ? (
          <Loader2Icon className="animate-spin" aria-hidden="true" />
        ) : (
          <SparklesIcon aria-hidden="true" />
        )}
        {isExtracting ? "Reading poster..." : "Upload poster"}
      </Button>
    </>
  );
}
