/**
 * Local rider payment voice chime (Phase 7.2).
 *
 * Synthesized locally in the browser (no external audio files, no network).
 * Called only after the server reports a verified paid company-QR payment.
 * All failures are swallowed: the UI still shows the server-paid state.
 */

export interface RiderPaymentChimeResult {
  played: boolean;
  via: 'speech+audio' | 'speech' | 'audio' | 'none';
}

export function playRiderPaymentChime(): RiderPaymentChimeResult {
  if (typeof window === 'undefined') return { played: false, via: 'none' };
  let speech = false;
  let audio = false;

  try {
    const synth = (window as any).speechSynthesis;
    const Utterance = (window as any).SpeechSynthesisUtterance;
    if (synth && typeof synth.speak === 'function' && typeof Utterance === 'function') {
      const utterance = new Utterance('Payment received');
      utterance.lang = 'en-IN';
      utterance.rate = 0.95;
      utterance.pitch = 1;
      if (typeof synth.cancel === 'function') synth.cancel();
      synth.speak(utterance);
      speech = true;
    }
  } catch {
    /* speech synthesis unavailable or blocked */
  }

  try {
    const Ctx = (window as any).AudioContext ?? (window as any).webkitAudioContext;
    if (typeof Ctx === 'function') {
      const ctx = new Ctx();
      const start = Number(ctx.currentTime) || 0;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      if (osc && gain && ctx.destination) {
        osc.type = 'sine';
        if (typeof osc.frequency?.setValueAtTime === 'function') {
          osc.frequency.setValueAtTime(880, start);
          osc.frequency.setValueAtTime(1174.66, start + 0.16);
        }
        if (typeof gain.gain?.setValueAtTime === 'function') {
          gain.gain.setValueAtTime(0.0001, start);
          if (typeof gain.gain.exponentialRampToValueAtTime === 'function') {
            gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
          }
        }
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.5);
        audio = true;
        window.setTimeout(() => {
          try {
            if (typeof ctx.close === 'function') ctx.close();
          } catch {
            /* ignore close failures */
          }
        }, 800);
      }
    }
  } catch {
    /* Web Audio unavailable or blocked by autoplay policy */
  }

  const via: RiderPaymentChimeResult['via'] =
    speech && audio ? 'speech+audio' : speech ? 'speech' : audio ? 'audio' : 'none';
  return { played: speech || audio, via };
}
