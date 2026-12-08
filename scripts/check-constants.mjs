/**
 * check-constants.mjs — staleness + stamp checker for the provenance file.
 *
 * Walks every leaf of TAX_CONSTANTS_2026 and reports:
 *   UNSTAMPED — a leaf that is a bare value instead of a { value, source_url,
 *               last_verified } node. This is the failure the July 2026 audit was
 *               built to catch: a number nobody can re-verify.
 *   NO-SOURCE — a node with no source_url.
 *   UNVERIFIED — last_verified is missing or the literal "UNVERIFIED …" placeholder.
 *   STALE     — the value's update cadence has rolled over since last_verified.
 *
 * CADENCE (see the header of tax-constants-2026.js):
 *   'january'   annual CRA/payroll indexation — the DEFAULT when unspecified.
 *   'july'      re-indexed each July on a July–June benefit year (CCB).
 *   'quarterly' re-indexed Jan/Apr/Jul/Oct (GIS/OAS, CPP averages).
 *   'semiannual' re-issued every January 1 and July 1 (CRA T4127 payroll editions).
 *   'october'   re-indexed each October 1 (Ontario minimum wage, ESA s.23.1).
 *   'statutory' changes only by legislation — never stale on a calendar.
 * A node's own `cadence` wins; otherwise it inherits its block's `_cadence`.
 * A block may set `_effectiveFrom` (YYYY-MM-DD) for figures published ahead of the date they
 * apply from; gen-history then dates their rows from it instead of from last_verified.
 *
 * USAGE
 *   node scripts/check-constants.mjs [--as-of YYYY-MM-DD] [--verbose]
 * There is no Node runtime on the build machine, so it is also importable from a
 * browser console against the dev server:
 *   const { report } = await import('/scripts/check-constants.mjs'); report();
 *
 * Exits 1 when anything is UNSTAMPED, NO-SOURCE, UNVERIFIED or STALE — so it can gate CI.
 */
import { TAX_CONSTANTS_2026, TAX_YEAR } from '../data/tax-constants-2026.js';

const DEFAULT_CADENCE = 'january';
const CADENCES = ['january', 'july', 'quarterly', 'semiannual', 'october', 'statutory'];

/**
 * STRUCTURAL EXEMPTIONS — leaves that are labels or model flags rather than sourceable
 * facts, so they are allowed to be bare values. This is an explicit allowlist of exact leaf
 * key names, NOT a blanket "ignore unstamped" switch: anything not named here is still
 * reported as UNSTAMPED. Adding a key here is a deliberate, reviewable act.
 *
 *   name                          display label, e.g. 'Ontario'
 *   indexation                    the indexation factor we applied when deriving a table;
 *                                 documentation of our own working, not a CRA-published value
 *   bpaBundlesContributions       model flag — Quebec's BPA already embeds QPP/QPIP/EI
 *   includesCanadaEmploymentAmount model flag — Yukon mirrors the federal CEA
 */
export const STRUCTURAL_EXEMPT = new Set([
  'name',
  'indexation',
  'bpaBundlesContributions',
  'includesCanadaEmploymentAmount',
]);

/**
 * NEVER_EXEMPT — material constants that feed tax output. If one of these ever appears in
 * STRUCTURAL_EXEMPT the checker refuses to run, so the exemption mechanism can never be
 * widened to hide a real figure (the specific risk flagged when bpaCreditRate was found
 * unstamped in July 2026). Extend this list whenever a new material constant is added.
 */
export const NEVER_EXEMPT = new Set([
  'bpaCreditRate', 'healthPremiumMax', 'selfEmployedMultiplier', 'bpa', 'brackets',
  'surtax', 'healthPremium', 'taxReduction', 'ontarioTaxReduction', 'ontarioLift', 'bpaPhaseOut', 'workerDeduction',
  'familyTaxBenefit', 'supplementalCredit',
  'rate', 'maxContribution', 'exemption', 'ympe', 'yampe', 'maxInsurableEarnings',
  'smallSupplierThreshold',
]);

for (const key of NEVER_EXEMPT) {
  if (STRUCTURAL_EXEMPT.has(key)) {
    throw new Error(
      `check-constants: "${key}" is a material constant and must never be structurally ` +
      `exempt. Remove it from STRUCTURAL_EXEMPT and stamp it with a source instead.`);
  }
}

/** Start of the most recent period for `cadence`, relative to `asOf`. */
function periodStart(cadence, asOf) {
  const y = asOf.getUTCFullYear(), m = asOf.getUTCMonth();
  switch (cadence) {
    case 'statutory': return null;                                  // never stale on a calendar
    case 'january':   return new Date(Date.UTC(y, 0, 1));
    case 'july':      return m >= 6 ? new Date(Date.UTC(y, 6, 1))   // July 1 this year
                                    : new Date(Date.UTC(y - 1, 6, 1));
    case 'quarterly': return new Date(Date.UTC(y, Math.floor(m / 3) * 3, 1));
    case 'semiannual': return new Date(Date.UTC(y, m >= 6 ? 6 : 0, 1));   // Jan 1 and Jul 1 (CRA payroll editions)
    case 'october':   return m >= 9 ? new Date(Date.UTC(y, 9, 1))   // Oct 1 this year
                                    : new Date(Date.UTC(y - 1, 9, 1));
    default:          return new Date(Date.UTC(y, 0, 1));
  }
}

const isNode = (x) => x !== null && typeof x === 'object' && !Array.isArray(x) &&
  Object.prototype.hasOwnProperty.call(x, 'value');

/** Walk the tree and return one record per leaf. */
export function collect(root = TAX_CONSTANTS_2026) {
  const out = [];
  (function walk(obj, path, inheritedCadence, inheritedFrom) {
    const cadence = obj._cadence ?? inheritedCadence;
    const from = obj._effectiveFrom ?? inheritedFrom;
    for (const [key, val] of Object.entries(obj)) {
      if (key === '_cadence' || key === '_effectiveFrom') continue;
      const p = path ? `${path}.${key}` : key;
      if (isNode(val)) {
        out.push({
          path: p,
          value: val.value,
          source_url: val.source_url ?? null,
          last_verified: val.last_verified ?? null,
          cadence: val.cadence ?? cadence ?? DEFAULT_CADENCE,
          explicitCadence: val.cadence ?? obj._cadence ?? null,
          effectiveFrom: from ?? null,
        });
      } else if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        walk(val, p, cadence, from);
      } else {
        // A bare scalar/array leaf — no provenance at all. Exempt only if its exact key
        // name is on the structural allowlist above.
        out.push({ path: p, value: val, source_url: null, last_verified: null,
                   cadence: cadence ?? DEFAULT_CADENCE, unstamped: true,
                   exempt: STRUCTURAL_EXEMPT.has(key) });
      }
    }
  })(root, '', undefined, undefined);
  return out;
}

/** Classify one record. Returns an array of issue strings (empty = clean). */
function issues(rec, asOf) {
  const found = [];
  if (rec.exempt) return found;                        // structural label/flag, by allowlist
  if (rec.unstamped) { found.push('UNSTAMPED'); return found; }
  if (!rec.source_url) found.push('NO-SOURCE');
  if (!rec.last_verified || String(rec.last_verified).startsWith('UNVERIFIED')) {
    found.push('UNVERIFIED');
    return found;
  }
  if (!CADENCES.includes(rec.cadence)) found.push(`BAD-CADENCE:${rec.cadence}`);
  const start = periodStart(rec.cadence, asOf);
  if (start && new Date(`${rec.last_verified}T00:00:00Z`) < start) {
    found.push(`STALE(${rec.cadence}, due ${start.toISOString().slice(0, 10)})`);
  }
  return found;
}

/**
 * Cross-field invariants — things that must hold between constants, which a per-value stamp
 * cannot catch. Returns an array of violation strings.
 */
export function invariants(root = TAX_CONSTANTS_2026, taxYear = TAX_YEAR) {
  const bad = [];
  for (const [code, p] of Object.entries(root.provinces ?? {})) {
    const brackets = p.brackets?.value;
    const credit = p.bpaCreditRate?.value ?? p.bpaCreditRate;
    if (!Array.isArray(brackets) || typeof credit !== 'number') continue;
    // Non-refundable credits are valued at the lowest rate (CRA T4032: "multiply ... by the
    // lowest provincial tax rate"). A January bracket update that misses bpaCreditRate would
    // silently under/over-state tax for every filer in that jurisdiction.
    if (credit !== brackets[0].rate) {
      bad.push(`provinces.${code}: bpaCreditRate ${credit} !== brackets[0].rate ${brackets[0].rate}`);
    }
    // A phased-out BPA starts from the BPA itself (Yukon from the federal maximum, Manitoba from
    // its frozen $15,780). Stamped separately, so a January update to one must move the other.
    const po = p.bpaPhaseOut?.value, bpa = p.bpa?.value;
    if (po && typeof bpa === 'number' && po.max !== bpa) {
      bad.push(`provinces.${code}: bpaPhaseOut.max ${po.max} !== bpa ${bpa}`);
    }
  }

  // ── Payroll July 2026: the annual copies cited to T4127 must equal the annual stamps ───
  // The prorated figures stand alone; their annual counterparts are stamped twice (provinces.*
  // and payrollJuly2026.*) so a January update to one that misses the other is caught here.
  const pj = root.payrollJuly2026, pv = root.provinces;
  if (pj && pv) {
    const pairs = [
      ['BC.lowestRateAnnual', pj.BC?.lowestRateAnnual?.value, 'provinces.BC.brackets[0].rate', pv.BC?.brackets?.value?.[0]?.rate],
      ['BC.taxReductionAnnual', pj.BC?.taxReductionAnnual?.value, 'provinces.BC.taxReduction.base', pv.BC?.taxReduction?.value?.base],
      ['BC.taxReductionStart', pj.BC?.taxReductionStart?.value, 'provinces.BC.taxReduction.threshold', pv.BC?.taxReduction?.value?.threshold],
      ['BC.taxReductionRate', pj.BC?.taxReductionRate?.value, 'provinces.BC.taxReduction.rate', pv.BC?.taxReduction?.value?.rate],
      ['NL.bpaAnnual', pj.NL?.bpaAnnual?.value, 'provinces.NL.bpa', pv.NL?.bpa?.value],
      ['PE.topRateAnnual', pj.PE?.topRateAnnual?.value, 'provinces.PE.brackets[last].rate', pv.PE?.brackets?.value?.at(-1)?.rate],
      ['AB.k5pThreshold', pj.AB?.k5pThreshold?.value, 'provinces.AB.supplementalCredit.threshold', pv.AB?.supplementalCredit?.value?.threshold],
      ['AB.k5pRate', pj.AB?.k5pRate?.value, 'provinces.AB.supplementalCredit.rate', pv.AB?.supplementalCredit?.value?.rate],
    ];
    for (const [a, av, b, bv] of pairs) if (av !== bv) bad.push(`payrollJuly2026.${a} ${av} !== ${b} ${bv}`);
  }

  // ── OAS recovery table: the row for the current income year repeats the scalar stamps ───
  // The engine reads oas.recoveryThreshold and the two ceilings; the /benefits/oas/ table reads
  // oas.recoveryTable. Both are stamped from the same Service Canada page, so a July update to
  // one must move the other.
  const oas = root.oas, rows = oas?.recoveryTable;
  if (rows && typeof oas.recoveryIncomeYear?.value === 'number') {
    const cur = Object.values(rows).find((r) => r && r.incomeYear?.value === oas.recoveryIncomeYear.value);
    if (!cur) bad.push(`oas.recoveryTable: no row for income year ${oas.recoveryIncomeYear.value}`);
    else for (const [k, s] of [['min', 'recoveryThreshold'], ['max65to74', 'fullRecoveryCeiling65to74'], ['max75plus', 'fullRecoveryCeiling75plus']]) {
      if (cur[k]?.value !== oas[s]?.value) bad.push(`oas.recoveryTable row ${oas.recoveryIncomeYear.value} ${k} ${cur[k]?.value} !== oas.${s} ${oas[s]?.value}`);
    }
    if (cur && cur.period?.value !== oas.recoveryPeriod?.value) bad.push(`oas.recoveryTable row ${oas.recoveryIncomeYear.value} period "${cur.period?.value}" !== oas.recoveryPeriod "${oas.recoveryPeriod?.value}"`);
  }

  // ── New Brunswick low-income tax reduction: base is a formula of other stamps ────────────
  // s.49.1(2)(a): the base is the lowest rate × (threshold − NB BPA), rounded UP to the dollar.
  // All three inputs are stamped separately, so a January re-index of the BPA or the threshold
  // that leaves the base behind is caught here rather than mis-pricing every low-income NB filer.
  const nb = root.provinces?.NB, nbTr = nb?.taxReduction?.value;
  if (nbTr && typeof nb.bpa?.value === 'number' && Array.isArray(nb.brackets?.value)) {
    const expected = Math.ceil(Math.round(nb.brackets.value[0].rate * (nbTr.threshold - nb.bpa.value) * 1e6) / 1e6);
    if (nbTr.base !== expected) {
      bad.push(`provinces.NB.taxReduction.base ${nbTr.base} !== ⌈${nb.brackets.value[0].rate} × ` +
        `(threshold ${nbTr.threshold} − bpa ${nb.bpa.value})⌉ = ${expected} (NB Income Tax Act s.49.1(2)(a))`);
    }
  }

  // ── DTC year/rate pairing ────────────────────────────────────────────────────
  // The DTC values a disability amount at the lowest rate FOR THAT TAX YEAR. Two ways to get
  // that wrong, both of which look perfectly stamped per-value:
  //   1. Applying the CURRENT year's rate to historical years. This is the Alberta near-miss
  //      (AB cut 10% -> 8% from the 2025 tax year, so 8% applied to 2016-2024 would understate
  //      them); see MAINTENANCE.md 2026-07-24.
  //   2. Letting the CURRENT-year DTC rate drift from the live bracket table it must equal.
  // (1) can't be checked offline for closed years — the source is the archive, not this file.
  // (2) can, and is checked here — but ONLY for the tax year the bracket tables actually
  // describe. `provinces.*.brackets` is the TAX_YEAR table (2026); dtc.currentTaxYear is the
  // latest year with published PROVINCIAL amounts (2025 while CRA lags). Comparing across
  // those two years is exactly the year/rate mix-up this invariant exists to catch: a rate
  // that is right for one year is evidence about that year only. (This comment once cited
  // Alberta as "2025 DTC rate 10%, 2026 bracket 8%, BOTH right" — that was wrong: Alberta's 8%
  // applies from the 2025 tax year, per the 2025 AB428, and the DTC row was corrected
  // 2026-10-03. The skip below is also why the wrong 10% passed.) So compare only when the
  // years coincide — which they will once the 2026 provincial packages land and the y2026 rows
  // are added.
  const dtc = root.dtc;
  if (dtc?.provincial && root.provinces && taxYear != null) {
    for (const [code, years] of Object.entries(dtc.provincial)) {
      const node = years?.[`y${taxYear}`];          // the DTC row FOR THE BRACKET TABLE'S YEAR
      const dtcRate = node?.value?.rate;
      const live = root.provinces[code]?.brackets?.value?.[0]?.rate;
      if (typeof dtcRate !== 'number' || typeof live !== 'number') continue;
      if (dtcRate !== live) {
        bad.push(`dtc.provincial.${code}.y${taxYear}: rate ${dtcRate} !== provinces.${code}.brackets[0].rate ${live}`);
      }
    }
  }

  // ── CDB / CCB threshold coincidence ─────────────────────────────────────────
  // The child disability benefit's phase-out threshold and the CCB's SECOND threshold have
  // been the same number in every published benefit year (2023-2026), but CRA publishes them
  // as separate figures in separate sections. They are stamped separately (the CDB block must
  // never reference the ccb nodes — its reduction is single-tier with only two rate brackets,
  // where the CCB's tier 2 has four). This asserts they stay equal so a future DIVERGENCE is
  // caught rather than silently assumed away.
  //
  // Compared ONLY when both blocks describe the SAME benefit year. Comparing a CDB threshold
  // for one benefit year against a CCB threshold for another is the year/value mix-up that
  // MAINTENANCE.md records as the Alberta near-miss — the check would be meaningless and, in
  // the July window where one block is updated before the other, actively misleading.
  const cdb = root.cdb, ccb = root.ccb;
  if (cdb?.years && ccb?.threshold2) {
    const startYear = cdb.currentBenefitYearStart?.value;
    const cdbYear = cdb.years?.[`y${startYear}`]?.value;
    const cdbLabel = cdbYear?.benefitYear;
    const ccbLabel = ccb.benefitYear?.value;
    if (cdbLabel && ccbLabel && cdbLabel === ccbLabel) {
      if (cdbYear.threshold !== ccb.threshold2.value) {
        bad.push(`cdb.years.y${startYear}.threshold ${cdbYear.threshold} !== ccb.threshold2 ` +
          `${ccb.threshold2.value} (both describe ${cdbLabel}) — if CRA genuinely split these ` +
          `figures, update this invariant deliberately; do not "fix" one value to match.`);
      }
    }
  }
  // ── RDSP threshold linkages — THREE SEPARATE checks, one per pair ───────────
  // The Canada Disability Savings Act keys its income thresholds off Income Tax Act amounts,
  // so each RDSP threshold equals a figure already stamped elsewhere in this file. The RDSP
  // block stamps its own values independently (it never references another block's nodes);
  // these assert the linkages still hold.
  //
  // Kept as three checks rather than one loop so a failure NAMES WHICH LINKAGE BROKE — the
  // grant tier boundary, the bond's nil point, and the bond's full-amount point are set by
  // different provisions and can move independently.
  //
  // IF ONE FIRES: verify against the Canada Disability Savings Act and re-read the ESDC
  // "how much" page for the affected threshold. Do NOT edit one value to match the other —
  // these are separately sourced on purpose, and silently syncing them destroys the only
  // signal that a linkage changed. A genuine legislative de-linking means deleting the
  // specific check here, deliberately, with a note.
  const rdsp = root.rdsp;
  if (rdsp) {
    const fedBrackets = root.federal?.brackets?.value;
    const pairs = [
      ['grantThreshold', rdsp.grantThreshold?.value, 'federal.brackets[1].max', fedBrackets?.[1]?.max,
        'grant 300%/200% tier boundary'],
      ['bondZeroThreshold', rdsp.bondZeroThreshold?.value, 'federal.brackets[0].max', fedBrackets?.[0]?.max,
        'income at which the bond reaches nil'],
      ['bondFullThreshold', rdsp.bondFullThreshold?.value, 'ccb.threshold1', root.ccb?.threshold1?.value,
        'income up to which the full bond is paid'],
    ];
    for (const [ourKey, ourVal, theirKey, theirVal, what] of pairs) {
      if (typeof ourVal !== 'number' || typeof theirVal !== 'number') continue;
      if (ourVal !== theirVal) {
        bad.push(`rdsp.${ourKey} ${ourVal} !== ${theirKey} ${theirVal} — the ${what} has ` +
          `de-linked. Verify against the Canada Disability Savings Act; do NOT edit one value ` +
          `to match the other.`);
      }
    }
  }

  // ── CPP / QPP contribution arithmetic ───────────────────────────────────────
  // Every maximum in these two blocks is DERIVED from a ceiling and a rate, and the ceilings
  // are re-indexed to average wage growth each January. A January that moves the YMPE but
  // leaves maxEmployeeContribution behind produces a stamped, sourced, recently-verified
  // number that is simply wrong — the same shape of failure as the EI clawback below, and
  // one nothing in this repo could previously detect.
  //
  // CPP and QPP have identical structure (ceiling, exemption, base+enhanced split, a second
  // tier), so they are checked by one loop. QPP is NOT a copy of CPP — its rate is 6.3% to
  // CPP's 5.95% — which is exactly why the check must be per-plan arithmetic rather than a
  // cross-plan equality.
  //
  // IF ONE FIRES: re-read the CRA (or Retraite Québec) rate table and fix the DERIVED
  // maximum. Do not adjust a ceiling or a rate to silence it — those are the published
  // inputs, and bending one destroys the signal.
  for (const plan of ['cpp', 'qpp']) {
    const P = root[plan];
    if (!P) continue;
    const num = (x) => (typeof x === 'number' ? x : null);
    const ympe = num(P.ympe?.value), ex = num(P.basicExemption?.value);
    const rate = num(P.rate?.value), maxEmp = num(P.maxEmployeeContribution?.value);

    if (ympe !== null && ex !== null && rate !== null && maxEmp !== null) {
      const expected = Math.round((ympe - ex) * rate * 100) / 100;
      if (maxEmp !== expected) {
        bad.push(`${plan}.maxEmployeeContribution ${maxEmp} !== (ympe ${ympe} − basicExemption ` +
          `${ex}) × rate ${rate} = ${expected} — a derived maximum has gone stale against ` +
          `the ceiling.`);
      }
    }
    // The base/enhanced split must reconstitute the headline rate. These two feed the tax
    // engine separately (base is credit-eligible, enhanced is income-deductible), so a
    // split that no longer sums is a real mis-calculation, not just untidy bookkeeping.
    const base = num(P.baseCpp1Rate?.value), enh = num(P.enhancedCpp1Rate?.value);
    if (base !== null && enh !== null && rate !== null) {
      const sum = Math.round((base + enh) * 1e6) / 1e6;
      if (sum !== rate) {
        bad.push(`${plan}: baseCpp1Rate ${base} + enhancedCpp1Rate ${enh} = ${sum} !== ` +
          `rate ${rate} — the credit-eligible / income-deductible split no longer sums to ` +
          `the contribution rate.`);
      }
    }
    // Second tier: flat rate across the YMPE→YAMPE band, so the maximum is exact.
    const yampe = num(P.cpp2?.yampe?.value), r2 = num(P.cpp2?.rate?.value);
    const max2 = num(P.cpp2?.maxContribution?.value);
    if (ympe !== null && yampe !== null && r2 !== null && max2 !== null) {
      const expected2 = Math.round((yampe - ympe) * r2 * 100) / 100;
      if (max2 !== expected2) {
        bad.push(`${plan}.cpp2.maxContribution ${max2} !== (yampe ${yampe} − ympe ${ympe}) × ` +
          `rate ${r2} = ${expected2} — the second-tier maximum has gone stale.`);
      }
    }
    // Optional leaves — only CPP stamps these today, so check them where present rather
    // than forcing QPP to carry figures nobody has verified at a primary source.
    const contributory = num(P.maxContributoryEarnings?.value);
    if (contributory !== null && ympe !== null && ex !== null && contributory !== ympe - ex) {
      bad.push(`${plan}.maxContributoryEarnings ${contributory} !== ympe ${ympe} − ` +
        `basicExemption ${ex} = ${ympe - ex}.`);
    }
    const mult = num(P.selfEmployedMultiplier?.value);
    const maxSE = num(P.maxSelfEmployedContribution?.value);
    if (maxSE !== null && maxEmp !== null && mult !== null) {
      const expectedSE = Math.round(maxEmp * mult * 100) / 100;
      if (maxSE !== expectedSE) {
        bad.push(`${plan}.maxSelfEmployedContribution ${maxSE} !== maxEmployeeContribution ` +
          `${maxEmp} × selfEmployedMultiplier ${mult} = ${expectedSE}.`);
      }
    }
    const seRate2 = num(P.cpp2?.selfEmployedRate?.value);
    if (seRate2 !== null && r2 !== null && mult !== null) {
      const expected = Math.round(r2 * mult * 1e6) / 1e6;
      if (seRate2 !== expected) {
        bad.push(`${plan}.cpp2.selfEmployedRate ${seRate2} !== cpp2.rate ${r2} × ` +
          `selfEmployedMultiplier ${mult} = ${expected}.`);
      }
    }
    const maxSE2 = num(P.cpp2?.maxSelfEmployedContribution?.value);
    if (maxSE2 !== null && max2 !== null && mult !== null) {
      const expected = Math.round(max2 * mult * 100) / 100;
      if (maxSE2 !== expected) {
        bad.push(`${plan}.cpp2.maxSelfEmployedContribution ${maxSE2} !== cpp2.maxContribution ` +
          `${max2} × selfEmployedMultiplier ${mult} = ${expected}.`);
      }
    }
  }

  // ── EI regular-benefit linkages ─────────────────────────────────────────────
  // Two EI figures are DERIVED from the maximum insurable earnings, which is re-indexed every
  // January. Stamped on their own they look fine forever — a stale derived value is a
  // plausible number with a valid source_url and a recent-looking date, which is exactly why
  // per-value stamping cannot catch it.
  //
  // THIS IS NOT HYPOTHETICAL. The eicalc.ca satellite absorbed into /benefits/ei/ on
  // 2026-08-16 was serving a $79,000 repayment threshold — correct for 2024 (1.25 × $63,200),
  // wrong by $7,125 for 2026. Nothing in that codebase could see it, because the number was a
  // bare literal in the page HTML with no link to the MIE it derives from. These two checks
  // are that link.
  //
  // IF ONE FIRES: re-read the Service Canada page in the affected node's source_url and fix
  // the DERIVED value (repaymentThreshold / maxWeeklyBenefit). Do NOT "fix" it by editing
  // maxInsurableEarnings or the multiple — those are the primary figures, and bending one to
  // silence this check destroys the only signal that a derived value went stale.
  const ei = root.ei;
  if (ei) {
    const mie = ei.maxInsurableEarnings?.value;
    const multiple = ei.repaymentMieMultiple?.value;
    const threshold = ei.repaymentThreshold?.value;
    if ([mie, multiple, threshold].every((x) => typeof x === 'number')) {
      const expected = mie * multiple;
      if (threshold !== expected) {
        bad.push(`ei.repaymentThreshold ${threshold} !== ${multiple} × maxInsurableEarnings ` +
          `${mie} = ${expected} — the clawback threshold has gone stale against the MIE.`);
      }
    }
    // Service Canada publishes the weekly maximum rounded to the dollar. Round-to-nearest
    // reproduces the published figure for 2024 ($668), 2025 ($695) and 2026 ($729); floor
    // does not (it gives $694 for 2025), so the rounding mode here is load-bearing.
    const rate = ei.benefitReplacementRate?.value;
    const weeklyMax = ei.maxWeeklyBenefit?.value;
    if ([mie, rate, weeklyMax].every((x) => typeof x === 'number')) {
      const expected = Math.round((mie * rate) / 52);
      if (weeklyMax !== expected) {
        bad.push(`ei.maxWeeklyBenefit ${weeklyMax} !== round(maxInsurableEarnings ${mie} × ` +
          `${rate} / 52) = ${expected} — the weekly cap has gone stale against the MIE.`);
      }
    }
    // Shape checks on the three ported tables. A transcription slip — a dropped row, a short
    // row, a week count above the 45-week statutory ceiling — produces a table that still
    // looks like a table and still stamps clean, but silently mis-answers a lookup.
    const bands = ei.benefitWeeksBands?.value;
    const table = ei.benefitWeeksTable?.value;
    const weeksMax = ei.benefitWeeksMax?.value;
    if (Array.isArray(bands) && Array.isArray(table)) {
      if (table.length !== 41) {
        bad.push(`ei.benefitWeeksTable has ${table.length} rows, expected 41 (Service Canada's ` +
          `published hour bands, 420-454 through 1820+).`);
      }
      const width = bands.length + 2;                  // hoursMin + hoursMax + one per band
      const ragged = table.filter((r) => !Array.isArray(r) || r.length !== width);
      if (ragged.length) {
        bad.push(`ei.benefitWeeksTable: ${ragged.length} row(s) are not ${width} wide ` +
          `(hoursMin, hoursMax + ${bands.length} rate bands) — first bad row starts ` +
          `${JSON.stringify(ragged[0]?.slice?.(0, 2) ?? ragged[0])}.`);
      }
      if (typeof weeksMax === 'number') {
        const over = table.filter((r) => Array.isArray(r) && r.slice(2).some((w) => w > weeksMax));
        if (over.length) {
          bad.push(`ei.benefitWeeksTable: ${over.length} row(s) contain a week count above ` +
            `benefitWeeksMax ${weeksMax} — first at hours ${over[0][0]}.`);
        }
      }
    }
    // hoursBands and bestWeeks are indexed by the SAME nine rate bands. If one table's
    // boundaries are edited and the other's are not, every lookup above the edit silently
    // reads the wrong row of one table while reading the right row of the other.
    const hb = ei.hoursBands?.value, bw = ei.bestWeeks?.value;
    if (Array.isArray(hb) && Array.isArray(bw)) {
      const hbEdges = hb.map((r) => r[0]).join(',');
      const bwEdges = bw.map((r) => r[0]).join(',');
      if (hbEdges !== bwEdges) {
        bad.push(`ei.hoursBands and ei.bestWeeks describe different rate bands ` +
          `(${hbEdges} vs ${bwEdges}) — they are indexed by the same nine bands and must match.`);
      }
    }
  }
  return bad;
}

export function check({ asOf = new Date(), root = TAX_CONSTANTS_2026 } = {}) {
  const records = collect(root);
  const violations = invariants(root);
  const flagged = [];
  const byCadence = {}, byBlock = {};
  for (const rec of records) {
    byCadence[rec.cadence] = (byCadence[rec.cadence] || 0) + 1;
    const block = rec.path.split('.')[0];
    byBlock[block] = byBlock[block] || { total: 0, flagged: 0 };
    byBlock[block].total++;
    const found = issues(rec, asOf);
    if (found.length) {
      flagged.push({ ...rec, issues: found });
      byBlock[block].flagged++;
    }
  }
  return { records, flagged, violations, byCadence, byBlock, asOf };
}

export function report({ asOf = new Date(), verbose = false } = {}) {
  const r = check({ asOf });
  const exempt = r.records.filter((x) => x.exempt);
  const lines = [];
  lines.push(`constants stamp + staleness check — as of ${asOf.toISOString().slice(0, 10)}`);
  lines.push(`${r.records.length - exempt.length} stamped values across ` +
    `${Object.keys(r.byBlock).length} blocks, plus ${exempt.length} structurally exempt ` +
    `(${[...new Set(exempt.map((x) => x.path.split('.').pop()))].sort().join(', ')})`);
  lines.push('');
  lines.push('by cadence: ' + Object.entries(r.byCadence)
    .sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}=${n}`).join('  '));
  lines.push('');
  lines.push('by block:');
  for (const [block, s] of Object.entries(r.byBlock).sort()) {
    lines.push(`  ${s.flagged ? 'FAIL' : ' ok '}  ${block.padEnd(24)} ${String(s.total).padStart(4)} values` +
      (s.flagged ? `  — ${s.flagged} flagged` : ''));
  }
  lines.push('');
  lines.push(r.violations.length
    ? `${r.violations.length} INVARIANT VIOLATION(S):\n` + r.violations.map((x) => `  ${x}`).join('\n')
    : `invariants: ok (bpaCreditRate === brackets[0].rate for all ${Object.keys(TAX_CONSTANTS_2026.provinces).length} jurisdictions)`);
  if (r.flagged.length) {
    lines.push('');
    lines.push(`${r.flagged.length} ISSUE(S):`);
    for (const f of r.flagged) lines.push(`  ${f.issues.join(' ')}  ${f.path}`);
  } else if (!r.violations.length) {
    lines.push('');
    lines.push('PASS — every value is stamped, sourced, within its cadence, and consistent.');
  }
  if (verbose) {
    lines.push('');
    for (const rec of r.records) {
      lines.push(`  ${rec.last_verified ?? '—'}  ${rec.cadence.padEnd(9)}  ${rec.path}`);
    }
  }
  const text = lines.join('\n');
  if (typeof console !== 'undefined') console.log(text);
  return { text, ...r };
}

// Node entry point (no-op in the browser).
if (typeof process !== 'undefined' && process.argv?.[1]?.endsWith('check-constants.mjs')) {
  const argv = process.argv.slice(2);
  const asOfArg = argv.includes('--as-of') ? argv[argv.indexOf('--as-of') + 1] : null;
  const r = report({
    asOf: asOfArg ? new Date(`${asOfArg}T00:00:00Z`) : new Date(),
    verbose: argv.includes('--verbose'),
  });
  // Set exitCode rather than calling process.exit(): console.log to a PIPE is asynchronous,
  // and process.exit() can truncate it mid-write. CI pipes this through `tee`, so exiting
  // eagerly would risk losing the very report we exit non-zero to draw attention to.
  process.exitCode = r.flagged.length || r.violations.length ? 1 : 0;
}
