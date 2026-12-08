/**
 * payroll-year.mjs — run a whole year of equal pays through a payroll engine, carrying the
 * year-to-date CPP, CPP2, EI and pensionable earnings forward the way a payroll system does.
 *
 *   payYear(engine, { code, salary, periods })  ->  one payrollDeductions() result per pay
 *
 * `engine` is a loaded copy of assets/js/payroll-engine.js (the prose-figure gate loads one on
 * the 2026 rates and one on the 2027 rates). Each pay is the salary divided by the number of
 * periods, rounded to the cent; nothing else is deducted at source. Used by the gate to bind
 * the January 2027 paycheque guide's figures; no page loads it.
 */
export function payYear(engine, { code, salary, periods }) {
  const pay = Math.round((salary / periods) * 100) / 100;
  const ytd = { pensionable: 0, cpp: 0, cpp2: 0, ei: 0 };
  const out = [];
  for (let i = 0; i < periods; i++) {
    const d = engine.payrollDeductions({ code, pay, periods, ytd: { ...ytd } });
    out.push(d);
    ytd.pensionable += pay; ytd.cpp += d.cpp; ytd.cpp2 += d.cpp2; ytd.ei += d.ei;
  }
  return out;
}

/** Sum of take-home pay over the year, to the cent. */
export const yearNet = (pays) => Math.round(pays.reduce((a, d) => a + d.net, 0) * 100) / 100;
