import { invoicePdf } from "@reales/domain";
import { z } from "@reales/validation";
import { api } from "@/lib/api";

export const GET = api<{ id: string }>({}, async ({ ctx, sq, params }) => {
  const bytes = await invoicePdf(sq, ctx, z.string().uuid().parse(params.id));
  return new Response(new Uint8Array(bytes), { headers: { "content-type": "application/pdf", "content-disposition": "inline; filename=\"invoice.pdf\"", "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
});
