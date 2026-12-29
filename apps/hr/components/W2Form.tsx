"use client";
import { Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { api, money } from "./client";

type Figure = { cents: number | null };
type Address = { line1: string; line2?: string; city: string; state: string; zip: string };
type Copy = {
  year: number;
  w2: { boxes: Record<"wages" | "federalTax" | "socialSecurityWages" | "socialSecurityTax" | "medicareWages" | "medicareTax" | "retirement401k", Figure>; states: { state: string; wages: Figure; tax: Figure }[] };
  employer: { name: string; address: Address; ein: string; stateIds: Record<string, string> };
  employee: { name: string; address: Address; ssn: string; retirementPlan: boolean };
};

const amount = (f: Figure) => money(f.cents ?? 0).replace("$", "");

function Party({ name, address: a }: { name: string; address: Address }) {
  return <>{name}<br />{[a.line1, a.line2].filter(Boolean).join(", ")}<br />{a.city}, {a.state} {a.zip}</>;
}

function Box({ n, label, children, wide }: { n: string; label: string; children?: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`w2box${wide ? " wide" : ""}`}>
      <div className="w2label"><b>{n}</b> {label}</div>
      <div className="w2value">{children}</div>
    </div>
  );
}

/** Form W-2, employee copies B, C and 2: one per page when printed. */
export function W2Form({ year }: { year: string }) {
  const [d, setD] = useState<Copy | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<Copy>(`/api/w2/${encodeURIComponent(year)}`).then(setD, (e) => setErr((e as Error).message));
  }, [year]);
  if (err) return <div className="pad"><p className="error">{err}</p></div>;
  if (!d) return <div className="pad muted">Loading…</div>;
  const { w2: { boxes: b, states }, employer: er, employee: ee } = d;
  const copies = [
    ["Copy B", "To be filed with employee's federal tax return."],
    ["Copy C", "For employee's records."],
    ["Copy 2", "To be filed with employee's state, city or local income tax return."],
  ];
  return (
    <div className="stub">
      <div className="row noprint" style={{ justifyContent: "space-between" }}>
        <span className="muted small">Copy A goes to the Social Security Administration.</span>
        <button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button>
      </div>
      {copies.map(([copy, note]) => (
        <section key={copy} className="w2">
          <div className="w2head"><b>Form W-2 Wage and Tax Statement {d.year}</b><span className="small">{copy}: {note}</span></div>
          <div className="w2grid">
            <Box n="a" label="Employee's social security number">{ee.ssn.replace(/^\*+/, "XXX-XX-")}</Box>
            <Box n="b" label="Employer identification number (EIN)">{er.ein}</Box>
            <Box n="1" label="Wages, tips, other compensation">{amount(b.wages)}</Box>
            <Box n="2" label="Federal income tax withheld">{amount(b.federalTax)}</Box>
            <Box n="c" label="Employer's name, address and ZIP code" wide>
              <Party name={er.name} address={er.address} />
            </Box>
            <Box n="3" label="Social security wages">{amount(b.socialSecurityWages)}</Box>
            <Box n="4" label="Social security tax withheld">{amount(b.socialSecurityTax)}</Box>
            <Box n="5" label="Medicare wages and tips">{amount(b.medicareWages)}</Box>
            <Box n="6" label="Medicare tax withheld">{amount(b.medicareTax)}</Box>
            <Box n="e/f" label="Employee's name, address and ZIP code" wide>
              <Party name={ee.name} address={ee.address} />
            </Box>
            <Box n="12" label="See instructions for box 12">
              {b.retirement401k.cents ? `D ${amount(b.retirement401k)}` : ""}
            </Box>
            <Box n="13" label="Retirement plan">{ee.retirementPlan ? "X" : ""}</Box>
          </div>
          <table className="list w2states">
            <thead><tr><th>15 State</th><th>Employer's state ID number</th><th className="num">16 State wages</th><th className="num">17 State income tax</th></tr></thead>
            <tbody>
              {states.length ? states.map((s) => (
                <tr key={s.state}><td>{s.state}</td><td>{er.stateIds[s.state] ?? ""}</td><td className="num">{amount(s.wages)}</td><td className="num">{amount(s.tax)}</td></tr>
              )) : <tr><td colSpan={4} className="muted">No state income tax</td></tr>}
            </tbody>
          </table>
          <div className="small muted">Department of the Treasury, Internal Revenue Service</div>
        </section>
      ))}
    </div>
  );
}
