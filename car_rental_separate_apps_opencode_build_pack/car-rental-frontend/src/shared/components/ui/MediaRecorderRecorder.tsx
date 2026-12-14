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
        const mime = recorder.mimeType || 'video/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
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
    if (videoBlobUrl) URL.revokeObjectURL(videoBlobUrl);
    setVideoBlobUrl(null);
    if (onVideoCleared) onVideoCleared();
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    return () => {
      if (videoBlobUrl) URL.revokeObjectURL(videoBlobUrl);
    };
  }, [videoBlobUrl]);

  return (
    <div className="rounded-xl border border-line bg-brand-50/40 p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink">
            {label}
            {displayVideoUrl && (
              <span className="rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-[10px] font-semibold text-ok">
                Saved and ready
              </span>
            )}
          </span>
          <p className="text-[11px] text-ink-soft">
            Record a live video (max {effectiveMax}s, ≤ 25 MB) of the asset condition and customer.
          </p>
          <p className="text-[11px] text-ink-mute">
            Recording uses your camera and microphone. Press record to consent to audio and video capture.
          </p>
        </div>
        {recording && (
          <span className="flex items-center gap-1.5 rounded-full bg-danger/10 px-3 py-1 text-xs font-mono font-bold text-danger animate-pulse">
            <span className="h-1.5 w-1.5 rounded-full bg-danger" aria-hidden="true" />
            REC 00:{seconds < 10 ? `0${seconds}` : seconds}
          </span>
        )}
      </div>

      {/* Camera live stream / video preview */}
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-line bg-ink/90 flex items-center justify-center">
        {displayVideoUrl ? (
          <video src={displayVideoUrl} controls className="h-full w-full object-contain" />
        ) : (
          <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
        )}

        {!recording && !displayVideoUrl && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-ink/80 p-4 text-center text-white">
            <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 text-[10px] font-bold">
              REC
            </span>
            <span className="text-xs font-semibold text-white/75">
              The camera preview appears when recording begins.
            </span>
          </div>
        )}
      </div>

      {error && <div className="rounded-lg border border-danger/25 bg-danger/10 p-2.5 text-xs text-danger">{error}</div>}

      {/* Recorder actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!recording ? (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              onClick={startCamera}
              className="bg-danger text-white hover:bg-danger/90 text-xs font-semibold"
            >
              {displayVideoUrl ? 'Record or replace video' : 'Record live video'}
            </Button>
            {displayVideoUrl && (
              <Button
                type="button"
                variant="secondary"
                onClick={handleClear}
                className="text-xs font-semibold"
              >
                Remove video
              </Button>
            )}
          </div>
        ) : (
          <Button type="button" onClick={stopCamera} className="text-xs font-semibold">
            Stop and save recording
          </Button>
        )}

        <div className="text-xs text-ink-soft">
          <label className="cursor-pointer font-semibold text-brand-700 hover:underline">
            Or choose a video file
            <input type="file" accept="video/*" onChange={handleFileUpload} className="hidden" />
          </label>
        </div>
      </div>
    </div>
  );
}
