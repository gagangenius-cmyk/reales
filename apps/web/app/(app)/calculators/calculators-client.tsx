"use client";

import { useState } from "react";
import { Select } from "@/components/select";
import { useAiAvailable } from "@/components/ai";
import { errMsg, postJson } from "@/lib/client";

const aed = (v: number | null | undefined) => (v == null ? "-" : `AED ${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const lab = "flex flex-col gap-1.5 text-sm";
const cap = "muted text-xs font-medium";
const num = (v: string) => (v.trim() === "" ? undefined : Number(v));

/** Posts a calculator form and keeps its result or error. */
function useCalc<T>(path: string) {
  const [res, setRes] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(body: unknown) {
    setBusy(true); setErr(null);
    const r = await postJson(`/api/v1/calculators/${path}`, body);
    setBusy(false);
    if (!r.ok) { setRes(null); return setErr(r.data?.error?.details ? "Check the figures entered." : errMsg(r)); }
    setRes(r.data as T);
  }
  return { res, err, busy, run };
}

function BuyCost() {
  const [v, setV] = useState({ price: "", loanAmount: "", offPlan: false, agencyCommissionPct: "2" });
  const c = useCalc<any>("buy-cost");
  return (
    <form className="card flex flex-col gap-3 p-5" onSubmit={(e) => { e.preventDefault(); void c.run({ price: num(v.price), loanAmount: num(v.loanAmount), offPlan: v.offPlan, agencyCommissionPct: num(v.agencyCommissionPct) }); }}>
      <h2 className="font-semibold">Cost to buy (Dubai)</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={lab}><span className={cap}>Price (AED)</span><input className="input" type="number" min={1} required value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} /></label>
        <label className={lab}><span className={cap}>Mortgage amount (AED, optional)</span><input className="input" type="number" min={0} value={v.loanAmount} onChange={(e) => setV({ ...v, loanAmount: e.target.value })} /></label>
        <label className={lab}><span className={cap}>Agency commission %</span><input className="input" type="number" min={0} max={10} step="0.1" value={v.agencyCommissionPct} onChange={(e) => setV({ ...v, agencyCommissionPct: e.target.value })} /></label>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.offPlan} onChange={(e) => setV({ ...v, offPlan: e.target.checked })} /> Off-plan (Oqood)</label>
      <div><button className="btn" disabled={c.busy}>Calculate</button></div>
      {c.err && <p role="alert" className="err text-sm">{c.err}</p>}
      {c.res && (
        <div className="flex flex-col gap-2 text-sm">
          <table className="w-full"><tbody>
            {c.res.lines.map((l: any) => <tr key={l.key}><td className="py-1">{l.label}</td><td className="py-1 text-right">{aed(l.amount)}</td><td className="muted py-1 text-right">{l.vat ? `+ VAT ${aed(l.vat)}` : ""}</td></tr>)}
            <tr className="font-semibold"><td className="py-1">Fees and VAT</td><td className="py-1 text-right">{aed(c.res.totalFees)}</td><td className="py-1 text-right">{c.res.totalVat ? `+ ${aed(c.res.totalVat)}` : ""}</td></tr>
            <tr><td className="py-1">Down payment</td><td className="py-1 text-right">{aed(c.res.downPayment)}</td><td /></tr>
            <tr className="font-semibold"><td className="py-1">Cash needed</td><td className="py-1 text-right">{aed(c.res.cashNeeded)}</td><td /></tr>
          </tbody></table>
          {c.res.notes.map((n: string) => <p key={n} className="muted text-xs">{n}</p>)}
        </div>
      )}
    </form>
  );
}

function Mortgage() {
  const [v, setV] = useState({ price: "", buyer: "expat", firstProperty: true, offPlan: false, annualRatePct: "4.5", years: "25", loanAmount: "", monthlyIncome: "", monthlyDebts: "" });
  const c = useCalc<any>("mortgage");
  const s = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form className="card flex flex-col gap-3 p-5" onSubmit={(e) => { e.preventDefault(); void c.run({ price: num(v.price), buyer: v.buyer, firstProperty: v.firstProperty, offPlan: v.offPlan, annualRatePct: Number(v.annualRatePct), years: Number(v.years), loanAmount: num(v.loanAmount), monthlyIncome: num(v.monthlyIncome), monthlyDebts: num(v.monthlyDebts) }); }}>
      <h2 className="font-semibold">Mortgage (UAE Central Bank limits)</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={lab}><span className={cap}>Property price (AED)</span><input className="input" type="number" min={1} required value={v.price} onChange={s("price")} /></label>
        <label className={lab}><span className={cap}>Buyer</span><Select className="input" value={v.buyer} onChange={s("buyer")}><option value="expat">Expatriate</option><option value="uae_national">UAE national</option></Select></label>
        <label className={lab}><span className={cap}>Loan wanted (AED, blank = maximum)</span><input className="input" type="number" min={0} value={v.loanAmount} onChange={s("loanAmount")} /></label>
        <label className={lab}><span className={cap}>Interest rate % a year</span><input className="input" type="number" min={0} max={30} step="0.01" required value={v.annualRatePct} onChange={s("annualRatePct")} /></label>
        <label className={lab}><span className={cap}>Term (years, max 25)</span><input className="input" type="number" min={1} max={25} required value={v.years} onChange={s("years")} /></label>
        <span />
        <label className={lab}><span className={cap}>Monthly income (AED, optional)</span><input className="input" type="number" min={0} value={v.monthlyIncome} onChange={s("monthlyIncome")} /></label>
        <label className={lab}><span className={cap}>Other monthly debt payments (AED)</span><input className="input" type="number" min={0} value={v.monthlyDebts} onChange={s("monthlyDebts")} /></label>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.firstProperty} onChange={(e) => setV({ ...v, firstProperty: e.target.checked })} /> First property</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.offPlan} onChange={(e) => setV({ ...v, offPlan: e.target.checked })} /> Off-plan</label>
      </div>
      <div><button className="btn" disabled={c.busy}>Calculate</button></div>
      {c.err && <p role="alert" className="err text-sm">{c.err}</p>}
      {c.res && (
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <p>Maximum loan-to-value: <b>{c.res.maxLtvPct}%</b> ({aed(c.res.maxLoan)})</p>
          <p>Minimum down payment: <b>{aed(c.res.minDownPayment)}</b></p>
          <p>Loan: <b>{aed(c.res.loan)}</b></p>
          <p>Monthly payment: <b>{aed(c.res.monthlyPayment)}</b></p>
          <p>Total interest over the term: {aed(c.res.totalInterest)}</p>
          {c.res.debtBurdenPct != null && <p>Debt burden: <b className={c.res.withinDebtBurden ? "" : "err"}>{c.res.debtBurdenPct}%</b> {c.res.withinDebtBurden ? "(within the 50% limit)" : "(above the 50% limit)"}</p>}
          {c.res.notes.map((n: string) => <p key={n} className="muted text-xs sm:col-span-2">{n}</p>)}
        </div>
      )}
    </form>
  );
}

function GoldenVisa() {
  const [value, setValue] = useState("");
  const c = useCalc<any>("golden-visa");
  return (
    <form className="card flex flex-col gap-3 p-5" onSubmit={(e) => { e.preventDefault(); void c.run({ totalPropertyValue: Number(value) }); }}>
      <h2 className="font-semibold">Golden Visa (property route)</h2>
      <label className={lab}><span className={cap}>Total value of property owned (AED)</span><input className="input" type="number" min={0} required value={value} onChange={(e) => setValue(e.target.value)} /></label>
      <div><button className="btn" disabled={c.busy}>Check</button></div>
      {c.err && <p role="alert" className="err text-sm">{c.err}</p>}
      {c.res && <div className="text-sm"><p className={c.res.eligible ? "" : "err"}><b>{c.res.eligible ? "Meets the AED 2 million threshold." : `Short by ${aed(c.res.shortfall)}.`}</b></p><p className="muted mt-1 text-xs">{c.res.note}</p></div>}
    </form>
  );
}

function RentIncrease() {
  const [v, setV] = useState({ currentAnnualRent: "", indexAverageRent: "" });
  const c = useCalc<any>("rent-increase");
  return (
    <form className="card flex flex-col gap-3 p-5" onSubmit={(e) => { e.preventDefault(); void c.run({ currentAnnualRent: Number(v.currentAnnualRent), indexAverageRent: Number(v.indexAverageRent) }); }}>
      <h2 className="font-semibold">Dubai rent increase at renewal</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={lab}><span className={cap}>Current annual rent (AED)</span><input className="input" type="number" min={1} required value={v.currentAnnualRent} onChange={(e) => setV({ ...v, currentAnnualRent: e.target.value })} /></label>
        <label className={lab}><span className={cap}>RERA index average rent (AED)</span><input className="input" type="number" min={1} required value={v.indexAverageRent} onChange={(e) => setV({ ...v, indexAverageRent: e.target.value })} /></label>
      </div>
      <div><button className="btn" disabled={c.busy}>Calculate</button></div>
      {c.err && <p role="alert" className="err text-sm">{c.err}</p>}
      {c.res && <div className="text-sm"><p>Current rent is {c.res.gapPct > 0 ? `${c.res.gapPct}% below` : "at or above"} the index average.</p><p>Maximum increase: <b>{c.res.maxIncreasePct}%</b>, so at most <b>{aed(c.res.maxNewRent)}</b> a year.</p><p className="muted mt-1 text-xs">{c.res.note}</p></div>}
    </form>
  );
}

function Translate() {
  const [text, setText] = useState("");
  const [to, setTo] = useState<"ar" | "en">("ar");
  const [out, setOut] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    const r = await postJson("/api/v1/ai/translate", { text, to });
    setBusy(false);
    if (!r.ok) return setErr(errMsg(r));
    setOut(r.data.text);
  }
  return (
    <form className="card flex flex-col gap-3 p-5 lg:col-span-2" onSubmit={go}>
      <h2 className="font-semibold">Translate English and Arabic (AI)</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <textarea className="input min-h-32" dir={to === "ar" ? "ltr" : "rtl"} value={text} onChange={(e) => setText(e.target.value)} maxLength={5000} required aria-label="Text to translate" />
        <textarea className="input min-h-32" dir={to === "ar" ? "rtl" : "ltr"} value={out} readOnly aria-label="Translation" />
      </div>
      <div className="flex items-center gap-2"><Select className="input w-auto" value={to} onChange={(e) => setTo(e.target.value as "ar" | "en")} aria-label="Translate into"><option value="ar">Into Arabic</option><option value="en">Into English</option></Select><button className="btn" disabled={busy}>{busy ? "Translating..." : "Translate"}</button>{out && <button type="button" className="btn-ghost text-sm" onClick={() => navigator.clipboard?.writeText(out)}>Copy</button>}</div>
      {err && <p role="alert" className="err text-sm">{err}</p>}
      <p className="muted text-xs">Phone numbers, e-mails and ID numbers are masked before the text is sent to the AI provider, unless the workspace has allowed personal data.</p>
    </form>
  );
}

export function CalculatorsClient() {
  const aiOn = useAiAvailable();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <BuyCost />
      <Mortgage />
      <GoldenVisa />
      <RentIncrease />
      {aiOn && <Translate />}
    </div>
  );
}
