import { costToBuy } from "@reales/domain";
import { buyCostSchema } from "@reales/validation";
import { api } from "@/lib/api";

/** UAE calculator (pure computation, no data access). */
export const POST = api({ body: buyCostSchema }, async ({ body }) => costToBuy(body));
