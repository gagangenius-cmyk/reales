import { requireContext } from "@/lib/page-context";
import { CalculatorsClient } from "./calculators-client";

export const metadata = { title: "UAE calculators | Reales CRM" };

export default async function Calculators() {
  await requireContext();
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">UAE calculators</h1>
      <p className="muted text-sm">Quick figures for client conversations: Dubai cost to buy, mortgage limits and repayments, Golden Visa through property, and the Dubai rent-increase cap. They use the commonly published rules and fees; confirm current figures before quoting a client.</p>
      <CalculatorsClient />
    </section>
  );
}
