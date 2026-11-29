import type { Metadata } from "next";
import Link from "next/link";
import { format } from "date-fns";

import { DocumentUploader } from "@/components/documents/document-uploader";
import { findOpenRequest, MAX_FILES_PER_REQUEST } from "@/lib/documents/request-token";
import { createServiceClient } from "@/lib/supabase/service";

export const metadata: Metadata = {
  title: "Upload your travel documents | TravelSentro",
  // A private link: never indexed, never shared through a preview.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

/**
 * The page behind a "Request documents" link staff send a customer. No
 * login: the secret in the link is the key. Shows nothing about the
 * customer, so a forwarded link reveals nothing.
 */
export default async function UploadPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const open = await findOpenRequest(createServiceClient(), token);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-6 px-6 py-12 sm:px-8 lg:py-16">
      <div className="flex flex-col gap-2">
        <h1 className="font-heading text-[28px] leading-[1.2] font-semibold">
          Upload your travel documents
        </h1>
        {open ? (
          <p className="text-base leading-[1.5] text-muted-foreground">
            Send TravelSentro Travel and Tours the passport copies or visa documents we asked
            for. Photos (JPG, PNG) and PDFs, up to 20 MB each.
          </p>
        ) : null}
      </div>

      {open ? (
        <>
          <DocumentUploader token={token} room={MAX_FILES_PER_REQUEST - open.uploadCount} />
          <div className="flex flex-col gap-2 rounded-lg bg-muted p-4 text-sm text-muted-foreground">
            <p className="font-semibold text-foreground">How we keep these safe</p>
            <ul className="list-disc pl-5 [&>li]:mt-1">
              <li>Files go to private storage. Only our team can open them.</li>
              <li>We use them only for your booking or visa application.</li>
              <li>They&apos;re deleted automatically 30 days after your trip.</li>
            </ul>
            <p>
              This link works until {format(new Date(open.expiresAt), "MMMM d, yyyy")}. Don&apos;t
              share it. Read our{" "}
              <Link href="/privacy-policy" className="text-primary underline underline-offset-2">
                privacy policy
              </Link>
              .
            </p>
          </div>
        </>
      ) : (
        <div data-testid="link-closed" className="flex flex-col gap-2 rounded-lg border p-4">
          <p className="font-semibold">This link no longer works</p>
          <p className="text-sm text-muted-foreground">
            It has expired, was turned off, or has already been used for {MAX_FILES_PER_REQUEST} files.
            Message us and we&apos;ll send you a new one.
          </p>
        </div>
      )}
    </div>
  );
}
