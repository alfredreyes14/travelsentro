import type { ChangeEvent } from "react";
import type { ControllerRenderProps } from "react-hook-form";

/**
 * Props for a whole-number <Input> (Qty, Pax): a plain text field that keeps
 * digits only as you type or paste, so "-", "." and "e" never get in.
 */
export function wholeNumberInputProps(
  field: Pick<ControllerRenderProps, "name" | "ref" | "onBlur" | "onChange" | "value">
) {
  const value: unknown = field.value;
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
