import { suggestReply } from "@reales/domain";
import { z } from "@reales/validation";
import { api } from "@/lib/api";

/** AI suggestion for the next reply in a conversation. Nothing is sent. */
export const POST = api<{ id: string }>({ limit: { limit: 30, windowSec: 60, key: "ai" } }, async ({ ctx, sq, params }) => suggestReply(sq, ctx, z.string().uuid().parse(params.id)));
