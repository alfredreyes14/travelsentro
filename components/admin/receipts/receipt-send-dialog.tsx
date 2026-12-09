"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { sendReceiptEmail } from "@/actions/receipts";
import {
  defaultReceiptMessage,
  receiptEmailSchema,
  type ReceiptEmailValues,
} from "@/lib/soa/email-schema";
import { formatAmount } from "@/lib/soa/totals";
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
import { formatReceiptNo } from "@/lib/receipts/receipt-number";

/** What the send dialog needs to know about the saved AR. */
export type ReceiptEmailDefaults = {
  receiptNo: string;
  amount: number;
  billToName: string;
  contactEmail: string | null;
};

function SendForm({
  receiptId,
  defaults,
  onSent,
}: {
  receiptId: string;
  defaults: ReceiptEmailDefaults;
  onSent: () => void;
}) {
  const router = useRouter();
  const [isSending, setIsSending] = useState(false);
  const form = useForm<ReceiptEmailValues>({
    resolver: zodResolver(receiptEmailSchema),
    defaultValues: {
      to: defaults.contactEmail ?? "",
      message: defaultReceiptMessage(`PHP ${formatAmount(defaults.amount)}`),
    },
  });

  async function onSubmit(values: ReceiptEmailValues) {
    setIsSending(true);
    try {
      const result = await sendReceiptEmail(receiptId, values);
      if (result.ok) {
        toast.success(`${formatReceiptNo(result.receiptNo)} sent to ${values.to}.`);
        onSent();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Couldn't send the receipt. Please try again.");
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
              {!defaults.contactEmail ? (
                <FormDescription>
                  No CRM email on file for {defaults.billToName} — type one in.
                </FormDescription>
              ) : null}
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
                <Textarea {...field} rows={5} />
              </FormControl>
              <FormDescription>The receipt PDF is attached to the email.</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" size="lg" disabled={isSending} className="self-end">
          {isSending ? "Sending..." : "Send receipt"}
        </Button>
      </form>
    </Form>
  );
}

/**
 * Emails an Acknowledgement Receipt (not an Official Receipt -- those
 * must be BIR-registered).
 */
export function ReceiptSendDialog({
  open,
  onOpenChange,
  receiptId,
  defaults,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  receiptId: string;
  defaults: ReceiptEmailDefaults;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Email Acknowledgement Receipt</DialogTitle>
          <DialogDescription>
            {formatReceiptNo(defaults.receiptNo)} for the payment of PHP {formatAmount(defaults.amount)}.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <SendForm receiptId={receiptId} defaults={defaults} onSent={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
