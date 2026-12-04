/**
 * UAE property calculators: cost to buy in Dubai, mortgage limits and repayment, Golden Visa property threshold, and the Dubai rent-increase cap.
 * Pure functions, money in AED. The fee figures are the commonly published DEFAULTS (DLD, trustee offices, UAE Central Bank mortgage rules,
 * Dubai Decree 43 of 2013). They change from time to time and some vary by property type: every one can be overridden, and the result says so.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
export const VAT_PCT = 5;

// ---------------------------------------------------------------- cost to buy (Dubai)
export interface BuyCostInput {
  price: number;
  /** Amount borrowed; 0 for a cash purchase. */
  loanAmount?: number;
  offPlan?: boolean;
  agencyCommissionPct?: number;
  /** Overrides for the published defaults. */
  dldTransferPct?: number; dldAdminFee?: number; trusteeFee?: number; mortgageRegistrationPct?: number; mortgageRegistrationFixed?: number;
  bankArrangementPct?: number; valuationFee?: number;
}
export interface CostLine { key: string; label: string; amount: number; vat: number }
export interface BuyCostResult { lines: CostLine[]; totalFees: number; totalVat: number; cashNeeded: number; downPayment: number; notes: string[] }

export const BUY_DEFAULTS = {
  dldTransferPct: 4, dldAdminFeeReady: 580, dldAdminFeeOffPlan: 40, trusteeFeeHigh: 4000, trusteeFeeLow: 2000, trusteeThreshold: 500_000,
  mortgageRegistrationPct: 0.25, mortgageRegistrationFixed: 290, bankArrangementPct: 1, valuationFee: 3000, agencyCommissionPct: 2,
} as const;

export function costToBuy(i: BuyCostInput): BuyCostResult {
  if (!(i.price > 0)) throw new RangeError("Price must be greater than zero");
  const loan = Math.max(0, i.loanAmount ?? 0);
  if (loan > i.price) throw new RangeError("The loan cannot exceed the price");
  const d = BUY_DEFAULTS;
  const lines: CostLine[] = [];
  const add = (key: string, label: string, amount: number, vatable: boolean) => { if (amount > 0) lines.push({ key, label, amount: r2(amount), vat: vatable ? r2((amount * VAT_PCT) / 100) : 0 }); };
  add("dld_transfer", `DLD transfer fee (${i.dldTransferPct ?? d.dldTransferPct}%)`, (i.price * (i.dldTransferPct ?? d.dldTransferPct)) / 100, false);
  add("dld_admin", i.offPlan ? "DLD Oqood / admin fee" : "DLD title deed / admin fee", i.dldAdminFee ?? (i.offPlan ? d.dldAdminFeeOffPlan : d.dldAdminFeeReady), false);
  if (!i.offPlan) add("trustee", "Registration trustee fee", i.trusteeFee ?? (i.price >= d.trusteeThreshold ? d.trusteeFeeHigh : d.trusteeFeeLow), true);
  const commissionPct = i.agencyCommissionPct ?? d.agencyCommissionPct;
  add("agency", `Agency commission (${commissionPct}%)`, (i.price * commissionPct) / 100, true);
  if (loan > 0) {
    add("mortgage_registration", `Mortgage registration (${i.mortgageRegistrationPct ?? d.mortgageRegistrationPct}% + AED ${i.mortgageRegistrationFixed ?? d.mortgageRegistrationFixed})`, (loan * (i.mortgageRegistrationPct ?? d.mortgageRegistrationPct)) / 100 + (i.mortgageRegistrationFixed ?? d.mortgageRegistrationFixed), false);
    add("bank_arrangement", `Bank arrangement fee (up to ${i.bankArrangementPct ?? d.bankArrangementPct}%)`, (loan * (i.bankArrangementPct ?? d.bankArrangementPct)) / 100, true);
    add("valuation", "Property valuation (bank)", i.valuationFee ?? d.valuationFee, true);
  }
  const totalFees = r2(lines.reduce((a, l) => a + l.amount, 0)), totalVat = r2(lines.reduce((a, l) => a + l.vat, 0));
  const downPayment = r2(i.price - loan);
  return {
    lines, totalFees, totalVat, downPayment, cashNeeded: r2(downPayment + totalFees + totalVat),
    notes: ["Fees are the commonly published Dubai defaults; confirm current DLD, trustee and bank charges before quoting a client.", ...(i.offPlan ? ["Off-plan: the developer may waive or split the DLD fee; check the SPA."] : [])],
  };
}

// ---------------------------------------------------------------- mortgage (UAE Central Bank limits)
export interface MortgageInput {
  price: number; buyer: "uae_national" | "expat"; firstProperty?: boolean; offPlan?: boolean;
  annualRatePct: number; years: number; loanAmount?: number;
  /** Gross monthly income and existing monthly debt payments, for the 50% debt-burden check. */
  monthlyIncome?: number; monthlyDebts?: number;
}
export interface MortgageResult { maxLtvPct: number; maxLoan: number; loan: number; minDownPayment: number; monthlyPayment: number; totalInterest: number; debtBurdenPct: number | null; withinDebtBurden: boolean | null; notes: string[] }

/** Maximum loan-to-value under the UAE Central Bank mortgage regulations (as commonly published). */
export function maxLtvPct(i: Pick<MortgageInput, "price" | "buyer" | "firstProperty" | "offPlan">): number {
  if (i.offPlan) return 50;
  if (i.firstProperty === false) return i.buyer === "uae_national" ? 65 : 60;
  if (i.buyer === "uae_national") return i.price <= 5_000_000 ? 85 : 75;
  return i.price <= 5_000_000 ? 80 : 70;
}

export function monthlyPayment(loan: number, annualRatePct: number, years: number): number {
  const n = Math.round(years * 12), r = annualRatePct / 100 / 12;
  if (n <= 0) throw new RangeError("Term must be at least one month");
  return r2(r === 0 ? loan / n : (loan * r) / (1 - Math.pow(1 + r, -n)));
}

export function mortgage(i: MortgageInput): MortgageResult {
  if (!(i.price > 0)) throw new RangeError("Price must be greater than zero");
  if (!(i.years > 0 && i.years <= 25)) throw new RangeError("UAE mortgages run for at most 25 years");
  if (!(i.annualRatePct >= 0 && i.annualRatePct < 30)) throw new RangeError("Enter the annual interest rate in percent");
  const ltv = maxLtvPct(i), maxLoan = r2((i.price * ltv) / 100);
  const loan = r2(Math.min(i.loanAmount ?? maxLoan, maxLoan));
  const pay = monthlyPayment(loan, i.annualRatePct, i.years);
  const dbr = i.monthlyIncome && i.monthlyIncome > 0 ? r2(((pay + (i.monthlyDebts ?? 0)) / i.monthlyIncome) * 100) : null;
  const notes = ["Limits follow the UAE Central Bank mortgage rules as commonly published; the bank's own policy and the buyer's age at maturity also apply."];
  if (i.loanAmount !== undefined && i.loanAmount > maxLoan) notes.push(`The loan asked for is above the ${ltv}% limit, so it was reduced to AED ${maxLoan.toLocaleString("en-US")}.`);
  return {
    maxLtvPct: ltv, maxLoan, loan, minDownPayment: r2(i.price - maxLoan), monthlyPayment: pay, totalInterest: r2(pay * Math.round(i.years * 12) - loan),
    debtBurdenPct: dbr, withinDebtBurden: dbr === null ? null : dbr <= 50, notes,
  };
}

// ---------------------------------------------------------------- Golden Visa (property route)
export const GOLDEN_VISA_PROPERTY_MIN = 2_000_000;
export function goldenVisaEligibility(totalPropertyValue: number) {
  const eligible = totalPropertyValue >= GOLDEN_VISA_PROPERTY_MIN;
  return {
    eligible, threshold: GOLDEN_VISA_PROPERTY_MIN, shortfall: eligible ? 0 : r2(GOLDEN_VISA_PROPERTY_MIN - totalPropertyValue),
    note: "10-year Golden Visa through property: owned property worth at least AED 2 million (one or more properties; off-plan and mortgaged property can qualify under conditions). Confirm the current ICP / GDRFA requirements.",
  };
}

// ---------------------------------------------------------------- Dubai rent increase (Decree 43 of 2013)
/**
 * The maximum rent increase at renewal in Dubai, from how far the current rent is BELOW the RERA rental index average for similar units:
 * up to 10% below: no increase; 11-20%: 5%; 21-30%: 10%; 31-40%: 15%; more than 40%: 20%. The landlord must give 90 days' notice before expiry.
 */
export function dubaiRentIncrease(currentAnnualRent: number, indexAverageRent: number) {
  if (!(currentAnnualRent > 0) || !(indexAverageRent > 0)) throw new RangeError("Enter both rents");
  const gapPct = r2(((indexAverageRent - currentAnnualRent) / indexAverageRent) * 100);
  const maxIncreasePct = gapPct <= 10 ? 0 : gapPct <= 20 ? 5 : gapPct <= 30 ? 10 : gapPct <= 40 ? 15 : 20;
  return {
    gapPct, maxIncreasePct, maxNewRent: r2(currentAnnualRent * (1 + maxIncreasePct / 100)),
    note: "Dubai Decree 43 of 2013 bands, measured against the RERA rental index (check the unit on the DLD rental index calculator). The landlord must notify the tenant at least 90 days before the contract ends.",
  };
}
