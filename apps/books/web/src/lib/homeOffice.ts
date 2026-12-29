export type SplitPart = { accountId: string; cents: number; note?: string };
export type OfficeShare = { officeSqFt: number; homeSqFt: number };
export type HomeBill = { name: string; accountId: string; seen?: number };
export type HomeOffice = OfficeShare & { ownerAccountId: string; bills: HomeBill[] };

export const toCents = (amount: string) => Math.round((parseFloat(amount) || 0) * 100);

export const sharePercent = ({ officeSqFt, homeSqFt }: OfficeShare) => `${((officeSqFt / homeSqFt) * 100).toFixed(2)}%`;
export const shareText = (s: OfficeShare) => `${s.officeSqFt.toLocaleString('en-US')} of ${s.homeSqFt.toLocaleString('en-US')} sq ft, ${sharePercent(s)}`;

export function homeParts(cents: number, accountId: string, office: HomeOffice): SplitPart[] {
  const company = Math.round((cents * office.officeSqFt) / office.homeSqFt);
  return [
    { accountId, cents: company },
    { accountId: office.ownerAccountId, cents: cents - company },
  ].filter((p) => p.cents > 0);
}
