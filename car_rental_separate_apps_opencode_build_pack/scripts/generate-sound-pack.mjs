/**
 * Kwiqdo Sound Pack Generator
 * Reads the 56 sound definitions from wheelhouse-shared/src/audio/soundCatalog.ts,
 * synthesizes crisp 22050 Hz 16-bit mono PCM .wav files, preserves the 5 existing
 * kwiqdo_*.wav files in both mobile apps, writes the 11 missing core .wav files
 * into both apps' assets/sounds/, writes all 40 CDN .wav files into
 * car-rental-backend/assets/sound-pack/, and emits manifest.json for all 56 tones.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOUND_CATALOG } from '../wheelhouse-shared/src/audio/soundCatalog.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MOBILE_SOUNDS_DIR = path.join(ROOT, 'car-rental-mobile', 'assets', 'sounds');
const CAPTAIN_SOUNDS_DIR = path.join(ROOT, 'car-rental-captain', 'assets', 'sounds');
const CDN_PACK_DIR = path.join(ROOT, 'car-rental-backend', 'assets', 'sound-pack');
const MANIFEST_PATH = path.join(CDN_PACK_DIR, 'manifest.json');

const SAMPLE_RATE = 22050;
const PEAK_GAIN = 0.891; // -1 dBFS

const PRESERVED_CORE_FILES = new Set([
  'kwiqdo_chime',
  'kwiqdo_ride_alert',
  'kwiqdo_arrived',
  'kwiqdo_cash_in',
  'kwiqdo_urgent_sos',
]);

function hashSeed(str) {
  const buf = crypto.createHash('sha256').update(str).digest();
  return buf.readUInt32BE(0);
}

function envelope(t, dur, attackSec = 0.012, releaseSec = 0.06) {
  if (t < 0 || t >= dur) return 0;
  const att = Math.min(1, t / Math.max(0.002, attackSec));
  const rel = Math.min(1, (dur - t) / Math.max(0.005, releaseSec));
  return att * rel;
}

function synthTone(sound) {
  const durSec = Math.max(0.35, Math.min(2.2, sound.durationMs / 1000));
  const totalSamples = Math.floor(SAMPLE_RATE * durSec);
  const samples = new Float64Array(totalSamples);
  const seed = hashSeed(sound.id);
  const detune = 1 + (((seed % 19) - 9) * 0.012);

  const addNote = (startSec, noteDur, freq, amp, mode = 'sine') => {
    const startIdx = Math.max(0, Math.floor(startSec * SAMPLE_RATE));
    const endIdx = Math.min(totalSamples, Math.floor((startSec + noteDur) * SAMPLE_RATE));
    for (let i = startIdx; i < endIdx; i += 1) {
      const t = (i - startIdx) / SAMPLE_RATE;
      const env = envelope(t, noteDur, 0.01, Math.min(0.12, noteDur * 0.45));
      const f = freq * detune;
      let v = 0;
      if (mode === 'bell') {
        v =
          Math.sin(2 * Math.PI * f * t) * 0.68 +
          Math.sin(2 * Math.PI * f * 2.01 * t) * 0.22 * Math.exp(-t * 5) +
          Math.sin(2 * Math.PI * f * 3.02 * t) * 0.10 * Math.exp(-t * 9);
      } else if (mode === 'triangle') {
        const phase = (f * t) % 1;
        v = 2 * Math.abs(2 * phase - 1) - 1;
      } else if (mode === 'horn') {
        v =
          Math.sin(2 * Math.PI * f * t) * 0.55 +
          Math.sin(2 * Math.PI * f * 2 * t) * 0.28 +
          Math.sin(2 * Math.PI * f * 3 * t) * 0.17;
      } else if (mode === 'flute') {
        const vib = 1 + 0.008 * Math.sin(2 * Math.PI * 5.2 * t);
        v = Math.sin(2 * Math.PI * f * vib * t) * 0.78 + Math.sin(2 * Math.PI * f * 2 * t) * 0.14;
      } else if (mode === 'tabla') {
        const pitchDrop = 1 + 0.45 * Math.exp(-t * 28);
        v = Math.sin(2 * Math.PI * f * pitchDrop * t) * Math.exp(-t * 10);
      } else if (mode === 'chirp') {
        const sweep = f * (1 + 0.35 * (t / Math.max(0.05, noteDur)));
        v = Math.sin(2 * Math.PI * sweep * t) * 0.8 + Math.sin(2 * Math.PI * sweep * 1.5 * t) * 0.2;
      } else {
        v = Math.sin(2 * Math.PI * f * t);
      }
      samples[i] += v * amp * env;
    }
  };

  switch (sound.category) {
    case 'chimes':
      addNote(0.0, durSec * 0.55, 784, 0.55, 'bell');
      addNote(durSec * 0.22, durSec * 0.65, 1046.5, 0.6, 'bell');
      addNote(durSec * 0.42, durSec * 0.55, 1318.5, 0.45, 'bell');
      break;
    case 'modern':
      addNote(0.0, durSec * 0.32, 523.25, 0.65, 'triangle');
      addNote(durSec * 0.24, durSec * 0.45, 783.99, 0.75, 'sine');
      addNote(durSec * 0.48, durSec * 0.42, 987.77, 0.45, 'sine');
      break;
    case 'payment':
      addNote(0.0, durSec * 0.35, 880, 0.55, 'bell');
      addNote(durSec * 0.16, durSec * 0.42, 1174.66, 0.65, 'bell');
      addNote(durSec * 0.32, durSec * 0.62, 1567.98, 0.75, 'bell');
      break;
    case 'urgent':
      for (let k = 0; k < 3; k += 1) {
        const s = k * (durSec / 3.1);
        addNote(s, durSec * 0.22, k % 2 === 0 ? 920 : 1220, 0.85, 'horn');
      }
      break;
    case 'calm':
      addNote(0.0, durSec * 0.75, 392, 0.48, 'sine');
      addNote(durSec * 0.18, durSec * 0.78, 493.88, 0.46, 'sine');
      addNote(durSec * 0.34, durSec * 0.64, 587.33, 0.42, 'bell');
      break;
    case 'tech':
      addNote(0.0, durSec * 0.26, 660, 0.6, 'chirp');
      addNote(durSec * 0.28, durSec * 0.32, 990, 0.65, 'chirp');
      addNote(durSec * 0.56, durSec * 0.36, 1320, 0.5, 'sine');
      break;
    case 'indian':
      addNote(0.0, durSec * 0.42, 220, 0.75, 'tabla');
      addNote(durSec * 0.16, durSec * 0.58, 587.33, 0.62, 'flute');
      addNote(durSec * 0.42, durSec * 0.54, 659.25, 0.55, 'flute');
      break;
    case 'voice_stings':
    default:
      addNote(0.0, durSec * 0.22, 659.25, 0.65, 'horn');
      addNote(durSec * 0.19, durSec * 0.22, 880, 0.7, 'bell');
      addNote(durSec * 0.38, durSec * 0.55, 1174.66, 0.75, 'bell');
      break;
  }

  // Peak normalize to -1 dBFS and apply tiny edge fade for zero click.
  let maxAbs = 1e-9;
  for (let i = 0; i < totalSamples; i += 1) {
    const a = Math.abs(samples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const scale = PEAK_GAIN / maxAbs;
  const fadeSamples = Math.min(80, Math.floor(totalSamples * 0.02));
  const pcm = Buffer.alloc(totalSamples * 2);
  for (let i = 0; i < totalSamples; i += 1) {
    let edge = 1;
    if (i < fadeSamples) edge = i / fadeSamples;
    else if (i >= totalSamples - fadeSamples) edge = (totalSamples - 1 - i) / fadeSamples;
    const clamped = Math.max(-1, Math.min(1, samples[i] * scale * edge));
    pcm.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }

  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function main() {
  fs.mkdirSync(MOBILE_SOUNDS_DIR, { recursive: true });
  fs.mkdirSync(CAPTAIN_SOUNDS_DIR, { recursive: true });
  fs.mkdirSync(CDN_PACK_DIR, { recursive: true });

  const manifestSounds = [];
  let generatedCore = 0;
  let preservedCore = 0;
  let generatedCdn = 0;

  for (const sound of SOUND_CATALOG) {
    const fileName = `${sound.fileKey}.wav`;
    if (sound.bundle === 'core') {
      const mobilePath = path.join(MOBILE_SOUNDS_DIR, fileName);
      const captainPath = path.join(CAPTAIN_SOUNDS_DIR, fileName);
      let buf;
      if (PRESERVED_CORE_FILES.has(sound.id) && fs.existsSync(mobilePath)) {
        buf = fs.readFileSync(mobilePath);
        preservedCore += 1;
      } else {
        buf = synthTone(sound);
        fs.writeFileSync(mobilePath, buf);
        fs.writeFileSync(captainPath, buf);
        generatedCore += 1;
      }
      manifestSounds.push({
        id: sound.id,
        category: sound.category,
        bundle: sound.bundle,
        fileKey: sound.fileKey,
        sizeBytes: buf.length,
        durationMs: sound.durationMs,
        sha256: sha256(buf),
      });
    } else {
      const buf = synthTone(sound);
      fs.writeFileSync(path.join(CDN_PACK_DIR, fileName), buf);
      generatedCdn += 1;
      manifestSounds.push({
        id: sound.id,
        category: sound.category,
        bundle: sound.bundle,
        fileKey: sound.fileKey,
        sizeBytes: buf.length,
        durationMs: sound.durationMs,
        sha256: sha256(buf),
      });
    }
  }

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sampleRate: SAMPLE_RATE,
    channels: 1,
    bitDepth: 16,
    sounds: manifestSounds,
  };
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');

  const dirTotalBytes = (dir) =>
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.wav'))
      .reduce((acc, f) => acc + fs.statSync(path.join(dir, f)).size, 0);

  const mobileBytes = dirTotalBytes(MOBILE_SOUNDS_DIR);
  const captainBytes = dirTotalBytes(CAPTAIN_SOUNDS_DIR);
  const cdnBytes = dirTotalBytes(CDN_PACK_DIR);

  console.log(
    JSON.stringify(
      {
        totalCatalog: SOUND_CATALOG.length,
        preservedCore,
        generatedCore,
        generatedCdn,
        manifestCount: manifestSounds.length,
        mobileCoreBytes: mobileBytes,
        captainCoreBytes: captainBytes,
        cdnPackBytes: cdnBytes,
      },
      null,
      2,
    ),
  );
}

main();
