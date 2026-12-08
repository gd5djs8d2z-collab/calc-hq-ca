/**
 * rates-2027.js — the published January 2027 payroll figures (CRA T4127, 124th edition) for the
 * twelve payroll jurisdictions, in the shape assets/js/payroll-engine.js reads. Derived from
 * TAX_CONSTANTS_2026.payroll2027 (stamped, sourced); to change a number, edit
 * tax-constants-2026.js, not here.
 *
 * The payroll engine binds its formulas to this file and to rates-2026.js and picks one by the
 * visitor's date (2027 from January 1, 2027). Only the payroll deductions calculator and the
 * January 2027 paycheque guide use it; the annual tax engine (take-home and the other
 * calculators) stays on rates-2026.js until its own 2027 update. Payroll figures only: no
 * return-only credits, no Quebec.
 *
 * Carried over from the 2026 stamps because T4127's 124th edition shows them unchanged: the
 * CPP basic exemption, the first additional CPP rate and the Ontario Health Premium schedule
 * (see the payroll2027 block comment).
 */
import { TAX_CONSTANTS_2026 as TC } from './tax-constants-2026.js';
import { CPP as CPP26, PROVINCES as PROVINCES26 } from './rates-2026.js';

export const TAX_YEAR = 2027;
const v = (node) => node.value;
const P = TC.payroll2027;

export const FEDERAL = {
  brackets: v(P.federal.brackets),
  bpa: v(P.federal.bpa),
  canadaEmploymentAmountBase: v(P.federal.canadaEmploymentAmountBase),
};

export const CPP = {
  rate: v(P.cpp.rate),
  basicExemption: CPP26.basicExemption,
  ympe: v(P.cpp.ympe),
  maxEmployeeContribution: v(P.cpp.maxEmployeeContribution),
  cpp2: {
    rate: v(P.cpp.cpp2.rate),
    yampe: v(P.cpp.cpp2.yampe),
    maxContribution: v(P.cpp.cpp2.maxContribution),
  },
  enhancedCpp1Rate: CPP26.enhancedCpp1Rate,
  baseCpp1Rate: v(P.cpp.baseCpp1Rate),
};

export const EI = {
  rate: v(P.ei.rate),
  maxInsurableEarnings: v(P.ei.maxInsurableEarnings),
  maxEmployeePremium: v(P.ei.maxEmployeePremium),
  employerRate: v(P.ei.employerRate),
};

const NAMES = Object.fromEntries(Object.entries(PROVINCES26).map(([code, p]) => [code, p.name]));
const CODES = ['ON', 'AB', 'BC', 'SK', 'MB', 'NS', 'NB', 'NL', 'PE', 'YT', 'NT', 'NU'];

export const PROVINCES = Object.fromEntries(CODES.map((code) => {
  const p = P[code];
  const out = { name: NAMES[code], brackets: v(p.brackets) };
  if (p.bpa) out.bpa = v(p.bpa);
  if (p.bpaPhaseOut) out.bpaPhaseOut = v(p.bpaPhaseOut);
  if (code === 'YT') out.bpa = FEDERAL.bpa.max;   // BPAYT = BPAF; the engine applies the phase-out
  if (code === 'ON') {
    out.surtax = v(p.surtax);
    out.healthPremium = PROVINCES26.ON.healthPremium;
    out.ontarioTaxReduction = v(p.ontarioTaxReduction);
  }
  return [code, out];
}));

// The engine's payroll-only inputs. In 2027 nothing is prorated, so BC's lowest rate, NL's BPA
// and PEI's top rate are simply the annual figures; BC's KP is T4127's published row.
const bc = v(P.BC.taxReduction), ab = v(P.AB.k5p);
export const PAYROLL = {
  effectiveFrom: P._effectiveFrom,
  BC: { lowestRate: PROVINCES.BC.brackets[0].rate, kp: v(P.BC.kp), taxReductionMax: bc.max,
        taxReductionStart: bc.start, taxReductionRate: bc.rate, taxReductionCutoff: bc.cutoff },
  NL: { bpa: PROVINCES.NL.bpa },
  PE: { topRate: PROVINCES.PE.brackets.at(-1).rate },
  AB: { k5pThreshold: ab.threshold, k5pRate: ab.rate },
};
