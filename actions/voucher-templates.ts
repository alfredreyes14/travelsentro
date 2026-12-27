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
import { readImageInfo, type ImageInfo } from "@/lib/vouchers/image-size";
import { BACK_SHAPE_MESSAGE, sameShape } from "@/lib/vouchers/template-fields";
import {
  MAX_TEMPLATE_BYTES,
  MISSING_BACK_MESSAGE,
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
 * Step 1 of saving a design's images: a URL the browser PUTs one image to.
 * It goes straight to the private bucket, never through this app (Vercel
 * caps a request body at 4.5 MB). createVoucherTemplate() or
 * updateVoucherTemplate() then checks what actually arrived.
 */
export async function createVoucherTemplateUpload(file: {
  type: string;
  size: number;
}): Promise<TemplateUploadStart> {
  // "update" too: the back can be added to an older, front-only design.
  await requireModule("vouchers", ["create", "update"]);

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

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Whether these are fresh uploads: well-formed, different, and not already
 * a saved design's image. Checked before anything else, because a refused
 * upload is deleted and that must never remove a saved design's image.
 */
async function areUnusedKeys(supabase: SupabaseServerClient, keys: string[]): Promise<boolean> {
  if (!keys.every((key) => typeof key === "string" && KEY_RE.test(key))) return false;
  if (new Set(keys).size !== keys.length) return false;

  const [fronts, backs] = await Promise.all([
    supabase.from("voucher_templates").select("id").in("storage_key", keys).limit(1),
    supabase.from("voucher_templates").select("id").in("back_storage_key", keys).limit(1),
  ]);
  const error = fronts.error ?? backs.error;
  if (error) {
    logError("Voucher design key check failed", error);
    return false;
  }
  return fronts.data?.length === 0 && backs.data?.length === 0;
}

async function removeUploads(keys: string[]): Promise<void> {
  await Promise.all(
    keys.map((key) =>
      deletePrivateObject(key).catch((err) => logError("Orphaned voucher design", err, { storageKey: key }))
    )
  );
}

/**
 * An uploaded image's type and pixel size, read from the stored image
 * itself.
 */
async function readUpload(
  key: string
): Promise<{ ok: true; image: ImageInfo } | { ok: false; error: string }> {
  try {
    const stored = await headObject(key);
    if (!stored) return { ok: false, error: "The upload didn't finish. Please try again." };
    if (stored.size <= 0 || stored.size > MAX_TEMPLATE_BYTES) {
      return { ok: false, error: BAD_FILE_MESSAGE };
    }
    const image = readImageInfo(await getPrivateObjectBytes(key));
    return image ? { ok: true, image } : { ok: false, error: BAD_FILE_MESSAGE };
  } catch (err) {
    logError("Reading voucher design failed", err, { storageKey: key });
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
}

/**
 * Step 2: records the design, front and back. If either image is refused,
 * or saving fails, both uploads are deleted.
 */
export async function createVoucherTemplate(
  keys: { front: string; back: string },
  values: VoucherTemplateValues
): Promise<ActionResult & { id?: string }> {
  const profile = await requireModule("vouchers", "create");

  const parsed = voucherTemplateSchema.safeParse(values);
  const supabase = await createClient();
  const uploads = [keys?.front, keys?.back];
  if (!parsed.success || !(await areUnusedKeys(supabase, uploads))) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const [front, back] = await Promise.all(uploads.map(readUpload));
  if (!front.ok || !back.ok) {
    await removeUploads(uploads);
    return { ok: false, error: !front.ok ? front.error : !back.ok ? back.error : GENERIC_ERROR_MESSAGE };
  }
  if (!sameShape(front.image, back.image)) {
    await removeUploads(uploads);
    return { ok: false, error: BACK_SHAPE_MESSAGE };
  }

  const { data, error } = await supabase
    .from("voucher_templates")
    .insert({
      name: parsed.data.name,
      storage_key: keys.front,
      content_type: front.image.contentType,
      image_width: front.image.width,
      image_height: front.image.height,
      back_storage_key: keys.back,
      back_content_type: back.image.contentType,
      back_image_width: back.image.width,
      back_image_height: back.image.height,
      width_mm: Math.round(parsed.data.widthMm * 10) / 10,
      fields: parsed.data.fields,
      created_by_name: profile.name,
    })
    .select("id")
    .single();

  if (error || !data) {
    logError("createVoucherTemplate insert failed", error);
    await removeUploads(uploads);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/vouchers");
  return { ok: true, id: data.id };
}

/**
 * Changes a design's name, printed width and field placement. Saved images
 * never change (the database keeps them): a new image is a new design. The
 * one exception is `backKey`, which adds the back to a design from before
 * backs were required; such a design can't be saved without it. Vouchers
 * already made on this design print with the change.
 */
export async function updateVoucherTemplate(
  id: string,
  values: VoucherTemplateValues,
  backKey?: string
): Promise<ActionResult> {
  await requireModule("vouchers", "update");

  const parsed = voucherTemplateSchema.safeParse(values);
  if (!idSchema.safeParse(id).success || !parsed.success) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const supabase = await createClient();
  if (backKey !== undefined && !(await areUnusedKeys(supabase, [backKey]))) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  const uploads = backKey !== undefined ? [backKey] : [];
  const refuse = async (error: string): Promise<ActionResult> => {
    await removeUploads(uploads);
    return { ok: false, error };
  };

  const { data: current, error: currentError } = await supabase
    .from("voucher_templates")
    .select("image_width, image_height, back_storage_key")
    .eq("id", id)
    .maybeSingle();
  if (currentError || !current) {
    if (currentError) logError("updateVoucherTemplate read failed", currentError);
    return refuse(GENERIC_ERROR_MESSAGE);
  }

  let backPatch = {};
  if (backKey !== undefined) {
    if (current.back_storage_key) {
      return refuse("This design already has a back. Please reload the page.");
    }
    const back = await readUpload(backKey);
    if (!back.ok) return refuse(back.error);
    if (!sameShape({ width: current.image_width, height: current.image_height }, back.image)) {
      return refuse(BACK_SHAPE_MESSAGE);
    }
    backPatch = {
      back_storage_key: backKey,
      back_content_type: back.image.contentType,
      back_image_width: back.image.width,
      back_image_height: back.image.height,
    };
  } else if (!current.back_storage_key) {
    return { ok: false, error: MISSING_BACK_MESSAGE };
  }

  let query = supabase
    .from("voucher_templates")
    .update({
      name: parsed.data.name,
      width_mm: Math.round(parsed.data.widthMm * 10) / 10,
      fields: parsed.data.fields,
      ...backPatch,
    })
    .eq("id", id);
  // If someone else added a back meanwhile, theirs stays.
  if (backKey !== undefined) query = query.is("back_storage_key", null);
  const { data, error } = await query.select("id");

  if (error || !data?.length) {
    if (error) logError("updateVoucherTemplate failed", error);
    return refuse(GENERIC_ERROR_MESSAGE);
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
