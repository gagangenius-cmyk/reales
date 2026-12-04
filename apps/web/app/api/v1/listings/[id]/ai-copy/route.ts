import { draftListingCopy } from "@reales/domain";
import { draftListingCopySchema, z } from "@reales/validation";
import { api } from "@/lib/api";

/** AI draft of the listing title and description in English and Arabic. Returns the draft only; saving goes through PATCH /listings/:id. */
export const POST = api<{ id: string }, typeof draftListingCopySchema>({ body: draftListingCopySchema, limit: { limit: 20, windowSec: 60, key: "ai" } }, async ({ ctx, sq, body, params }) =>
  draftListingCopy(sq, ctx, z.string().uuid().parse(params.id), { tone: body.tone }),
);
