import { holdReason } from './bank-text';

export type CategoryType = 'EXPENSE' | 'REVENUE';
export type Category = { key: string; name: string; type: CategoryType; number: string; aliases?: string[] };

export const CATEGORIES: Category[] = [
  { key: 'service-revenue', name: 'Service Revenue', type: 'REVENUE', number: '4020' },
  { key: 'interest-income', name: 'Interest Income', type: 'REVENUE', number: '4510' },
  { key: 'refunds', name: 'Refunds & Reimbursements', type: 'REVENUE', number: '4530', aliases: ['Other Income'] },
  { key: 'processing-fees', name: 'Merchant Processing Fees', type: 'EXPENSE', number: '5050', aliases: ['Merchant Processing Fees (COGS)', 'Bank Fees'] },
  { key: 'software', name: 'Software & Subscriptions', type: 'EXPENSE', number: '6410' },
  { key: 'hosting', name: 'Cloud Infrastructure & Hosting', type: 'EXPENSE', number: '6420' },
  { key: 'ai', name: 'AI & Data Services', type: 'EXPENSE', number: '6430' },
  { key: 'meals', name: 'Meals & Entertainment', type: 'EXPENSE', number: '6810', aliases: ['Travel and Entertainment'] },
  { key: 'travel', name: 'Travel', type: 'EXPENSE', number: '6820', aliases: ['Travel and Entertainment'] },
  { key: 'office', name: 'Office Supplies', type: 'EXPENSE', number: '6400', aliases: ['Office & Supplies'] },
  { key: 'postage', name: 'Postage & Shipping', type: 'EXPENSE', number: '6440', aliases: ['Office Supplies'] },
  { key: 'bank-fees', name: 'Bank Fees', type: 'EXPENSE', number: '7200', aliases: ['Bank & Merchant Fees'] },
  { key: 'interest-expense', name: 'Interest Expense', type: 'EXPENSE', number: '7100' },
  { key: 'rent', name: 'Rent Expense', type: 'EXPENSE', number: '6200', aliases: ['Rent & Lease'] },
  { key: 'equipment', name: 'Equipment & Hardware', type: 'EXPENSE', number: '6450' },
  { key: 'contractors', name: 'Contractors & Freelancers', type: 'EXPENSE', number: '6610', aliases: ['Contractors & Payroll', 'Professional Fees'] },
  { key: 'payroll-taxes', name: 'Payroll Taxes Expense', type: 'EXPENSE', number: '6110', aliases: ['Payroll Taxes', 'Payroll — Taxes'] },
  { key: 'payroll', name: 'Salaries and Wages', type: 'EXPENSE', number: '6100', aliases: ['Payroll — Wages'] },
  { key: 'marketing', name: 'Advertising and Marketing', type: 'EXPENSE', number: '6700', aliases: ['Advertising & Marketing'] },
  { key: 'domains', name: 'Website & Domains', type: 'EXPENSE', number: '6460' },
  { key: 'utilities', name: 'Utilities', type: 'EXPENSE', number: '6300', aliases: ['Utilities & Telecom'] },
  { key: 'phone', name: 'Telephone & Internet', type: 'EXPENSE', number: '6310', aliases: ['Utilities'] },
  { key: 'insurance', name: 'Insurance', type: 'EXPENSE', number: '6500' },
  { key: 'professional', name: 'Professional Fees', type: 'EXPENSE', number: '6600', aliases: ['Legal & Professional Fees'] },
  { key: 'dues', name: 'Dues & Memberships', type: 'EXPENSE', number: '6910' },
  { key: 'training', name: 'Training & Education', type: 'EXPENSE', number: '6920' },
  { key: 'taxes', name: 'Taxes & Licenses', type: 'EXPENSE', number: '6930' },
  { key: 'donations', name: 'Charitable Contributions', type: 'EXPENSE', number: '6940' },
  { key: 'vehicle', name: 'Vehicle & Fuel', type: 'EXPENSE', number: '6950' },
];

const OUT_RULES: [RegExp, string][] = [
  [/\b(gusto|adp|paychex|rippling|justworks|payroll)\b.*\btax/i, 'payroll-taxes'],
  [/\bgoogle\s*\*?\s*(workspace|gsuite)/i, 'software'],
  [/\b(openai|openrouter|cohere|hugging ?face|pinecone|replicate|mistral ai|elevenlabs|perplexity)\b/i, 'ai'],
  [/\b(aws|amazon web|google\s*\*?\s*cloud|runpod|lambda cloud|gcp|azure|digitalocean|linode|akamai|vultr|hetzner|cloudflare|heroku|netlify|vercel|ovh(?:cloud)?|ionos)\b/i, 'hosting'],
  [/\b(godaddy|namecheap|dnsimple|squarespace|wix|webflow)\b/i, 'domains'],
  [/\b(microsoft|msft|office ?365|adobe|github|gitlab|atlassian|notion|slack|zoom|dropbox|figma|canva|hubspot|salesforce|quickbooks|intuit|1password|zendesk|docusign|calendly|asana|airtable|zapier|twilio|sendgrid|mailgun|jetbrains|cursor)\b/i, 'software'],
  [/\b(facebook|meta ads|google ads|adwords|linkedin ads|tiktok ads|mailchimp|klaviyo)\b/i, 'marketing'],
  [/\b(air ?lines|delta air|united air|american air|southwest air|jetblue|expedia|hotel|airbnb|vrbo|marriott|hilton|hyatt|uber|lyft|taxi|hertz|avis|amtrak)\b/i, 'travel'],
  [/\b(restaurant|cafe|coffee|starbucks|dunkin|doordash|uber ?eats|grubhub|pizza|grill|chipotle|mcdonald|bakery)\b/i, 'meals'],
  [/\b(shell|chevron|exxon|sunoco|gas station|fuel|auto ?zone|car wash)\b/i, 'vehicle'],
  [/\b(staples|office depot|officemax|uline)\b/i, 'office'],
  [/\b(usps|fedex|dhl|stamps\.com|postage)\b/i, 'postage'],
  [/\b(gusto|adp|paychex|rippling|justworks|payroll)\b/i, 'payroll'],
  [/\b(upwork|fiverr|toptal)\b/i, 'contractors'],
  [/\b(interest charge|finance charge)\b/i, 'interest-expense'],
  [/\b(service charge|overdraft|wire fee|monthly maintenance|nsf|atm fee|foreign transaction fee|bank fee|bill pay fee)\b/i, 'bank-fees'],
  [/\b(stripe|square|paypal) (fee|fees|processing)\b/i, 'processing-fees'],
  [/\b(insurance|geico|state farm|hiscox|next insurance)\b/i, 'insurance'],
  [/\b(attorney|law (firm|office|group)|legal|llp|bookkeep\w*|cpa|tax prep)\b/i, 'professional'],
  [/\b(verizon|t-?mobile|ring ?central|dialpad|comcast|xfinity|spectrum|at&t)\b/i, 'phone'],
  [/\b(electric|duke energy|water|sewer|natural gas|utility)\b/i, 'utilities'],
  [/\b(wework|regus|office rent|rent payment)\b/i, 'rent'],
  [/\b(dell|lenovo|newegg|micro center|b&h photo)\b/i, 'equipment'],
  [/\b(membership|chamber of commerce)\b/i, 'dues'],
  [/\b(udemy|coursera|pluralsight)\b/i, 'training'],
  [/\b(irs|franchise tax|business license|secretary of state|sec of state|dept of revenue|division of corporations)\b/i, 'taxes'],
  [/\b(donation|charity)\b/i, 'donations'],
];

const IN_RULES: [RegExp, string][] = [
  [/\b(interest (earned|payment|credit|paid)|dividend)\b/i, 'interest-income'],
  [/\b(refund|purchase ret|return|reversal|credit adj)\b/i, 'refunds'],
  [/\b(invoice|remittance|customer payment)\b/i, 'service-revenue'],
];

const SURE = new Set(['ai', 'hosting', 'domains', 'software', 'marketing', 'postage', 'payroll', 'payroll-taxes', 'contractors', 'interest-expense', 'bank-fees', 'processing-fees', 'phone', 'interest-income']);

export function suggestCategory(description: string, direction: 'CREDIT' | 'DEBIT'): string | undefined {
  if (holdReason(description, direction)) return undefined;
  if (direction === 'DEBIT') return OUT_RULES.find(([re]) => re.test(description))?.[1];
  return IN_RULES.find(([re]) => re.test(description))?.[1];
}

const REFUND = /\b(refund|purchase ret|return|reversal|credit adj|adj)\b/i;

export function refundedCategory(description: string): string | undefined {
  if (holdReason(description, 'CREDIT') || !REFUND.test(description)) return undefined;
  return suggestCategory(description, 'DEBIT');
}

export const isSureCategory = (key: string) => SURE.has(key);

type ChartAccount = { id: string; name: string; accountType: string; accountNumber: string; isActive?: boolean | null };

export function accountFor<T extends ChartAccount>(category: Category, chart: T[]): T | undefined {
  const usable = chart.filter((a) => a.isActive !== false && a.accountType === category.type);
  for (const name of [category.name, ...(category.aliases ?? [])]) {
    const hit = usable.find((a) => a.name.toLowerCase() === name.toLowerCase());
    if (hit) return hit;
  }
  return undefined;
}
