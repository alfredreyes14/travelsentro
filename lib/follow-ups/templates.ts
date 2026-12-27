/**
 * Lead follow-up copy and cadence. Pure (no server imports), so the compose
 * dialog can pre-fill from the same text the daily automation sends.
 *
 * Two sequences, picked by the contact's stage (follow_up_sequence_for() in
 * the lead_follow_ups migration):
 *   no_reply  B2C lead at New who never replied: get them talking
 *   quote     B2C lead at Quotation who went quiet: get them to reserve
 * Contacts at any other stage (and B2B) get no_reply copy when staff
 * follow up by hand.
 *
 * Every follow-up has its own angle. Steps 1-4 are the automatic sequence;
 * follow-ups staff send after that rotate through the sequence's extras.
 * The angles come from real customer chats: travellers are asked how many
 * are going and when, popular departures sell out, people ask about
 * add-ons, surcharges and payment, and reserving needs passport copies.
 *
 * Bodies keep the {{name}} merge tag (lib/crm/messages.ts applyNameTemplate)
 * so staff can edit a pre-filled draft and still send it to many contacts.
 * FollowUpEmail adds the greeting, chat buttons and sign-off around the body.
 */

export const FOLLOW_UP_SEQUENCES = ["no_reply", "quote"] as const;

export type FollowUpSequence = (typeof FOLLOW_UP_SEQUENCES)[number];

export const FOLLOW_UP_SEQUENCE_LABELS: Record<FollowUpSequence, string> = {
  no_reply: "No reply yet",
  quote: "Quote follow-up",
};

export function toFollowUpSequence(value: string | null | undefined): FollowUpSequence {
  return value === "quote" ? "quote" : "no_reply";
}

/** Mirrors follow_up_sequence_for() in SQL. */
export function followUpSequenceFor(
  clientType: string,
  stage: string
): FollowUpSequence {
  return clientType === "b2c" && stage === "quotation" ? "quote" : "no_reply";
}

export type FollowUpTemplate = { subject: string; body: string };

export type FollowUpAngle = {
  /** Short name staff see, e.g. "Travel dates". */
  label: string;
  email: (trip: string) => FollowUpTemplate;
  /** Text message. The tracked chat link is appended on send. */
  sms: string;
  /**
   * Messenger message for leads without an email, sent by staff from the
   * Leads page's Messenger to-do (no link: they're already in the chat).
   */
  messenger: string;
};

/**
 * Days to wait before each automatic step, counted from the previous
 * follow-up (step 1: from when the contact entered the stage). Emails land
 * on day 1, 4, 9 and 19. Leads who never respond stay where they are until
 * staff move them (e.g. to Lost) by hand.
 */
export const FOLLOW_UP_GAP_DAYS = [1, 3, 5, 10] as const;

export const FOLLOW_UP_STEP_COUNT = FOLLOW_UP_GAP_DAYS.length;

type SequenceCopy = {
  /** One per automatic step (FOLLOW_UP_STEP_COUNT). */
  steps: readonly FollowUpAngle[];
  /** Follow-ups staff send after the last step, in rotation. */
  extras: readonly FollowUpAngle[];
};

export const FOLLOW_UP_COPY: Record<FollowUpSequence, SequenceCopy> = {
  no_reply: {
    steps: [
      {
        label: "Group size and dates",
        email: (trip) => ({
          subject: `{{name}}, let's plan ${trip}`,
          body:
            `Thank you for contacting TravelSentro about ${trip}. To find the best options for you, please tell us two things: how many people are traveling, and your preferred travel dates.\n\n` +
            "Message us using either button below and we'll reply with available dates and prices.",
        }),
        sms: "Hi {{name}}! TravelSentro here. How many are traveling, and when? Chat with us for dates and prices:",
        messenger:
          "Hi {{name}}! Thanks for your interest in TravelSentro. To check the best options for you, how many people are traveling, and what are your preferred travel dates?",
      },
      {
        label: "Dates fill up",
        email: (trip) => ({
          subject: "Popular travel dates can fill up early",
          body:
            "Our tours leave on fixed departure dates. Popular dates, especially around holidays, can fill up weeks ahead.\n\n" +
            `Send us your preferred dates for ${trip}. We'll check what's still open or suggest the closest available date.`,
        }),
        sms: "Hi {{name}}, popular tour dates fill up fast. Send us your preferred dates and we'll check slots:",
        messenger:
          "Hi {{name}}, just checking in. Popular tour dates fill up fast, so if you already have dates in mind, send them here and we'll check what's still available.",
      },
      {
        label: "Help choosing",
        email: (trip) => ({
          subject: "Can we help you choose a trip?",
          body:
            `Are you still deciding on ${trip}? Tell us your budget, your travel dates, and who's coming along, and we'll suggest options that fit.\n\n` +
            "It only takes a minute to send us a message.",
        }),
        sms: "Hi {{name}}, not sure which trip fits your budget? Tell us and we'll suggest options. Chat with us:",
        messenger:
          "Hi {{name}}, still deciding? Tell us your budget, your dates and who's coming along, and we'll suggest trips that fit.",
      },
      {
        label: "Last check-in",
        email: (trip) => ({
          subject: "Are you still planning your trip?",
          body:
            `This is our last check-in about ${trip} for now. If you're still interested, message us using either button below and a travel consultant will take it from there.\n\n` +
            "If now isn't the right time, that's completely fine. You can message us anytime when you're ready.",
        }),
        sms: "Hi {{name}}, our last check-in for now from TravelSentro. Still keen on your trip? Chat with us:",
        messenger:
          "Hi {{name}}, this is our last check-in for now. If you're still interested in your trip, just reply here and a travel consultant will take it from there.",
      },
    ],
    extras: [
      {
        label: "Questions answered",
        email: (trip) => ({
          subject: "Do you have questions about your trip?",
          body:
            `If you have questions about ${trip}, we're happy to help. You can ask us what's included, how payment works, or what documents you'll need.\n\n` +
            "Send us a message and a travel consultant will guide you through it.",
        }),
        sms: "Hi {{name}}, questions about inclusions, payment or requirements? TravelSentro can help. Chat with us:",
        messenger:
          "Hi {{name}}, any questions we can answer? Happy to explain what's included, how payment works, or the documents you'll need.",
      },
      {
        label: "Group trip",
        email: () => ({
          subject: "Traveling with family or friends?",
          body:
            "Are you planning to travel with a group? We arrange trips for families, friends, and teams.\n\n" +
            "Tell us who's coming and we'll put together options for your group.",
        }),
        sms: "Hi {{name}}, traveling with family or friends? TravelSentro arranges group trips. Chat with us:",
        messenger:
          "Hi {{name}}, are you traveling with family or friends? We arrange group trips too. Tell us who's coming and we'll put together options.",
      },
      {
        label: "Visa help",
        email: (trip) => ({
          subject: "Need help with a visa?",
          body:
            `If ${trip} needs a visa, we can help with that too, from the list of requirements to your application.\n\n` +
            "Send us a message and we'll guide you through the requirements.",
        }),
        sms: "Hi {{name}}, need a visa for your trip? TravelSentro also helps with visa applications. Chat with us:",
        messenger:
          "Hi {{name}}, if your trip needs a visa, we can help with that too. Just ask here and we'll guide you through the requirements.",
      },
      {
        label: "Plan ahead",
        email: (trip) => ({
          subject: "Planning a long weekend trip?",
          body:
            `If ${trip} is for an upcoming holiday or long weekend, booking early gives you more flights and hotels to choose from.\n\n` +
            "Send us your dates and we'll check what's still open.",
        }),
        sms: "Hi {{name}}, planning for the next holiday or long weekend? Book early for more choices. Chat with us:",
        messenger:
          "Hi {{name}}, planning for the next holiday or long weekend? Booking early gives you more choice of flights and hotels. Send us your dates.",
      },
    ],
  },
  quote: {
    steps: [
      {
        label: "Ready to reserve",
        email: (trip) => ({
          subject: `Ready to reserve ${trip}?`,
          body:
            `Thank you for considering TravelSentro for ${trip}. When you're ready to reserve, send us a passport copy for each traveler. We'll check availability and guide you through the next steps.\n\n` +
            "You can send the copies on Messenger or WhatsApp using the buttons below.",
        }),
        sms: "Hi {{name}}, ready to reserve your trip? Just send passport copies of all travelers on chat:",
        messenger:
          "Hi {{name}}! Ready to reserve your trip? Just send us a passport copy for each traveler here. We'll check availability and guide you through the next steps.",
      },
      {
        label: "Slots are limited",
        email: (trip) => ({
          subject: "Limited slots for your travel date",
          body:
            `Each departure has a limited number of slots, and they can sell out at any time. If you'd like to go ahead with your date for ${trip}, please message us as soon as you can and we'll check availability.\n\n` +
            "If your dates have changed, let us know. We can check other departures too.",
        }),
        sms: "Hi {{name}}, slots for your travel date are limited and can sell out. Chat with us to lock yours in:",
        messenger:
          "Hi {{name}}, slots for your travel date are limited and can sell out anytime. Let us know if you'd like to lock yours in. If your dates changed, we can check other departures too.",
      },
      {
        label: "Questions before booking",
        email: (trip) => ({
          subject: "Questions before you book?",
          body:
            `Before you book ${trip}, you may have questions about optional add-ons, surcharges, what's included, or how payment works.\n\n` +
            "Send us a message and we'll go through them with you.",
        }),
        sms: "Hi {{name}}, questions about add-ons, surcharges or payment before booking? Chat with us:",
        messenger:
          "Hi {{name}}, any questions before you book? Ask us about optional add-ons, surcharges, inclusions or payment, and we'll walk you through it.",
      },
      {
        label: "Last check-in",
        email: (trip) => ({
          subject: "Are you still interested in your quote?",
          body:
            `This is our last check-in about your quote for ${trip}. If you'd still like to go, message us using either button below and we'll check if slots are still available.\n\n` +
            "If your plans have changed, that's completely fine. You can message us anytime when you're ready.",
        }),
        sms: "Hi {{name}}, last check-in on your TravelSentro quote. Still planning to go? Chat with us:",
        messenger:
          "Hi {{name}}, last check-in on your quote. If you'd still like to go, reply here and we'll check if slots are still available. If plans changed, no worries.",
      },
    ],
    extras: [
      {
        label: "Other dates",
        email: (trip) => ({
          subject: "Would other travel dates work better?",
          body:
            `If your original dates for ${trip} no longer work, we may have other departures that do.\n\n` +
            "Tell us which dates you're considering and we'll check slots for you.",
        }),
        sms: "Hi {{name}}, if your dates changed, we may have other departures. Chat with us to check:",
        messenger:
          "Hi {{name}}, if your original dates no longer work, we may have other departures that do. Tell us the dates you're considering.",
      },
      {
        label: "Travel documents",
        email: (trip) => ({
          subject: "Not sure which travel documents you need?",
          body:
            `Are you unsure what documents ${trip} needs, or whether you need a visa? We can help.\n\n` +
            "Send us a message and we'll guide you through the requirements.",
        }),
        sms: "Hi {{name}}, unsure about visas or documents for your trip? TravelSentro can guide you. Chat with us:",
        messenger:
          "Hi {{name}}, not sure what documents or visa your trip needs? We can guide you through the requirements.",
      },
      {
        label: "Adding travelers",
        email: (trip) => ({
          subject: "Is anyone else joining your trip?",
          body:
            `If more family or friends would like to join ${trip}, let us know and we'll check slots for the whole group.\n\n` +
            "Send us the updated number of travelers.",
        }),
        sms: "Hi {{name}}, more people joining your trip? Send us the updated headcount on chat:",
        messenger:
          "Hi {{name}}, are more family or friends joining the trip? Send us the updated number of travelers and we'll check slots for everyone.",
      },
      {
        label: "Plan ahead",
        email: (trip) => ({
          subject: "Would you like to plan for a later date?",
          body:
            `If now isn't the right time for ${trip}, we can plan ahead for an upcoming holiday or long weekend. Booking early gives you more choices.\n\n` +
            "Send us your dates and we'll check what's open.",
        }),
        sms: "Hi {{name}}, planning for the next holiday or long weekend? Book early for more choices. Chat with us:",
        messenger:
          "Hi {{name}}, if now isn't the right time, we can plan ahead for an upcoming holiday or long weekend. Send us your dates anytime.",
      },
    ],
  },
};

/** The angle for a follow-up number (1, 2, ...) in a sequence. */
export function followUpAngle(
  sequence: FollowUpSequence,
  step: number
): FollowUpAngle {
  const { steps, extras } = FOLLOW_UP_COPY[sequence];
  const n = Math.max(1, Math.floor(step));
  if (n <= steps.length) return steps[n - 1];
  return extras[(n - steps.length - 1) % extras.length];
}

function tripPhrase(sequence: FollowUpSequence, packageName?: string | null): string {
  const name = packageName?.trim();
  if (name) return `your ${name} trip`;
  return sequence === "quote" ? "your trip" : "your next trip";
}

export function followUpEmailTemplate(
  sequence: FollowUpSequence,
  step: number,
  packageName?: string | null
): FollowUpTemplate {
  return followUpAngle(sequence, step).email(tripPhrase(sequence, packageName));
}

export function followUpSmsTemplate(sequence: FollowUpSequence, step: number): string {
  return followUpAngle(sequence, step).sms;
}

export function followUpMessengerTemplate(sequence: FollowUpSequence, step: number): string {
  return followUpAngle(sequence, step).messenger;
}

/**
 * Leads reached only on Messenger: Meta lets a Page message someone up to
 * 7 days after their last message, so their sequence is 2 steps (day 1 and
 * day 4).
 */
export const MESSENGER_FOLLOW_UP_GAP_DAYS = [1, 3] as const;
export const MESSENGER_WINDOW_DAYS = 7;

/** Characters the appended link adds: a space plus https://<host>/go/<16-char token>. */
export function trackedLinkLength(origin: string): number {
  return 1 + `${origin}/go/`.length + 16;
}
