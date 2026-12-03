import { redirect } from "next/navigation";

import { TAXES_AND_FEES_PATH } from "@/lib/variables/paths";

/** Taxes moved under Settings > Variables > Taxes & Fees. */
export default function TaxesPage() {
  redirect(TAXES_AND_FEES_PATH);
}
