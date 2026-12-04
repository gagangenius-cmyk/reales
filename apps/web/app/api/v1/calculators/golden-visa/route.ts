import { goldenVisaEligibility } from "@reales/domain";
import { goldenVisaSchema } from "@reales/validation";
import { api } from "@/lib/api";

/** UAE calculator (pure computation, no data access). */
export const POST = api({ body: goldenVisaSchema }, async ({ body }) => goldenVisaEligibility(body.totalPropertyValue));
