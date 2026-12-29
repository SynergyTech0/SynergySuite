export interface YearRules {
  year: number;
  nonemployeeMinimum: number;
  attorneyProceedsMinimum: number;
  royaltiesMinimum: number;
  irisRowsPerCsv: number;
  socialSecurityWageBase: number;
  socialSecurityRate: number;
  medicareRate: number;
  additionalMedicareRate: number;
  additionalMedicareStart: number;
  futaWageBase: number;
  futaRate: number;
  futaCreditReductionStates: string[];
  futaQuarterlyDetailOver: number;
  depositNotRequiredUnder: number;
  semiweeklyLookbackOver: number;
  corporateRate: number;
  netOperatingLossLimit: number;
  charitableFloor: number;
  charitableCeiling: number;
  scheduleLExemptUnder: number;
  ncCorporateRate: number;
  ncFranchisePerThousand: number;
  ncFranchiseMinimum: number;
  ncFranchiseFirstMillionCap: number;
  due: { w2: string; form1099Nec: string; form1099MiscElectronic: string; form940: string; form944: string; form941: [string, string, string, string]; form1120: string; ncW2: string; ncCorporate: string };
  sources: string[];
}

const RULES: Record<number, YearRules> = {
  2026: {
    year: 2026,
    nonemployeeMinimum: 200_000,
    attorneyProceedsMinimum: 60_000,
    royaltiesMinimum: 1_000,
    irisRowsPerCsv: 250,
    socialSecurityWageBase: 18_450_000,
    socialSecurityRate: 0.062,
    medicareRate: 0.0145,
    additionalMedicareRate: 0.009,
    additionalMedicareStart: 20_000_000,
    futaWageBase: 700_000,
    futaRate: 0.006,
    futaCreditReductionStates: ['CA'],
    futaQuarterlyDetailOver: 50_000,
    depositNotRequiredUnder: 250_000,
    semiweeklyLookbackOver: 5_000_000,
    corporateRate: 0.21,
    netOperatingLossLimit: 0.8,
    charitableFloor: 0.01,
    charitableCeiling: 0.1,
    scheduleLExemptUnder: 25_000_000,
    ncCorporateRate: 0.02,
    ncFranchisePerThousand: 150,
    ncFranchiseMinimum: 20_000,
    ncFranchiseFirstMillionCap: 50_000,
    due: {
      w2: '2027-02-01',
      form1099Nec: '2027-02-01',
      form1099MiscElectronic: '2027-03-31',
      form940: '2027-02-01',
      form944: '2027-02-01',
      form941: ['2026-04-30', '2026-07-31', '2026-11-02', '2027-02-01'],
      form1120: '2027-04-15',
      ncW2: '2027-01-31',
      ncCorporate: '2027-04-15',
    },
    sources: [
      'https://www.irs.gov/instructions/i1099mec',
      'https://www.irs.gov/instructions/i941',
      'https://www.irs.gov/instructions/i940',
      'https://www.irs.gov/instructions/i944',
      'https://www.irs.gov/pub/irs-pdf/p509.pdf',
      'https://www.irs.gov/pub/irs-pdf/p5717.pdf',
      'https://www.ncdor.gov/taxes-forms/corporate-income-franchise-tax/corporate-income-and-franchise-tax-rates',
    ],
  },
};

export function rulesFor(year: number): YearRules {
  const rules = RULES[year];
  if (!rules) throw new Error(`Books has no checked tax rules for ${year}, so it will not prepare ${year} forms.`);
  return rules;
}
