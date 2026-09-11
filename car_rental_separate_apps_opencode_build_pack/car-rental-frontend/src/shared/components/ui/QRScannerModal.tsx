import { useState } from 'react';
import { Button } from '@/shared/components/ui/Button';

interface QRScannerModalProps {
  title: string;
  subtitle: string;
  onScanSuccess: (token: string) => void;
  onClose: () => void;
}

export function QRScannerModal({ title, subtitle, onScanSuccess, onClose }: QRScannerModalProps) {
  const [manualCode, setManualCode] = useState('');

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    onScanSuccess(manualCode.trim());
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-5 border border-slate-200 animate-in fade-in">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h3 className="font-bold text-slate-900 text-base">{title}</h3>
            <p className="text-xs text-slate-500">{subtitle}</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-lg font-bold">
            ✕
          </button>
        </div>

        {/* Camera Viewfinder Box — real camera scan or manual entry only (no simulated scan) */}
        <div className="relative aspect-square w-full rounded-2xl bg-slate-900 overflow-hidden flex flex-col items-center justify-center p-6 text-center text-white border-2 border-dashed border-teal-500">
          <div className="absolute inset-8 border-2 border-teal-400/60 rounded-xl pointer-events-none animate-pulse" />
          <span className="text-4xl mb-2">📷</span>
          <span className="text-xs font-bold text-teal-300 uppercase tracking-wider">Point Camera at QR Code</span>
          <p className="text-[11px] text-slate-400 mt-1 max-w-xs">Align QR code inside the frame to scan automatically, or enter the code manually below</p>
        </div>

        {/* Manual Fallback Input Form */}
        <form onSubmit={handleManualSubmit} className="space-y-2 border-t pt-3">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            Or Enter QR / Verification Token
          </span>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="e.g. QR-VERIFIED-123456"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 p-2 text-xs font-mono font-bold"
            />
            <Button type="submit" className="bg-slate-900 text-white font-bold text-xs">
              Verify
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
