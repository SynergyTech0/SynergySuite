import { useAccounts, type Account } from '../../hooks/useAccounts';

const GROUPS: [string, string][] = [
  ['EXPENSE', 'Expenses'],
  ['REVENUE', 'Income'],
  ['ASSET', 'Assets'],
  ['LIABILITY', 'Liabilities and cards'],
  ['EQUITY', 'Equity'],
];

export function AccountSelect({
  label,
  value,
  onChange,
  filter = () => true,
  className = 'input',
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  filter?: (a: Account) => boolean;
  className?: string;
}) {
  const accounts = (useAccounts().data ?? []).filter((a) => a.isActive !== false && filter(a));
  return (
    <select aria-label={label} className={className} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Pick an account…</option>
      {GROUPS.map(([type, title]) => {
        const inGroup = accounts.filter((a) => a.accountType === type);
        return inGroup.length ? (
          <optgroup key={type} label={title}>
            {inGroup.map((a) => (
              <option key={a.id} value={a.id}>
                {a.accountNumber} {a.name}
              </option>
            ))}
          </optgroup>
        ) : null;
      })}
    </select>
  );
}
