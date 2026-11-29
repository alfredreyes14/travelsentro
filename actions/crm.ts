"use server";

import { revalidatePath } from "next/cache";

import { requireModule } from "@/lib/auth/dal";
import { scheduleMetaSync } from "@/lib/meta-sync/schedule";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import {
  contactFormSchema,
  contactValuesToRow,
  convertSchema,
  type ContactFormValues,
} from "@/lib/crm/contact-schema";
import {
  isClientType,
  isStageForType,
  type ClientType,
  type ContactStage,
} from "@/lib/crm/stage";
import { logError } from "@/lib/log";

const STAGE_ERROR_MESSAGE =
  "Something went wrong updating the stage. Please try again.";
const STAGE_MISMATCH_MESSAGE =
  "That stage doesn't belong to this contact's pipeline anymore. Refresh the page and try again.";
const CONTACT_ERROR_MESSAGE =
  "Something went wrong saving your changes. Please try again.";
const INVALID_MESSAGE =
  "Some fields are invalid. Please review the form and try again.";
const DUPLICATE_EMAIL_MESSAGE = "A contact with this email already exists.";
const DUPLICATE_PHONE_MESSAGE = "A contact with this phone number already exists.";
const GONE_MESSAGE = "That contact no longer exists.";

// Postgres error codes.
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";

/** The form field that holds a value another contact already has. */
export type DuplicateField =
  | "email"
  | "phone"
  | `otherEmails.${number}.value`
  | `otherPhones.${number}.value`;

export type ContactActionResult =
  | { ok: true; id: string }
  | {
      ok: false;
      error: string;
      existingContactId?: string;
      /** Which form field the existing contact shares. */
      duplicateField?: DuplicateField;
    };

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function loadExistingTags(supabase: Supabase): Promise<string[]> {
  const { data, error } = await supabase.rpc("list_contact_tags");
  if (error) logError("list_contact_tags failed", error);
  return data ?? [];
}

/** The duplicate-email result, with the other contact's id so the form can link to it. */
async function duplicateEmailResult(
  supabase: Supabase,
  email: string | null,
  ownId?: string
): Promise<ContactActionResult> {
  let existingContactId: string | undefined;
  if (email) {
    const { data } = await supabase
      .from("contacts")
      .select("id")
      .eq("email", email)
      .maybeSingle();
    if (data && data.id !== ownId) existingContactId = data.id;
  }
  return { ok: false, error: DUPLICATE_EMAIL_MESSAGE, existingContactId, duplicateField: "email" };
}

/**
 * Another contact with one of these emails or phone numbers (main or
 * other), so the same person isn't added twice -- for example by hand after
 * they already came in from a Facebook lead form or Messenger. Phones match
 * on their last 10 digits (find_duplicate_contact in
 * 20261130130000_match_leads_on_all_contact_details.sql). Each value is
 * checked on its own, so the error lands on the field that matched.
 */
async function findDuplicate(
  supabase: Supabase,
  values: ContactFormValues,
  ownId?: string
): Promise<ContactActionResult | null> {
  type Check = { field: DuplicateField; email?: string; phone?: string };
  const checks: Check[] = [
    { field: "email", email: values.email },
    { field: "phone", phone: values.phone },
    ...values.otherEmails.map((e, i): Check => ({ field: `otherEmails.${i}.value`, email: e.value })),
    ...values.otherPhones.map((p, i): Check => ({ field: `otherPhones.${i}.value`, phone: p.value })),
  ];

  for (const check of checks.filter((c) => c.email || c.phone)) {
    const { data, error } = await supabase.rpc("find_duplicate_contact", {
      p_emails: check.email ? [check.email] : [],
      p_phones: check.phone ? [check.phone] : [],
      p_exclude: ownId ?? null,
    });
    if (error) {
      // The unique email constraint still catches the worst case.
      logError("find_duplicate_contact failed", error);
      return null;
    }
    const match = (data as { contact_id: string }[] | null)?.[0];
    if (match) {
      return {
        ok: false,
        error: check.email ? DUPLICATE_EMAIL_MESSAGE : DUPLICATE_PHONE_MESSAGE,
        existingContactId: match.contact_id,
        duplicateField: check.field,
      };
    }
  }
  return null;
}

/**
 * Adds a contact by hand. Until this action existed, record_inquiry() was
 * the only way a contact was created; the stage starts at New for either
 * client type (the column default).
 */
export async function createContact(
  clientType: ClientType,
  values: ContactFormValues
): Promise<ContactActionResult> {
  const profile = await requireModule("leads", "create");

  const parsed = contactFormSchema.safeParse(values);
  if (!isClientType(clientType) || !parsed.success) {
    return { ok: false, error: INVALID_MESSAGE };
  }

  const supabase = await createClient();
  const duplicate = await findDuplicate(supabase, parsed.data);
  if (duplicate) return duplicate;
  const row = contactValuesToRow(parsed.data, await loadExistingTags(supabase));

  const { data, error } = await supabase
    .from("contacts")
    .insert({
      ...row,
      client_type: clientType,
      created_by: profile.id,
      created_by_name: profile.name,
    })
    .select("id")
    .single();

  if (error?.code === UNIQUE_VIOLATION) {
    return duplicateEmailResult(supabase, row.email);
  }
  if (error || !data) {
    logError("createContact failed", error);
    return { ok: false, error: CONTACT_ERROR_MESSAGE };
  }

  revalidatePath("/admin/crm");
  return { ok: true, id: data.id };
}

/**
 * Saves the contact form. The client type and stage are not part of the
 * form: updateStage() and convertContactType() own those.
 */
export async function updateContact(
  id: string,
  values: ContactFormValues
): Promise<ContactActionResult> {
  await requireModule("leads", "update");

  const parsed = contactFormSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: INVALID_MESSAGE };

  const supabase = await createClient();
  const duplicate = await findDuplicate(supabase, parsed.data, id);
  if (duplicate) return duplicate;
  const row = contactValuesToRow(parsed.data, await loadExistingTags(supabase));

  const { data, error } = await supabase
    .from("contacts")
    .update(row)
    .eq("id", id)
    .select("id");

  if (error?.code === UNIQUE_VIOLATION) {
    return duplicateEmailResult(supabase, row.email, id);
  }
  if (error) {
    logError("updateContact failed", error);
    return { ok: false, error: CONTACT_ERROR_MESSAGE };
  }
  if (!data || data.length === 0) return { ok: false, error: GONE_MESSAGE };

  revalidatePath("/admin/crm");
  revalidatePath(`/admin/crm/${id}`);
  return { ok: true, id };
}

/**
 * Moves a contact along its pipeline. Whether the stage belongs to the
 * contact's client type is decided by the database
 * (contacts_stage_matches_type), so a stale tab that still shows the
 * pipeline of a contact someone just converted gets a clear message.
 */
export async function updateStage(
  id: string,
  stage: ContactStage
): Promise<ActionResult> {
  await requireModule("leads", "update");

  if (!isStageForType("b2c", stage) && !isStageForType("b2b", stage)) {
    return { ok: false, error: STAGE_ERROR_MESSAGE };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .update({ stage })
    .eq("id", id)
    .select("id");

  if (error?.code === CHECK_VIOLATION) {
    return { ok: false, error: STAGE_MISMATCH_MESSAGE };
  }
  if (error) {
    logError("updateStage failed", error);
    return { ok: false, error: STAGE_ERROR_MESSAGE };
  }
  if (!data || data.length === 0) return { ok: false, error: GONE_MESSAGE };

  scheduleMetaSync();
  revalidatePath("/admin/crm");
  revalidatePath(`/admin/crm/${id}`);
  return { ok: true };
}

/**
 * Switches a contact between B2C and B2B. Only the type and stage change:
 * the other type's fields stay on the row, hidden, so converting back
 * loses nothing.
 */
export async function convertContactType(
  id: string,
  clientType: ClientType,
  stage: ContactStage
): Promise<ActionResult> {
  await requireModule("leads", "update");

  const parsed = convertSchema.safeParse({ clientType, stage });
  if (!parsed.success) return { ok: false, error: INVALID_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .update({ client_type: parsed.data.clientType, stage: parsed.data.stage })
    .eq("id", id)
    .select("id");

  if (error) {
    logError("convertContactType failed", error);
    return { ok: false, error: CONTACT_ERROR_MESSAGE };
  }
  if (!data || data.length === 0) return { ok: false, error: GONE_MESSAGE };

  scheduleMetaSync();
  revalidatePath("/admin/crm");
  revalidatePath(`/admin/crm/${id}`);
  return { ok: true };
}
