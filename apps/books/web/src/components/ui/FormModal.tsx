import type { FormEvent, ReactNode } from 'react';
import { X } from 'lucide-react';
import clsx from 'clsx';

export function FormModal({
  title,
  onClose,
  onSubmit,
  submitLabel,
  pending,
  error,
  disabled,
  wide,
  children,
}: {
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  submitLabel: string;
  pending?: boolean;
  error?: unknown;
  disabled?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label={title}>
      <form onSubmit={submit} className={clsx('bg-white rounded-xl shadow-xl w-full mx-4 max-h-[90vh] flex flex-col', wide ? 'max-w-3xl' : 'max-w-md')}>
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="p-1 hover:bg-gray-100 rounded" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 space-y-4 overflow-y-auto">
          {children}
          {error ? <p className="text-sm text-red-600">{(error as Error).message || 'Something went wrong.'}</p> : null}
        </div>
        <div className="p-4 border-t bg-gray-50 rounded-b-xl flex gap-2">
          <button type="submit" disabled={pending || disabled} className="flex-1 btn-primary">
            {pending ? 'Saving…' : submitLabel}
          </button>
          <button type="button" onClick={onClose} className="flex-1 btn-secondary">
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}
