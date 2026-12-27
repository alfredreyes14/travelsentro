import type { SoaLineItem } from "@/components/admin/soa/soa-form-schema";

/** The catch-all that closes the exclusions of every new SOA. */
export const DEFAULT_SOA_EXCLUSION = "Anything not mentioned in the above inclusions.";

/** Ignores case, spacing, a leading asterisk/bullet and a trailing period. */
function normalize(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/^[\s*•·‣▪●○◦–—-]+/, "")
    .replace(/[\s.]+$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

const NORMALIZED_DEFAULT = normalize(DEFAULT_SOA_EXCLUSION);

/** True for an exclusion that says the same thing, however it's punctuated. */
export function isDefaultExclusion(item: Partial<SoaLineItem> | undefined): boolean {
  return item?.section === "exclusion" && normalize(item.description) === NORMALIZED_DEFAULT;
}

export function defaultExclusionLine(): SoaLineItem {
  return { section: "exclusion", kind: "item", description: DEFAULT_SOA_EXCLUSION, priced: false };
}

/**
 * The lines with the default exclusion in them exactly once, last. A copy
 * already there is moved, keeping what staff set on it (e.g. "Optional").
 * For new and imported lines only: a saved SOA is never passed through this
 * just for being opened, so a line staff removed stays removed.
 */
export function withDefaultExclusion(lines: SoaLineItem[]): SoaLineItem[] {
  const existing = lines.find(isDefaultExclusion);
  return [
    ...lines.filter((line) => !isDefaultExclusion(line)),
    existing ? { ...existing, description: DEFAULT_SOA_EXCLUSION } : defaultExclusionLine(),
  ];
}
