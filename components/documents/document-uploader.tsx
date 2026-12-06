"use client";

import { useRef, useState } from "react";
import { CheckCircle2Icon, UploadIcon } from "lucide-react";

import { TURNSTILE_SITE_KEY, TurnstileWidget } from "@/components/inquiry/turnstile-widget";
import { Button } from "@/components/ui/button";
import { TRAVEL_DOCUMENT_ACCEPT, checkTravelDocument } from "@/lib/crm/documents";

const ERRORS: Record<string, string> = {
  verification_failed: "Please complete the “I'm human” check and try again.",
  verification_unavailable: "We couldn't check that you're human right now. Please try again in a minute.",
  rate_limited: "Too many uploads from your connection. Please try again in an hour.",
  link_closed: "This link no longer works. Message us for a new one.",
  storage_unavailable: "Uploads aren't working right now. Please try again later.",
};
const GENERIC = "Something went wrong uploading. Please try again.";

type Start = { ok: true; uploads: { key: string; url: string; contentType: string }[] } | {
  ok: false;
  error: string;
  message?: string;
  room?: number;
};

/**
 * The customer's side of a "Request documents" link: pick files, pass the
 * human check, upload. Each file goes browser -> private storage directly,
 * then is confirmed (app/api/document-upload).
 */
export function DocumentUploader({ token, room }: { token: string; room: number }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const left = room - uploaded.length;
  // With the human check on, files can't be sent until it has passed.
  const waitingForCheck = Boolean(TURNSTILE_SITE_KEY) && !turnstileToken;

  async function handleFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    setError(null);
    if (waitingForCheck) {
      setError(ERRORS.verification_failed);
      return;
    }

    if (files.length > left) {
      setError(`You can send ${left} more ${left === 1 ? "file" : "files"} with this link.`);
      return;
    }
    for (const file of files) {
      const checked = checkTravelDocument(file);
      if (!checked.ok) {
        setError(`${file.name}: ${checked.error}`);
        return;
      }
    }

    setBusy(files.length === 1 ? files[0].name : `${files.length} files`);
    try {
      const res = await fetch("/api/document-upload/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
          batchId: crypto.randomUUID(),
          turnstileToken: turnstileToken ?? undefined,
          files: files.map((f) => ({ name: f.name, type: f.type, size: f.size })),
        }),
      });
      const start = (await res.json()) as Start;
      if (!start.ok) {
        setError(start.message ?? ERRORS[start.error] ?? GENERIC);
        return;
      }

      for (const [i, file] of files.entries()) {
        const target = start.uploads[i];
        setBusy(file.name);
        const put = await fetch(target.url, {
          method: "PUT",
          headers: { "Content-Type": target.contentType },
          body: file,
        });
        const confirmed = put.ok
          ? await fetch("/api/document-upload/confirm", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ token, key: target.key, fileName: file.name }),
            }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>)
          : { ok: false };
        if (!confirmed.ok) {
          setError(`${file.name}: ${(confirmed.error && ERRORS[confirmed.error]) ?? GENERIC}`);
          return;
        }
        setUploaded((names) => [...names, file.name]);
      }
    } catch {
      setError(GENERIC);
    } finally {
      setBusy(null);
      // Turnstile tokens are single-use.
      setResetSignal((n) => n + 1);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <TurnstileWidget onToken={setTurnstileToken} resetSignal={resetSignal} action="documents" />
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={TRAVEL_DOCUMENT_ACCEPT}
        className="hidden"
        onChange={handleFiles}
        data-testid="document-input"
      />
      <Button
        size="lg"
        className="self-start"
        disabled={busy !== null || left <= 0 || waitingForCheck}
        onClick={() => inputRef.current?.click()}
      >
        <UploadIcon className="size-4" />
        {busy ? `Uploading ${busy}...` : waitingForCheck ? "Checking you're human..." : "Choose files"}
      </Button>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {uploaded.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-900">
          <p className="font-semibold">
            {uploaded.length === 1 ? "1 file received." : `${uploaded.length} files received.`} Thank you!
          </p>
          <ul className="flex flex-col gap-1">
            {uploaded.map((name, i) => (
              <li key={`${name}-${i}`} className="flex items-center gap-2">
                <CheckCircle2Icon className="size-4 shrink-0" />
                <span className="truncate">{name}</span>
              </li>
            ))}
          </ul>
          <p>You can close this page, or add more files.</p>
        </div>
      ) : null}
    </div>
  );
}
