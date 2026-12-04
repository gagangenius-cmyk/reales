import { translateText } from "@reales/domain";
import { translateSchema } from "@reales/validation";
import { api } from "@/lib/api";

export const POST = api({ body: translateSchema, limit: { limit: 30, windowSec: 60, key: "ai" } }, async ({ ctx, sq, body }) => translateText(sq, ctx, body.text, body.to));
