import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CONTACT_EMAIL, CONTACT_ADDRESS } from "@/lib/constants";
import { buildPageMetadata } from "@/lib/seo/page-metadata";

export const metadata: Metadata = buildPageMetadata({
  title: "Privacy Policy",
  description:
    "How TravelSentro collects, uses, shares, keeps and protects your information, and how to exercise your rights under the Data Privacy Act of 2012.",
  path: "/privacy-policy",
});

// Written to cover what Section 16 of the Data Privacy Act (RA 10173) says
// people must be told. Keep the provider list in sync with what the site
// actually sends data to, and the retention text in sync with
// Settings -> Data Clean-up and docs/data-retention-policy.md.
const LAST_UPDATED = "December 9, 2026";

const PROVIDERS: { name: string; what: string }[] = [
  {
    name: "Supabase",
    what: "Our database and staff login. Stores your inquiry, contact details and the messages we send you.",
  },
  {
    name: "Vercel",
    what: "Hosts this website. Sees your IP address and browser details when you visit.",
  },
  {
    name: "Cloudflare",
    what: "Stores files (such as contracts and statements of account), and runs the “are you human?” check on our inquiry form, which sees your IP address and browser details.",
  },
  {
    name: "Resend",
    what: "Delivers the emails we send you.",
  },
  {
    name: "Semaphore",
    what: "Delivers the text messages (SMS) we send you.",
  },
  {
    name: "Meta (Facebook, Messenger, WhatsApp)",
    what: "Carries the chats you start with us and the Facebook lead forms you fill in. If you found us through a Facebook ad, we tell Meta how your inquiry went, using a scrambled (hashed) copy of your email and phone number, so our ads reach people like you. The Meta Pixel on this site records which pages you visit.",
  },
  {
    name: "Google Analytics",
    what: "Counts visits and the pages people view, so we can improve the site.",
  },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-heading text-lg font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Term({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-foreground">{children}</span>;
}

const list = "list-disc pl-5 [&>li]:mt-2";
const link = "text-primary underline underline-offset-2";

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
          TravelSentro Travel and Tours (&quot;TravelSentro&quot;, &quot;we&quot;,
          &quot;us&quot;), of {CONTACT_ADDRESS},
          is responsible for the personal information you share with us. This
          policy explains what we collect, why, who sees it, how long we keep
          it and what you can ask us to do with it, as required by the
          Philippine Data Privacy Act of 2012 (Republic Act No. 10173).
        </p>

        <Section title="What we collect">
          <ul className={list}>
            <li>
              <Term>Your inquiry.</Term> When you contact us through our
              website form, a Facebook lead form, Messenger, WhatsApp, email or
              phone: your name, email address, phone number and your trip
              details (destination, dates, number of travelers and your
              messages).
            </li>
            <li>
              <Term>Travel documents.</Term> To book a trip or help with a
              visa: passport copies, birth dates, nationality and, for visas,
              the supporting documents the embassy asks for (for example
              photos, bank certificates or certificates of employment). Some
              of these are <em>sensitive personal information</em> under the
              law, so we ask for them only when needed and use them only for
              your booking or application. We send you a private upload link
              for them, so they don&apos;t have to go through chat or email.
            </li>
            <li>
              <Term>Booking records.</Term> Quotes and statements of account
              we prepare for you and the payments recorded on them. For
              business clients, contracts and related documents.
            </li>
            <li>
              <Term>Our contact with you.</Term> The emails and texts we send
              you, whether you tapped the chat buttons in them, and notes our
              team makes after a call or chat.
            </li>
            <li>
              <Term>Website use.</Term> Your IP address, browser details and
              the pages you visit (see &quot;Cookies and tracking&quot;).
            </li>
          </ul>
          <p>
            If you book for other people, such as family members or children,
            please make sure they (or, for children, their parent or guardian)
            agree to you sharing their details with us.
          </p>
        </Section>

        <Section title="Why we use it">
          <ul className={list}>
            <li>To answer your inquiry and plan, book and manage your trip.</li>
            <li>To apply for visas you ask us to help with.</li>
            <li>
              To send you updates about your inquiry or booking by email, SMS
              or chat, and a few follow-ups if you haven&apos;t replied. You
              can opt out any time.
            </li>
            <li>To keep records of bookings and payments.</li>
            <li>
              To protect our website from spam and abuse, and to measure and
              improve our website and ads.
            </li>
          </ul>
          <p>
            We do this because you asked us to (your consent), because it is
            needed to provide the trip or service you requested, because the
            law requires it, or because we have a legitimate interest in
            running and protecting our business.
          </p>
        </Section>

        <Section title="What is automated">
          <ul className={list}>
            <li>
              Follow-up emails go out automatically on a schedule if you
              haven&apos;t replied to us.
            </li>
            <li>
              Inquiries that didn&apos;t lead to a booking are deleted
              automatically (see &quot;How long we keep it&quot;).
            </li>
            <li>
              If you came from a Facebook ad, your inquiry&apos;s progress is
              shared with Meta to improve our ads (see below).
            </li>
          </ul>
          <p>
            No decision about you, such as whether we can serve you or at
            what price, is made by a computer alone. A person on our team
            always decides.
          </p>
        </Section>

        <Section title="Who we share it with">
          <p>
            We never sell your information. We share it only with:
          </p>
          <ul className={list}>
            <li>
              <Term>Travel partners</Term> who need it to deliver what you
              booked, such as airlines, hotels, tour operators, and embassies,
              consulates or visa centers for visa applications.
            </li>
            <li>
              <Term>Service providers</Term> that run our systems for us and
              may use your information only for that:
              <ul className="mt-2 list-[circle] pl-5 [&>li]:mt-1">
                {PROVIDERS.map((provider) => (
                  <li key={provider.name}>
                    <Term>{provider.name}:</Term> {provider.what}
                  </li>
                ))}
              </ul>
            </li>
            <li>
              <Term>Government authorities</Term>, only when the law requires
              it.
            </li>
          </ul>
          <p>
            Some of these companies, and the embassies of the countries you
            travel to, keep data outside the Philippines. We choose providers
            that protect it to a standard comparable to the Data Privacy Act.
          </p>
        </Section>

        <Section title="Cookies and tracking">
          <p>
            Our website uses cookies from Google Analytics (to count visits)
            and the Meta Pixel (to measure and target our Facebook ads). You
            can block or delete cookies in your browser settings, use the{" "}
            <a href="https://tools.google.com/dlpage/gaoptout" className={link}>
              Google Analytics opt-out add-on
            </a>
            , and control Facebook ads in your{" "}
            <a href="https://www.facebook.com/adpreferences" className={link}>
              Facebook ad preferences
            </a>
            . The site works without these cookies.
          </p>
        </Section>

        <Section title="How long we keep it">
          <ul className={list}>
            <li>
              <Term>Inquiries that don&apos;t lead to a booking:</Term> deleted
              12 months after being closed with no further contact.
            </li>
            <li>
              <Term>Passport copies and visa documents:</Term> deleted
              automatically 30 days after your trip ends.
            </li>
            <li>
              <Term>Booking records</Term> (quotes, statements, payments):
              kept until you ask us to delete them. Confirmed bookings,
              including ones later cancelled, are kept for accounting and tax
              records, without your name or contact details.
            </li>
            <li>
              <Term>Spam protection:</Term> our inquiry form keeps a scrambled
              form of your IP address for up to a day, never the address
              itself.
            </li>
            <li>
              <Term>Our record of who on our team opened, downloaded or
              messaged your records:</Term> deleted after 6 months.
            </li>
            <li>
              <Term>System records</Term> of our automatic Facebook lead
              imports and follow-up emails: deleted after 30 days.
            </li>
          </ul>
        </Section>

        <Section title="How we protect it">
          <p>
            Only our staff can see customer records, and each staff member
            sees only what their work needs. Every staff login needs a
            password and a code from a phone app. Documents are stored
            privately and open only through links that expire within minutes.
            We keep a record of who opens, downloads, bulk-messages or deletes
            customer records.
          </p>
          <p>
            If a data breach puts you at real risk, we will tell you and the
            National Privacy Commission within 72 hours of finding out, as the
            law requires.
          </p>
        </Section>

        <Section title="Your rights">
          <p>Under the Data Privacy Act you can:</p>
          <ul className={list}>
            <li>know how your information is used (this policy);</li>
            <li>see the information we hold about you and get a copy;</li>
            <li>get a copy in a common electronic format to take elsewhere;</li>
            <li>have wrong or outdated information corrected;</li>
            <li>
              object to how we use it or withdraw your consent, including
              stopping follow-ups (every marketing email has an unsubscribe
              link);
            </li>
            <li>
              have it deleted. We remove your details, inquiries, messages,
              documents, quotes and statements from our systems. For bookings
              you confirmed (even if later cancelled), we keep the amounts,
              dates and payments for
              accounting and tax records, with your name and contact details
              removed;
            </li>
            <li>be compensated for damage caused by its misuse; and</li>
            <li>
              complain to the National Privacy Commission at{" "}
              <a href="https://privacy.gov.ph" className={link}>
                privacy.gov.ph
              </a>
              .
            </li>
          </ul>
          <p>
            To use any of these rights, email our Data Protection Officer
            (below). We may ask you to confirm your identity first. Chats you
            had with us on Facebook, Messenger or WhatsApp are also stored by
            Meta under{" "}
            <a href="https://www.facebook.com/privacy/policy" className={link}>
              its own privacy policy
            </a>
            .
          </p>
        </Section>

        <Section title="Changes to this policy">
          <p>
            We may update this policy when our services or the law change.
            The date at the top shows the latest version. If a change affects
            how we use information you already gave us, we will tell you
            before it applies.
          </p>
        </Section>

        <Section title="Contact our Data Protection Officer">
          <p>
            For questions about this policy, or to use your rights, email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className={link}>
              {CONTACT_EMAIL}
            </a>{" "}
            with &quot;Data Privacy&quot; in the subject, or write to us at{" "}
            {CONTACT_ADDRESS}.
          </p>
        </Section>
      </div>
    </div>
  );
}
