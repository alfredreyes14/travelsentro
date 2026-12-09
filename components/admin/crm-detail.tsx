"use client";

import { useOptimistic, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { format, formatDistanceToNow } from "date-fns";
import { MessageCircleReplyIcon, PhoneIcon, SendIcon } from "lucide-react";
import { toast } from "sonner";

import { updateStage } from "@/actions/crm";
import { confirmQuoteSuggestion, dismissQuoteSuggestion } from "@/actions/messenger-todo";
import { updateOptOut } from "@/actions/messages";
import {
  ContactActivity,
  type CrmDetailContactLog,
  type CrmDetailInquiry,
  type CrmDetailMessage,
  type CrmDetailQuoteLink,
  type CrmDetailSoaEmail,
} from "./contact-activity";
import { DeleteCustomerDialog } from "./delete-customer-dialog";
import { FollowUpBadge } from "./follow-up-badge";
import { ContactB2bCard } from "./contact-b2b-card";
import { ContactConvertDialog } from "./contact-convert-dialog";
import { ContactEditForm } from "./contact-edit-form";
import { ContactLogDialog } from "./contact-log-dialog";
import { ContactStageChip } from "./contact-stage-chip";
import {
  MessageComposeDialog,
  type ComposeFollowUp,
} from "./message-compose-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { ContactFormValues, LabeledValue } from "@/lib/crm/contact-schema";
import { SERVICE_LABELS, type ServiceKey } from "@/lib/crm/services";
import {
  CLIENT_TYPE_LABELS,
  STAGES_BY_TYPE,
  STAGE_CHIP_CLASSNAME,
  STAGE_LABELS,
  type ClientType,
  type ContactStage,
} from "@/lib/crm/stage";
import type { FollowUpProgress } from "@/lib/follow-ups/progress";
import { cn } from "@/lib/utils";
import { useCan } from "@/components/admin/permissions-provider";

const STAGE_ERROR_MESSAGE =
  "Something went wrong updating the stage. Please try again.";
const OPT_OUT_ERROR_MESSAGE =
  "Something went wrong updating this contact's opt-out status. Please try again.";

export type CrmDetailContact = {
  id: string;
  email: string | null;
  name: string;
  phone: string | null;
  clientType: ClientType;
  stage: ContactStage;
  tags: string[];
  opted_out: boolean;
  servicesAvailed: ServiceKey[];
  servicesOther: string | null;
  repName: string | null;
  repPosition: string | null;
  otherEmails: LabeledValue[];
  otherPhones: LabeledValue[];
  contractStart: string | null;
  contractEnd: string | null;
  /** Staff sent a picture in the lead's chat: "Mark as Quotation?". */
  quoteSuggestedAt: string | null;
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
  updated_at: string;
  updated_by: string | null;
  updated_by_name: string | null;
};

/**
 * The contact page's layout. Sections that need their own data (linked
 * quotes, documents) are rendered by the page and passed in as slots, so
 * this component stays a layout and never grows a section's logic.
 */
export function CrmDetail({
  contact,
  formValues,
  existingTags,
  inquiries,
  messages,
  followUp,
  followUpProgress,
  messengerSlot,
  contactLogs,
  quoteLinks = [],
  soaEmails = [],
  lastContact,
  canEdit,
  quotesSlot,
  documentsSlot,
  bookingsSlot,
  soaSlot,
  travelDocumentsSlot,
  deleteCustomer,
}: {
  contact: CrmDetailContact;
  formValues: ContactFormValues;
  existingTags: string[];
  inquiries: CrmDetailInquiry[];
  messages: CrmDetailMessage[];
  /** The next follow-up's number and the lead's package, for its draft. */
  followUp: ComposeFollowUp;
  /** The current sequence's progress, for the badge next to the stage. */
  followUpProgress?: FollowUpProgress;
  /** Linking the contact to their Messenger chat. */
  messengerSlot?: ReactNode;
  contactLogs: CrmDetailContactLog[];
  /** Quotes linked to this contact (Quotes View only). */
  quoteLinks?: CrmDetailQuoteLink[];
  /** Emails of this contact's SOAs (SOA View only). */
  soaEmails?: CrmDetailSoaEmail[];
  /** Latest sent email/SMS/SOA email or logged contact; null if never contacted. */
  lastContact: { at: string; via: string } | null;
  canEdit: boolean;
  quotesSlot?: ReactNode;
  documentsSlot?: ReactNode;
  /** Statements of Account -- shown for both client types. */
  /** The lead's confirmed SOAs (needs SOA View; the page decides). */
  bookingsSlot?: ReactNode;
  soaSlot?: ReactNode;
  /** Passport copies and visa documents -- shown for both client types. */
  travelDocumentsSlot?: ReactNode;
  /** Admins only: linked quote/statement counts for "Delete customer". */
  deleteCustomer?: { quotes: number; statements: number; keptSales: number };
}) {
  const router = useRouter();
  // Shows the picked stage at once; when the action settles it falls back
  // to contact.stage, which the action's revalidation has refreshed (or
  // left alone, on failure).
  const [stage, setOptimisticStage] = useOptimistic(contact.stage);
  const [optedOut, setOptedOut] = useState(contact.opted_out);
  const [isPending, startTransition] = useTransition();
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isMessageOpen, setIsMessageOpen] = useState(false);
  const [isFollowUpOpen, setIsFollowUpOpen] = useState(false);
  const [isConvertOpen, setIsConvertOpen] = useState(false);
  const [isLogOpen, setIsLogOpen] = useState(false);
  const canMessage = useCan("messages", "create");

  const isB2b = contact.clientType === "b2b";
  const composeContact = {
    id: contact.id,
    name: contact.name,
    email: contact.email,
    phone: contact.phone,
    opted_out: optedOut,
  };
  const otherType: ClientType = isB2b ? "b2c" : "b2b";
  const stageItems = Object.fromEntries(
    STAGES_BY_TYPE[contact.clientType].map((s) => [s, STAGE_LABELS[s]])
  );

  function handleStageChange(next: ContactStage) {
    startTransition(async () => {
      setOptimisticStage(next);
      try {
        const result = await updateStage(contact.id, next);
        if (!result.ok) toast.error(result.error);
      } catch {
        toast.error(STAGE_ERROR_MESSAGE);
      }
    });
  }

  function handleOptOutChange(checked: boolean) {
    const previous = optedOut;
    setOptedOut(checked);
    startTransition(async () => {
      try {
        const result = await updateOptOut(contact.id, checked);
        if (!result.ok) {
          toast.error(result.error);
          setOptedOut(previous);
        }
      } catch {
        toast.error(OPT_OUT_ERROR_MESSAGE);
        setOptedOut(previous);
      }
    });
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-heading text-[20px] leading-[1.2] font-semibold">
            {contact.name}
          </h1>
          <Badge variant="secondary">
            {CLIENT_TYPE_LABELS[contact.clientType]}
          </Badge>
          {canEdit ? (
            <Select
              items={stageItems}
              value={stage}
              onValueChange={(value) => handleStageChange(value as ContactStage)}
              disabled={isPending}
            >
              <SelectTrigger
                aria-label="Stage"
                className={cn("w-44", STAGE_CHIP_CLASSNAME[stage])}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STAGES_BY_TYPE[contact.clientType].map((s) => (
                  <SelectItem key={s} value={s}>
                    {STAGE_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <ContactStageChip stage={stage} />
          )}
          <FollowUpBadge
            progress={followUpProgress}
            clientType={contact.clientType}
            stage={contact.stage}
            optedOut={optedOut}
          />
          {canMessage ? (
            <>
              <Button
                onClick={() => setIsMessageOpen(true)}
                disabled={optedOut}
                title={optedOut ? "This lead unsubscribed, so they can't be messaged." : undefined}
              >
                <SendIcon className="size-4" />
                Message
              </Button>
              <Button
                variant="outline"
                onClick={() => setIsFollowUpOpen(true)}
                disabled={optedOut}
                title={optedOut ? "This lead unsubscribed, so follow-ups have stopped." : undefined}
              >
                <MessageCircleReplyIcon className="size-4" />
                Follow Up
              </Button>
            </>
          ) : null}
          {canEdit ? (
            <Button variant="outline" onClick={() => setIsLogOpen(true)}>
              <PhoneIcon className="size-4" />
              Log contact
            </Button>
          ) : null}
          {canEdit ? (
            <Button variant="outline" onClick={() => setIsConvertOpen(true)}>
              Convert to {CLIENT_TYPE_LABELS[otherType]}
            </Button>
          ) : null}
          {deleteCustomer ? (
            <DeleteCustomerDialog
              contactId={contact.id}
              contactName={contact.name}
              quotes={deleteCustomer.quotes}
              statements={deleteCustomer.statements}
              keptSales={deleteCustomer.keptSales}
            />
          ) : null}
        </div>

        <div className="flex flex-col gap-0.5 text-sm text-muted-foreground">
          {contact.created_by ? (
            <p>
              Added by {contact.created_by_name ?? "a staff member"} on{" "}
              {format(new Date(contact.created_at), "MMM d, yyyy")}
            </p>
          ) : (
            <p>Added {formatDistanceToNow(new Date(contact.created_at))} ago</p>
          )}
          <p>
            {lastContact
              ? `Last contacted ${formatDistanceToNow(new Date(lastContact.at))} ago (${lastContact.via}, ${format(new Date(lastContact.at), "MMM d, yyyy")})`
              : "Not contacted yet"}
          </p>
          {contact.updated_by ? (
            <p>
              Last updated by {contact.updated_by_name ?? "a staff member"}{" "}
              {formatDistanceToNow(new Date(contact.updated_at))} ago
            </p>
          ) : null}
        </div>
      </div>

      {contact.quoteSuggestedAt && canEdit ? (
        <div
          data-testid="quote-suggestion-banner"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <span className="flex-1">
            Staff sent a picture in this lead&apos;s Messenger chat{" "}
            {formatDistanceToNow(new Date(contact.quoteSuggestedAt), { addSuffix: true })}. Was
            it a quote?
          </span>
          <Button
            size="sm"
            disabled={isPending}
            onClick={() =>
              startTransition(async () => {
                const result = await confirmQuoteSuggestion(contact.id);
                if (result.ok) toast.success("Moved to Quotation.");
                else toast.error(result.error);
              })
            }
          >
            Yes, Quotation
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={() =>
              startTransition(async () => {
                const result = await dismissQuoteSuggestion(contact.id);
                if (!result.ok) toast.error(result.error);
              })
            }
          >
            Not a quote
          </Button>
        </div>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Contact Info</CardTitle>
          {canEdit ? (
            <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
              <DialogTrigger render={<Button variant="secondary" size="sm" />}>
                Edit Lead
              </DialogTrigger>
              <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                  <DialogTitle>Edit Lead</DialogTitle>
                </DialogHeader>
                <ContactEditForm
                  contactId={contact.id}
                  clientType={contact.clientType}
                  defaultValues={formValues}
                  existingTags={existingTags}
                  onSuccess={() => {
                    setIsEditOpen(false);
                    router.refresh();
                  }}
                />
              </DialogContent>
            </Dialog>
          ) : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          <p>
            <span className="text-muted-foreground">Email: </span>
            {contact.email ?? "—"}
          </p>
          <p>
            <span className="text-muted-foreground">Phone: </span>
            {contact.phone ?? "—"}
          </p>
          {messengerSlot}
          {contact.tags.length > 0 ? (
            <div className="flex flex-wrap gap-1 pt-1">
              {contact.tags.map((tag) => (
                <Badge key={tag} variant="outline">
                  {tag}
                </Badge>
              ))}
            </div>
          ) : null}

          {!isB2b ? (
            <div className="flex flex-col gap-1 pt-2">
              <span className="text-muted-foreground">Services availed</span>
              {contact.servicesAvailed.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {contact.servicesAvailed.map((key) => (
                    <Badge key={key} variant="secondary">
                      {SERVICE_LABELS[key]}
                    </Badge>
                  ))}
                </div>
              ) : (
                <span>—</span>
              )}
              {contact.servicesAvailed.includes("other") &&
              contact.servicesOther ? (
                <p className="whitespace-pre-wrap">{contact.servicesOther}</p>
              ) : null}
            </div>
          ) : null}

          {canEdit ? (
            <div className="flex items-center gap-2 pt-2">
              <Switch
                checked={optedOut}
                onCheckedChange={handleOptOutChange}
                disabled={isPending}
              />
              <div className="flex flex-col">
                <span className="text-sm font-semibold">
                  Unsubscribed
                </span>
                <span className="text-sm text-muted-foreground">
                  This contact won&apos;t receive any emails, texts or
                  follow-ups, including ones sent by hand.
                </span>
              </div>
            </div>
          ) : optedOut ? (
            <Badge variant="outline" className="w-fit">
              Opted out
            </Badge>
          ) : null}
        </CardContent>
      </Card>

      {isB2b ? (
        <>
          <ContactB2bCard
            repName={contact.repName}
            repPosition={contact.repPosition}
            otherEmails={contact.otherEmails}
            otherPhones={contact.otherPhones}
            contractStart={contact.contractStart}
            contractEnd={contact.contractEnd}
          />
          {documentsSlot}
          <Card>
            <CardHeader>
              <CardTitle>Transaction History</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              Transaction history will appear here.
            </CardContent>
          </Card>
        </>
      ) : (
        quotesSlot
      )}

      {bookingsSlot}

      {soaSlot}

      {travelDocumentsSlot}

      <ContactActivity
        contactId={contact.id}
        inquiries={inquiries}
        messages={messages}
        contactLogs={contactLogs}
        quoteLinks={quoteLinks}
        soaEmails={soaEmails}
      />

      <MessageComposeDialog
        contacts={[composeContact]}
        mode="individual"
        open={isMessageOpen}
        onOpenChange={setIsMessageOpen}
        onSuccess={() => {
          setIsMessageOpen(false);
          router.refresh();
        }}
      />

      <MessageComposeDialog
        key={`follow-up-${followUp.sequence}-${followUp.step}`}
        contacts={[composeContact]}
        mode="individual"
        followUp={followUp}
        open={isFollowUpOpen}
        onOpenChange={setIsFollowUpOpen}
        onSuccess={() => {
          setIsFollowUpOpen(false);
          router.refresh();
        }}
      />

      <ContactConvertDialog
        contactId={contact.id}
        contactName={contact.name}
        currentType={contact.clientType}
        open={isConvertOpen}
        onOpenChange={setIsConvertOpen}
      />

      <ContactLogDialog
        contactId={contact.id}
        contactName={contact.name}
        open={isLogOpen}
        onOpenChange={setIsLogOpen}
      />
    </div>
  );
}
