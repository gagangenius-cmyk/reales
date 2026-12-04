import { aiStatus } from "@reales/domain";
import { api } from "@/lib/api";

/** Whether AI buttons should be shown: the workspace setting and which providers the server has keys for (never the keys). */
export const GET = api({}, async ({ ctx, sq }) => aiStatus(sq, ctx.tenantId));
