import { useState, useRef, useEffect, useCallback } from 'react';
import { Button } from '@/shared/components/ui/Button';

interface CameraCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (dataUrl: string) => void;
  title?: string;
  documentType?: 'aadhaar_front' | 'aadhaar_back' | 'pan_front' | 'pan_back' | 'photo' | 'document';
}

export function CameraCaptureModal({
  isOpen,
  onClose,
  onCapture,
  title = 'Capture Document Photo',
  documentType = 'document',
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const startCamera = useCallback(async (mode: 'environment' | 'user') => {
    setError(null);
    setIsStartingCamera(true);
    stopStream();

    try {
      // Check available devices
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = devices.filter((d) => d.kind === 'videoinput');
        setHasMultipleCameras(videoDevices.length > 1);
      } catch {
        /* ignore device enumeration */
      }

      const constraints: MediaStreamConstraints = {
        video: {
          facingMode: { ideal: mode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err: any) {
        // Fallback to any video device
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch (err: any) {
      setError(
        err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError'
          ? 'Camera access was denied. Please allow camera permissions in your browser.'
          : err.name === 'NotFoundError'
          ? 'No camera found on this device.'
          : 'Unable to access camera: ' + (err.message || 'Unknown error')
      );
    } finally {
      setIsStartingCamera(false);
    }
  }, [stopStream]);

  useEffect(() => {
    if (isOpen) {
      setCapturedImage(null);
      setError(null);
      void startCamera(facingMode);
    } else {
      stopStream();
      setCapturedImage(null);
    }

    return () => {
      stopStream();
    };
  }, [isOpen, startCamera, facingMode, stopStream]);

  const handleTakeSnapshot = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    if (video.videoWidth === 0 || video.videoHeight === 0) return;

    const canvas = document.createElement('canvas');
    let width = video.videoWidth;
    let height = video.videoHeight;
    const maxDim = 1600;
    if (width > maxDim || height > maxDim) {
      if (width > height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Flip if user-facing camera (mirror effect)
    if (facingMode === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    setCapturedImage(dataUrl);
    stopStream();
  };

  const handleRetake = () => {
    setCapturedImage(null);
    void startCamera(facingMode);
  };

  const handleConfirm = () => {
    if (capturedImage) {
      onCapture(capturedImage);
      onClose();
    }
  };

  const toggleCamera = () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    void startCamera(nextMode);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 sm:p-4 backdrop-blur-xs animate-in fade-in">
      <div className="relative flex w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-slate-900 text-white shadow-2xl border border-slate-800">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400">
              📸
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-100">{title}</h3>
              <p className="text-[11px] text-slate-400">
                {documentType.includes('aadhaar')
                  ? 'Align Aadhaar Card clearly within the guideline box'
                  : documentType.includes('pan')
                  ? 'Align PAN Card clearly within the guideline box'
                  : 'Capture clear, well-lit document photo'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white transition"
          >
            ✕
          </button>
        </div>

        {/* Viewfinder / Preview Body */}
        <div className="relative aspect-4/3 sm:aspect-16/10 w-full bg-black overflow-hidden flex items-center justify-center">
          {error ? (
            <div className="p-6 text-center space-y-3 max-w-xs">
              <span className="text-3xl">⚠️</span>
              <p className="text-xs text-rose-400 font-semibold">{error}</p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void startCamera(facingMode)}
                className="text-xs font-bold"
              >
                Retry Camera
              </Button>
            </div>
          ) : capturedImage ? (
            <div className="relative h-full w-full flex items-center justify-center bg-black">
              <img
                src={capturedImage}
                alt="Captured document"
                className="h-full w-full object-contain"
              />
              <div className="absolute top-3 left-3 bg-emerald-500/90 text-slate-950 font-bold text-[11px] px-2.5 py-1 rounded-full backdrop-blur-xs flex items-center gap-1.5 shadow-md">
                <span>✓</span> Snapshot Ready
              </div>
            </div>
          ) : (
            <div className="relative h-full w-full flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                autoPlay
                muted
                className={`h-full w-full object-cover ${facingMode === 'user' ? '-scale-x-100' : ''}`}
              />

              {/* Viewfinder Guideline Frame */}
              <div className="pointer-events-none absolute inset-6 sm:inset-8 rounded-xl border-2 border-dashed border-sky-400/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] flex flex-col justify-between p-3">
                <div className="flex justify-between items-start">
                  <div className="w-5 h-5 border-t-2 border-l-2 border-sky-400 rounded-tl-sm" />
                  <div className="w-5 h-5 border-t-2 border-r-2 border-sky-400 rounded-tr-sm" />
                </div>
                <div className="text-center">
                  <span className="inline-block bg-slate-900/80 text-sky-200 text-[10px] font-mono font-semibold px-3 py-1 rounded-full backdrop-blur-xs">
                    {documentType.includes('aadhaar')
                      ? '🪪 AADHAAR CARD FRAME'
                      : documentType.includes('pan')
                      ? '💳 PAN CARD FRAME'
                      : 'DOCUMENT FRAME'}
                  </span>
                </div>
                <div className="flex justify-between items-end">
                  <div className="w-5 h-5 border-b-2 border-l-2 border-sky-400 rounded-bl-sm" />
                  <div className="w-5 h-5 border-b-2 border-r-2 border-sky-400 rounded-br-sm" />
                </div>
              </div>

              {isStartingCamera && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-xs">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                    <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
                    Initializing camera...
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-900/90 px-4 py-3 sm:px-6">
          {capturedImage ? (
            <div className="flex w-full items-center justify-between gap-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleRetake}
                className="text-xs font-bold text-slate-300 border-slate-700 bg-slate-800 hover:bg-slate-700"
              >
                🔄 Retake Photo
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleConfirm}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md"
              >
                ✓ Use This Photo
              </Button>
            </div>
          ) : (
            <div className="flex w-full items-center justify-between gap-3">
              {hasMultipleCameras ? (
                <button
                  type="button"
                  onClick={toggleCamera}
                  title="Switch Front/Back Camera"
                  className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-700 hover:text-white transition"
                >
                  <span>🔄</span>
                  <span className="hidden sm:inline">Switch</span>
                </button>
              ) : (
                <div className="w-10" />
              )}

              {/* Shutter Button */}
              <button
                type="button"
                disabled={Boolean(error) || isStartingCamera}
                onClick={handleTakeSnapshot}
                className="group relative flex h-14 w-14 items-center justify-center rounded-full bg-white shadow-lg transition-transform active:scale-95 disabled:opacity-50 hover:ring-4 hover:ring-sky-400/30"
              >
                <div className="h-11 w-11 rounded-full border-2 border-slate-950 bg-sky-500 group-hover:bg-sky-400 transition" />
              </button>

              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-700 hover:text-white transition"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
