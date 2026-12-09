"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import {
  getPaymentReminderDraft,
  sendPaymentReminder,
  type PaymentReminderDraft,
} from "@/actions/payment-reminders";
import { soaEmailSchema, type SoaEmailValues } from "@/lib/soa/email-schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { formatSoaNo } from "@/lib/soa/soa-number";

function ReminderForm({
  soaId,
  draft,
  onSent,
}: {
  soaId: string;
  draft: PaymentReminderDraft;
  onSent: () => void;
}) {
  const router = useRouter();
  const [isSending, setIsSending] = useState(false);
  const form = useForm<SoaEmailValues>({
    resolver: zodResolver(soaEmailSchema),
    defaultValues: { to: draft.to, subject: draft.subject, message: draft.message },
  });

  async function onSubmit(values: SoaEmailValues) {
    setIsSending(true);
    try {
      const result = await sendPaymentReminder(soaId, values);
      if (result.ok) {
        toast.success(`Reminder for ${formatSoaNo(draft.soaNo)} sent to ${values.to}.`);
        onSent();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Couldn't send the reminder. Please try again.");
    } finally {
      setIsSending(false);
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
        <FormField
          control={form.control}
          name="to"
          render={({ field }) => (
            <FormItem>
              <FormLabel>To</FormLabel>
              <FormControl>
                <Input {...field} type="email" placeholder="customer@example.com" />
              </FormControl>
              {!draft.to ? (
                <FormDescription>
                  No email on file for {draft.billToName}. Type one in.
                </FormDescription>
              ) : null}
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="subject"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Subject</FormLabel>
              <FormControl>
                <Input {...field} type="text" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="message"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Message</FormLabel>
              <FormControl>
                <Textarea {...field} rows={9} />
              </FormControl>
              <FormDescription>The SOA is attached to the email.</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" size="lg" disabled={isSending} className="self-end">
          {isSending ? "Sending..." : "Send reminder"}
        </Button>
      </form>
    </Form>
  );
}

/**
 * "Send reminder": opens a pre-filled payment reminder for one SOA (amount
 * due, due date, last email address used), which staff can edit and send.
 */
export function SendReminderButton({
  soaId,
  soaNo,
  size = "xs",
  variant = "outline",
}: {
  soaId: string;
  soaNo: string;
  size?: "xs" | "sm" | "default";
  variant?: "outline" | "default";
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<PaymentReminderDraft | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getPaymentReminderDraft(soaId)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setDraft(result.draft);
        else setError(result.error);
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't load the reminder. Please try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [open, soaId]);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setDraft(null);
      setError(null);
    }
  }

  return (
    <>
      <Button type="button" size={size} variant={variant} onClick={() => onOpenChange(true)}>
        Send reminder
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Payment reminder for {formatSoaNo(soaNo)}</DialogTitle>
            <DialogDescription>Check the email, then send it. The SOA is attached.</DialogDescription>
          </DialogHeader>
          {error ? (
            <p className="text-sm text-destructive">{error}</p>
          ) : draft ? (
            <ReminderForm soaId={soaId} draft={draft} onSent={() => onOpenChange(false)} />
          ) : (
            <p className="text-sm text-muted-foreground">Loading...</p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
