import { afterEach, describe, expect, it, vi } from 'vitest';
import { playRiderPaymentChime } from './rider-voice-chime';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('rider payment voice chime (Phase 7.2)', () => {
  it('reports no playback when window is unavailable', () => {
    vi.stubGlobal('window', undefined);
    expect(playRiderPaymentChime()).toEqual({ played: false, via: 'none' });
  });

  it('speaks the payment announcement and synthesizes a local tone', () => {
    const speak = vi.fn();
    const cancel = vi.fn();
    const start = vi.fn();
    const stop = vi.fn();
    const connect = vi.fn();
    const setValueAtTime = vi.fn();
    const exponentialRampToValueAtTime = vi.fn();
    const close = vi.fn();
    class SpeechSynthesisUtterance {
      text: string;
      lang = '';
      rate = 1;
      pitch = 1;
      constructor(text: string) {
        this.text = text;
      }
    }
    class AudioContext {
      currentTime = 1;
      destination = {};
      createOscillator = () => ({
        type: 'sine',
        frequency: { setValueAtTime },
        connect,
        start,
        stop,
      });
      createGain = () => ({
        gain: { setValueAtTime, exponentialRampToValueAtTime },
        connect,
      });
      close = close;
    }
    vi.stubGlobal('window', {
      speechSynthesis: { speak, cancel },
      SpeechSynthesisUtterance,
      AudioContext,
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    });

    const result = playRiderPaymentChime();
    expect(result).toEqual({ played: true, via: 'speech+audio' });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak.mock.calls[0][0].text).toBe('Payment received');
    expect(start).toHaveBeenCalledWith(1);
    expect(stop).toHaveBeenCalledWith(1.5);
    expect(exponentialRampToValueAtTime).toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('falls back to speech only and swallows blocked audio', () => {
    const speak = vi.fn();
    class SpeechSynthesisUtterance {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    }
    vi.stubGlobal('window', {
      speechSynthesis: { speak },
      SpeechSynthesisUtterance,
      AudioContext: class {
        constructor() {
          throw new Error('autoplay blocked');
        }
      },
    });
    expect(playRiderPaymentChime()).toEqual({ played: true, via: 'speech' });
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it('returns played false when both APIs throw', () => {
    vi.stubGlobal('window', {
      get speechSynthesis() {
        throw new Error('blocked');
      },
      get AudioContext() {
        throw new Error('blocked');
      },
    });
    expect(playRiderPaymentChime()).toEqual({ played: false, via: 'none' });
  });
});
