import { dubaiRentIncrease } from "@reales/domain";
import { rentIncreaseSchema } from "@reales/validation";
import { api } from "@/lib/api";

/** UAE calculator (pure computation, no data access). */
export const POST = api({ body: rentIncreaseSchema }, async ({ body }) => dubaiRentIncrease(body.currentAnnualRent, body.indexAverageRent));
