import { transcodeExoticVideoInBrowser } from './browserFfmpeg';
import { normalizeFreeGeminiModel } from './geminiClient';
import { researchTopicKnowledge } from './knowledgeClient';
import {
  AspectRatio,
  ClipObservationMetrics,
  ClipperCaptionStyle,
  ClipperDurationPreset,
  ClipperFramingMode,
  ClipViralityBreakdown,
  KnowledgeReference,
  RenderResult,
  ViralClipCandidate,
} from '../types/studio';

export const MAX_BROWSER_NATIVE_VIDEO_GB = 2; // Hingga ~2-4 GB lokal di Chrome/Edge 64-bit
export const MAX_SERVER_TRANSCODE_MB = 100; // Batas konversi otomatis server untuk format eksotis (MKV/AVI/FLV/dll)
export const YOUTUBE_SHORTS_MAX_SEC = 58; // Margin aman di bawah batas resmi 60 detik YouTube Shorts

export interface SourceVideoMetadata {
  durationSec: number;
  width: number;
  height: number;
  fileName: string;
  sizeBytes: number;
  transcodedFromExotic?: boolean;
}

interface FineAudioProfile {
  rmsPerSec: number[];
  rms10Hz: number[];
  speechThreshold: number;
  decodedBuffer: AudioBuffer | null;
}

interface ClipWordTiming {
  word: string;
  startSec: number;
  endSec: number;
}

function pickClipMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return 'video/webm';
}

export async function readVideoMetadata(objectUrl: string, file: File): Promise<SourceVideoMetadata> {
  return await new Promise<SourceVideoMetadata>((resolve, reject) => {
    const vid = document.createElement('video');
    vid.preload = 'metadata';
    vid.muted = true;
    const timer = setTimeout(() => reject(new Error('Timeout membaca metadata video.')), 25000);
    vid.onloadedmetadata = () => {
      clearTimeout(timer);
      const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 30;
      resolve({
        durationSec: dur,
        width: vid.videoWidth || 1280,
        height: vid.videoHeight || 720,
        fileName: file.name,
        sizeBytes: file.size,
      });
    };
    vid.onerror = () => {
      clearTimeout(timer);
      reject(new Error('CODEC_UNSUPPORTED'));
    };
    vid.src = objectUrl;
  });
}

export async function transcodeVideoViaServerFallback(
  file: File,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const extMatch = file.name.toLowerCase().match(/\.([a-z0-9]{2,6})$/);
  const ext = extMatch?.[1] || 'bin';

  const isStatic =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

  if (!isStatic && file.size <= MAX_SERVER_TRANSCODE_MB * 1024 * 1024) {
    try {
      const res = await fetch('/api/video/transcode', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Ext': ext,
        },
        body: file,
      });

      if (res.ok) {
        const blob = await res.blob();
        if (blob.size >= 1000) {
          return blob;
        }
      }
      if (res.status !== 404 && res.status !== 405 && res.status < 500) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (json?.error) throw new Error(json.error);
      }
    } catch (err) {
      if (
        err instanceof Error &&
        (err.message.includes('melebihi batas') || err.message.includes('FFmpeg gagal'))
      ) {
        throw err;
      }
      // Fall through to FFmpeg.wasm browser transcode
    }
  }

  return await transcodeExoticVideoInBrowser(file, onProgress);
}

async function computeFineAudioProfile(file: File, durationSec: number): Promise<FineAudioProfile> {
  const totalSecBuckets = Math.max(5, Math.ceil(durationSec));
  const total10HzBuckets = Math.max(20, Math.ceil(durationSec * 10));
  const fallback1s = Array.from({ length: totalSecBuckets }, (_, i) =>
    0.45 + 0.35 * Math.abs(Math.sin(i * 0.7))
  );
  const fallback10Hz = Array.from({ length: total10HzBuckets }, (_, i) =>
    0.42 + 0.36 * Math.abs(Math.sin(i * 0.23))
  );

  // Protect browser RAM on huge >220MB files
  if (file.size > 220 * 1024 * 1024) {
    return {
      rmsPerSec: fallback1s,
      rms10Hz: fallback10Hz,
      speechThreshold: 0.22,
      decodedBuffer: null,
    };
  }

  let audioCtx: AudioContext | null = null;
  try {
    const arr = await file.arrayBuffer();
    audioCtx = new AudioContext();
    const audioBuf = await audioCtx.decodeAudioData(arr);
    const ch = audioBuf.getChannelData(0);
    const sampleRate = audioBuf.sampleRate;

    const raw10Hz: number[] = [];
    let maxRms10 = 0.001;
    const samplesPerStep = Math.max(1, Math.floor(sampleRate * 0.1));

    for (let b = 0; b < total10HzBuckets; b++) {
      const start = Math.floor(b * samplesPerStep);
      const end = Math.min(ch.length, Math.floor((b + 1) * samplesPerStep));
      if (end <= start) {
        raw10Hz.push(0.02);
        continue;
      }
      let sumSq = 0;
      let count = 0;
      for (let i = start; i < end; i += 4) {
        sumSq += ch[i] * ch[i];
        count++;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, count));
      if (rms > maxRms10) maxRms10 = rms;
      raw10Hz.push(rms);
    }

    const norm10Hz = raw10Hz.map((v) => Math.min(1, v / Math.max(0.008, maxRms10)));
    const sorted = [...norm10Hz].sort((a, b) => a - b);
    const p25 = sorted[Math.floor(sorted.length * 0.25)] ?? 0.08;
    const p75 = sorted[Math.floor(sorted.length * 0.75)] ?? 0.45;
    const speechThreshold = Math.min(0.42, Math.max(0.08, p25 + (p75 - p25) * 0.22));

    const rmsPerSec: number[] = [];
    for (let sec = 0; sec < totalSecBuckets; sec++) {
      let s = 0;
      let c = 0;
      for (let sub = 0; sub < 10; sub++) {
        const idx = sec * 10 + sub;
        if (idx < norm10Hz.length) {
          s += norm10Hz[idx];
          c++;
        }
      }
      rmsPerSec.push(c > 0 ? s / c : 0.25);
    }

    return {
      rmsPerSec,
      rms10Hz: norm10Hz,
      speechThreshold,
      decodedBuffer: audioBuf,
    };
  } catch {
    return {
      rmsPerSec: fallback1s,
      rms10Hz: fallback10Hz,
      speechThreshold: 0.22,
      decodedBuffer: null,
    };
  } finally {
    if (audioCtx) {
      try {
        await audioCtx.close();
      } catch {
        // Ignore
      }
    }
  }
}

function snapWindowToSpeechBoundaries(
  rawStart: number,
  rawEnd: number,
  rms10Hz: number[],
  threshold: number,
  totalDur: number,
  maxLen: number
): { startSec: number; endSec: number } {
  // Look within +-2.2s around rawStart for a pause -> speech onset transition
  const sCenter = Math.round(rawStart * 10);
  let bestStartIdx = sCenter;
  let bestStartGain = -999;
  for (let i = Math.max(0, sCenter - 22); i <= Math.min(rms10Hz.length - 4, sCenter + 22); i++) {
    const prevQuiet = rms10Hz[Math.max(0, i - 1)] ?? 0;
    const nextSpeak = ((rms10Hz[i] ?? 0) + (rms10Hz[i + 1] ?? 0) + (rms10Hz[i + 2] ?? 0)) / 3;
    const isPauseBeforeSpeech = prevQuiet <= threshold * 1.15 && nextSpeak > threshold;
    const score = (isPauseBeforeSpeech ? 1.5 : 0) + (nextSpeak - prevQuiet) - Math.abs(i - sCenter) * 0.025;
    if (score > bestStartGain) {
      bestStartGain = score;
      bestStartIdx = i;
    }
  }

  let snappedStart = Math.max(0, Math.round((bestStartIdx / 10) * 10) / 10);

  // Look within +-2.2s around rawEnd for speech -> pause drop-off
  const eCenter = Math.round(rawEnd * 10);
  let bestEndIdx = eCenter;
  let bestEndScore = -999;
  for (let i = Math.max(bestStartIdx + 15, eCenter - 22); i <= Math.min(rms10Hz.length - 1, eCenter + 22); i++) {
    const beforeSpeak = rms10Hz[Math.max(0, i - 2)] ?? 0;
    const afterQuiet = ((rms10Hz[i] ?? 0) + (rms10Hz[Math.min(rms10Hz.length - 1, i + 1)] ?? 0)) / 2;
    const score =
      (beforeSpeak > threshold && afterQuiet <= threshold * 1.1 ? 1.5 : 0) +
      (beforeSpeak - afterQuiet) -
      Math.abs(i - eCenter) * 0.02;
    if (score > bestEndScore) {
      bestEndScore = score;
      bestEndIdx = i;
    }
  }

  let snappedEnd = Math.min(totalDur, Math.round((bestEndIdx / 10) * 10) / 10);
  if (snappedEnd - snappedStart > maxLen) {
    snappedEnd = Math.round((snappedStart + maxLen) * 10) / 10;
  }
  if (snappedEnd - snappedStart < 6 && totalDur >= 8) {
    snappedEnd = Math.min(totalDur, Math.round((snappedStart + Math.min(maxLen, 16)) * 10) / 10);
    if (snappedEnd - snappedStart < 5) {
      snappedStart = Math.max(0, Math.round((snappedEnd - Math.min(maxLen, 16)) * 10) / 10);
    }
  }

  return { startSec: snappedStart, endSec: snappedEnd };
}

function encodeAudioBufferSliceToCompactWavBase64(
  audioBuf: AudioBuffer,
  maxBytes = 9_000_000
): { base64: string; coveredSec: number } | null {
  try {
    const targetRate = audioBuf.duration > 520 ? 6000 : 8000;
    const maxSamples = Math.floor((maxBytes - 44) / 2);
    const totalOutSamples = Math.min(maxSamples, Math.floor(audioBuf.duration * targetRate));
    if (totalOutSamples < targetRate * 2) return null;

    const coveredSec = totalOutSamples / targetRate;
    const ch = audioBuf.getChannelData(0);
    const ratio = audioBuf.sampleRate / targetRate;

    const buffer = new ArrayBuffer(44 + totalOutSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (off: number, s: string) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + totalOutSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, totalOutSamples * 2, true);

    for (let i = 0; i < totalOutSamples; i++) {
      const srcIdx = Math.min(ch.length - 1, Math.floor(i * ratio));
      const s = Math.max(-1, Math.min(1, ch[srcIdx]));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return { base64: btoa(binary), coveredSec };
  } catch {
    return null;
  }
}

async function computeVisualMotionProfile(
  objectUrl: string,
  durationSec: number,
  sampleCount = 24
): Promise<number[]> {
  const count = Math.max(6, Math.min(sampleCount, Math.floor(durationSec)));
  const fallback = Array.from({ length: count }, (_, i) => 0.4 + 0.4 * Math.abs(Math.cos(i * 0.9)));

  const vid = document.createElement('video');
  vid.muted = true;
  vid.playsInline = true;
  vid.preload = 'auto';

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 36;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return fallback;

  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), 8000);
      vid.onloadeddata = () => {
        clearTimeout(t);
        resolve();
      };
      vid.onerror = () => {
        clearTimeout(t);
        reject(new Error('error'));
      };
      vid.src = objectUrl;
    });

    const scores: number[] = [];
    let prevPixels: Uint8ClampedArray | null = null;

    for (let i = 0; i < count; i++) {
      const targetTime = Math.min(durationSec - 0.1, (i + 0.3) * (durationSec / count));
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 900);
        const onSeeked = () => {
          clearTimeout(timer);
          vid.removeEventListener('seeked', onSeeked);
          resolve();
        };
        vid.addEventListener('seeked', onSeeked);
        vid.currentTime = Math.max(0, targetTime);
      });

      ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      if (prevPixels) {
        let diff = 0;
        for (let p = 0; p < data.length; p += 16) {
          diff +=
            Math.abs(data[p] - prevPixels[p]) +
            Math.abs(data[p + 1] - prevPixels[p + 1]) +
            Math.abs(data[p + 2] - prevPixels[p + 2]);
        }
        const norm = Math.min(1, diff / (data.length * 14));
        scores.push(norm);
      } else {
        scores.push(0.55);
      }
      prevPixels = data;
    }
    return scores;
  } catch {
    return fallback;
  } finally {
    vid.src = '';
  }
}

// Track active speaker / main subject horizontal center across [startSec..endSec] for smooth 9:16 auto-reframe
async function computeSubjectFocusTrack(
  objectUrl: string,
  startSec: number,
  clipDur: number
): Promise<number[]> {
  const sampleCount = Math.max(10, Math.min(28, Math.round(clipDur * 0.8)));
  const fallback = Array(sampleCount).fill(0.5);

  const vid = document.createElement('video');
  vid.muted = true;
  vid.playsInline = true;
  vid.preload = 'auto';

  const w = 96;
  const h = 54;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return fallback;

  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), 7000);
      vid.onloadeddata = () => {
        clearTimeout(t);
        resolve();
      };
      vid.onerror = () => {
        clearTimeout(t);
        reject(new Error('err'));
      };
      vid.src = objectUrl;
    });

    const rawFocus: number[] = [];
    let prevPixels: Uint8ClampedArray | null = null;

    for (let i = 0; i < sampleCount; i++) {
      const target = startSec + (i / Math.max(1, sampleCount - 1)) * Math.max(0.2, clipDur - 0.15);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 750);
        const onSeeked = () => {
          clearTimeout(timer);
          vid.removeEventListener('seeked', onSeeked);
          resolve();
        };
        vid.addEventListener('seeked', onSeeked);
        vid.currentTime = Math.max(0, target);
      });

      ctx.drawImage(vid, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;

      let weightedX = 0;
      let totalW = 0;

      for (let y = 0; y < h; y += 2) {
        const upperBias = y < h * 0.68 ? 1.4 : 0.7;
        for (let x = 0; x < w; x += 2) {
          const idx = (y * w + x) * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];

          // Skin-tone / portrait salience
          const isSkin =
            r > 82 &&
            g > 40 &&
            b > 20 &&
            r > g &&
            r > b &&
            r - g > 12 &&
            Math.abs(r - g) < 120;

          // Inter-frame active motion (speaker gesture/lip/subject movement)
          let motion = 0;
          if (prevPixels) {
            motion =
              (Math.abs(r - prevPixels[idx]) +
                Math.abs(g - prevPixels[idx + 1]) +
                Math.abs(b - prevPixels[idx + 2])) /
              765;
          }

          // Local luminance edge salience
          const nextIdx = (y * w + Math.min(w - 1, x + 2)) * 4;
          const edge =
            Math.abs(r + g + b - (data[nextIdx] + data[nextIdx + 1] + data[nextIdx + 2])) / 765;

          const score = ((isSkin ? 2.4 : 0) + motion * 4.2 + edge * 0.6) * upperBias;
          if (score > 0.08) {
            weightedX += (x / w) * score;
            totalW += score;
          }
        }
      }

      prevPixels = data;
      const cx = totalW > 0.5 ? weightedX / totalW : 0.5;
      // Blend toward center to avoid hard framing jumps on wide graphics
      const damped = Math.max(0.18, Math.min(0.82, cx * 0.78 + 0.5 * 0.22));
      rawFocus.push(damped);
    }

    // Bidirectional exponential smoothing so vertical camera pans cinematically without jitter
    const smooth = [...rawFocus];
    for (let i = 1; i < smooth.length; i++) {
      smooth[i] = smooth[i - 1] * 0.62 + smooth[i] * 0.38;
    }
    for (let i = smooth.length - 2; i >= 0; i--) {
      smooth[i] = smooth[i + 1] * 0.52 + smooth[i] * 0.48;
    }
    return smooth;
  } catch {
    return fallback;
  } finally {
    vid.src = '';
  }
}

function estimateClipWordWeight(word: string): number {
  const cleaned = word.replace(/[^a-zA-Z0-9À-ž]/g, '');
  const syllables = Math.max(1, cleaned.length * 0.44);
  let weight = 0.7 + syllables * 0.75;
  if (/[.!?]$/.test(word)) weight += 2.2;
  else if (/[,;:]$/.test(word)) weight += 1.05;
  return weight;
}

function computeClipWordTimingsFromAudio(
  transcript: string,
  startSec: number,
  durationSec: number,
  audioBuf: AudioBuffer | null
): ClipWordTiming[] {
  const words = transcript
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (words.length === 0) return [];

  const totalWeights = words.map(estimateClipWordWeight);
  const weightSum = totalWeights.reduce((a, b) => a + b, 0) || 1;
  const activeWin = Math.max(0.8, durationSec - 0.16);

  if (!audioBuf || startSec >= audioBuf.duration) {
    let cursor = 0.08;
    return words.map((w, idx) => {
      const span = (totalWeights[idx] / weightSum) * activeWin;
      const item = { word: w, startSec: cursor, endSec: cursor + span };
      cursor += span;
      return item;
    });
  }

  const ch = audioBuf.getChannelData(0);
  const sr = audioBuf.sampleRate;
  const binsPerSec = 40;
  const numBins = Math.max(12, Math.round(durationSec * binsPerSec));
  const sliceStartSample = Math.floor(startSec * sr);
  const sliceTotalSamples = Math.max(1, Math.floor(durationSec * sr));
  const binSamples = Math.max(1, Math.floor(sliceTotalSamples / numBins));

  const rmsBins: number[] = [];
  let maxRms = 0.0001;
  for (let b = 0; b < numBins; b++) {
    const s = sliceStartSample + b * binSamples;
    const e = Math.min(ch.length, s + binSamples);
    if (e <= s) {
      rmsBins.push(0);
      continue;
    }
    let sq = 0;
    let cnt = 0;
    for (let i = s; i < e; i += 3) {
      sq += ch[i] * ch[i];
      cnt++;
    }
    const rms = Math.sqrt(sq / Math.max(1, cnt));
    if (rms > maxRms) maxRms = rms;
    rmsBins.push(rms);
  }

  const floor = maxRms * 0.11;
  const speechEnergies = rmsBins.map((v) => Math.max(0.015, v > floor ? v : 0.015));
  const cdf = new Float64Array(numBins + 1);
  for (let b = 0; b < numBins; b++) {
    cdf[b + 1] = cdf[b] + speechEnergies[b];
  }
  const totalEnergy = cdf[numBins] || 1;

  const progressAtTime = (targetRatio: number): number => {
    const targetE = targetRatio * totalEnergy;
    let lo = 0;
    let hi = numBins;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < targetE) lo = mid + 1;
      else hi = mid;
    }
    const idx = Math.max(1, lo);
    const ePrev = cdf[idx - 1];
    const eNext = cdf[idx];
    const frac = eNext > ePrev ? (targetE - ePrev) / (eNext - ePrev) : 0;
    return Math.min(durationSec, Math.max(0, ((idx - 1 + frac) / numBins) * durationSec));
  };

  let accW = 0;
  return words.map((w, idx) => {
    const r0 = accW / weightSum;
    accW += totalWeights[idx];
    const r1 = accW / weightSum;
    const t0 = progressAtTime(r0);
    const t1 = Math.max(t0 + 0.08, progressAtTime(r1));
    return { word: w, startSec: t0, endSec: t1 };
  });
}

export function formatClipTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export async function analyzeUploadedVideoForViralClips(params: {
  file: File;
  objectUrl: string;
  metadata: SourceVideoMetadata;
  targetRatio?: AspectRatio;
  clipCount?: number;
  durationPreset?: ClipperDurationPreset;
  framingMode?: ClipperFramingMode;
  topicContext?: string;
  geminiApiKey?: string;
  geminiModel?: string;
  onProgress?: (msg: string) => void;
}): Promise<ViralClipCandidate[]> {
  const {
    file,
    objectUrl,
    metadata,
    targetRatio = '9:16',
    clipCount = 5,
    durationPreset = 'auto',
    framingMode = 'auto-track',
    topicContext,
    geminiApiKey,
    geminiModel,
    onProgress,
  } = params;

  const totalDur = Math.max(6, metadata.durationSec);
  const targetClipCount = Math.max(3, Math.min(10, clipCount));

  onProgress?.('Memindai puncak energi suara, jeda kalimat (VAD), dan perubahan gerak visual...');
  const [audioProfile, visualMotion] = await Promise.all([
    computeFineAudioProfile(file, totalDur),
    computeVisualMotionProfile(objectUrl, totalDur, 24),
  ]);

  const maxAllowedLen = targetRatio === '9:16' ? YOUTUBE_SHORTS_MAX_SEC : 90;
  let desiredClipLen: number;
  if (durationPreset === 'short') {
    desiredClipLen = Math.min(maxAllowedLen, totalDur >= 40 ? 24 : Math.max(4, totalDur / targetClipCount));
  } else if (durationPreset === 'medium') {
    desiredClipLen = Math.min(maxAllowedLen, totalDur >= 80 ? 42 : Math.max(8, totalDur / targetClipCount));
  } else if (durationPreset === 'long') {
    desiredClipLen = Math.min(maxAllowedLen, targetRatio === '9:16' ? 56 : 75);
  } else {
    const rawClipLen =
      totalDur >= 240
        ? 44
        : totalDur >= 150
        ? 34
        : totalDur >= 90
        ? 22
        : totalDur >= 45
        ? 12
        : Math.max(3, Math.floor((totalDur / targetClipCount) * 10) / 10);
    desiredClipLen = Math.min(maxAllowedLen, rawClipLen);
  }

  const cleanTopic =
    (topicContext || metadata.fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')).trim() ||
    'Momen Video';

  onProgress?.('Mencocokkan topik video ke berbagai search engine global untuk skor tren akurat...');
  const topicResearch = await researchTopicKnowledge(cleanTopic, 'Bahasa Indonesia', geminiApiKey).catch(
    () => null
  );
  const trendSources: KnowledgeReference[] = (topicResearch?.references ?? []).slice(0, 4);
  const trendMatchHits = topicResearch?.references?.length ?? 0;
  const globalTrendBoost = Math.min(12, trendMatchHits * 2);

  const computeClipObservation = (
    startSec: number,
    endSec: number,
    motionScore: number
  ): ClipObservationMetrics => {
    const start10 = Math.max(0, Math.floor(startSec * 10));
    const end10 = Math.min(audioProfile.rms10Hz.length - 1, Math.ceil(endSec * 10));
    let activeBins = 0;
    let totalBins = 0;
    let sumSq = 0;
    let peakVal = 0;
    for (let i = start10; i <= end10; i++) {
      const val = audioProfile.rms10Hz[i] ?? 0.2;
      totalBins++;
      if (val >= audioProfile.speechThreshold) activeBins++;
      sumSq += val * val;
      if (val > peakVal) peakVal = val;
    }
    const voicedRatioPct = Math.round((activeBins / Math.max(1, totalBins)) * 100);
    const rmsSeg = Math.sqrt(sumSq / Math.max(1, totalBins));
    const crestFactorDb =
      rmsSeg > 0.001
        ? Math.round(Math.max(1.5, Math.min(24, 20 * Math.log10(peakVal / rmsSeg))) * 10) / 10
        : 6.0;

    return {
      voicedRatioPct,
      crestFactorDb,
      motionVarianceScore: motionScore,
      trendMatchHits,
      trendSources,
      selectionBasis: `Vokal aktif ${voicedRatioPct}% · Dinamika ${crestFactorDb} dB · Gerak ${motionScore}/100${
        trendMatchHits > 0 ? ` · ${trendMatchHits} referensi web global` : ''
      }`,
    };
  };

  // Phase A: Try Gemini Multimodal Audio Transcription & Opus-Grade Curation when Gemini API key is available
  let geminiClips: Array<{
    startSec: number;
    endSec: number;
    title: string;
    hookOverlay: string;
    reason: string;
    transcript: string;
    hashtags: string[];
    hookScore: number;
    flowScore: number;
    engagementScore: number;
    trendScore: number;
  }> | null = null;

  if (geminiApiKey?.trim() && audioProfile.decodedBuffer) {
    const compactWav = encodeAudioBufferSliceToCompactWavBase64(audioProfile.decodedBuffer);
    if (compactWav) {
      onProgress?.(
        `Mentranskripsi suara & menilai potensi FYP dengan Gemini AI (cakupan ${Math.round(
          compactWav.coveredSec
        )} detik)...`
      );
      const preferred = normalizeFreeGeminiModel(geminiModel);
      const multimodalModels = Array.from(
        new Set([preferred, 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'])
      );

      const prompt = `Anda adalah mesin kurator AI Video Clipper sekelas Opus Clip Pro.
Dengarkan audio video "${cleanTopic}" (durasi total ${Math.round(totalDur)}s, audio yang dikirim 0s–${Math.round(
        compactWav.coveredSec
      )}s).
Tugas Anda:
1. Temukan ${targetClipCount} potongan momen paling berpotensi VIRAL/FYP yang berupa pernyataan utuh/punchline/konflik/tips kuat (durasi masing-masing 12–${maxAllowedLen} detik).
2. Transkripsikan kata-kata yang benar-benar diucapkan pembicara pada setiap rentang startSec..endSec ke field "transcript" secara akurat sesuai bahasa yang diucapkan.
3. Berikan skor sub-metrik Opus (65-99): hookScore (kekuatan 3 detik pertama), flowScore (kelengkapan alur), engagementScore (emosi/retensi), trendScore (relevansi FYP).
4. Berikan "title" (judul High-CTR maks 65 karakter), "hookOverlay" (3-4 kata KAPITAL), "reason" (alasan 1 kalimat), dan "hashtags" (3-5 tag termasuk #Shorts jika vertikal).

Kembalikan HANYA JSON valid:
{
  "clips": [
    {
      "startSec": 12.5,
      "endSec": 44.0,
      "title": "...",
      "hookOverlay": "...",
      "reason": "...",
      "transcript": "Transkrip kalimat yang diucapkan pembicara di segmen ini...",
      "hashtags": ["#Shorts", "#FYP", "#Tips"],
      "hookScore": 94,
      "flowScore": 89,
      "engagementScore": 92,
      "trendScore": 90
    }
  ]
}`;

      for (const m of multimodalModels) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            m
          )}:generateContent?key=${encodeURIComponent(geminiApiKey.trim())}`;
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    { inlineData: { mimeType: 'audio/wav', data: compactWav.base64 } },
                    { text: prompt },
                  ],
                },
              ],
              generationConfig: { temperature: 0.55, responseMimeType: 'application/json' },
            }),
          });
          if (!res.ok) continue;
          const json = await res.json();
          const raw =
            json?.candidates?.[0]?.content?.parts
              ?.map((p: { text?: string }) => p.text ?? '')
              .join('') || '';
          const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
          const payload = JSON.parse(fenced?.[1]?.trim() || raw.trim()) as {
            clips?: Array<Record<string, unknown>>;
          };
          if (Array.isArray(payload.clips) && payload.clips.length > 0) {
            geminiClips = payload.clips
              .map((c) => {
                const rawS = Math.max(0, Math.min(totalDur - 4, Number(c.startSec) || 0));
                const rawE = Math.min(
                  totalDur,
                  Math.max(rawS + 5, Math.min(rawS + maxAllowedLen, Number(c.endSec) || rawS + desiredClipLen))
                );
                const snapped = snapWindowToSpeechBoundaries(
                  rawS,
                  rawE,
                  audioProfile.rms10Hz,
                  audioProfile.speechThreshold,
                  totalDur,
                  maxAllowedLen
                );
                return {
                  startSec: snapped.startSec,
                  endSec: snapped.endSec,
                  title: String(c.title || cleanTopic).trim().slice(0, 75),
                  hookOverlay: String(c.hookOverlay || 'WAJIB TONTON INI!').trim().toUpperCase().slice(0, 42),
                  reason: String(c.reason || 'Momen dengan hook kuat & kalimat utuh berpotensi viral.').trim(),
                  transcript: String(c.transcript || '').trim(),
                  hashtags: Array.isArray(c.hashtags)
                    ? c.hashtags.map((h) => String(h).trim()).filter(Boolean).slice(0, 5)
                    : ['#Shorts', '#FYP', '#Viral'],
                  hookScore: Math.max(65, Math.min(99, Math.round(Number(c.hookScore) || 88))),
                  flowScore: Math.max(65, Math.min(99, Math.round(Number(c.flowScore) || 85))),
                  engagementScore: Math.max(65, Math.min(99, Math.round(Number(c.engagementScore) || 87))),
                  trendScore: Math.max(65, Math.min(99, Math.round(Number(c.trendScore) || 86))),
                };
              })
              .slice(0, targetClipCount);
            break;
          }
        } catch {
          // Try fallback model or acoustic pipeline
        }
      }
    }
  }

  // Build final ranked ViralClipCandidate[] (combining Gemini audio findings if present + acoustic/motion peak ranking)
  if (geminiClips && geminiClips.length > 0) {
    // Top up if Gemini returned fewer than requested clips
    while (geminiClips.length < targetClipCount) {
      const idx = geminiClips.length;
      const slice = totalDur / targetClipCount;
      const s = Math.round(idx * slice * 10) / 10;
      const e = Math.min(totalDur, Math.round(Math.min(s + desiredClipLen, (idx + 1) * slice + 5) * 10) / 10);
      geminiClips.push({
        startSec: s,
        endSec: Math.max(s + 3, e),
        title: `Sorotan #${idx + 1}: ${cleanTopic.slice(0, 38)}`,
        hookOverlay: 'SIMAK BAGIAN INI',
        reason: `Sorotan segmen ${formatClipTime(s)}–${formatClipTime(e)} dengan ritme suara konsisten.`,
        transcript: '',
        hashtags: targetRatio === '9:16' ? ['#Shorts', '#FYP'] : ['#Highlights', '#FYP'],
        hookScore: 82,
        flowScore: 80,
        engagementScore: 81,
        trendScore: 79,
      });
    }

    return geminiClips
      .map((item, idx) => {
        const sIdx = Math.floor(item.startSec);
        const eIdx = Math.min(audioProfile.rmsPerSec.length - 1, Math.ceil(item.endSec));
        let sumE = 0;
        let maxE = 0;
        let cntE = 0;
        for (let k = sIdx; k <= eIdx; k++) {
          const val = audioProfile.rmsPerSec[k] ?? 0.5;
          sumE += val;
          if (val > maxE) maxE = val;
          cntE++;
        }
        const energyPeakScore = Math.round(((sumE / Math.max(1, cntE)) * 0.55 + maxE * 0.45) * 100);
        const mStart = Math.floor((item.startSec / totalDur) * visualMotion.length);
        const mEnd = Math.min(visualMotion.length - 1, Math.ceil((item.endSec / totalDur) * visualMotion.length));
        let sumM = 0;
        let cntM = 0;
        for (let k = mStart; k <= mEnd; k++) {
          sumM += visualMotion[k] ?? 0.5;
          cntM++;
        }
        const motionScore = Math.round((sumM / Math.max(1, cntM)) * 100);
        const adjustedTrend = Math.min(99, Math.max(item.trendScore, 74 + globalTrendBoost));
        const breakdown: ClipViralityBreakdown = {
          hook: item.hookScore,
          flow: item.flowScore,
          engagement: item.engagementScore,
          trend: adjustedTrend,
        };
        const overall = Math.round(
          breakdown.hook * 0.32 +
            breakdown.flow * 0.24 +
            breakdown.engagement * 0.24 +
            breakdown.trend * 0.2
        );
        return {
          id: `clip-${Date.now()}-${idx + 1}`,
          rank: idx + 1,
          title: item.title,
          hookOverlay: item.hookOverlay,
          reason: item.reason,
          transcript: item.transcript,
          hashtags: item.hashtags,
          viralScore: overall,
          viralityBreakdown: breakdown,
          startSec: item.startSec,
          endSec: item.endSec,
          energyPeakScore,
          motionScore,
          framingMode,
          observationData: computeClipObservation(item.startSec, item.endSec, motionScore),
        };
      })
      .sort((a, b) => b.viralScore - a.viralScore)
      .map((c, idx) => ({ ...c, rank: idx + 1 }));
  }

  // Deterministic + Speech-Snapped Acoustic & Visual Motion Peak Ranking (Offline / >220MB / Fallback)
  const candidates: Array<{
    startSec: number;
    endSec: number;
    score: number;
    breakdown: ClipViralityBreakdown;
    energyPeakScore: number;
    motionScore: number;
    zoneLabel: string;
  }> = [];

  const stepSec = Math.max(1.5, (totalDur - desiredClipLen) / Math.max(18, targetClipCount * 4));
  for (let start = 0; start + desiredClipLen <= totalDur + 0.25; start += stepSec) {
    const rawStart = Math.max(0, Math.round(start * 10) / 10);
    const rawEnd = Math.min(totalDur, Math.round((rawStart + desiredClipLen) * 10) / 10);
    if (rawEnd - rawStart < 2) continue;

    const snapped = snapWindowToSpeechBoundaries(
      rawStart,
      rawEnd,
      audioProfile.rms10Hz,
      audioProfile.speechThreshold,
      totalDur,
      maxAllowedLen
    );

    const sIdx = Math.floor(snapped.startSec);
    const eIdx = Math.min(audioProfile.rmsPerSec.length - 1, Math.ceil(snapped.endSec));
    let sumE = 0;
    let maxE = 0;
    let countE = 0;
    for (let i = sIdx; i <= eIdx; i++) {
      const val = audioProfile.rmsPerSec[i] ?? 0.5;
      sumE += val;
      if (val > maxE) maxE = val;
      countE++;
    }
    const avgE = sumE / Math.max(1, countE);
    const energyPeakScore = Math.round((avgE * 0.55 + maxE * 0.45) * 100);

    // First 3 seconds hook energy
    const hookIdxEnd = Math.min(audioProfile.rmsPerSec.length - 1, sIdx + 3);
    let hookSum = 0;
    let hookCnt = 0;
    for (let i = sIdx; i <= hookIdxEnd; i++) {
      hookSum += audioProfile.rmsPerSec[i] ?? 0.5;
      hookCnt++;
    }
    const hookAvg = hookSum / Math.max(1, hookCnt);

    const mStart = Math.floor((snapped.startSec / totalDur) * visualMotion.length);
    const mEnd = Math.min(visualMotion.length - 1, Math.ceil((snapped.endSec / totalDur) * visualMotion.length));
    let sumM = 0;
    let countM = 0;
    for (let i = mStart; i <= mEnd; i++) {
      sumM += visualMotion[i] ?? 0.5;
      countM++;
    }
    const motionScore = Math.round((sumM / Math.max(1, countM)) * 100);

    const relPos = snapped.startSec / totalDur;
    const positionBonus = relPos < 0.2 ? 9 : relPos > 0.6 && relPos < 0.9 ? 7 : 3;

    const hook = Math.min(99, Math.max(66, Math.round(hookAvg * 65 + motionScore * 0.22 + positionBonus + 18)));
    const flow = Math.min(98, Math.max(68, Math.round(avgE * 52 + 44)));
    const engagement = Math.min(99, Math.max(67, Math.round(energyPeakScore * 0.55 + motionScore * 0.35 + 16)));
    const trend = Math.min(
      98,
      Math.max(68, Math.round(68 + (targetRatio === '9:16' ? 10 : 6) + positionBonus + globalTrendBoost))
    );
    const combined = Math.min(99, Math.round(hook * 0.32 + flow * 0.24 + engagement * 0.24 + trend * 0.2));

    const zoneLabel =
      relPos < 0.22
        ? 'Hook Pembuka Kuat'
        : relPos < 0.5
        ? 'Penjelasan & Inti Fakta'
        : relPos < 0.78
        ? 'Klimaks & Momen Puncak'
        : 'Kesimpulan Tajam';

    candidates.push({
      startSec: snapped.startSec,
      endSec: snapped.endSec,
      score: combined,
      breakdown: { hook, flow, engagement, trend },
      energyPeakScore,
      motionScore,
      zoneLabel,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const picked: typeof candidates = [];
  const minGap = totalDur >= desiredClipLen * targetClipCount ? desiredClipLen * 0.8 : desiredClipLen * 0.42;

  for (const cand of candidates) {
    if (picked.length >= targetClipCount) break;
    const tooClose = picked.some((p) => Math.abs(p.startSec - cand.startSec) < minGap);
    if (!tooClose) picked.push(cand);
  }

  if (picked.length < targetClipCount) {
    const sliceLen = totalDur / targetClipCount;
    for (let i = 0; i < targetClipCount && picked.length < targetClipCount; i++) {
      const s = Math.round(i * sliceLen * 10) / 10;
      const e = Math.min(totalDur, Math.round((i + 1) * sliceLen * 10) / 10);
      if (!picked.some((p) => Math.abs(p.startSec - s) < sliceLen * 0.4)) {
        picked.push({
          startSec: s,
          endSec: Math.max(s + 1.5, e),
          score: 84 - i * 2,
          breakdown: { hook: 83, flow: 81, engagement: 84, trend: 82 },
          energyPeakScore: 76,
          motionScore: 74,
          zoneLabel: `Bagian Sorotan ${i + 1}`,
        });
      }
    }
  }

  picked.sort((a, b) => b.score - a.score);
  const topN = picked.slice(0, targetClipCount);

  const hookTemplates = [
    'BAGIAN PALING VIRAL!',
    'WAJIB TONTON SAMPAI HABIS',
    'FAKTA MENGEJUTKAN DI SINI',
    'MOMEN PUNCAK VIDEO',
    'INTI PALING PENTING',
    'INSIGHT PALING BERHARGA',
    'JANGAN SKIP DETIK INI',
    'KESIMPULAN TERKUAT',
    'POIN UTAMA PEMBAHASAN',
    'SOROTAN TERBAIK',
  ];

  let clips: ViralClipCandidate[] = topN.map((seg, idx) => ({
    id: `clip-${Date.now()}-${idx + 1}`,
    rank: idx + 1,
    title: `Klip Viral #${idx + 1}: ${seg.zoneLabel} (${cleanTopic.slice(0, 32)})`,
    hookOverlay: hookTemplates[idx % hookTemplates.length],
    reason: `${seg.zoneLabel} · Hook 3s (${seg.breakdown.hook}/100), lonjakan energi audio (${seg.energyPeakScore}/100), gerak visual (${seg.motionScore}/100)${
      trendMatchHits > 0 ? `, & ${trendMatchHits} sumber web relevan` : ''
    } di ${formatClipTime(seg.startSec)}–${formatClipTime(seg.endSec)}.`,
    transcript: '',
    hashtags: targetRatio === '9:16' ? ['#Shorts', '#FYP', '#ViralClips'] : ['#Highlights', '#FYP', '#Trending'],
    viralScore: seg.score,
    viralityBreakdown: seg.breakdown,
    startSec: seg.startSec,
    endSec: seg.endSec,
    energyPeakScore: seg.energyPeakScore,
    motionScore: seg.motionScore,
    framingMode,
    observationData: computeClipObservation(seg.startSec, seg.endSec, seg.motionScore),
  }));

  // If Gemini key is present (e.g., >220MB huge file where audio WAV was skipped), still enrich titles/hooks/hashtags via text prompt
  if (geminiApiKey?.trim()) {
    onProgress?.(`Mengoptimasi judul hook & metadata ${targetClipCount} klip dengan Gemini AI...`);
    try {
      const model = normalizeFreeGeminiModel(geminiModel);
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(geminiApiKey.trim())}`;
      const prompt = `Anda adalah editor YouTube Shorts & TikTok Clipper setara Opus Clip.
Video sumber: "${cleanTopic}" (durasi ${Math.round(totalDur)} detik).
Kami mendeteksi ${clips.length} segmen puncak energi audio & gerak visual berikut:
${clips
  .map(
    (c, i) =>
      `${i + 1}. ${formatClipTime(c.startSec)} - ${formatClipTime(c.endSec)} (Hook: ${c.viralityBreakdown.hook}, AudioPeak: ${c.energyPeakScore}, Motion: ${c.motionScore})`
  )
  .join('\n')}

Buatkan untuk masing-masing klip:
- "title": Judul High-CTR (maks 65 karakter, Bahasa Indonesia)
- "hookOverlay": Teks hook layar 3–4 kata KAPITAL
- "reason": Alasan 1 kalimat kenapa potongan ini layak FYP
- "hashtags": Array 3-4 hashtag relevan

Kembalikan HANYA JSON valid:
{
  "clips": [
    { "rank": 1, "title": "...", "hookOverlay": "...", "reason": "...", "hashtags": ["#Shorts", "#FYP"] }
  ]
}`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.7, responseMimeType: 'application/json' },
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const raw =
          data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') || '';
        const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
        const parsed = JSON.parse(fenced?.[1]?.trim() || raw.trim()) as {
          clips?: Array<{
            rank?: number;
            title?: string;
            hookOverlay?: string;
            reason?: string;
            hashtags?: string[];
          }>;
        };
        if (Array.isArray(parsed.clips)) {
          clips = clips.map((c, idx) => {
            const match = parsed.clips?.find((x) => x.rank === c.rank) ?? parsed.clips?.[idx];
            if (!match) return c;
            return {
              ...c,
              title: match.title ? String(match.title).trim().slice(0, 80) : c.title,
              hookOverlay: match.hookOverlay
                ? String(match.hookOverlay).trim().toUpperCase().slice(0, 42)
                : c.hookOverlay,
              reason: match.reason ? String(match.reason).trim() : c.reason,
              hashtags: Array.isArray(match.hashtags) && match.hashtags.length > 0
                ? match.hashtags.map((h) => String(h).trim()).filter(Boolean).slice(0, 5)
                : c.hashtags,
            };
          });
        }
      }
    } catch {
      // Keep deterministic viral labels
    }
  }

  return clips;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawClipWordCaptions(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  aspectRatio: AspectRatio;
  wordTimings: ClipWordTiming[];
  currentElapsed: number;
  captionStyle: ClipperCaptionStyle;
  captionPosition: 'bottom' | 'center';
}) {
  const { ctx, width, height, aspectRatio, wordTimings, currentElapsed, captionStyle, captionPosition } = params;
  if (captionStyle === 'off' || wordTimings.length === 0) return;

  let activeIdx = wordTimings.findIndex(
    (wt) => currentElapsed >= wt.startSec && currentElapsed <= wt.endSec
  );
  if (activeIdx === -1) {
    for (let i = wordTimings.length - 1; i >= 0; i--) {
      if (currentElapsed >= wordTimings[i].startSec) {
        activeIdx = i;
        break;
      }
    }
    if (activeIdx === -1) activeIdx = 0;
  }

  const activeWord = wordTimings[activeIdx];
  const wordSpan = Math.max(0.08, activeWord.endSec - activeWord.startSec);
  const activeProgress = Math.max(0, Math.min(1, (currentElapsed - activeWord.startSec) / wordSpan));

  const wordsPerBurst =
    captionStyle === 'hormozi'
      ? aspectRatio === '9:16'
        ? 3
        : 5
      : aspectRatio === '9:16'
      ? 4
      : 7;

  const burstIdx = Math.floor(activeIdx / wordsPerBurst);
  const startW = burstIdx * wordsPerBurst;
  const burstWords = wordTimings.slice(startW, startW + wordsPerBurst);
  if (burstWords.length === 0) return;

  const isPortrait = aspectRatio === '9:16';
  const baseY =
    captionPosition === 'center'
      ? Math.round(height * (isPortrait ? 0.56 : 0.62))
      : Math.round(height * (isPortrait ? 0.72 : 0.8));

  ctx.save();

  if (captionStyle === 'hormozi') {
    // True Opus/Hormozi Bold Word-by-Word Pop Captions
    const fontSize = Math.round(Math.min(width, height) * (isPortrait ? 0.062 : 0.052));
    ctx.font = `900 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    const spaceW = Math.round(fontSize * 0.34);

    // Wrap into max 2 lines if needed
    const maxLineW = width * 0.86;
    const lines: Array<Array<{ word: string; globalIdx: number; w: number }>> = [[]];
    let curLineW = 0;

    burstWords.forEach((wt, i) => {
      const upper = wt.word.toUpperCase();
      const ww = ctx.measureText(upper).width;
      const gIdx = startW + i;
      const line = lines[lines.length - 1];
      if (line.length > 0 && curLineW + spaceW + ww > maxLineW && lines.length < 2) {
        lines.push([{ word: upper, globalIdx: gIdx, w: ww }]);
        curLineW = ww;
      } else {
        line.push({ word: upper, globalIdx: gIdx, w: ww });
        curLineW += (line.length > 1 ? spaceW : 0) + ww;
      }
    });

    const lineHeight = fontSize * 1.24;
    const startY = baseY - ((lines.length - 1) * lineHeight) / 2;

    lines.forEach((line, lIdx) => {
      const totalLineW =
        line.reduce((acc, item) => acc + item.w, 0) + Math.max(0, line.length - 1) * spaceW;
      let cursorX = (width - totalLineW) / 2;
      const cy = startY + lIdx * lineHeight;

      line.forEach((item) => {
        const isCurrent = item.globalIdx === activeIdx;
        const isSpoken = item.globalIdx < activeIdx;
        const popScale = isCurrent ? 1 + 0.14 * Math.sin(Math.min(1, activeProgress * 1.4) * Math.PI) : 1;

        ctx.save();
        ctx.translate(cursorX + item.w / 2, cy);
        ctx.scale(popScale, popScale);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(6, Math.round(fontSize * 0.22));
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.94)';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = 14;
        ctx.shadowOffsetY = 4;

        if (isCurrent) {
          // Alternate vibrant gold / crimson punch on active word
          ctx.fillStyle = item.globalIdx % 3 === 0 ? '#E5484D' : '#FACC15';
        } else if (isSpoken) {
          ctx.fillStyle = '#FFFFFF';
        } else {
          ctx.fillStyle = '#E2E8F0';
        }

        ctx.strokeText(item.word, 0, 0);
        ctx.shadowBlur = 0;
        ctx.fillText(item.word, 0, 0);
        ctx.restore();

        cursorX += item.w + spaceW;
      });
    });

    ctx.restore();
    return;
  }

  if (captionStyle === 'karaoke-pill') {
    const fontSize = Math.round(Math.min(width, height) * (isPortrait ? 0.044 : 0.038));
    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    const spaceW = Math.round(fontSize * 0.3);
    const padX = Math.round(fontSize * 0.55);
    const padY = Math.round(fontSize * 0.35);

    const items = burstWords.map((wt, i) => ({
      word: wt.word,
      globalIdx: startW + i,
      w: ctx.measureText(wt.word).width,
    }));

    const totalW = items.reduce((a, b) => a + b.w, 0) + Math.max(0, items.length - 1) * spaceW;
    const boxW = Math.min(width * 0.92, totalW + padX * 2);
    const boxH = fontSize * 1.4 + padY * 2;
    const boxX = (width - boxW) / 2;
    const boxY = baseY - boxH / 2;

    ctx.fillStyle = 'rgba(11, 14, 20, 0.84)';
    drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    let cursorX = (width - totalW) / 2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    items.forEach((item) => {
      const isCurrent = item.globalIdx === activeIdx;
      const isSpoken = item.globalIdx < activeIdx;

      if (isCurrent) {
        const hlPadX = 6;
        const hlPadY = 4;
        const hlW = item.w + hlPadX * 2;
        const hlH = fontSize * 1.24 + hlPadY;
        const hlX = cursorX - hlPadX;
        const hlY = baseY - hlH / 2;

        ctx.fillStyle = 'rgba(229, 72, 77, 0.25)';
        drawRoundedRectPath(ctx, hlX, hlY, hlW, hlH, 8);
        ctx.fill();

        const sweepW = Math.max(6, hlW * (0.18 + 0.82 * activeProgress));
        const grad = ctx.createLinearGradient(hlX, hlY, hlX + hlW, hlY);
        grad.addColorStop(0, '#E5484D');
        grad.addColorStop(1, '#F59E0B');
        ctx.save();
        drawRoundedRectPath(ctx, hlX, hlY, sweepW, hlH, 8);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.restore();

        ctx.fillStyle = '#FFFFFF';
      } else if (isSpoken) {
        ctx.fillStyle = '#FBBF24';
      } else {
        ctx.fillStyle = '#CBD5E1';
      }

      ctx.fillText(item.word, cursorX, baseY + 1);
      cursorX += item.w + spaceW;
    });

    ctx.restore();
    return;
  }

  // 'minimal' clean documentary subtitle
  const fontSize = Math.round(Math.min(width, height) * (isPortrait ? 0.04 : 0.034));
  ctx.font = `700 ${fontSize}px "DM Sans", sans-serif`;
  const text = burstWords.map((w) => w.word).join(' ');
  const tw = ctx.measureText(text).width;
  const bx = (width - (tw + 32)) / 2;
  const bh = fontSize * 1.7;
  const by = baseY - bh / 2;

  ctx.fillStyle = 'rgba(11, 14, 20, 0.72)';
  drawRoundedRectPath(ctx, bx, by, tw + 32, bh, 10);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, baseY + 1);
  ctx.restore();
}

export async function renderSingleClipFromVideo(params: {
  sourceFile?: File | null;
  objectUrl: string;
  clip: ViralClipCandidate;
  aspectRatio: AspectRatio;
  showHookBanner: boolean;
  enableViralEffects?: boolean;
  framingMode?: ClipperFramingMode;
  captionStyle?: ClipperCaptionStyle;
  captionPosition?: 'bottom' | 'center';
  resolution?: '720p' | '1080p';
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}): Promise<RenderResult> {
  const {
    sourceFile,
    objectUrl,
    clip,
    aspectRatio,
    showHookBanner,
    enableViralEffects = true,
    framingMode = clip.framingMode || 'auto-track',
    captionStyle = 'hormozi',
    captionPosition = 'bottom',
    resolution = '720p',
    signal,
    onProgress,
  } = params;

  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Browser tidak mendukung MediaRecorder API.');
  }

  const isHD = resolution === '1080p';
  const width = aspectRatio === '9:16' ? (isHD ? 1080 : 720) : isHD ? 1920 : 1280;
  const height = aspectRatio === '9:16' ? (isHD ? 1920 : 1280) : isHD ? 1080 : 720;

  const rawDur = Math.max(1.5, clip.endSec - clip.startSec);
  const clipDur = aspectRatio === '9:16' ? Math.min(YOUTUBE_SHORTS_MAX_SEC, rawDur) : rawDur;
  const effectiveEndSec = clip.startSec + clipDur;

  // Precompute Subject Auto-Tracking curve & Audio-Synced Word Timings before starting real-time capture
  const [focusTrack, decodedClipAudio] = await Promise.all([
    aspectRatio === '9:16' && (framingMode === 'auto-track' || framingMode === 'split-screen')
      ? computeSubjectFocusTrack(objectUrl, clip.startSec, clipDur)
      : Promise.resolve([0.5]),
    (async (): Promise<AudioBuffer | null> => {
      if (!sourceFile || sourceFile.size > 200 * 1024 * 1024 || !clip.transcript.trim()) return null;
      let tmpCtx: AudioContext | null = null;
      try {
        tmpCtx = new AudioContext();
        const arr = await sourceFile.arrayBuffer();
        return await tmpCtx.decodeAudioData(arr);
      } catch {
        return null;
      } finally {
        if (tmpCtx) {
          try {
            await tmpCtx.close();
          } catch {
            // Ignore
          }
        }
      }
    })(),
  ]);

  const wordTimings =
    captionStyle !== 'off' && clip.transcript.trim()
      ? computeClipWordTimingsFromAudio(clip.transcript, clip.startSec, clipDur, decodedClipAudio)
      : [];

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Gagal membuat canvas clipper.');

  const vid = document.createElement('video');
  vid.crossOrigin = 'anonymous';
  vid.playsInline = true;
  vid.preload = 'auto';
  vid.muted = false;
  vid.volume = 1;

  const audioCtx = new AudioContext();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume().catch(() => undefined);
  }
  const audioDest = audioCtx.createMediaStreamDestination();
  const keepAliveOsc = audioCtx.createOscillator();
  const keepAliveGain = audioCtx.createGain();
  keepAliveOsc.frequency.value = 180;
  keepAliveGain.gain.value = 0.00001;
  keepAliveOsc.connect(keepAliveGain);
  keepAliveGain.connect(audioDest);
  keepAliveOsc.start();

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timeout memuat video sumber klip.')), 20000);
    vid.onloadeddata = () => {
      clearTimeout(timer);
      resolve();
    };
    vid.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Gagal memuat video sumber untuk pemotongan.'));
    };
    vid.src = objectUrl;
  });

  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 2000);
    const onSeeked = () => {
      clearTimeout(timer);
      vid.removeEventListener('seeked', onSeeked);
      resolve();
    };
    vid.addEventListener('seeked', onSeeked);
    vid.currentTime = Math.max(0, clip.startSec);
  });

  let sourceNode: MediaElementAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let freqData: Uint8Array<ArrayBuffer> | null = null;
  try {
    sourceNode = audioCtx.createMediaElementSource(vid);
    if (enableViralEffects) {
      const compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-18, audioCtx.currentTime);
      compressor.knee.setValueAtTime(18, audioCtx.currentTime);
      compressor.ratio.setValueAtTime(4, audioCtx.currentTime);
      compressor.attack.setValueAtTime(0.004, audioCtx.currentTime);
      compressor.release.setValueAtTime(0.18, audioCtx.currentTime);

      const masterGain = audioCtx.createGain();
      masterGain.gain.setValueAtTime(1.16, audioCtx.currentTime);

      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      freqData = new Uint8Array(analyser.frequencyBinCount);

      sourceNode.connect(compressor);
      compressor.connect(masterGain);
      masterGain.connect(analyser);
      masterGain.connect(audioDest);

      const osc = audioCtx.createOscillator();
      const sfxGain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(620, audioCtx.currentTime + 0.22);
      sfxGain.gain.setValueAtTime(0.001, audioCtx.currentTime);
      sfxGain.gain.linearRampToValueAtTime(0.055, audioCtx.currentTime + 0.05);
      sfxGain.gain.exponentialRampToValueAtTime(0.0005, audioCtx.currentTime + 0.24);
      osc.connect(sfxGain);
      sfxGain.connect(audioDest);
      osc.start(audioCtx.currentTime);
      osc.stop(audioCtx.currentTime + 0.25);
    } else {
      sourceNode.connect(audioDest);
    }
  } catch {
    sourceNode = null;
  }

  const canvasStream = canvas.captureStream(30);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...audioDest.stream.getAudioTracks(),
  ]);

  const mimeType = pickClipMimeType();
  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: isHD ? 5_800_000 : 3_600_000,
    audioBitsPerSecond: 160_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  return await new Promise<RenderResult>((resolve, reject) => {
    let rafId = 0;
    let finished = false;
    let safetyTimer = 0;

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (safetyTimer) clearTimeout(safetyTimer);
      try {
        vid.pause();
        vid.src = '';
      } catch {
        // Ignore
      }
      try {
        keepAliveOsc.stop();
        keepAliveOsc.disconnect();
        keepAliveGain.disconnect();
      } catch {
        // Ignore
      }
      try {
        sourceNode?.disconnect();
        void audioCtx.close();
      } catch {
        // Ignore
      }
      combinedStream.getTracks().forEach((t) => t.stop());
    };

    const stopRecordingNow = () => {
      if (finished) return;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // Ignore
      }
    };

    const handleAbort = () => {
      if (finished) return;
      finished = true;
      stopRecordingNow();
      cleanup();
      reject(new Error('Pemotongan klip dibatalkan.'));
    };

    if (signal) {
      if (signal.aborted) {
        handleAbort();
        return;
      }
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    recorder.onerror = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error('MediaRecorder gagal saat memotong klip.'));
    };

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      cleanup();
      const blob = new Blob(chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      resolve({
        blob,
        url,
        mimeType,
        durationSec: clipDur,
        sizeBytes: blob.size,
        createdAt: new Date().toISOString(),
      });
    };

    safetyTimer = window.setTimeout(stopRecordingNow, (clipDur + 6) * 1000);

    const sampleFocusX = (pct: number): number => {
      if (focusTrack.length <= 1) return focusTrack[0] ?? 0.5;
      const pos = Math.max(0, Math.min(1, pct)) * (focusTrack.length - 1);
      const i0 = Math.floor(pos);
      const i1 = Math.min(focusTrack.length - 1, i0 + 1);
      const t = pos - i0;
      return focusTrack[i0] * (1 - t) + focusTrack[i1] * t;
    };

    const drawFrame = () => {
      if (finished) return;

      const currentElapsed = Math.max(0, vid.currentTime - clip.startSec);
      if (vid.currentTime >= effectiveEndSec || vid.ended) {
        onProgress?.(100);
        stopRecordingNow();
        return;
      }

      const vw = Math.max(1, vid.videoWidth || 1280);
      const vh = Math.max(1, vid.videoHeight || 720);
      const srcRatio = vw / vh;
      const dstRatio = width / height;
      const pct = Math.min(1, currentElapsed / clipDur);

      ctx.fillStyle = '#0B0E14';
      ctx.fillRect(0, 0, width, height);

      let zoomScale = 1;
      if (enableViralEffects) {
        const punch = currentElapsed < 0.48 ? 0.1 * Math.pow(1 - currentElapsed / 0.48, 2.2) : 0;
        const kenBurns = 0.04 * pct;
        zoomScale = 1 + punch + kenBurns;
      }

      const colorPopFilter = enableViralEffects
        ? 'contrast(1.07) saturate(1.15) brightness(1.02)'
        : 'none';

      if (aspectRatio === '9:16' && srcRatio > dstRatio && framingMode === 'auto-track') {
        // Opus Active-Speaker Auto-Reframe: full vertical 9:16 crop panning smoothly onto focusX
        const focusX = sampleFocusX(pct);
        const cropW = Math.min(vw, vh * dstRatio);
        const maxOffset = Math.max(0, vw - cropW);
        const sx = Math.max(0, Math.min(maxOffset, focusX * vw - cropW / 2));

        const drawW = width * zoomScale;
        const drawH = height * zoomScale;
        ctx.save();
        ctx.filter = colorPopFilter;
        ctx.drawImage(
          vid,
          sx,
          0,
          cropW,
          vh,
          (width - drawW) / 2,
          (height - drawH) / 2,
          drawW,
          drawH
        );
        ctx.restore();
      } else if (aspectRatio === '9:16' && srcRatio > dstRatio && framingMode === 'split-screen') {
        // Split-Screen Opus Layout: Top half active speaker close-up, Bottom half wide/context frame
        const halfH = Math.round(height / 2);
        const focusX = sampleFocusX(pct);

        // Top half: Subject crop
        const topRatio = width / halfH;
        const topCropW = Math.min(vw, vh * topRatio);
        const topSx = Math.max(0, Math.min(vw - topCropW, focusX * vw - topCropW / 2));
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, width, halfH - 2);
        ctx.clip();
        ctx.filter = colorPopFilter;
        ctx.drawImage(
          vid,
          topSx,
          0,
          topCropW,
          vh,
          -(width * (zoomScale - 1)) / 2,
          -(halfH * (zoomScale - 1)) / 2,
          width * zoomScale,
          halfH * zoomScale
        );
        ctx.restore();

        // Bottom half: Wide view / opposite side context
        const botCropW = Math.min(vw, vh * topRatio * 1.25);
        const botSx = Math.max(0, Math.min(vw - botCropW, (1 - focusX * 0.5) * (vw - botCropW)));
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, halfH + 2, width, height - halfH - 2);
        ctx.clip();
        ctx.filter = colorPopFilter;
        ctx.drawImage(vid, botSx, 0, botCropW, vh, 0, halfH + 2, width, height - halfH - 2);
        ctx.restore();

        ctx.fillStyle = '#E5484D';
        ctx.fillRect(0, halfH - 2, width, 4);
      } else if (aspectRatio === '9:16' && srcRatio > dstRatio) {
        // 'fit-blur' Podcast Cinema layout: blurred ambient background + framed sharp foreground
        const bgH = height * (1 + (enableViralEffects ? 0.04 * pct : 0));
        const bgW = bgH * srcRatio;
        ctx.save();
        ctx.filter = enableViralEffects
          ? 'blur(22px) brightness(0.42) saturate(1.25)'
          : 'blur(18px) brightness(0.45)';
        ctx.drawImage(vid, (width - bgW) / 2, (height - bgH) / 2, bgW, bgH);
        ctx.restore();

        const marginX = enableViralEffects ? Math.round(width * 0.03) : 0;
        const fgW = width - marginX * 2;
        const fgH = Math.round(fgW / srcRatio);
        const fgY = Math.round((height - fgH) / 2);

        ctx.save();
        if (enableViralEffects) {
          drawRoundedRectPath(ctx, marginX, fgY, fgW, fgH, 20);
          ctx.clip();
        }
        ctx.filter = colorPopFilter;
        const zoomedW = fgW * zoomScale;
        const zoomedH = fgH * zoomScale;
        ctx.drawImage(
          vid,
          marginX - (zoomedW - fgW) / 2,
          fgY - (zoomedH - fgH) / 2,
          zoomedW,
          zoomedH
        );
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = enableViralEffects ? 'rgba(229, 72, 77, 0.85)' : 'rgba(229, 72, 77, 0.55)';
        ctx.lineWidth = enableViralEffects ? 4 : 3;
        if (enableViralEffects) {
          drawRoundedRectPath(ctx, marginX, fgY, fgW, fgH, 20);
          ctx.stroke();
        } else {
          ctx.strokeRect(0, fgY, fgW, fgH);
        }
        ctx.restore();
      } else {
        let baseW = width;
        let baseH = height;
        if (srcRatio > dstRatio) {
          baseH = height;
          baseW = height * srcRatio;
        } else {
          baseW = width;
          baseH = width / srcRatio;
        }
        const drawW = baseW * zoomScale;
        const drawH = baseH * zoomScale;
        ctx.save();
        ctx.filter = colorPopFilter;
        ctx.drawImage(vid, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
        ctx.restore();
      }

      if (enableViralEffects) {
        const topGrad = ctx.createLinearGradient(0, 0, 0, height * 0.24);
        topGrad.addColorStop(0, 'rgba(11, 14, 20, 0.62)');
        topGrad.addColorStop(1, 'rgba(11, 14, 20, 0)');
        ctx.fillStyle = topGrad;
        ctx.fillRect(0, 0, width, height * 0.24);

        const botGrad = ctx.createLinearGradient(0, height * 0.68, 0, height);
        botGrad.addColorStop(0, 'rgba(11, 14, 20, 0)');
        botGrad.addColorStop(1, 'rgba(11, 14, 20, 0.8)');
        ctx.fillStyle = botGrad;
        ctx.fillRect(0, height * 0.68, width, height * 0.32);
      }

      // Top retention progress bar
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(0, 0, width, 7);
      const barGrad = ctx.createLinearGradient(0, 0, width, 0);
      barGrad.addColorStop(0, '#E5484D');
      barGrad.addColorStop(1, '#F59E0B');
      ctx.fillStyle = barGrad;
      ctx.fillRect(0, 0, width * pct, 7);
      if (enableViralEffects) {
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(Math.min(width - 4, width * pct), 3.5, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Viral hook overlay banner for first 3.6 seconds
      if (showHookBanner && clip.hookOverlay.trim() && currentElapsed <= 3.6) {
        ctx.save();
        const popScale =
          enableViralEffects && currentElapsed < 0.25 ? 0.86 + 0.14 * (currentElapsed / 0.25) : 1;
        const boxCenterY = Math.round(height * (aspectRatio === '9:16' ? 0.12 : 0.13));
        ctx.translate(width / 2, boxCenterY);
        ctx.scale(popScale, popScale);

        const fontSize = Math.round(Math.min(width, height) * 0.044);
        ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const text = clip.hookOverlay.toUpperCase().slice(0, 38);
        const tw = ctx.measureText(text).width;
        const boxW = Math.min(width * 0.9, tw + 44);
        const boxH = fontSize * 1.9;

        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#E5484D';
        drawRoundedRectPath(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 12);
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(text, 0, 1);
        ctx.restore();
      }

      // Opus-style Animated Word-by-Word Captions (Hormozi / Karaoke Pill / Minimal)
      drawClipWordCaptions({
        ctx,
        width,
        height,
        aspectRatio,
        wordTimings,
        currentElapsed,
        captionStyle,
        captionPosition,
      });

      // Audio-reactive lower pill when captions are off or positioned above captions
      if (enableViralEffects) {
        if (analyser && freqData) {
          analyser.getByteFrequencyData(freqData);
        }
        const pillW = Math.min(width * 0.88, aspectRatio === '9:16' ? width * 0.88 : width * 0.58);
        const pillH = Math.round(Math.min(width, height) * 0.078);
        const pillX = (width - pillW) / 2;
        const hasCaptions = wordTimings.length > 0 && captionStyle !== 'off';
        const pillY = hasCaptions
          ? Math.round(height * (aspectRatio === '9:16' ? 0.86 : 0.88))
          : Math.round(height * (aspectRatio === '9:16' ? 0.8 : 0.84));

        ctx.save();
        ctx.fillStyle = 'rgba(11, 14, 20, 0.8)';
        drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 12);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        const barCount = 7;
        const barW = Math.max(4, Math.round(pillH * 0.09));
        const barGap = Math.max(3, Math.round(barW * 0.6));
        const eqStartX = pillX + Math.round(pillH * 0.28);
        const eqMaxH = pillH * 0.54;
        const eqBaseY = pillY + pillH * 0.77;

        for (let b = 0; b < barCount; b++) {
          const binVal = freqData ? (freqData[Math.min(freqData.length - 1, b * 2 + 1)] ?? 0) / 255 : 0;
          const fallbackWave = 0.28 + 0.5 * Math.abs(Math.sin(currentElapsed * 7.5 + b * 0.85));
          const level = Math.max(0.18, binVal > 0.04 ? binVal : fallbackWave);
          const bh = Math.max(4, eqMaxH * level);
          ctx.fillStyle = b % 2 === 0 ? '#E5484D' : '#F59E0B';
          drawRoundedRectPath(ctx, eqStartX + b * (barW + barGap), eqBaseY - bh, barW, bh, 2);
          ctx.fill();
        }

        const textX = eqStartX + barCount * (barW + barGap) + Math.round(pillH * 0.24);
        const availTextW = pillX + pillW - textX - 14;
        const subFontSize = Math.round(pillH * 0.25);
        const mainFontSize = Math.round(pillH * 0.31);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = `700 ${subFontSize}px "JetBrains Mono", monospace`;
        ctx.fillStyle = '#F59E0B';
        ctx.fillText(`MOMEN VIRAL #${clip.rank} · SKOR ${clip.viralScore}/100`, textX, pillY + pillH * 0.16);

        ctx.font = `700 ${mainFontSize}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillStyle = '#FFFFFF';
        let label = clip.title.replace(/^Klip Viral #\d+:\s*/i, '').trim() || clip.hookOverlay;
        while (label.length > 6 && ctx.measureText(label).width > availTextW) {
          label = `${label.slice(0, -4)}...`;
        }
        ctx.fillText(label, textX, pillY + pillH * 0.47);
        ctx.restore();

        if (clipDur >= 5 && currentElapsed >= clipDur - 2.4) {
          ctx.save();
          const ctaFont = Math.round(Math.min(width, height) * 0.03);
          ctx.font = `800 ${ctaFont}px "Plus Jakarta Sans", sans-serif`;
          const ctaText = 'LIKE & SUBSCRIBE · PART 2';
          const cw = ctx.measureText(ctaText).width + 30;
          const ch = ctaFont * 1.85;
          const cx = (width - cw) / 2;
          const cy = Math.round(height * (aspectRatio === '9:16' ? 0.19 : 0.14));

          ctx.fillStyle = 'rgba(245, 158, 11, 0.94)';
          drawRoundedRectPath(ctx, cx, cy, cw, ch, 999);
          ctx.fill();

          ctx.fillStyle = '#0B0E14';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ctaText, width / 2, cy + ch / 2);
          ctx.restore();
        }
      }

      if (enableViralEffects) {
        const fadeDur = Math.min(0.32, clipDur * 0.18);
        let fadeAlpha = 0;
        if (currentElapsed < fadeDur) fadeAlpha = 1 - currentElapsed / fadeDur;
        else if (clipDur - currentElapsed < fadeDur) fadeAlpha = 1 - (clipDur - currentElapsed) / fadeDur;
        if (fadeAlpha > 0.01) {
          ctx.fillStyle = `rgba(11, 14, 20, ${Math.min(1, fadeAlpha).toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);
        }
      }

      onProgress?.(Math.min(99, Math.round(pct * 100)));
      rafId = requestAnimationFrame(drawFrame);
    };

    recorder.start(200);
    void vid
      .play()
      .then(() => {
        rafId = requestAnimationFrame(drawFrame);
      })
      .catch((err) => {
        if (!finished) {
          finished = true;
          cleanup();
          reject(
            new Error(`Gagal memutar video sumber untuk pemotongan: ${err?.message || 'playback error'}`)
          );
        }
      });
  });
}
