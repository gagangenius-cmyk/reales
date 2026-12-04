import { describe, expect, it } from "vitest";
import { costToBuy, dubaiRentIncrease, goldenVisaEligibility, maskPersonalData, maxLtvPct, monthlyPayment, mortgage, numbersIn } from "@reales/domain";

describe("UAE calculators", () => {
  it("cost to buy a ready Dubai unit in cash and with a mortgage", () => {
    const cash = costToBuy({ price: 1_000_000 });
    const by = Object.fromEntries(cash.lines.map((l) => [l.key, l]));
    expect(by.dld_transfer!.amount).toBe(40_000);
    expect(by.dld_admin!.amount).toBe(580);
    expect(by.trustee!.amount).toBe(4000);
    expect(by.trustee!.vat).toBe(200);
    expect(by.agency!.amount).toBe(20_000);
    expect(by.agency!.vat).toBe(1000);
    expect(by.mortgage_registration).toBeUndefined();
    expect(cash.cashNeeded).toBe(1_000_000 + 40_000 + 580 + 4000 + 20_000 + 1200);
    const loan = costToBuy({ price: 1_000_000, loanAmount: 800_000 });
    expect(loan.lines.find((l) => l.key === "mortgage_registration")!.amount).toBe(2290);
    expect(loan.downPayment).toBe(200_000);
    expect(costToBuy({ price: 400_000 }).lines.find((l) => l.key === "trustee")!.amount).toBe(2000);
    expect(costToBuy({ price: 1_000_000, offPlan: true }).lines.some((l) => l.key === "trustee")).toBe(false);
    expect(() => costToBuy({ price: 0 })).toThrow(RangeError);
    expect(() => costToBuy({ price: 100, loanAmount: 200 })).toThrow(RangeError);
  });

  it("mortgage limits follow the Central Bank bands and the 50% debt burden", () => {
    expect(maxLtvPct({ price: 3_000_000, buyer: "expat" })).toBe(80);
    expect(maxLtvPct({ price: 6_000_000, buyer: "expat" })).toBe(70);
    expect(maxLtvPct({ price: 3_000_000, buyer: "uae_national" })).toBe(85);
    expect(maxLtvPct({ price: 3_000_000, buyer: "expat", firstProperty: false })).toBe(60);
    expect(maxLtvPct({ price: 3_000_000, buyer: "uae_national", offPlan: true })).toBe(50);
    expect(monthlyPayment(1_200_000, 0, 25)).toBe(4000);
    expect(monthlyPayment(1_000_000, 4.5, 25)).toBeCloseTo(5558.36, 1);
    const m = mortgage({ price: 2_000_000, buyer: "expat", annualRatePct: 4.5, years: 25, loanAmount: 1_900_000, monthlyIncome: 25_000, monthlyDebts: 2000 });
    expect(m.loan).toBe(1_600_000);
    expect(m.minDownPayment).toBe(400_000);
    expect(m.notes.join(" ")).toMatch(/reduced/);
    expect(m.withinDebtBurden).toBe(true);
    expect(mortgage({ price: 2_000_000, buyer: "expat", annualRatePct: 4.5, years: 25, monthlyIncome: 20_000, monthlyDebts: 2000 }).withinDebtBurden).toBe(false);
    expect(() => mortgage({ price: 1, buyer: "expat", annualRatePct: 4, years: 30 })).toThrow(RangeError);
  });

  it("Golden Visa threshold and Dubai rent-increase bands", () => {
    expect(goldenVisaEligibility(2_000_000).eligible).toBe(true);
    expect(goldenVisaEligibility(1_500_000).shortfall).toBe(500_000);
    expect(dubaiRentIncrease(95_000, 100_000).maxIncreasePct).toBe(0);
    expect(dubaiRentIncrease(85_000, 100_000).maxIncreasePct).toBe(5);
    expect(dubaiRentIncrease(75_000, 100_000).maxIncreasePct).toBe(10);
    expect(dubaiRentIncrease(65_000, 100_000).maxIncreasePct).toBe(15);
    expect(dubaiRentIncrease(50_000, 100_000)).toMatchObject({ maxIncreasePct: 20, maxNewRent: 60_000 });
    expect(dubaiRentIncrease(120_000, 100_000).maxIncreasePct).toBe(0);
  });
});

describe("AI helpers", () => {
  it("masks personal data before it leaves the server", () => {
    const t = maskPersonalData("Call +971 50 123 4567 or 050-123-4567, mail ali@example.ae, EID 784-1990-1234567-1, IBAN AE07 0331 2345 6789 0123 456, passport N1234567. 2 bed, 1,250 sqft, AED 1,500,000");
    expect(t).not.toMatch(/123 4567|ali@|784-1990|AE07|N1234567/);
    expect(t).toMatch(/\[phone\].*\[phone\].*\[email\].*\[emirates-id\].*\[iban\].*\[document-no\]/);
    expect(t).toMatch(/2 bed, 1,250 sqft, AED 1,500,000/);
  });
  it("reads numbers in Western and Arabic-Indic digits", () => {
    expect(numbersIn("1,250 sqft and AED 1,500,000.50")).toEqual(["1250", "1500000.5"]);
    expect(numbersIn(String.fromCharCode(0x0661, 0x0662, 0x0665, 0x0660))).toEqual(["1250"]);
  });
});
