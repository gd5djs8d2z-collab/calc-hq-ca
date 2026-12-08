/**
 * test-payroll.mjs — CI gate for /assets/js/payroll-engine.js against CRA's own numbers.
 *
 * 1. PDOC: every case in scripts/fixtures/pdoc-cases.json was run through CRA's Payroll
 *    Deductions Online Calculator (July 2026 rates). The engine must reproduce PDOC's federal
 *    tax, provincial tax, CPP, CPP2, EI, net pay and employer EI to the cent. The 26 'specified'
 *    cases must match exactly. On the 90 'extra' cases PDOC is sometimes one cent higher where
 *    the figure lands on a half cent; that is tolerated only when our unrounded value is within
 *    $0.001 of the half cent, and only up to MAX_TOLERATED cases, so new drift cannot hide. The
 *    engine is the plain T4127 formulas; nothing is tuned to these numbers.
 * 2. T4127 constants: the bracket constants the engine derives (K, KP) must equal the values CRA
 *    publishes in Table 8.1 of the 123rd edition (scripts/fixtures/t4127-jul-2026-table-8-1.json),
 *    for the federal table and all twelve jurisdictions, including BC's and PEI's prorated rows.
 * 3. The 2027 edition (124th, pay dates from January 1, 2027), which the engine switches to by
 *    date: its thresholds, rates and derived K/KP must equal Table 8.1 for 2027; its basic
 *    amounts, Canada employment amount, Ontario surtax thresholds and S2 amounts must equal
 *    Table 8.2; its CPP, CPP2 and EI must equal Tables 8.3-8.7 (fixtures t4127-jan-2027-*.json,
 *    converted from CRA's CSVs). PDOC cases for 2027 are not in this file yet: CRA's online
 *    calculator could not be run for them when the 2027 rates were added (2026-12-08).
 *    Both editions are tested whatever today's date is; rateYear() is checked at the boundary.
 *
 * USAGE  node scripts/test-payroll.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ratesUrl = new URL('data/rates-2026.js', 'file://' + ROOT).href;
const src = readFileSync(ROOT + 'assets/js/payroll-engine.js', 'utf8');
const rates27Url = new URL('data/rates-2027.js', 'file://' + ROOT).href;
const spec = "'/data/rates-2026.js'", spec27 = "'/data/rates-2027.js'";
for (const sp of [spec, spec27]) if (src.split(sp).length !== 2) throw new Error(`payroll-engine.js should import ${sp} exactly once`);
const MOD = await import('data:text/javascript,' + encodeURIComponent(src.replace(spec, JSON.stringify(ratesUrl)).replace(spec27, JSON.stringify(rates27Url))));
const M = { ...MOD, ...MOD.ENGINES[2026] };         // the July 2026 edition, whatever today's date
const R = await import(ratesUrl);

const fails = [];
let checked = 0;
const MAX_TOLERATED = 4;     // the four known half-cent cases (X-07, V-15, V-24, V-55); more means new drift
const tolerated = [];
const { cases } = JSON.parse(readFileSync(ROOT + 'scripts/fixtures/pdoc-cases.json', 'utf8'));
for (const c of cases) {
  const r = M.payrollDeductions({ code: c.code, pay: c.pay, periods: c.periods, td1Fed: c.td1Fed, td1Prov: c.td1Prov, ytd: c.ytd });
  const ours = { federalTax: r.federalTax, provincialTax: r.provincialTax, cpp: r.cpp, cpp2: r.cpp2, ei: r.ei, net: r.net, employerEi: r.employer.ei };
  // Unrounded per-period tax, to tell a half-cent rounding case from a real error.
  const raw = { federalTax: r.factors.T1 / c.periods, provincialTax: r.factors.T2 / c.periods };
  const halfCent = (k) => k in raw && Math.abs((raw[k] * 100) % 1 - 0.5) * 0.01 < 0.001;
  let caseTolerated = false;
  for (const [k, want] of Object.entries(c.pdoc)) {
    checked++;
    const diff = Math.abs(ours[k] - want);
    if (diff < 0.0001) continue;
    // Extra cases only: a one-cent difference on a tax figure whose unrounded value sits within
    // $0.001 of a half cent, and the net pay that follows from it.
    const taxKey = k === 'net' ? ['federalTax', 'provincialTax'].find((t) => Math.abs(ours[t] - c.pdoc[t]) > 0.0001) : k;
    if (c.set === 'extra' && Math.abs(diff - 0.01) < 0.0001 && taxKey && halfCent(taxKey)) { caseTolerated = true; continue; }
    fails.push(`PDOC  ${c.id} ${k}: PDOC ${want.toFixed(2)}, engine ${ours[k].toFixed(2)}  (${c.set}; ${c.note})`);
  }
  if (caseTolerated) tolerated.push(c.id);
}
if (tolerated.length > MAX_TOLERATED) fails.push(`TOLERANCE  ${tolerated.length} half-cent cases (${tolerated.join(', ')}); at most ${MAX_TOLERATED} allowed`);

const t81 = JSON.parse(readFileSync(ROOT + 'scripts/fixtures/t4127-jul-2026-table-8-1.json', 'utf8'));
const fedK = M.bracketConstants(R.FEDERAL.brackets);
if (JSON.stringify(fedK) !== JSON.stringify(t81.Federal.K)) fails.push(`T4127 federal K ${fedK} !== ${t81.Federal.K}`);
for (const code of M.PAYROLL_JURISDICTIONS) {
  const br = M.payrollBrackets(code);
  const A = br.map((b) => b.min), V = br.map((b) => b.rate), KP = M.bracketConstants(br);
  const t = t81[code];
  if (JSON.stringify(A) !== JSON.stringify(t.A)) fails.push(`T4127 ${code} A ${A} !== ${t.A}`);
  if (JSON.stringify(V) !== JSON.stringify(t.V)) fails.push(`T4127 ${code} V ${V} !== ${t.V}`);
  if (JSON.stringify(KP) !== JSON.stringify(t.KP)) fails.push(`T4127 ${code} KP ${KP} !== ${t.KP}`);
}
if (JSON.stringify(R.PAYROLL.BC.kp) !== JSON.stringify(t81.BC.KP)) fails.push(`stamped BC KP ${R.PAYROLL.BC.kp} !== T4127 ${t81.BC.KP}`);
if (R.PAYROLL.PE.topKp !== t81.PE.KP.at(-1)) fails.push(`stamped PE top KP ${R.PAYROLL.PE.topKp} !== T4127 ${t81.PE.KP.at(-1)}`);

// ── 3. The 2027 edition ────────────────────────────────────────────────────────────────
const E27 = MOD.ENGINES[2027], R27 = await import(rates27Url);
const fx = (f) => JSON.parse(readFileSync(ROOT + 'scripts/fixtures/' + f, 'utf8'));
const t81y = fx('t4127-jan-2027-table-8-1.json'), t82y = fx('t4127-jan-2027-table-8-2.json'), cppEi = fx('t4127-jan-2027-cpp-ei.json');
const eq = (label, got, want) => { checked++; if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`2027 ${label}: ${JSON.stringify(got)} !== T4127 ${JSON.stringify(want)}`); };
const fb27 = R27.FEDERAL.brackets;
eq('federal A', fb27.map((b) => b.min), t81y.Federal.A);
eq('federal R', fb27.map((b) => b.rate), t81y.Federal.R);
eq('federal K', MOD.bracketConstants(fb27), t81y.Federal.K);
for (const code of MOD.PAYROLL_JURISDICTIONS) {
  const br = E27.payrollBrackets(code), t = t81y[code];
  eq(`${code} A`, br.map((b) => b.min), t.A);
  eq(`${code} V`, br.map((b) => b.rate), t.V);
  eq(`${code} KP`, MOD.bracketConstants(br), t.KP);
  const basic = t82y[code]['Basic amount'], claims = E27.defaultClaims(code, 0);
  if (typeof basic === 'number') eq(`${code} basic amount`, claims.prov, basic);
}
eq('BC KP (stamped)', R27.PAYROLL.BC.kp, t81y.BC.KP);
eq('BPAYT = BPAF', E27.defaultClaims('YT', 0).prov, E27.defaultClaims('YT', 0).fed);
eq('BPAMB at $0', E27.defaultClaims('MB', 0).prov, 15780);
eq('CEA', R27.FEDERAL.canadaEmploymentAmountBase, t82y.Federal.CEA);
eq('ON S2', R27.PROVINCES.ON.ontarioTaxReduction.basic, t82y.ON.S2);
eq('ON surtax', R27.PROVINCES.ON.surtax, t82y.ON.surtax);
eq('BC S2', R27.PAYROLL.BC.taxReductionMax, t82y.BC.S2);
eq('AB K5P threshold = 8% x first AB threshold', R27.PAYROLL.AB.k5pThreshold, Math.round(0.08 * t81y.AB.A[1] * 100) / 100);
eq('CPP', [R27.CPP.ympe, R27.CPP.basicExemption, R27.CPP.rate, R27.CPP.maxEmployeeContribution, R27.CPP.baseCpp1Rate],
  [cppEi.cpp.ympe, cppEi.cpp.basicExemption, cppEi.cpp.rate, cppEi.cpp.maxEmployeeContribution, cppEi.cpp.baseRate]);
eq('base CPP max', Math.round(R27.CPP.baseCpp1Rate * (R27.CPP.ympe - R27.CPP.basicExemption) * 100) / 100, cppEi.cpp.maxBase);
eq('CPP2', [R27.CPP.cpp2.yampe, R27.CPP.cpp2.rate, R27.CPP.cpp2.maxContribution], [cppEi.cpp2.yampe, cppEi.cpp2.rate, cppEi.cpp2.maxContribution]);
eq('EI', [R27.EI.maxInsurableEarnings, R27.EI.rate, R27.EI.employerRate, R27.EI.maxEmployeePremium],
  [cppEi.ei.maxInsurableEarnings, cppEi.ei.rate, cppEi.ei.employerRate, cppEi.ei.maxEmployeePremium]);
// The date switch: the last day of 2026 is the July 2026 edition, the first of 2027 the new one.
eq('rateYear(2026-12-31 23:59)', MOD.rateYear(new Date(2026, 11, 31, 23, 59)), 2026);
eq('rateYear(2027-01-01 00:00)', MOD.rateYear(new Date(2027, 0, 1, 0, 0)), 2027);
eq('year passed through', MOD.payrollDeductions({ code: 'ON', pay: 2500, periods: 26, year: 2027 }).year, 2027);

console.log('payroll engine check — T4127 Option 1 against CRA PDOC and Table 8.1');
console.log(`${cases.length} PDOC cases (${cases.filter((c) => c.set === 'specified').length} specified, exact), ${checked} figures; Table 8.1 constants for federal + ${M.PAYROLL_JURISDICTIONS.length} jurisdictions`);
console.log(`2027 edition: Table 8.1 for federal + ${MOD.PAYROLL_JURISDICTIONS.length} jurisdictions, Table 8.2 amounts, CPP/CPP2/EI, and the January 1 switch (no PDOC cases yet)`);
console.log(`half-cent cases tolerated at ±$0.01: ${tolerated.length} of ${MAX_TOLERATED} allowed${tolerated.length ? ' (' + tolerated.join(', ') + ')' : ''}`);
if (fails.length) { console.log(`${fails.length} MISMATCH(ES):\n` + fails.map((f) => '  ' + f).join('\n')); process.exitCode = 1; }
else console.log(`PASS — every PDOC figure matches to the cent${tolerated.length ? ` (bar ${tolerated.length} tolerated half-cent case${tolerated.length === 1 ? '' : 's'})` : ''}, and every derived K/KP equals Table 8.1 (2026 and 2027), with the 2027 amounts equal to Tables 8.2-8.7.`);
