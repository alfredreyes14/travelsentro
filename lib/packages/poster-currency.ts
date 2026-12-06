import type { PosterExtraction } from "@/lib/packages/poster-prompt";
import { usdToPhp } from "@/lib/currency/usd-rate";

export type PosterCurrencyResult = {
  /** The poster with every price in PHP (or blanked when it couldn't be). */
  data: PosterExtraction;
  /** A sentence for the admin when prices were converted or blanked. */
  note: string | null;
};

const convert = (amount: number | null, rate: number) =>
  amount === null || !Number.isFinite(amount) ? null : usdToPhp(amount, rate);

function formatRate(rate: number): string {
  return `₱${rate.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}

/**
 * Turns a USD poster's prices into PHP with the rate from Settings >
 * Variables > USD Conversion. PHP (or unknown-currency) posters pass
 * through untouched. With a USD poster and no rate, prices are blanked
 * rather than imported as if they were pesos. Pure: no I/O.
 */
export function convertPosterToPhp(
  raw: PosterExtraction,
  usdRate: number | null
): PosterCurrencyResult {
  if (raw.currency !== "USD") return { data: raw, note: null };

  const hasPrice =
    raw.pricePerPax !== null ||
    raw.originalPricePerPax !== null ||
    raw.travelDates.some((d) => d.additionalFee !== null);
  if (!hasPrice) return { data: raw, note: null };

  if (usdRate === null || !(usdRate > 0)) {
    return {
      data: {
        ...raw,
        pricePerPax: null,
        originalPricePerPax: null,
        travelDates: raw.travelDates.map((d) => ({ ...d, additionalFee: null })),
      },
      note: "The poster's prices are in US dollars, but no USD rate is set (Settings → Variables → USD Conversion), so they were left blank. Enter the peso prices by hand, or set the rate and import again.",
    };
  }

  const example =
    raw.pricePerPax !== null
      ? ` USD ${raw.pricePerPax.toLocaleString("en-PH")} per pax became ₱${usdToPhp(raw.pricePerPax, usdRate).toLocaleString("en-PH", { maximumFractionDigits: 2 })}.`
      : "";

  return {
    data: {
      ...raw,
      currency: "PHP",
      pricePerPax: convert(raw.pricePerPax, usdRate),
      originalPricePerPax: convert(raw.originalPricePerPax, usdRate),
      travelDates: raw.travelDates.map((d) => ({
        ...d,
        additionalFee: convert(d.additionalFee, usdRate),
      })),
    },
    note: `The poster's prices are in US dollars and were converted at ${formatRate(usdRate)} per USD.${example} Check the prices before saving.`,
  };
}
