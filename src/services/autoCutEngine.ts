import {
  ColorGradePreset,
  MusicMood,
  SceneTransitionStyle,
} from '../types/studio';

export type AutoCutTemplateId =
  | 'jedag-jedug'
  | 'vlog-estetik'
  | 'reels-mulus'
  | 'dokumenter-broll'
  | 'auto-trim-hening';

export interface AutoCutTemplateConfig {
  id: AutoCutTemplateId;
  name: string;
  subtitle: string;
  defaultClipDurationSec: number;
  transitionStyle: SceneTransitionStyle;
  transitionDurationSec: number;
  colorGrade: ColorGradePreset;
  musicMood: MusicMood;
  enableKenBurns: boolean;
  trimSilence: boolean;
}

export const AUTOCUT_TEMPLATES: AutoCutTemplateConfig[] = [
  {
    id: 'jedag-jedug',
    name: 'Jedag-Jedug Cepat',
    subtitle: 'Beat cut 1.5s · Zoom Punch · Warna Vivid',
    defaultClipDurationSec: 1.5,
    transitionStyle: 'zoom-blur',
    transitionDurationSec: 0.3,
    colorGrade: 'vivid-shorts',
    musicMood: 'upbeat',
    enableKenBurns: true,
    trimSilence: false,
  },
  {
    id: 'vlog-estetik',
    name: 'Vlog Estetik & Hangat',
    subtitle: 'Ritme 3.2s · Smooth Fade · Warm Film + Lo-Fi',
    defaultClipDurationSec: 3.2,
    transitionStyle: 'fade',
    transitionDurationSec: 0.55,
    colorGrade: 'warm-film',
    musicMood: 'lofi',
    enableKenBurns: true,
    trimSilence: false,
  },
  {
    id: 'reels-mulus',
    name: 'Reels Transisi Dinamis',
    subtitle: 'Ritme 2.2s · Slide & Wipe · Cinema Teal',
    defaultClipDurationSec: 2.2,
    transitionStyle: 'auto',
    transitionDurationSec: 0.4,
    colorGrade: 'cinema-teal',
    musicMood: 'upbeat',
    enableKenBurns: true,
    trimSilence: false,
  },
  {
    id: 'dokumenter-broll',
    name: 'Dokumenter & Storyboard',
    subtitle: 'Ritme 4.0s · Fade Tenang · Natural + Ambient',
    defaultClipDurationSec: 4.0,
    transitionStyle: 'fade',
    transitionDurationSec: 0.6,
    colorGrade: 'natural',
    musicMood: 'ambient',
    enableKenBurns: true,
    trimSilence: false,
  },
  {
    id: 'auto-trim-hening',
    name: 'Auto-Trim Hening (Hapus Jeda)',
    subtitle: 'Potong otomatis jeda diam dari rekaman bicara/vlog',
    defaultClipDurationSec: 3.0,
    transitionStyle: 'none',
    transitionDurationSec: 0.25,
    colorGrade: 'natural',
    musicMood: 'none',
    enableKenBurns: false,
    trimSilence: true,
  },
];

export interface AutoCutSpeechSlice {
  startSec: number;
  endSec: number;
  durationSec: number;
  audioDataUrl: string;
}

function encodeMonoOrStereoWav(
  buffer: AudioBuffer,
  startSample: number,
  endSample: number
): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const frameCount = Math.max(1, endSample - startSample);
  const bytesPerSample = 2;
  const dataSize = frameCount * numChannels * bytesPerSample;
  const arrayBuf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuf);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = startSample; i < startSample + frameCount; i += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const sample = buffer.getChannelData(ch)[i] ?? 0;
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuf], { type: 'audio/wav' });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Gagal membaca blob audio.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Decodes an uploaded video/audio file with Web Audio API, finds active spoken segments
 * (skipping silent pauses longer than minSilenceSec), and returns WAV audio slices + timestamps.
 */
export async function extractSpeechSlicesFromMedia(
  file: File,
  options?: { minSilenceSec?: number; silenceRmsThreshold?: number }
): Promise<{ totalOriginalSec: number; removedSilenceSec: number; slices: AutoCutSpeechSlice[] }> {
  const minSilenceSec = options?.minSilenceSec ?? 0.55;
  const threshold = options?.silenceRmsThreshold ?? 0.014;

  const audioCtx = new AudioContext();
  try {
    const arr = await file.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(arr);
    const { sampleRate, length, numberOfChannels, duration } = decoded;
    if (length === 0 || numberOfChannels === 0) {
      return { totalOriginalSec: duration, removedSilenceSec: 0, slices: [] };
    }

    const winSec = 0.025;
    const winSize = Math.max(128, Math.floor(sampleRate * winSec));
    const numWins = Math.floor(length / winSize);
    const voicedWins: boolean[] = [];

    // Compute adaptive noise floor from 15th percentile RMS
    const rmsList: number[] = [];
    for (let w = 0; w < numWins; w += 1) {
      const start = w * winSize;
      const end = Math.min(length, start + winSize);
      let sumSq = 0;
      const data = decoded.getChannelData(0);
      for (let i = start; i < end; i += 1) {
        sumSq += data[i] * data[i];
      }
      rmsList.push(Math.sqrt(sumSq / Math.max(1, end - start)));
    }
    const sortedRms = [...rmsList].sort((a, b) => a - b);
    const noiseFloor = sortedRms[Math.floor(sortedRms.length * 0.15)] ?? 0.004;
    const peak = sortedRms[Math.floor(sortedRms.length * 0.92)] ?? 0.12;
    const effectiveThreshold = Math.max(threshold, noiseFloor + (peak - noiseFloor) * 0.08);

    for (let w = 0; w < numWins; w += 1) {
      voicedWins.push(rmsList[w] >= effectiveThreshold);
    }

    // Bridge brief natural speech gaps shorter than minSilenceSec
    const minSilenceWins = Math.max(4, Math.round(minSilenceSec / winSec));
    let gapStart = -1;
    for (let w = 0; w < voicedWins.length; w += 1) {
      if (!voicedWins[w] && gapStart === -1) {
        gapStart = w;
      } else if (voicedWins[w] && gapStart !== -1) {
        if (w - gapStart < minSilenceWins && gapStart > 0) {
          for (let k = gapStart; k < w; k += 1) voicedWins[k] = true;
        }
        gapStart = -1;
      }
    }

    // Collect speech islands (>= 0.35s)
    const minSpeechWins = Math.max(6, Math.round(0.35 / winSec));
    const islands: Array<{ startWin: number; endWin: number }> = [];
    let curStart = -1;
    for (let w = 0; w < voicedWins.length; w += 1) {
      if (voicedWins[w] && curStart === -1) {
        curStart = w;
      } else if ((!voicedWins[w] || w === voicedWins.length - 1) && curStart !== -1) {
        const endWin = voicedWins[w] ? w : w - 1;
        if (endWin - curStart >= minSpeechWins) {
          islands.push({ startWin: curStart, endWin });
        }
        curStart = -1;
      }
    }

    if (islands.length === 0) {
      // Fallback: treat entire clip as one intact audio track
      const wavBlob = encodeMonoOrStereoWav(decoded, 0, length);
      const dataUrl = await blobToDataUrl(wavBlob);
      return {
        totalOriginalSec: duration,
        removedSilenceSec: 0,
        slices: [{ startSec: 0, endSec: duration, durationSec: duration, audioDataUrl: dataUrl }],
      };
    }

    const padSamples = Math.round(0.08 * sampleRate);
    const slices: AutoCutSpeechSlice[] = [];
    let keptSec = 0;

    for (const isl of islands) {
      const startSample = Math.max(0, isl.startWin * winSize - padSamples);
      const endSample = Math.min(length, (isl.endWin + 1) * winSize + padSamples);
      const segDur = (endSample - startSample) / sampleRate;
      if (segDur < 0.4) continue;
      const wavBlob = encodeMonoOrStereoWav(decoded, startSample, endSample);
      const dataUrl = await blobToDataUrl(wavBlob);
      keptSec += segDur;
      slices.push({
        startSec: Math.round((startSample / sampleRate) * 100) / 100,
        endSec: Math.round((endSample / sampleRate) * 100) / 100,
        durationSec: Math.round(segDur * 100) / 100,
        audioDataUrl: dataUrl,
      });
    }

    return {
      totalOriginalSec: Math.round(duration * 10) / 10,
      removedSilenceSec: Math.max(0, Math.round((duration - keptSec) * 10) / 10),
      slices,
    };
  } finally {
    await audioCtx.close().catch(() => undefined);
  }
}

export async function extractFullClipWavAudio(
  file: File,
  clipDurationSec: number
): Promise<string | undefined> {
  const audioCtx = new AudioContext();
  try {
    const arr = await file.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(arr);
    const maxSamples = Math.min(decoded.length, Math.round(clipDurationSec * decoded.sampleRate));
    if (maxSamples < 512) return undefined;
    const wavBlob = encodeMonoOrStereoWav(decoded, 0, maxSamples);
    return await blobToDataUrl(wavBlob);
  } catch {
    return undefined;
  } finally {
    await audioCtx.close().catch(() => undefined);
  }
}

export function measureVideoFileDuration(objectUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      resolve(Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 10) / 10 : 4);
    };
    v.onerror = () => resolve(4);
    v.src = objectUrl;
  });
}
