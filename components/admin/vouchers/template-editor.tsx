"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { TrashIcon, UploadIcon } from "lucide-react";

import {
  createVoucherTemplate,
  createVoucherTemplateUpload,
  updateVoucherTemplate,
} from "@/actions/voucher-templates";
import {
  MIN_GOOD_DPI,
  TEMPLATE_ALIGNS,
  TEMPLATE_FIELD_KEYS,
  TEMPLATE_FIELD_LABELS,
  TEMPLATE_FIELD_SAMPLES,
  TEMPLATE_FONTS,
  TEMPLATE_FONT_CSS,
  TEMPLATE_FONT_LABELS,
  defaultField,
  fieldBox,
  pageSizePt,
  printDpi,
  widthMmAt300Dpi,
  type TemplateAlign,
  type TemplateField,
  type TemplateFieldKey,
  type TemplateFont,
} from "@/lib/vouchers/template-fields";
import {
  MAX_TEMPLATE_BYTES,
  isTemplateContentType,
  voucherTemplateSchema,
} from "@/lib/vouchers/template-schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** A saved design, as the admin page passes it down. */
export type VoucherTemplateRecord = {
  id: string;
  name: string;
  widthMm: number;
  imageWidth: number;
  imageHeight: number;
  fields: TemplateField[];
  isArchived: boolean;
  /** The admin route that redirects to the private image. */
  imageUrl: string;
};

const GENERIC_ERROR_MESSAGE = "Something went wrong saving the design. Please try again.";
const BAD_FILE_MESSAGE = "Please pick a PNG or JPG image up to 15 MB.";

const FONT_ITEMS = TEMPLATE_FONTS.map((value) => ({ value, label: TEMPLATE_FONT_LABELS[value] }));
const ALIGN_LABELS: Record<TemplateAlign, string> = {
  left: "Starts at the point",
  center: "Centred on the point",
  right: "Ends at the point",
};
const ALIGN_ITEMS = TEMPLATE_ALIGNS.map((value) => ({ value, label: ALIGN_LABELS[value] }));

type LoadedImage = { url: string; width: number; height: number };

function percent(fraction: number): number {
  return Math.round(fraction * 1000) / 10;
}

/**
 * Upload a voucher design (create) or change where its fields print
 * (edit). Click the preview to place the selected field; the preview uses
 * the same layout math as the PDF (lib/vouchers/template-fields.ts).
 */
export function TemplateEditor(
  props:
    | { mode: "create"; onSaved: () => void }
    | { mode: "edit"; template: VoucherTemplateRecord; onSaved: () => void }
) {
  const existing = props.mode === "edit" ? props.template : null;

  const [file, setFile] = useState<File | null>(null);
  const [image, setImage] = useState<LoadedImage | null>(
    existing ? { url: existing.imageUrl, width: existing.imageWidth, height: existing.imageHeight } : null
  );
  const [name, setName] = useState(existing?.name ?? "");
  const [widthMm, setWidthMm] = useState<string>(existing ? String(existing.widthMm) : "");
  const [fields, setFields] = useState<TemplateField[]>(
    existing ? existing.fields : [defaultField("voucher_no")]
  );
  const [selectedKey, setSelectedKey] = useState<TemplateFieldKey | null>(
    existing?.fields[0]?.key ?? "voucher_no"
  );
  const [isSaving, setIsSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // A picked file is previewed from the browser's own copy until saved.
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      setImage({ url, width: img.naturalWidth, height: img.naturalHeight });
      setWidthMm((current) => current || String(widthMmAt300Dpi(img.naturalWidth)));
    };
    img.onerror = () => {
      toast.error("That image couldn't be opened. Please try another file.");
      setFile(null);
    };
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!picked) return;
    if (!isTemplateContentType(picked.type) || picked.size > MAX_TEMPLATE_BYTES) {
      toast.error(BAD_FILE_MESSAGE);
      return;
    }
    setFile(picked);
    if (!name) setName(picked.name.replace(/\.[^.]+$/, "").slice(0, 100));
  }

  function updateField(key: TemplateFieldKey, patch: Partial<TemplateField>) {
    setFields((current) => current.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  }

  function addField(key: TemplateFieldKey) {
    setFields((current) => [...current, defaultField(key)]);
    setSelectedKey(key);
  }

  function removeField(key: TemplateFieldKey) {
    setFields((current) => current.filter((f) => f.key !== key));
    setSelectedKey((current) => (current === key ? null : current));
  }

  const widthNumber = Number(widthMm);
  const hasWidth = widthMm.trim() !== "" && Number.isFinite(widthNumber) && widthNumber > 0;
  const dpi = image && hasWidth ? printDpi(widthNumber, image.width) : null;
  const heightMm = image && hasWidth ? Math.round((widthNumber * image.height) / image.width) : null;
  const unplaced = TEMPLATE_FIELD_KEYS.filter((key) => !fields.some((f) => f.key === key));

  async function handleSave() {
    const parsed = voucherTemplateSchema.safeParse({
      name,
      widthMm: hasWidth ? widthNumber : undefined,
      fields,
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? GENERIC_ERROR_MESSAGE);
      return;
    }

    setIsSaving(true);
    try {
      if (props.mode === "edit") {
        const result = await updateVoucherTemplate(props.template.id, parsed.data);
        if (!result.ok) return void toast.error(result.error);
        toast.success("Design saved.");
        props.onSaved();
        return;
      }

      if (!file) return void toast.error("Please upload the design first.");
      const started = await createVoucherTemplateUpload({ type: file.type, size: file.size });
      if (!started.ok) return void toast.error(started.error);

      const put = await fetch(started.url, {
        method: "PUT",
        headers: { "Content-Type": started.contentType },
        body: file,
      });
      if (!put.ok) return void toast.error("The upload failed. Please try again.");

      const result = await createVoucherTemplate(started.key, parsed.data);
      if (!result.ok) return void toast.error(result.error);
      toast.success("Design added.");
      props.onSaved();
    } catch {
      toast.error(GENERIC_ERROR_MESSAGE);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="flex flex-col gap-3">
        {image ? (
          <>
            <TemplatePreview
              image={image}
              widthMm={hasWidth ? widthNumber : widthMmAt300Dpi(image.width)}
              fields={fields}
              selectedKey={selectedKey}
              onPlace={(x, y) => selectedKey && updateField(selectedKey, { x, y })}
            />
            <p className="text-sm text-muted-foreground">
              {selectedKey
                ? `Click the design to place the ${TEMPLATE_FIELD_LABELS[selectedKey].toLowerCase().replace(/\.$/, "")}. The preview shows a sample.`
                : "Pick a field on the right, then click the design to place it."}
            </p>
          </>
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex aspect-[3/2] w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border text-muted-foreground hover:bg-muted/50"
          >
            <UploadIcon className="size-6" />
            <span className="font-medium">Upload the voucher design</span>
            <span className="text-sm">PNG or JPG, up to 15 MB. Leave the number area blank.</span>
          </button>
        )}
        {props.mode === "create" ? (
          <>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              aria-label="Voucher design image"
              onChange={handleFile}
            />
            {image ? (
              <Button type="button" variant="outline" className="self-start" onClick={() => inputRef.current?.click()}>
                Use a different image
              </Button>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="template-name">Name</Label>
          <Input
            id="template-name"
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            placeholder="Holiday promo 2026"
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="template-width">Printed width (mm)</Label>
          <Input
            id="template-width"
            type="number"
            min={20}
            max={600}
            step={0.1}
            value={widthMm}
            onChange={(e) => setWidthMm(e.target.value)}
          />
          {image && heightMm !== null && dpi !== null ? (
            <p className={dpi < MIN_GOOD_DPI ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
              Prints at {widthNumber} × {heightMm} mm, {dpi} DPI.
              {dpi < MIN_GOOD_DPI ? " That may look blurry; use a larger image or a smaller width." : ""}
            </p>
          ) : null}
          {props.mode === "edit" ? (
            <p className="text-sm text-muted-foreground">
              Changes also apply when vouchers already made on this design are downloaded again.
            </p>
          ) : null}
        </div>

        {fields.map((field) => (
          <FieldControls
            key={field.key}
            field={field}
            selected={selectedKey === field.key}
            onSelect={() => setSelectedKey(field.key)}
            onChange={(patch) => updateField(field.key, patch)}
            onRemove={() => removeField(field.key)}
          />
        ))}

        {unplaced.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {unplaced.map((key) => (
              <Button key={key} type="button" variant="outline" size="sm" onClick={() => addField(key)}>
                Add {TEMPLATE_FIELD_LABELS[key].toLowerCase()}
              </Button>
            ))}
          </div>
        ) : null}

        <Button type="button" size="lg" disabled={isSaving || !image} onClick={handleSave} className="mt-2">
          {isSaving ? "Saving..." : props.mode === "edit" ? "Save Changes" : "Add Design"}
        </Button>
      </div>
    </div>
  );
}

function FieldControls({
  field,
  selected,
  onSelect,
  onChange,
  onRemove,
}: {
  field: TemplateField;
  selected: boolean;
  onSelect: () => void;
  onChange: (patch: Partial<TemplateField>) => void;
  onRemove: () => void;
}) {
  const id = `field-${field.key}`;
  return (
    <fieldset
      className={`flex flex-col gap-3 rounded-lg border p-3 ${selected ? "border-primary ring-1 ring-primary" : "border-border"}`}
      onFocus={onSelect}
      onClick={onSelect}
    >
      <legend className="sr-only">{TEMPLATE_FIELD_LABELS[field.key]}</legend>
      <div className="flex items-center justify-between">
        <span className="font-medium">{TEMPLATE_FIELD_LABELS[field.key]}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove ${TEMPLATE_FIELD_LABELS[field.key].toLowerCase()}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <TrashIcon />
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-x`}>Across (%)</Label>
          <Input
            id={`${id}-x`}
            type="number"
            min={0}
            max={100}
            step={0.1}
            value={percent(field.x)}
            onChange={(e) => {
              const v = e.target.valueAsNumber;
              if (Number.isFinite(v)) onChange({ x: Math.min(1, Math.max(0, v / 100)) });
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-y`}>Down (%)</Label>
          <Input
            id={`${id}-y`}
            type="number"
            min={0}
            max={100}
            step={0.1}
            value={percent(field.y)}
            onChange={(e) => {
              const v = e.target.valueAsNumber;
              if (Number.isFinite(v)) onChange({ y: Math.min(1, Math.max(0, v / 100)) });
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-size`}>Size (pt)</Label>
          <Input
            id={`${id}-size`}
            type="number"
            min={4}
            max={200}
            step={0.5}
            value={field.fontSize}
            onChange={(e) => {
              const v = e.target.valueAsNumber;
              if (Number.isFinite(v)) onChange({ fontSize: v });
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-color`}>Colour</Label>
          <Input
            id={`${id}-color`}
            type="color"
            className="h-9 p-1"
            value={field.color}
            onChange={(e) => onChange({ color: e.target.value })}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <Label>Font</Label>
        <Select items={FONT_ITEMS} value={field.font} onValueChange={(v) => onChange({ font: v as TemplateFont })}>
          <SelectTrigger className="w-full" aria-label="Font">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FONT_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <Label>Text position</Label>
        <Select items={ALIGN_ITEMS} value={field.align} onValueChange={(v) => onChange({ align: v as TemplateAlign })}>
          <SelectTrigger className="w-full" aria-label="Text position">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ALIGN_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </fieldset>
  );
}

/**
 * The design with the fields drawn on it, scaled to fit. Font sizes are
 * points on the printed voucher, so they scale with the preview's width.
 */
export function TemplatePreview({
  image,
  widthMm,
  fields,
  selectedKey = null,
  onPlace,
  sampleValues = TEMPLATE_FIELD_SAMPLES,
}: {
  image: LoadedImage;
  widthMm: number;
  fields: TemplateField[];
  selectedKey?: TemplateFieldKey | null;
  onPlace?: (x: number, y: number) => void;
  sampleValues?: Record<TemplateFieldKey, string>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [displayWidth, setDisplayWidth] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setDisplayWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pagePt = pageSizePt(widthMm, image);
  const pagePx = { width: displayWidth, height: (displayWidth * image.height) / image.width };
  const scale = pagePt.width > 0 ? displayWidth / pagePt.width : 0;

  function handleClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!onPlace) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    onPlace(Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y)));
  }

  return (
    <div
      ref={ref}
      data-testid="template-preview"
      onClick={handleClick}
      className={`relative w-full overflow-hidden rounded-lg border border-border bg-muted ${onPlace ? "cursor-crosshair" : ""}`}
      style={{ aspectRatio: `${image.width} / ${image.height}` }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a private, short-lived link or a local file: next/image can't optimise either */}
      <img src={image.url} alt="" className="pointer-events-none absolute inset-0 size-full select-none" draggable={false} />
      {displayWidth > 0
        ? fields.map((field) => {
            const box = fieldBox(field, pagePx, scale);
            const font = TEMPLATE_FONT_CSS[field.font];
            return (
              <div key={field.key}>
                <div
                  className="pointer-events-none absolute whitespace-nowrap"
                  style={{
                    left: box.left,
                    top: box.top,
                    width: box.width,
                    fontSize: box.fontSize,
                    lineHeight: 1,
                    textAlign: box.textAlign,
                    color: field.color,
                    fontFamily: font.fontFamily,
                    fontWeight: font.fontWeight,
                  }}
                >
                  {sampleValues[field.key]}
                </div>
                {selectedKey === field.key ? (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-primary shadow"
                    style={{ left: field.x * pagePx.width, top: field.y * pagePx.height }}
                  />
                ) : null}
              </div>
            );
          })
        : null}
    </div>
  );
}
