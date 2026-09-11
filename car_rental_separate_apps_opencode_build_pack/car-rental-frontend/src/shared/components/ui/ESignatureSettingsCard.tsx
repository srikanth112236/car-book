import React, { useRef, useState, useEffect } from 'react';

export const MASTER_ESIGN_KEY_PREFIX = 'wh-master-esign-';

export interface ContractSignatureData {
  signed: boolean;
  signatureUrl: string | null;
  signedAt?: string;
  agreedTerms?: boolean;
}

export function getSavedMasterSignature(userIdOrPhone?: string | null): string | null {
  try {
    const key = `${MASTER_ESIGN_KEY_PREFIX}${userIdOrPhone || 'default'}`;
    return localStorage.getItem(key) || localStorage.getItem(`${MASTER_ESIGN_KEY_PREFIX}default`);
  } catch {
    return null;
  }
}

export function saveMasterSignature(userIdOrPhone: string | null | undefined, dataUrl: string) {
  try {
    const key = `${MASTER_ESIGN_KEY_PREFIX}${userIdOrPhone || 'default'}`;
    localStorage.setItem(key, dataUrl);
    localStorage.setItem(`${MASTER_ESIGN_KEY_PREFIX}default`, dataUrl);
  } catch {
    /* ignore storage error */
  }
}

export function saveContractSignature(
  bookingId: string,
  bookingNumber: string | undefined,
  phone: string | undefined,
  signatureUrl: string
): ContractSignatureData {
  const signedAt = new Date().toLocaleString();
  const payload: ContractSignatureData = {
    signed: true,
    signatureUrl,
    signedAt,
    agreedTerms: true,
  };
  const json = JSON.stringify(payload);

  try {
    if (bookingId) localStorage.setItem(`wh-esign-${bookingId}`, json);
    if (bookingNumber) localStorage.setItem(`wh-esign-${bookingNumber}`, json);
    saveMasterSignature(phone, signatureUrl);
  } catch {
    /* ignore storage error */
  }

  return payload;
}

export function getContractSignature(
  bookingId?: string | null,
  bookingNumber?: string | null,
  phone?: string | null
): ContractSignatureData {
  let foundUrl: string | null = null;
  let signedAt: string | undefined = undefined;

  try {
    const keysToCheck = [
      bookingId ? `wh-esign-${bookingId}` : null,
      bookingNumber ? `wh-esign-${bookingNumber}` : null,
    ].filter(Boolean) as string[];

    for (const key of keysToCheck) {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.signed && parsed.signatureUrl) {
          foundUrl = parsed.signatureUrl;
          signedAt = parsed.signedAt;
          break;
        }
      }
    }
  } catch {
    /* ignore */
  }

  if (!foundUrl && phone) {
    foundUrl = getSavedMasterSignature(phone);
  }
  if (!foundUrl) {
    foundUrl = getSavedMasterSignature('default');
  }

  return {
    signed: Boolean(foundUrl),
    signatureUrl: foundUrl,
    signedAt: signedAt || new Date().toLocaleString(),
    agreedTerms: Boolean(foundUrl),
  };
}

export const ESignatureSettingsCard: React.FC<{ userIdOrPhone?: string | null; roleName?: string }> = ({
  userIdOrPhone,
  roleName = 'User',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [savedSig, setSavedSig] = useState<string | null>(null);
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEffect(() => {
    const existing = getSavedMasterSignature(userIdOrPhone);
    if (existing) {
      setSavedSig(existing);
    }
  }, [userIdOrPhone]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas && !savedSig) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
      }
    }
  }, [savedSig]);

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    setIsDrawing(true);
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      const rect = canvas.getBoundingClientRect();
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      if (ctx) {
        ctx.beginPath();
        ctx.moveTo(clientX - rect.left, clientY - rect.top);
      }
    }
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      const rect = canvas.getBoundingClientRect();
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      if (ctx) {
        ctx.lineTo(clientX - rect.left, clientY - rect.top);
        ctx.stroke();
      }
    }
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
  };

  const handleSaveSignature = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const dataUrl = canvas.toDataURL('image/png');
      saveMasterSignature(userIdOrPhone, dataUrl);
      setSavedSig(dataUrl);
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);
    }
  };

  const handleResetMasterSig = () => {
    setSavedSig(null);
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <span>✍️</span> Saved E-Signature Settings ({roleName})
          </h3>
          <p className="text-xs text-slate-500">
            Create your reusable master signature. Whenever you sign rental agreements, you can auto-apply this saved signature!
          </p>
        </div>
        {savedSig && (
          <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 text-xs font-bold rounded-full border border-emerald-200">
            ✓ Master E-Signature Active
          </span>
        )}
      </div>

      {savedSuccess && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold flex items-center justify-between">
          <span>✓ Your master E-Signature has been saved to your profile settings!</span>
        </div>
      )}

      {savedSig ? (
        <div className="space-y-3">
          <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 flex flex-col items-center">
            <span className="text-[10px] text-sky-400 font-mono font-bold uppercase tracking-wider mb-2">
              YOUR SAVED MASTER E-SIGNATURE STAMP
            </span>
            <img src={savedSig} alt="Saved Master E-Signature" className="h-20 object-contain" />
          </div>

          <div className="flex justify-end gap-2">
            <button
              onClick={handleResetMasterSig}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold border border-slate-300"
            >
              ✏️ Re-draw / Change Master Signature
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">Draw Master Signature Canvas</span>
            <button onClick={clearCanvas} className="text-xs text-teal-700 hover:underline font-semibold">
              Clear Canvas
            </button>
          </div>

          <div className="bg-slate-900 rounded-xl border border-slate-700 p-2 flex justify-center shadow-inner">
            <canvas
              ref={canvasRef}
              width={460}
              height={140}
              onMouseDown={startDrawing}
              onMouseMove={draw}
              onMouseUp={stopDrawing}
              onMouseLeave={stopDrawing}
              onTouchStart={startDrawing}
              onTouchMove={draw}
              onTouchEnd={stopDrawing}
              className="w-full max-w-[460px] h-[140px] cursor-crosshair bg-slate-950 rounded-lg touch-none"
            />
          </div>
          <p className="text-[11px] text-slate-500 text-center">
            Sign inside the canvas box above using finger touchscreen or mouse.
          </p>

          <div className="flex justify-end pt-1">
            <button
              onClick={handleSaveSignature}
              className="px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white font-bold rounded-xl text-xs shadow-md transition"
            >
              💾 Save Master E-Signature to Settings
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
