"use client";

import { useState } from "react";
import { format } from "date-fns";
import { CopyIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export type DocumentLink = { url: string; expiresAt: string };

/** Shows a new "Request documents" link for staff to copy into the chat. */
export function DocumentLinkDialog({
  link,
  onClose,
}: {
  link: DocumentLink | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      toast.success("Link copied.");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it by hand.");
    }
  }

  return (
    <Dialog
      open={link !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload link ready</DialogTitle>
          <DialogDescription>
            Paste it into the customer&apos;s Messenger, WhatsApp or email. Their files come
            straight to this lead. Works for 7 days, up to 20 files.
          </DialogDescription>
        </DialogHeader>
        {link ? (
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex gap-2">
              <Input
                readOnly
                value={link.url}
                aria-label="Upload link"
                data-testid="document-link"
                onFocus={(event) => event.target.select()}
              />
              <Button onClick={copy}>
                <CopyIcon className="size-4" />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className="text-muted-foreground">
              Expires {format(new Date(link.expiresAt), "MMM d, yyyy h:mm a")}. Send it only to
              this customer: anyone with the link can upload to this lead.
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
