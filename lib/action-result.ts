/**
 * Shared Server Action result shape for every actions/*.ts file.
 */
export type ActionResult = { ok: true } | { ok: false; error: string };
