/** Shared by the lead page and the server: can this upload link still take files? */
export const MAX_FILES_PER_LINK = 20;

export function isRequestOpen(request: {
  disabled_at: string | null;
  expires_at: string;
  upload_count: number;
}): boolean {
  return (
    !request.disabled_at &&
    new Date(request.expires_at).getTime() > Date.now() &&
    request.upload_count < MAX_FILES_PER_LINK
  );
}
