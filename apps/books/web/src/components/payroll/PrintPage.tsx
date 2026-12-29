import type { ReactNode } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

export function PrintPage({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className="bg-gray-100 min-h-screen py-6 print:bg-white print:py-0">
      <style>{`@media print { @page { size: letter; margin: 0.6in; } .no-print, aside, header, nav { display: none !important; } main { padding: 0 !important; margin: 0 !important; } }`}</style>
      <div className="no-print max-w-[8.5in] mx-auto mb-4 flex justify-between">
        <button className="btn-secondary" onClick={() => navigate(-1)}>
          <ArrowLeft className="w-4 h-4 mr-2" /> Back
        </button>
        <button className="btn-primary" onClick={() => window.print()}>
          <Printer className="w-4 h-4 mr-2" /> Print or save as PDF
        </button>
      </div>
      <div className="max-w-[8.5in] mx-auto bg-white shadow print:shadow-none p-[0.6in] print:p-0 text-[13px] text-gray-900">{children}</div>
    </div>
  );
}
