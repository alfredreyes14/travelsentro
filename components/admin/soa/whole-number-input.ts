import type { ChangeEvent } from "react";
import type { ControllerRenderProps } from "react-hook-form";

/**
 * Props for a whole-number <Input> (Qty, Pax): a plain text field that keeps
 * digits only as you type or paste, so "-", "." and "e" never get in.
 *
 * `stored` must be `form.getValues(field.name)`, not `field.value`: a blank
 * field is stored as undefined, and react-hook-form shows a field's default
 * in place of undefined, so a cleared field would show its old number while
 * the form holds nothing (and refuses to save).
 */
export function wholeNumberInputProps(
  field: Pick<ControllerRenderProps, "name" | "ref" | "onBlur" | "onChange">,
  stored: unknown
) {
  const value = stored;
  return {
    name: field.name,
    ref: field.ref,
    onBlur: field.onBlur,
    value: typeof value === "number" && Number.isFinite(value) ? String(value) : "",
    type: "text" as const,
    inputMode: "numeric" as const,
    pattern: "[0-9]*",
    autoComplete: "off",
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const digits = event.target.value.replace(/\D/g, "");
      field.onChange(digits === "" ? undefined : Number(digits));
    },
  };
}
