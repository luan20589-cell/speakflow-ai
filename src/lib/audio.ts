import type { BrowserAccent } from '../types';

export function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

/**
 * Strips codec suffix (e.g. `audio/webm;codecs=opus` -> `audio/webm`) so Gemini API
 * accepts `inlineData.mimeType` without HTTP 400.
 */
export function cleanMimeTypeForGemini(mimeType: string): string {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (!base || base === 'application/octet-stream') return 'audio/webm';
  return base;
}

export function blobToCleanBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu ghi âm.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Builds a valid 44-byte RIFF/WAVE header for 16-bit signed mono PCM bytes.
 */
export function buildWavBytesFromPcm(pcmBytes: Uint8Array, sampleRate = 24000): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBytes.byteLength;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const out = new Uint8Array(buffer);
  out.set(pcmBytes, 44);
  return out;
}

export function extractPcmRate(mimeType: string, defaultRate = 24000): number {
  const match = /rate=(\d+)/i.exec(mimeType);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
      return parsed;
    }
  }
  return defaultRate;
}

/**
 * Converts Gemini TTS `inlineData` (raw PCM `audio/L16` / `audio/pcm` or WAV/MP3)
 * into a browser-playable Blob for Chrome and Safari.
 */
export function decodeGeminiAudioToBlob(base64Data: string, mimeType: string): Blob {
  const bytes = base64ToUint8Array(base64Data);
  const lower = (mimeType || '').toLowerCase();

  if (lower.includes('audio/l16') || lower.includes('audio/pcm')) {
    const rate = extractPcmRate(mimeType, 24000);
    const wavBytes = buildWavBytesFromPcm(bytes, rate);
    return new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
  }

  return new Blob([bytes.buffer as ArrayBuffer], {
    type: cleanMimeTypeForGemini(mimeType || 'audio/wav'),
  });
}

// Tiny silent 44-byte + 2-byte WAV to unlock iOS Safari audio playback in user gesture
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let sharedAudioCtx: AudioContext | null = null;

export function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

/**
 * Must be invoked directly inside a click/tap handler ("Bắt đầu buổi nói") so iOS Safari
 * unlocks AudioContext, HTMLAudioElement, and SpeechSynthesis for subsequent async playback.
 */
export function unlockAudioPlayback(audioEl?: HTMLAudioElement | null): void {
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
  } catch {
    // Ignore unlock failures on restricted devices
  }

  if (audioEl) {
    try {
      audioEl.src = SILENT_WAV_DATA_URI;
      const p = audioEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch {
      // Ignore
    }
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const warmup = new SpeechSynthesisUtterance(' ');
      warmup.volume = 0;
      window.speechSynthesis.speak(warmup);
    } catch {
      // Ignore
    }
  }
}

/**
 * Splits text into sentence chunks to prevent Chrome's 15-second SpeechSynthesis cutoff bug.
 */
export function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const rawParts = normalized.match(/[^.!?]+[.!?]*\s*/g) ?? [normalized];
  const chunks: string[] = [];

  for (const part of rawParts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.length <= 180) {
      chunks.push(trimmed);
    } else {
      // Further split very long sentences by comma/clause
      const subParts = trimmed.split(/(?<=[,;:])\s+/);
      let buf = '';
      for (const sub of subParts) {
        if ((buf + ' ' + sub).trim().length > 180 && buf) {
          chunks.push(buf.trim());
          buf = sub;
        } else {
          buf = buf ? `${buf} ${sub}` : sub;
        }
      }
      if (buf.trim()) chunks.push(buf.trim());
    }
  }

  return chunks;
}

export function getFilteredEnglishVoices(
  voices: SpeechSynthesisVoice[],
  accent: BrowserAccent
): SpeechSynthesisVoice[] {
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  if (accent === 'all') {
    const preferred = english.filter((v) => {
      const l = v.lang.toLowerCase();
      return l.startsWith('en-us') || l.startsWith('en-gb') || l.startsWith('en-au');
    });
    return preferred.length > 0 ? preferred : english;
  }
  const exact = english.filter((v) => v.lang.toLowerCase().startsWith(accent.toLowerCase()));
  return exact.length > 0 ? exact : english;
}

export interface BrowserSpeakHandle {
  cancel: () => void;
}

export function speakWithBrowserTts(
  text: string,
  options: {
    voiceURI?: string;
    accent: BrowserAccent;
    rate: number;
  },
  callbacks: {
    onEnd: () => void;
    onError: (msg: string) => void;
  }
): BrowserSpeakHandle {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    callbacks.onError('Trình duyệt không hỗ trợ Web Speech API.');
    return { cancel: () => {} };
  }

  const synth = window.speechSynthesis;
  synth.cancel();

  const chunks = splitIntoSentences(text);
  if (chunks.length === 0) {
    callbacks.onEnd();
    return { cancel: () => {} };
  }

  const allVoices = synth.getVoices();
  const filtered = getFilteredEnglishVoices(allVoices, options.accent);
  const selectedVoice =
    allVoices.find((v) => v.voiceURI === options.voiceURI) ??
    filtered[0] ??
    allVoices.find((v) => v.lang.toLowerCase().startsWith('en')) ??
    null;

  let cancelled = false;
  let index = 0;

  const speakNext = () => {
    if (cancelled) return;
    if (index >= chunks.length) {
      callbacks.onEnd();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(chunks[index]);
    if (selectedVoice) {
      utterance.voice = selectedVoice;
      utterance.lang = selectedVoice.lang;
    } else {
      utterance.lang = options.accent === 'all' ? 'en-US' : options.accent;
    }
    utterance.rate = Math.min(1.5, Math.max(0.6, options.rate));

    utterance.onend = () => {
      if (cancelled) return;
      index++;
      speakNext();
    };

    utterance.onerror = (ev) => {
      if (cancelled) return;
      if (ev.error === 'interrupted' || ev.error === 'canceled') return;
      callbacks.onError(`Lỗi giọng đọc trình duyệt: ${ev.error}`);
    };

    synth.speak(utterance);
  };

  speakNext();

  return {
    cancel: () => {
      cancelled = true;
      try {
        synth.cancel();
      } catch {
        // Ignore
      }
    },
  };
}

export function cancelAllSpeech(audioEl?: HTMLAudioElement | null): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
  if (audioEl) {
    try {
      audioEl.pause();
      audioEl.currentTime = 0;
    } catch {
      // Ignore
    }
  }
}

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

export async function requestScreenWakeLock(): Promise<WakeLockSentinelLike | null> {
  try {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (nav.wakeLock && typeof nav.wakeLock.request === 'function') {
      return await nav.wakeLock.request('screen');
    }
  } catch {
    // Gracefully ignore when unsupported or battery saver blocks WakeLock
  }
  return null;
}

export async function releaseScreenWakeLock(
  sentinel: WakeLockSentinelLike | null
): Promise<void> {
  if (!sentinel || sentinel.released) return;
  try {
    await sentinel.release();
  } catch {
    // Ignore
  }
}
