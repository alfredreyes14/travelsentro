"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useFormContext, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ReceiptTextIcon } from "lucide-react";
import { toast } from "sonner";

import { sendPaymentReceipt } from "@/actions/soa";
import type { SoaPayment } from "./soa-form-schema";
import { StopSubmit } from "./soa-shared";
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
import { useCan } from "@/components/admin/permissions-provider";

/** What the receipt buttons need to know about the saved SOA. */
export type SoaReceiptInfo = {
  /** Payment ids as saved, so a new (unsaved) payment can't get a receipt. */
  savedPaymentIds: string[];
  /** Receipt no. and last successful send, by payment id. */
  sent: Record<string, { receiptNo: string; lastSentAt: string | null }>;
  billToName: string;
  contactEmail: string | null;
};

function ReceiptForm({
  soaId,
  paymentId,
  amount,
  info,
  onSent,
}: {
  soaId: string;
  paymentId: string;
  amount: number;
  info: SoaReceiptInfo;
  onSent: () => void;
}) {
  const router = useRouter();
  const [isSending, setIsSending] = useState(false);
  const form = useForm<ReceiptEmailValues>({
    resolver: zodResolver(receiptEmailSchema),
    defaultValues: {
      to: info.contactEmail ?? "",
      message: defaultReceiptMessage(`PHP ${formatAmount(amount)}`),
    },
  });

  async function onSubmit(values: ReceiptEmailValues) {
    setIsSending(true);
    try {
      const result = await sendPaymentReceipt(soaId, paymentId, values);
      if (result.ok) {
        toast.success(`Receipt ${result.receiptNo} sent to ${values.to}.`);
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
              {!info.contactEmail ? (
                <FormDescription>
                  No CRM email on file for {info.billToName} — type one in.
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
 * "Send receipt" under a saved payment. Emails an Acknowledgement Receipt
 * (not an Official Receipt -- those must be BIR-registered).
 */
export function SoaReceiptButton({
  soaId,
  paymentId,
  info,
  isDirty,
}: {
  soaId: string;
  paymentId: string;
  info: SoaReceiptInfo;
  isDirty: boolean;
}) {
  const canSend = useCan("soa", "update");
  const [open, setOpen] = useState(false);
  const { control } = useFormContext<{ payments: SoaPayment[] }>();
  const payments = useWatch({ control, name: "payments" }) ?? [];
  const amount = payments.find((p) => p.id === paymentId)?.amount ?? 0;

  const isSaved = info.savedPaymentIds.includes(paymentId);
  const sent = info.sent[paymentId];

  if (!canSend) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!isSaved || isDirty}
        onClick={() => setOpen(true)}
      >
        <ReceiptTextIcon className="size-4" />
        {sent?.lastSentAt ? "Resend receipt" : "Send receipt"}
      </Button>
      {!isSaved || isDirty ? (
        <span>Save to send a receipt</span>
      ) : sent ? (
        <span>
          {sent.receiptNo}
          {sent.lastSentAt ? ` · last sent ${sent.lastSentAt}` : " · not sent yet"}
        </span>
      ) : null}

      <StopSubmit>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Send Acknowledgement Receipt</DialogTitle>
              <DialogDescription>
                For the payment of PHP {formatAmount(amount)}
                {sent ? ` (${sent.receiptNo})` : ""}. The same receipt number is used if you
                send it again.
              </DialogDescription>
            </DialogHeader>
            {open ? (
              <ReceiptForm
                soaId={soaId}
                paymentId={paymentId}
                amount={amount}
                info={info}
                onSent={() => setOpen(false)}
              />
            ) : null}
          </DialogContent>
        </Dialog>
      </StopSubmit>
    </div>
  );
}
