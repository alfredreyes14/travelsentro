"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { sendVoucherEmail } from "@/actions/vouchers";
import {
  defaultVoucherMessage,
  voucherEmailSchema,
  type VoucherEmailValues,
} from "@/lib/vouchers/email";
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

export type VoucherEmailTarget = {
  id: string;
  voucherNo: string;
  title: string;
  valueLabel: string;
  contactEmail: string | null;
};

function SendForm({ voucher, onSent }: { voucher: VoucherEmailTarget; onSent: () => void }) {
  const router = useRouter();
  const [isSending, setIsSending] = useState(false);
  const form = useForm<VoucherEmailValues>({
    resolver: zodResolver(voucherEmailSchema),
    defaultValues: {
      to: voucher.contactEmail ?? "",
      message: defaultVoucherMessage(voucher),
    },
  });

  async function onSubmit(values: VoucherEmailValues) {
    setIsSending(true);
    try {
      const result = await sendVoucherEmail(voucher.id, values);
      if (result.ok) {
        toast.success(`Voucher ${result.voucherNo} sent to ${values.to}.`);
        onSent();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Couldn't send the voucher. Please try again.");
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
                <Textarea {...field} rows={6} />
              </FormControl>
              <FormDescription>The voucher PDF is attached to the email.</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" size="lg" disabled={isSending} className="self-end">
          {isSending ? "Sending..." : "Send voucher"}
        </Button>
      </form>
    </Form>
  );
}

/** Emails one voucher as a PDF on its design. */
export function VoucherSendDialog({
  voucher,
  onOpenChange,
}: {
  voucher: VoucherEmailTarget | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={voucher !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Email Voucher</DialogTitle>
          <DialogDescription>
            {voucher ? `Voucher ${voucher.voucherNo}: ${voucher.title}.` : null}
          </DialogDescription>
        </DialogHeader>
        {voucher ? <SendForm voucher={voucher} onSent={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
