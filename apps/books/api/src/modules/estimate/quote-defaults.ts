export type QuoteDefaults = {
  validDays: number;
  netDays: number;
  unitPrice: number;
  notes: string;
  terms: string;
  footer: string;
  phone: string;
  email: string;
  website: string;
  logoUrl: string;
};

export const BUILT_IN_QUOTE_DEFAULTS: QuoteDefaults = {
  validDays: 30,
  netDays: 30,
  unitPrice: 1000,
  notes: [
    'Standard pricing: $1,000 per licensed unit per year. Count vCPUs (physical cores on bare metal) available to each running instance, minimum four units per instance; cluster nodes and read replicas count in full. Passive standbys are treated under Section 2.5 of the license; containers and Kubernetes follow Section 4.2.',
    'One standard remote installation, updates and standard business-day email support are included. Data migration, custom work and on-site visits are quoted separately. Customer pays cloud infrastructure costs separately.',
  ].join('\n\n'),
  terms: [
    'Annual subscription invoiced in full at signing, due within 30 days; fees exclude applicable taxes. Added licensed units are prorated to the end of the subscription year, subject to the order and license. Marketplace-billed offers follow the marketplace terms.',
    'This quotation is not an order. A signed order or accepted marketplace offer is required to purchase. All pricing and scope are subject to the final order and SynergyDB License and Subscription Agreement.',
  ].join('\n\n'),
  footer: 'Prepared by Synergy Technologies Inc.',
  phone: '(910) 789-9754',
  email: 'support@synergytech.cloud',
  website: 'synergytech.cloud',
  logoUrl: '',
};

export function mergeQuoteDefaults(settings: unknown): QuoteDefaults {
  const stored =
    settings && typeof settings === 'object' && !Array.isArray(settings)
      ? ((settings as Record<string, unknown>).quoteDefaults as Partial<QuoteDefaults> | undefined)
      : undefined;
  const merged: QuoteDefaults = { ...BUILT_IN_QUOTE_DEFAULTS };
  if (stored && typeof stored === 'object') {
    for (const key of Object.keys(BUILT_IN_QUOTE_DEFAULTS) as (keyof QuoteDefaults)[]) {
      const value = stored[key];
      if (value !== undefined && value !== null && typeof value === typeof BUILT_IN_QUOTE_DEFAULTS[key]) {
        (merged as Record<string, unknown>)[key] = value;
      }
    }
  }
  return merged;
}
