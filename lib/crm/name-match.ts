/**
 * "Is this Messenger chat probably that lead?" by name, for chats that hold
 * no email or phone to match on. Only a hint for staff: nothing is linked
 * automatically on a name.
 *
 * Two names match when, ignoring case, accents and punctuation, they have
 * the same first and last word ("Ana Reyes" = "ana marie reyes").
 */

function words(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function namesMatch(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (x.length === 0 || y.length === 0) return false;
  if (x.length === 1 || y.length === 1) return x.join(" ") === y.join(" ");
  return x[0] === y[0] && x[x.length - 1] === y[y.length - 1];
}

/** The leads (with no chat linked yet) whose name matches the chat's. */
export function likelyLeads<T extends { name: string; hasChat: boolean }>(
  chatName: string | null,
  leads: readonly T[]
): T[] {
  if (!chatName) return [];
  return leads.filter((lead) => !lead.hasChat && namesMatch(chatName, lead.name));
}
