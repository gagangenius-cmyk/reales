import { z } from "zod";

// AI assistance (OpenAI / Gemini gateway)
export const draftListingCopySchema = z.object({ tone: z.enum(["professional", "luxury", "friendly"]).optional() }).strict();
export const translateSchema = z.object({ text: z.string().min(1).max(5000), to: z.enum(["ar", "en"]) }).strict();

// UAE calculators
const money = z.number().nonnegative().max(1e10);
export const buyCostSchema = z.object({
  price: money.positive(), loanAmount: money.optional(), offPlan: z.boolean().optional(), agencyCommissionPct: z.number().min(0).max(10).optional(),
  dldTransferPct: z.number().min(0).max(10).optional(), dldAdminFee: money.optional(), trusteeFee: money.optional(),
  mortgageRegistrationPct: z.number().min(0).max(5).optional(), mortgageRegistrationFixed: money.optional(), bankArrangementPct: z.number().min(0).max(5).optional(), valuationFee: money.optional(),
}).strict();
export const mortgageSchema = z.object({
  price: money.positive(), buyer: z.enum(["uae_national", "expat"]), firstProperty: z.boolean().optional(), offPlan: z.boolean().optional(),
  annualRatePct: z.number().min(0).max(30), years: z.number().positive().max(25), loanAmount: money.optional(), monthlyIncome: money.optional(), monthlyDebts: money.optional(),
}).strict();
export const goldenVisaSchema = z.object({ totalPropertyValue: money }).strict();
export const rentIncreaseSchema = z.object({ currentAnnualRent: money.positive(), indexAverageRent: money.positive() }).strict();
