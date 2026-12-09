"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireModule } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import {
  deletePrivateObject,
  getPrivateObjectBytes,
  headObject,
  presignUpload,
} from "@/lib/storage/r2-private";
import { readImageInfo } from "@/lib/vouchers/image-size";
import {
  MAX_TEMPLATE_BYTES,
  TEMPLATE_KEY_PREFIX,
  isTemplateContentType,
  voucherTemplateSchema,
  type VoucherTemplateValues,
} from "@/lib/vouchers/template-schema";
import { logError } from "@/lib/log";

const GENERIC_ERROR_MESSAGE = "Something went wrong saving the design. Please try again.";
const BAD_FILE_MESSAGE = "Please upload a PNG or JPG image up to 15 MB.";

const idSchema = z.uuid();
const KEY_RE = new RegExp(`^${TEMPLATE_KEY_PREFIX}[0-9a-f-]{36}\\.(png|jpg)$`);

export type TemplateUploadStart =
  | { ok: true; url: string; key: string; contentType: string }
  | { ok: false; error: string };

/**
 * Step 1 of saving a new design: a URL the browser PUTs the image to. The
 * image goes straight to the private bucket, never through this app
 * (Vercel caps a request body at 4.5 MB). createVoucherTemplate() then
 * checks what actually arrived.
 */
export async function createVoucherTemplateUpload(file: {
  type: string;
  size: number;
}): Promise<TemplateUploadStart> {
  await requireModule("vouchers", "create");

  const type = String(file?.type ?? "");
  const size = Number(file?.size);
  if (!isTemplateContentType(type) || !(size > 0) || size > MAX_TEMPLATE_BYTES) {
    return { ok: false, error: BAD_FILE_MESSAGE };
  }

  const key = `${TEMPLATE_KEY_PREFIX}${randomUUID()}.${type === "image/png" ? "png" : "jpg"}`;
  try {
    return { ok: true, url: await presignUpload(key, type), key, contentType: type };
  } catch (err) {
    logError("createVoucherTemplateUpload failed", err);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
}

/**
 * Step 2: records the design. Its type and pixel size are read from the
 * stored image itself; an image that isn't a real PNG/JPG, or is too big,
 * is deleted instead of saved.
 */
export async function createVoucherTemplate(
  key: string,
  values: VoucherTemplateValues
): Promise<ActionResult & { id?: string }> {
  const profile = await requireModule("vouchers", "create");

  const parsed = voucherTemplateSchema.safeParse(values);
  if (typeof key !== "string" || !KEY_RE.test(key) || !parsed.success) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const removeStored = () =>
    deletePrivateObject(key).catch((err) => logError("Orphaned voucher design", err, { storageKey: key }));

  let image: ReturnType<typeof readImageInfo>;
  try {
    const stored = await headObject(key);
    if (!stored) return { ok: false, error: "The upload didn't finish. Please try again." };
    if (stored.size <= 0 || stored.size > MAX_TEMPLATE_BYTES) {
      await removeStored();
      return { ok: false, error: BAD_FILE_MESSAGE };
    }
    image = readImageInfo(await getPrivateObjectBytes(key));
  } catch (err) {
    logError("createVoucherTemplate read failed", err);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  if (!image) {
    await removeStored();
    return { ok: false, error: BAD_FILE_MESSAGE };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("voucher_templates")
    .insert({
      name: parsed.data.name,
      storage_key: key,
      content_type: image.contentType,
      image_width: image.width,
      image_height: image.height,
      width_mm: Math.round(parsed.data.widthMm * 10) / 10,
      fields: parsed.data.fields,
      created_by_name: profile.name,
    })
    .select("id")
    .single();

  if (error || !data) {
    logError("createVoucherTemplate insert failed", error);
    await removeStored();
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/vouchers");
  return { ok: true, id: data.id };
}

/**
 * Changes a design's name, printed width and field placement. The image
 * itself never changes (the database keeps it): a new image is a new
 * design. Vouchers already made on this design print with the change.
 */
export async function updateVoucherTemplate(
  id: string,
  values: VoucherTemplateValues
): Promise<ActionResult> {
  await requireModule("vouchers", "update");

  const parsed = voucherTemplateSchema.safeParse(values);
  if (!idSchema.safeParse(id).success || !parsed.success) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("voucher_templates")
    .update({
      name: parsed.data.name,
      width_mm: Math.round(parsed.data.widthMm * 10) / 10,
      fields: parsed.data.fields,
    })
    .eq("id", id)
    .select("id");

  if (error || !data?.length) {
    if (error) logError("updateVoucherTemplate failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/vouchers");
  return { ok: true };
}

/**
 * Archived designs can't be picked for new vouchers; vouchers already on
 * them still print.
 */
export async function setVoucherTemplateArchived(
  id: string,
  archived: boolean
): Promise<ActionResult> {
  await requireModule("vouchers", "update");

  if (!idSchema.safeParse(id).success || typeof archived !== "boolean") {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("voucher_templates")
    .update({ is_archived: archived })
    .eq("id", id)
    .select("id");

  if (error || !data?.length) {
    if (error) logError("setVoucherTemplateArchived failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/vouchers");
  return { ok: true };
}
