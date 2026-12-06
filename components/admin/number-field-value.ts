/**
 * What a number <Input> shows: the number, or "" while blank.
 *
 * Pass `form.getValues(field.name)`, not `field.value`. A blank number
 * field is stored as undefined, and react-hook-form shows a field's default
 * in place of undefined, so a cleared field would keep showing its saved
 * number while the form holds nothing.
 */
export function numberFieldValue(stored: unknown): number | "" {
  return typeof stored === "number" && Number.isFinite(stored) ? stored : "";
}
