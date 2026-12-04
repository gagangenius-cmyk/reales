import { mortgage } from "@reales/domain";
import { mortgageSchema } from "@reales/validation";
import { api } from "@/lib/api";

/** UAE calculator (pure computation, no data access). */
export const POST = api({ body: mortgageSchema }, async ({ body }) => mortgage(body));
