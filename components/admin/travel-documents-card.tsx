"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { LinkIcon } from "lucide-react";
import { toast } from "sonner";

import {
  createDocumentRequest,
  disableDocumentRequest,
  updateTripEndDate,
} from "@/actions/document-requests";
import { ContactDocumentsCard, type ContactDocument } from "@/components/admin/contact-documents-card";
import { DocumentLinkDialog, type DocumentLink } from "@/components/admin/document-link-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type DocumentRequestItem = {
  id: string;
  createdAt: string;
  createdByName: string | null;
  expiresAt: string;
  uploadCount: number;
  open: boolean;
};

/** Days after the trip end date that travel documents are kept. */
const KEEP_DAYS = 30;

/**
 * Passport copies and visa documents for any lead: uploaded by staff, or by
 * the customer through a "Request documents" link. Deleted automatically
 * 30 days after the trip end date (app/api/cron/lead-cleanup).
 */
export function TravelDocumentsCard({
  contactId,
  documents,
  requests,
  tripEndDate,
  canEdit,
}: {
  contactId: string;
  documents: ContactDocument[];
  requests: DocumentRequestItem[];
  tripEndDate: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [date, setDate] = useState(tripEndDate ?? "");
  const [link, setLink] = useState<DocumentLink | null>(null);
  const openRequests = requests.filter((r) => r.open);

  function requestLink() {
    startTransition(async () => {
      const result = await createDocumentRequest(contactId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setLink({ url: result.url, expiresAt: result.expiresAt });
      router.refresh();
    });
  }

  function saveDate() {
    startTransition(async () => {
      const result = await updateTripEndDate(contactId, date || null);
      if (result.ok) {
        toast.success("Trip end date saved.");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  }

  function turnOff(id: string) {
    startTransition(async () => {
      const result = await disableDocumentRequest(id);
      if (result.ok) {
        toast.success("Link turned off.");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  }

  const deleteOn = tripEndDate
    ? format(new Date(new Date(`${tripEndDate}T00:00:00`).getTime() + (KEEP_DAYS + 1) * 86_400_000), "MMM d, yyyy")
    : null;

  return (
    <>
      <ContactDocumentsCard
        contactId={contactId}
        documents={documents}
        canEdit={canEdit}
        kind="travel"
        title="Travel documents"
        headerActions={
          <Button variant="outline" size="sm" disabled={isPending} onClick={requestLink}>
            <LinkIcon />
            Request documents
          </Button>
        }
      >
        <p className="text-muted-foreground">
          Passport copies and visa documents. Deleted automatically {KEEP_DAYS} days after the
          trip ends.
        </p>

        {canEdit ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className="font-medium">Trip end date</span>
              <Input
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                className="w-44"
                aria-label="Trip end date"
              />
            </label>
            <Button
              variant="secondary"
              size="sm"
              disabled={isPending || date === (tripEndDate ?? "")}
              onClick={saveDate}
            >
              Save date
            </Button>
          </div>
        ) : tripEndDate ? (
          <p>Trip ends {format(new Date(`${tripEndDate}T00:00:00`), "MMM d, yyyy")}.</p>
        ) : null}

        {documents.length > 0 && !tripEndDate ? (
          <p
            data-testid="trip-date-reminder"
            className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900"
          >
            Add the trip end date so these files are deleted on time.
          </p>
        ) : deleteOn && documents.length > 0 ? (
          <p className="text-muted-foreground">These files will be deleted on {deleteOn}.</p>
        ) : null}

        {openRequests.length > 0 ? (
          <div className="flex flex-col gap-1">
            <p className="font-medium">Open upload links</p>
            <ul className="flex flex-col gap-1">
              {openRequests.map((request) => (
                <li key={request.id} data-testid="open-link" className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">
                    Sent {format(new Date(request.createdAt), "MMM d")}
                    {request.createdByName ? ` by ${request.createdByName}` : ""} · {request.uploadCount}{" "}
                    {request.uploadCount === 1 ? "file" : "files"} · expires{" "}
                    {format(new Date(request.expiresAt), "MMM d")}
                  </span>
                  {canEdit ? (
                    <Button variant="ghost" size="sm" disabled={isPending} onClick={() => turnOff(request.id)}>
                      Turn off
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </ContactDocumentsCard>

      <DocumentLinkDialog link={link} onClose={() => setLink(null)} />
    </>
  );
}
