import type { Metadata } from "next";
import { CONTACT_EMAIL, CONTACT_ADDRESS } from "@/lib/constants";
import { buildPageMetadata } from "@/lib/seo/page-metadata";

export const metadata: Metadata = buildPageMetadata({
  title: "Privacy Policy",
  description:
    "How TravelSentro collects, uses, shares, keeps and protects your information, and how to exercise your rights under the Data Privacy Act of 2012.",
  path: "/privacy-policy",
});

// Draft for legal review (security roadmap stage 4). Keep the provider list
// in sync with what the site actually sends data to.
const LAST_UPDATED = "November 29, 2026";

const PROVIDERS: { name: string; what: string }[] = [
  {
    name: "Supabase",
    what: "Our database and staff login. Stores your inquiry, contact details and the messages we send you.",
  },
  {
    name: "Vercel",
    what: "Hosts this website and runs it. Sees your IP address and browser details when you visit.",
  },
  {
    name: "Cloudflare",
    what: "Stores files (tour photos, and contracts or statements we keep for business clients), and runs the “are you human?” check on our inquiry form, which sees your IP address and browser details.",
  },
  {
    name: "Resend",
    what: "Delivers the emails we send you (replies, follow-ups, statements of account).",
  },
  {
    name: "Semaphore",
    what: "Delivers the text messages (SMS) we send you.",
  },
  {
    name: "Meta (Facebook, Messenger, WhatsApp)",
    what: "Carries the conversations you start with us there and the Facebook lead forms you fill in. When you came to us through a Facebook ad, we tell Meta how your inquiry progressed, using a scrambled (hashed) copy of your email and phone number, so our ads reach the right people. The Meta Pixel on this site records which pages you visit.",
  },
  {
    name: "Google Analytics",
    what: "Counts visits and the pages people view, so we can improve the site.",
  },
];

export default function PrivacyPolicyPage() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-12 sm:px-8 lg:py-16">
      <div className="flex flex-col gap-2">
        <h1 className="font-heading text-[28px] leading-[1.2] font-semibold">
          Privacy Policy
        </h1>
        <p className="text-sm text-muted-foreground">
          Last updated: {LAST_UPDATED}
        </p>
      </div>

      <div className="flex flex-col gap-6 text-base leading-[1.6] text-muted-foreground">
        <p>
          This Privacy Policy explains how TravelSentro (&quot;we&quot;,
          &quot;us&quot;) collects, uses, shares, keeps and protects your
          personal information when you browse travelsentro.com or reach out
          to us about a tour package, in line with the Philippine Data
          Privacy Act of 2012 (Republic Act No. 10173).
        </p>

        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            Information we collect
          </h2>
          <ul className="list-disc pl-5 [&>li]:mt-2">
            <li>
              <span className="font-semibold text-foreground">What you tell us.</span>{" "}
              When you inquire through our inquiry form, a Facebook lead form,
              Messenger or WhatsApp: your name, email address, phone number
              and the details of your trip (destination, dates, number of
              travelers and any message you send).
            </li>
            <li>
              <span className="font-semibold text-foreground">Booking records.</span>{" "}
              Quotes and statements of account we prepare for you, payments
              recorded on them, and, for business clients, contracts and
              other documents you share with us.
            </li>
            <li>
              <span className="font-semibold text-foreground">Our contact with you.</span>{" "}
              The emails and text messages we send you, whether you clicked
              the chat buttons in them, and notes our team makes after
              calling or messaging you.
            </li>
            <li>
              <span className="font-semibold text-foreground">Website use.</span>{" "}
              Your IP address and browser details, and the pages you visit
              (through Google Analytics and the Meta Pixel). To limit spam,
              our inquiry form stores a scrambled form of your IP address for
              up to a day, never the address itself.
            </li>
          </ul>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            How we use your information
          </h2>
          <ul className="list-disc pl-5 [&>li]:mt-2">
            <li>To respond to your inquiry and help plan and book your trip.</li>
            <li>
              To keep a record of your inquiry in our customer relationship
              management (CRM) system so our team can follow up with you.
            </li>
            <li>
              To send you email or SMS updates about your inquiry or booking,
              and — only if you haven&apos;t opted out — a few follow-ups
              about it.
            </li>
            <li>
              To keep accounting and tax records of bookings and payments.
            </li>
            <li>
              To protect the site from spam and abuse, and to measure and
              improve our website and ads.
            </li>
          </ul>
          <p>
            We rely on your consent when you send us an inquiry, on what is
            needed to arrange the trip you ask for, on our legal duties (for
            example, keeping tax records), and on our legitimate interest in
            running and protecting our business.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            Who we share it with
          </h2>
          <p>
            We don&apos;t sell your information. We share it only with the
            service providers below, who process it on our behalf to run the
            business, and with the hotels, airlines and tour operators that
            need your details to deliver a trip you book.
          </p>
          <ul className="list-disc pl-5 [&>li]:mt-2">
            {PROVIDERS.map((provider) => (
              <li key={provider.name}>
                <span className="font-semibold text-foreground">{provider.name}:</span>{" "}
                {provider.what}
              </li>
            ))}
          </ul>
          <p>
            Some of these providers store data on servers outside the
            Philippines. We use providers that protect it with security
            measures comparable to those the Data Privacy Act requires.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            How long we keep it
          </h2>
          <ul className="list-disc pl-5 [&>li]:mt-2">
            <li>
              Inquiries that don&apos;t turn into a booking are deleted
              automatically after a set period with no further contact.
            </li>
            <li>
              Quotes, statements of account and payment records are kept as
              long as accounting and tax rules require.
            </li>
            <li>
              Anything else is deleted when you ask us to, unless the law
              requires us to keep it.
            </li>
          </ul>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            How we protect it
          </h2>
          <p>
            Only our staff can see customer records, and each staff member
            sees only the sections their work needs. Every staff login needs
            a password and a code from a phone app. Contracts and statements
            are stored privately and open only through links that expire
            after a few minutes. We record who opens, downloads, messages in
            bulk or deletes customer records.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            Your rights
          </h2>
          <p>Under the Data Privacy Act you have the right to:</p>
          <ul className="list-disc pl-5 [&>li]:mt-2">
            <li>be told how your information is used (this policy);</li>
            <li>see the information we hold about you and get a copy of it;</li>
            <li>have wrong or out-of-date information corrected;</li>
            <li>object to its use, or withdraw your consent, including opting out of follow-ups;</li>
            <li>
              have it deleted or blocked — we remove your details,
              inquiries, messages and files from our systems;
            </li>
            <li>be compensated for damage caused by its misuse; and</li>
            <li>
              file a complaint with the National Privacy Commission
              (privacy.gov.ph).
            </li>
          </ul>
          <p>
            To use any of these rights, contact us using the details below.
            Emails we send you also include an unsubscribe link. If you also
            contacted us through Facebook, Messenger or WhatsApp, those
            conversations are also held by Meta under its own privacy policy.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            Contact us
          </h2>
          <p>
            If you have questions about this policy or how we handle your
            information, or want to use your rights, reach us at{" "}
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="text-primary underline underline-offset-2"
            >
              {CONTACT_EMAIL}
            </a>{" "}
            or at {CONTACT_ADDRESS}.
          </p>
        </section>
      </div>
    </div>
  );
}
