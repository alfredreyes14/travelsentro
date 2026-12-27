import { Body, Container, Head, Heading, Html, Preview, Text } from "react-email";

import { buildMessengerLink } from "@/lib/messenger/link";
import { buildWhatsAppLink } from "@/lib/whatsapp";

/**
 * Customer-facing auto-reply email (AUTO-01) -- first React Email template
 * in this project. Kept visually simple per 03-UI-SPEC.md's Scope Note
 * (navy/marigold/sand accents, no pixel-level contract enforced).
 */
export function AutoReplyEmail({
  name,
  packageName,
}: {
  name: string;
  packageName?: string;
}) {
  const whatsappLink = buildWhatsAppLink(packageName ?? "my trip");

  return (
    <Html>
      <Head />
      <Preview>
        Thank you for contacting TravelSentro. We&apos;ll be in touch soon.
      </Preview>
      <Body style={{ backgroundColor: "#FAF7F2", fontFamily: "sans-serif" }}>
        <Container
          style={{
            backgroundColor: "#FFFFFF",
            padding: "32px",
            borderRadius: "8px",
          }}
        >
          <Heading style={{ color: "#021F4A", fontSize: "24px" }}>
            Hi {name},
          </Heading>
          <Text style={{ color: "#021F4A", fontSize: "16px" }}>
            Thank you for contacting TravelSentro. We&apos;ve received your
            inquiry{packageName ? ` about ${packageName}` : ""}, and a member of
            our team will follow up with you soon.
          </Text>
          <Text style={{ color: "#021F4A", fontSize: "16px" }}>
            If you&apos;d like a faster reply, message us on{" "}
            <a href={whatsappLink} style={{ color: "#F49314" }}>
              WhatsApp
            </a>{" "}
            or{" "}
            <a href={buildMessengerLink()} style={{ color: "#F49314" }}>
              Messenger
            </a>
            .
          </Text>
          <Text style={{ color: "#6B7280", fontSize: "14px" }}>The TravelSentro Team</Text>
        </Container>
      </Body>
    </Html>
  );
}

export default AutoReplyEmail;
