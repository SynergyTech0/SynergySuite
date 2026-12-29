import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import clsx from 'clsx';
import { useClickOutside } from '../hooks/useClickOutside';

type Item = { name: string; href: string };
type Column = { heading: string; items: Item[] };

const COLUMNS: Column[] = [
  {
    heading: 'Customers',
    items: [
      { name: 'Invoice', href: '/invoices/new' },
      { name: 'Receive payment', href: '/invoices' },
      { name: 'Quote', href: '/quotes/new' },
      { name: 'Customer', href: '/customers?new=1' },
    ],
  },
  {
    heading: 'Vendors',
    items: [
      { name: 'Expense', href: '/expenses?new=1' },
      { name: 'Bill', href: '/bills/new' },
      { name: 'Vendor', href: '/vendors?new=1' },
    ],
  },
  {
    heading: 'Other',
    items: [
      { name: 'Journal entry', href: '/journals?new=1' },
      { name: 'Account', href: '/accounts?new=1' },
    ],
  },
];

export function QuickCreateMenu() {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));

  return (
    <div className="relative px-3 pt-3 pb-1" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className={clsx(
          'w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold transition-colors',
          'bg-primary-600 text-white hover:bg-primary-700 shadow-sm',
        )}
        aria-haspopup="true"
        aria-expanded={open}
      >
        <Plus className="w-4 h-4" strokeWidth={2.5} />
        New
      </button>

      {open && (
        <div className="absolute left-3 right-3 top-full mt-1 z-50 bg-white rounded-xl shadow-lg border border-gray-200 p-4">
          <div className="grid grid-cols-1 gap-4">
            {COLUMNS.map((col) => (
              <div key={col.heading}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 mb-1.5">
                  {col.heading}
                </p>
                <div className="space-y-0.5">
                  {col.items.map((item) => (
                    <Link
                      key={item.name}
                      to={item.href}
                      onClick={() => setOpen(false)}
                      className="block px-2 py-1.5 text-sm text-gray-700 rounded-md hover:bg-primary-50 hover:text-primary-700 transition-colors"
                    >
                      {item.name}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
