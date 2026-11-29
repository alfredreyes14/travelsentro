const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const SCALES = ["", "Thousand", "Million", "Billion", "Trillion"];

/** 0-999 in words ("" for 0). */
function underThousand(n: number): string {
  const words: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds) words.push(`${ONES[hundreds]} Hundred`);
  if (rest >= 20) {
    words.push(TENS[Math.floor(rest / 10)] + (rest % 10 ? `-${ONES[rest % 10]}` : ""));
  } else if (rest) {
    words.push(ONES[rest]);
  }
  return words.join(" ");
}

/** A whole number in words: 10500 -> "Ten Thousand Five Hundred". */
export function numberInWords(n: number): string {
  if (n === 0) return "Zero";
  const groups: string[] = [];
  let scale = 0;
  let rest = n;
  while (rest > 0) {
    const group = rest % 1000;
    if (group) groups.unshift([underThousand(group), SCALES[scale]].filter(Boolean).join(" "));
    rest = Math.floor(rest / 1000);
    scale += 1;
  }
  return groups.join(" ");
}

/**
 * A peso amount as written on a receipt:
 * 10000 -> "Ten Thousand Pesos Only",
 * 10500.5 -> "Ten Thousand Five Hundred Pesos and 50/100 Only".
 */
export function pesoAmountInWords(amount: number): string {
  const cents = Math.round(Math.abs(amount) * 100);
  const pesos = Math.floor(cents / 100);
  const centavos = cents % 100;
  const unit = pesos === 1 ? "Peso" : "Pesos";
  const fraction = centavos ? ` and ${String(centavos).padStart(2, "0")}/100` : "";
  return `${numberInWords(pesos)} ${unit}${fraction} Only`;
}
