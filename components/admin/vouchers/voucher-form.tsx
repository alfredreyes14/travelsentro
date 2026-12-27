"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { createVoucher, updateVoucher } from "@/actions/vouchers";
import {
  voucherFormSchema,
  type VoucherFormValues,
} from "./voucher-form-schema";
import {
  VOUCHER_STATUSES,
  VOUCHER_STATUS_LABELS,
  VOUCHER_TYPES,
  VOUCHER_TYPE_LABELS,
  type VoucherStatus,
  type VoucherType,
} from "@/lib/vouchers/status";
import type { SheetDesign } from "@/lib/vouchers/print-sheet";
import { contactLabel } from "@/lib/crm/contact-label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Combobox,
  ComboboxInputGroup,
  ComboboxInput,
  ComboboxClear,
  ComboboxTrigger,
  ComboboxPortal,
  ComboboxPositioner,
  ComboboxPopup,
  ComboboxEmpty,
  ComboboxList,
  ComboboxItem,
} from "@/components/ui/combobox";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

const GENERIC_ERROR_MESSAGE =
  "Something went wrong saving your changes. Please try again.";

const TYPE_ITEMS = VOUCHER_TYPES.map((value) => ({
  value,
  label: VOUCHER_TYPE_LABELS[value],
}));

const STATUS_ITEMS = VOUCHER_STATUSES.map((value) => ({
  value,
  label: VOUCHER_STATUS_LABELS[value],
}));

const IN_HOUSE_VALUE = "";

export type VoucherPartnerOption = { id: string; name: string };
export type VoucherContactOption = { id: string; name: string; email: string | null; phone: string | null };
export type VoucherTemplateOption = { id: string; name: string; isArchived: boolean } & SheetDesign;

/** The "Assigned to" choice for a voucher nobody has yet (contactId ""). */
const UNASSIGNED: VoucherContactOption = { id: "", name: "Unassigned", email: null, phone: null };

const NO_TEMPLATE_VALUE = "";
const NO_TEMPLATE_LABEL = "No design (can't be printed or emailed)";

// A DB-shaped record (nullable relation/optional fields as `null`, matching
// the vouchers table), distinct from VoucherFormValues (RHF's internal
// all-strings shape, where "" means unset) -- EditVoucherForm below is what
// converts between the two.
export type VoucherRecord = {
  id: string;
  voucherNo: string;
  type: VoucherType;
  partnerId: string | null;
  title: string;
  valueLabel: string;
  code: string | null;
  contactId: string | null;
  status: VoucherStatus;
  expiresAt: string | null;
  templateId: string | null;
  batchId: string | null;
};

type VoucherFormProps = {
  partners: VoucherPartnerOption[];
  contacts: VoucherContactOption[];
  templates: VoucherTemplateOption[];
  onSuccess: () => void;
} & ({ mode: "create" } | { mode: "edit"; voucher: VoucherRecord });

/**
 * Renders either the create or edit voucher form, mirroring
 * destination-form.tsx's dual create/edit dispatch shape.
 */
export function VoucherForm(props: VoucherFormProps) {
  if (props.mode === "create") {
    return (
      <CreateVoucherForm
        partners={props.partners}
        contacts={props.contacts}
        templates={props.templates}
        onSuccess={props.onSuccess}
      />
    );
  }

  return (
    <EditVoucherForm
      voucher={props.voucher}
      partners={props.partners}
      contacts={props.contacts}
      templates={props.templates}
      onSuccess={props.onSuccess}
    />
  );
}

function CreateVoucherForm({
  partners,
  contacts,
  templates,
  onSuccess,
}: {
  partners: VoucherPartnerOption[];
  contacts: VoucherContactOption[];
  templates: VoucherTemplateOption[];
  onSuccess: () => void;
}) {
  return (
    <VoucherFormBody
      partners={partners}
      contacts={contacts}
      templates={templates}
      defaultValues={{
        type: "digital",
        partnerId: IN_HOUSE_VALUE,
        title: "",
        valueLabel: "",
        code: "",
        contactId: "",
        status: "available",
        expiresAt: "",
        templateId: templates.find((t) => !t.isArchived)?.id ?? NO_TEMPLATE_VALUE,
      }}
      submitLabel="Add Voucher"
      onSubmit={async (values) => {
        const result = await createVoucher(values);
        if (result.ok) {
          toast.success("Voucher added.");
          onSuccess();
        } else {
          toast.error(result.error);
        }
      }}
    />
  );
}

function EditVoucherForm({
  voucher,
  partners,
  contacts,
  templates,
  onSuccess,
}: {
  voucher: VoucherRecord;
  partners: VoucherPartnerOption[];
  contacts: VoucherContactOption[];
  templates: VoucherTemplateOption[];
  onSuccess: () => void;
}) {
  return (
    <VoucherFormBody
      partners={partners}
      contacts={contacts}
      templates={templates}
      defaultValues={{
        type: voucher.type,
        partnerId: voucher.partnerId ?? IN_HOUSE_VALUE,
        title: voucher.title,
        valueLabel: voucher.valueLabel,
        code: voucher.code ?? "",
        contactId: voucher.contactId ?? "",
        status: voucher.status,
        expiresAt: voucher.expiresAt ?? "",
        templateId: voucher.templateId ?? NO_TEMPLATE_VALUE,
      }}
      submitLabel="Save Changes"
      onSubmit={async (values) => {
        const result = await updateVoucher(voucher.id, values);
        if (result.ok) {
          toast.success("Voucher updated.");
          onSuccess();
        } else {
          toast.error(result.error);
        }
      }}
    />
  );
}

function VoucherFormBody({
  partners,
  contacts,
  templates,
  defaultValues,
  submitLabel,
  onSubmit,
}: {
  partners: VoucherPartnerOption[];
  contacts: VoucherContactOption[];
  templates: VoucherTemplateOption[];
  defaultValues: VoucherFormValues;
  submitLabel: string;
  onSubmit: (values: VoucherFormValues) => Promise<void>;
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const form = useForm<VoucherFormValues>({
    resolver: zodResolver(voucherFormSchema),
    defaultValues,
  });

  const contactItems = [UNASSIGNED, ...contacts];
  const selectedContact = contacts.find((c) => c.id === form.watch("contactId")) ?? UNASSIGNED;

  // Archived designs can't be picked, except the one already set.
  const templateItems = templates
    .filter((t) => !t.isArchived || t.id === defaultValues.templateId)
    .map((t) => ({ value: t.id, label: t.isArchived ? `${t.name} (archived)` : t.name }));
  const templateSelectItems = [
    { value: NO_TEMPLATE_VALUE, label: NO_TEMPLATE_LABEL },
    ...templateItems,
  ];

  async function handleSubmit(values: VoucherFormValues) {
    setIsSubmitting(true);
    try {
      await onSubmit(values);
    } catch {
      toast.error(GENERIC_ERROR_MESSAGE);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(handleSubmit)}
        className="flex flex-col gap-4"
        noValidate
      >
        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="type"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Type</FormLabel>
                <Select
                  items={TYPE_ITEMS}
                  value={field.value}
                  onValueChange={field.onChange}
                >
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select a type" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {TYPE_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="status"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Status</FormLabel>
                <Select
                  items={STATUS_ITEMS}
                  value={field.value}
                  onValueChange={field.onChange}
                >
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select a status" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {STATUS_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <FormField
          control={form.control}
          name="title"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Title</FormLabel>
              <FormControl>
                <Input {...field} type="text" placeholder="10% off any tour" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="valueLabel"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Value</FormLabel>
              <FormControl>
                <Input {...field} type="text" placeholder="₱500 off, Free breakfast, etc." />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="templateId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Design</FormLabel>
              <Select
                items={templateSelectItems}
                value={field.value || NO_TEMPLATE_VALUE}
                onValueChange={field.onChange}
              >
                <FormControl>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={NO_TEMPLATE_LABEL} />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {templateSelectItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="partnerId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Partner</FormLabel>
                <Select
                  value={field.value || IN_HOUSE_VALUE}
                  onValueChange={field.onChange}
                >
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="In-house (TravelSentro)" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value={IN_HOUSE_VALUE}>
                      In-house (TravelSentro)
                    </SelectItem>
                    {partners.map((partner) => (
                      <SelectItem key={partner.id} value={partner.id}>
                        {partner.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="code"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Partner code (optional)</FormLabel>
                <FormControl>
                  <Input {...field} type="text" placeholder="Partner's own code, if any" />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="contactId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Assigned to</FormLabel>
                <FormControl>
                  <Combobox
                    items={contactItems}
                    value={selectedContact}
                    onValueChange={(contact, details) => {
                      // Emptying the box is the start of typing another
                      // name, not a choice: only picking changes it.
                      if (details.reason === "input-clear") return;
                      field.onChange(contact?.id ?? "");
                    }}
                    itemToStringLabel={(contact: VoucherContactOption) =>
                      contactLabel(contact)
                    }
                  >
                    <ComboboxInputGroup>
                      {/* Selected on focus, so typing a name replaces "Unassigned". */}
                      <ComboboxInput
                        placeholder="Search contacts..."
                        onFocus={(event) => event.currentTarget.select()}
                      />
                      {selectedContact !== UNASSIGNED ? (
                        <ComboboxClear />
                      ) : (
                        <ComboboxTrigger />
                      )}
                    </ComboboxInputGroup>
                    <ComboboxPortal>
                      <ComboboxPositioner>
                        <ComboboxPopup>
                          <ComboboxEmpty>No contacts found.</ComboboxEmpty>
                          <ComboboxList>
                            {(contact: VoucherContactOption) => (
                              <ComboboxItem key={contact.id} value={contact}>
                                {contactLabel(contact)}
                              </ComboboxItem>
                            )}
                          </ComboboxList>
                        </ComboboxPopup>
                      </ComboboxPositioner>
                    </ComboboxPortal>
                  </Combobox>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="expiresAt"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Expires (optional)</FormLabel>
                <FormControl>
                  <Input {...field} type="date" />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <Button
          type="submit"
          size="lg"
          disabled={isSubmitting}
          className="self-end"
        >
          {isSubmitting ? "Saving..." : submitLabel}
        </Button>
      </form>
    </Form>
  );
}
