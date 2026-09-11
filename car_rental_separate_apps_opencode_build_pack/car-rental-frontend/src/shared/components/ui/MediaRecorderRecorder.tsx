import { useState, useRef, useEffect } from 'react';
import { Button } from '@/shared/components/ui/Button';

interface MediaRecorderProps {
  label: string;
  onVideoCaptured: (videoDataUrl: string) => void;
  maxSeconds?: number;
  value?: string;
  onVideoCleared?: () => void;
}

// Phase 5 harden: duration ≤ 120s, captured/uploaded video ≤ 25 MB.
const MAX_RECORD_SECONDS = 120;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

export function MediaRecorderRecorder({ label, onVideoCaptured, maxSeconds = 30, value, onVideoCleared }: MediaRecorderProps) {
  const effectiveMax = Math.min(Math.max(maxSeconds, 1), MAX_RECORD_SECONDS);
  const [recording, setRecording] = useState(false);
  const [videoBlobUrl, setVideoBlobUrl] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const displayVideoUrl = videoBlobUrl || value || null;

  const startCamera = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: true });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'video/mp4' });
        // Phase 5 harden: size cap on captured video.
        if (blob.size > MAX_VIDEO_BYTES) {
          setError('Recording exceeds 25 MB. Please record a shorter clip or upload a smaller file.');
          chunksRef.current = [];
          return;
        }
        const url = URL.createObjectURL(blob);
        setVideoBlobUrl(url);

        // Convert blob to base64 DataURL for storage/transmission
        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string') {
            onVideoCaptured(reader.result);
          }
        };
        reader.readAsDataURL(blob);
      };

      recorder.start();
      setRecording(true);
      setSeconds(0);

      timerRef.current = setInterval(() => {
        setSeconds((prev) => {
          if (prev >= effectiveMax - 1) {
            stopCamera();
            return effectiveMax;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err) {
      setError('Unable to access device camera/microphone. Please allow camera permissions or upload video file.');
    }
  };

  const stopCamera = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
    }
    setRecording(false);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Phase 5 harden: size cap on uploaded video.
    if (file.size > MAX_VIDEO_BYTES) {
      setError('Video file exceeds 25 MB. Please choose a smaller file.');
      e.target.value = '';
      return;
    }
    if (file.type && !file.type.startsWith('video/')) {
      setError('Only video files are allowed.');
      e.target.value = '';
      return;
    }
    const url = URL.createObjectURL(file);
    setVideoBlobUrl(url);
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        onVideoCaptured(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleClear = () => {
    setVideoBlobUrl(null);
    if (onVideoCleared) onVideoCleared();
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-2">
            {label}
            {displayVideoUrl && (
              <span className="bg-emerald-100 text-emerald-800 text-[10px] px-2 py-0.5 rounded-full font-bold">
                ✓ Recorded Video Saved & Ready
              </span>
            )}
          </span>
          <p className="text-[11px] text-slate-500">Record a live video (max {effectiveMax}s, ≤ 25 MB) of vehicle condition & customer</p>
          <p className="text-[11px] text-slate-500">🎙️ Recording uses your camera and microphone — press Record to consent to audio/video capture.</p>
        </div>
        {recording && (
          <span className="flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-xs font-mono font-bold text-red-700 animate-pulse">
            🔴 REC 00:{seconds < 10 ? `0${seconds}` : seconds}
          </span>
        )}
      </div>

      {/* Camera Live Stream / Video Preview Container */}
      <div className="relative aspect-video w-full rounded-xl bg-slate-900 overflow-hidden flex items-center justify-center border border-slate-700">
        {displayVideoUrl ? (
          <video src={displayVideoUrl} controls className="h-full w-full object-contain" />
        ) : (
          <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
        )}

        {!recording && !displayVideoUrl && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-slate-900/80 text-white space-y-2">
            <span className="text-3xl">📹</span>
            <span className="text-xs font-semibold text-slate-300">Camera preview will appear when recording begins</span>
          </div>
        )}
      </div>

      {error && <div className="rounded-lg bg-red-50 p-2.5 text-xs text-red-700 border border-red-200">{error}</div>}

      {/* Video Recorder Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!recording ? (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              onClick={startCamera}
              className="bg-red-600 hover:bg-red-700 text-white font-bold text-xs"
            >
              {displayVideoUrl ? '🔄 Record / Replace Video' : '🔴 Record Live Video'}
            </Button>
            {displayVideoUrl && (
              <Button
                type="button"
                variant="secondary"
                onClick={handleClear}
                className="bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs"
              >
                🗑️ Remove Video
              </Button>
            )}
          </div>
        ) : (
          <Button type="button" onClick={stopCamera} className="bg-slate-900 text-white font-bold text-xs">
            ⏹ Stop & Save Recording
          </Button>
        )}

        <div className="text-xs text-slate-500">
          <label className="cursor-pointer text-teal-700 hover:underline font-bold">
            📁 Or Choose Video File
            <input type="file" accept="video/*" onChange={handleFileUpload} className="hidden" />
          </label>
        </div>
      </div>
    </div>
  );
}
