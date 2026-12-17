import {
  AspectRatio,
  ColorGradePreset,
  KnowledgeReference,
  MusicMood,
  RenderOptions,
  RenderResult,
  ReverbPreset,
  SceneSegment,
  SceneTransitionStyle,
  ScriptProject,
  SubtitleStylePreset,
  VoiceCloneEq,
  VoiceEqPreset,
} from '../types/studio';

function pickSupportedMimeType(): string {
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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar adegan untuk rendering.'));
    img.src = src;
  });
}

function loadSceneVideo(src: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const vid = document.createElement('video');
    vid.crossOrigin = 'anonymous';
    vid.muted = true;
    vid.loop = true;
    vid.playsInline = true;
    vid.preload = 'auto';
    const timer = setTimeout(() => reject(new Error('Timeout memuat klip video adegan.')), 10000);
    vid.onloadeddata = () => {
      clearTimeout(timer);
      resolve(vid);
    };
    vid.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Gagal memuat klip video adegan.'));
    };
    vid.src = src;
  });
}

function smootherstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * Trims silent leading & trailing pads using RMS windows (~12ms) so breathing clicks don't misalign audio start.
 */
function trimAudioBufferSilence(
  audioCtx: AudioContext,
  buffer: AudioBuffer,
  thresholdRms = 0.006,
  padSec = 0.025
): AudioBuffer {
  const { sampleRate, length, numberOfChannels } = buffer;
  const winSize = Math.max(64, Math.floor(sampleRate * 0.01));
  const numWins = Math.floor(length / winSize);
  if (numWins < 4) return buffer;

  let firstWin = numWins;
  let lastWin = -1;

  for (let w = 0; w < numWins; w++) {
    const start = w * winSize;
    const end = Math.min(length, start + winSize);
    let maxRms = 0;
    for (let ch = 0; ch < numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      let sumSq = 0;
      for (let i = start; i < end; i++) {
        sumSq += data[i] * data[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, end - start));
      if (rms > maxRms) maxRms = rms;
    }
    if (maxRms >= thresholdRms) {
      if (firstWin === numWins) firstWin = w;
      lastWin = w;
    }
  }

  if (lastWin <= firstWin) {
    return buffer;
  }

  const padSamples = Math.round(padSec * sampleRate);
  const startSample = Math.max(0, firstWin * winSize - padSamples);
  const endSample = Math.min(length, (lastWin + 1) * winSize + padSamples);
  const trimmedLen = Math.max(Math.round(sampleRate * 0.35), endSample - startSample);

  if (trimmedLen >= length * 0.97) {
    return buffer;
  }

  const out = audioCtx.createBuffer(numberOfChannels, trimmedLen, sampleRate);
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = out.getChannelData(ch);
    dst.set(src.subarray(startSample, startSample + trimmedLen));
  }
  return out;
}

function computeAudioEnvelope(buffer: AudioBuffer | null, binsPerSec = 25): number[] {
  if (!buffer || buffer.numberOfChannels === 0 || buffer.length === 0) return [];
  const totalBins = Math.max(8, Math.ceil(buffer.duration * binsPerSec));
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / totalBins));
  const env: number[] = [];

  for (let b = 0; b < totalBins; b++) {
    const start = b * step;
    const end = Math.min(data.length, start + step);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      sumSq += data[i] * data[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    env.push(Math.min(1, rms * 3.8));
  }
  return env;
}

export interface WordTiming {
  word: string;
  startSec: number;
  endSec: number;
}

function countIndonesianEnglishSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z0-9\u00C0-\u024F]/g, '');
  if (!clean) return 1;
  if (/^\d+$/.test(clean)) return Math.max(1, clean.length * 1.35);
  // Treat common Indonesian/English diphthongs as one syllable nucleus
  const normalized = clean.replace(/(ai|au|oi|ei|ou)/g, 'a');
  const vowelGroups = normalized.match(/[aeiouy\u00C0-\u024F]+/g);
  return Math.max(1, vowelGroups ? vowelGroups.length : Math.ceil(clean.length / 3));
}

function estimateWordSpeechSpan(word: string): {
  speakWeight: number;
  pauseWeight: number;
  clauseBreak: boolean;
} {
  const syllables = countIndonesianEnglishSyllables(word);
  const letters = word.replace(/[^a-zA-Z0-9\u00C0-\u024F]/g, '').length;
  const speakWeight = Math.max(0.8, syllables * 0.9 + letters * 0.13);
  let pauseWeight = 0;
  let clauseBreak = false;
  if (/[,;:]$/.test(word)) {
    pauseWeight = 0.85;
    clauseBreak = true;
  } else if (/[.!?]$/.test(word)) {
    pauseWeight = 1.55;
    clauseBreak = true;
  } else if (/[-–—]$/.test(word)) {
    pauseWeight = 0.5;
    clauseBreak = true;
  }
  return { speakWeight, pauseWeight, clauseBreak };
}

/**
 * Aligns spoken words precisely to 200Hz (5ms) smoothed voiced energy + syllable onset flux,
 * and locks punctuation-delimited clauses onto corresponding voiced speech islands so breath pauses never drift.
 */
function computeWordTimingsFromAudio(
  narration: string,
  durationSec: number,
  audioBuffer: AudioBuffer | null
): WordTiming[] {
  const words = narration.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const safeDur = Math.max(0.4, durationSec);
  const spans = words.map(estimateWordSpeechSpan);

  if (audioBuffer && audioBuffer.duration > 0.25) {
    const binsPerSec = 200;
    const rawEnv = computeAudioEnvelope(audioBuffer, binsPerSec);
    if (rawEnv.length >= 16) {
      // Zero-phase 3-tap smoothing to preserve exact speech onset timing while suppressing micro-jitter
      const smoothEnv = rawEnv.map((val, i) => {
        const prev = i > 0 ? rawEnv[i - 1] : val;
        const next = i < rawEnv.length - 1 ? rawEnv[i + 1] : val;
        return prev * 0.25 + val * 0.5 + next * 0.25;
      });

      const sorted = [...smoothEnv].sort((a, b) => a - b);
      const peak = sorted[Math.floor(sorted.length * 0.94)] || 0.2;
      const noiseFloor = sorted[Math.floor(sorted.length * 0.1)] || 0.01;
      const speechThreshold = Math.max(0.022, noiseFloor + (peak - noiseFloor) * 0.1);

      // Segment voiced speech islands & bridge micro-plosives (< 75ms = 15 bins)
      const isVoiced = smoothEnv.map((v) => v >= speechThreshold);
      const minGapBins = Math.round(0.075 * binsPerSec);
      let gapStart = -1;
      for (let i = 0; i < isVoiced.length; i++) {
        if (!isVoiced[i] && gapStart === -1) {
          gapStart = i;
        } else if (isVoiced[i] && gapStart !== -1) {
          if (i - gapStart < minGapBins && gapStart > 0) {
            for (let k = gapStart; k < i; k++) isVoiced[k] = true;
          }
          gapStart = -1;
        }
      }

      const islands: Array<{ startBin: number; endBin: number; energySum: number }> = [];
      let curStart = -1;
      for (let i = 0; i < isVoiced.length; i++) {
        if (isVoiced[i] && curStart === -1) {
          curStart = i;
        } else if ((!isVoiced[i] || i === isVoiced.length - 1) && curStart !== -1) {
          const endBin = isVoiced[i] ? i : i - 1;
          if (endBin - curStart >= 7) {
            let energySum = 0;
            for (let b = curStart; b <= endBin; b++) energySum += smoothEnv[b];
            islands.push({ startBin: Math.max(0, curStart - 2), endBin: Math.min(smoothEnv.length - 1, endBin + 2), energySum });
          }
          curStart = -1;
        }
      }

      if (islands.length === 0) {
        islands.push({ startBin: 0, endBin: smoothEnv.length - 1, energySum: 1 });
      }

      const binDur = safeDur / smoothEnv.length;
      const mapSliceRange = (
        wordIndices: number[],
        startBin: number,
        endBin: number
      ): WordTiming[] => {
        const len = Math.max(2, endBin - startBin + 1);
        const weights: number[] = [];
        const cdf: number[] = [0];
        let acc = 0;

        for (let b = startBin; b <= endBin; b++) {
          const rms = smoothEnv[b];
          const onset = b > startBin + 2 ? Math.max(0, smoothEnv[b] - smoothEnv[b - 3]) : 0;
          const w =
            rms < speechThreshold
              ? 0.002
              : 0.2 + Math.pow(Math.min(1, rms / Math.max(0.08, peak)), 0.7) * 0.65 + onset * 1.35;
          weights.push(w);
          acc += w;
          cdf.push(acc);
        }

        if (acc <= 0 || len < 2) {
          const spanSec = Math.max(0.15, (endBin - startBin + 1) * binDur);
          const totalW =
            wordIndices.reduce((sum, wi) => sum + spans[wi].speakWeight, 0) || wordIndices.length;
          let c = 0;
          return wordIndices.map((wi) => {
            const st = startBin * binDur + (c / totalW) * spanSec;
            c += spans[wi].speakWeight;
            const en = Math.max(st + 0.07, startBin * binDur + (c / totalW) * spanSec);
            return { word: words[wi], startSec: st, endSec: en };
          });
        }

        const normCdf = cdf.map((v) => v / acc);
        const mapRatioToSec = (ratio: number): number => {
          const r = Math.max(0, Math.min(1, ratio));
          if (r <= 0) return startBin * binDur;
          if (r >= 1) return (endBin + 1) * binDur;
          let lo = 0;
          let hi = normCdf.length - 1;
          while (lo < hi - 1) {
            const mid = (lo + hi) >> 1;
            if (normCdf[mid] <= r) lo = mid;
            else hi = mid;
          }
          const span = Math.max(1e-6, normCdf[hi] - normCdf[lo]);
          const frac = Math.max(0, Math.min(1, (r - normCdf[lo]) / span));
          return (startBin + lo + frac) * binDur;
        };

        const totalW =
          wordIndices.reduce(
            (sum, wi, pos) =>
              sum + spans[wi].speakWeight + (pos < wordIndices.length - 1 ? spans[wi].pauseWeight * 0.12 : 0),
            0
          ) || wordIndices.length;

        let cursor = 0;
        return wordIndices.map((wi, pos) => {
          const s = spans[wi];
          const sr = cursor / totalW;
          cursor += s.speakWeight;
          const er = cursor / totalW;
          if (pos < wordIndices.length - 1) cursor += s.pauseWeight * 0.12;
          const st = mapRatioToSec(sr);
          const en = Math.max(st + 0.07, mapRatioToSec(er));
          return { word: words[wi], startSec: st, endSec: en };
        });
      };

      // Group words into punctuation clauses
      const clauses: number[][] = [[]];
      for (let i = 0; i < words.length; i++) {
        clauses[clauses.length - 1].push(i);
        if (spans[i].clauseBreak && i < words.length - 1) {
          clauses.push([]);
        }
      }

      // If clause count and voiced speech island count align, lock clauses directly onto speech islands
      if (clauses.length >= 2 && islands.length === clauses.length) {
        const result: WordTiming[] = [];
        for (let c = 0; c < clauses.length; c++) {
          result.push(...mapSliceRange(clauses[c], islands[c].startBin, islands[c].endBin));
        }
        return result;
      }

      // Otherwise align across the full voiced range [firstIsland.startBin .. lastIsland.endBin]
      return mapSliceRange(
        words.map((_, i) => i),
        islands[0].startBin,
        islands[islands.length - 1].endBin
      );
    }
  }

  // Fallback when no baked audioBuffer is attached (e.g. Web Speech sync)
  const totalWeight =
    spans.reduce((sum, s) => sum + s.speakWeight + s.pauseWeight, 0) || words.length;
  let weightCursor = 0;
  return words.map((word, idx) => {
    const s = spans[idx];
    const startSec = (weightCursor / totalWeight) * safeDur;
    weightCursor += s.speakWeight;
    const endSec = Math.max(startSec + 0.08, (weightCursor / totalWeight) * safeDur);
    weightCursor += s.pauseWeight;
    return { word, startSec, endSec };
  });
}

function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000) % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(
    2,
    '0'
  )},${String(ms).padStart(3, '0')}`;
}

export function generateSrtFromProject(project: ScriptProject): string {
  const scenes = project.scenes || [];
  if (scenes.length === 0) return '';
  let timelineCursor = 0;
  let cueIndex = 1;
  const blocks: string[] = [];

  for (const scene of scenes) {
    const text = (scene.narration || '').trim();
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    const fallbackDur = Math.max(2.0, Math.round((wordCount / 2.65 + 0.45) * 10) / 10);
    const dur = scene.audioDurationSec
      ? Math.max(1.2, scene.audioDurationSec)
      : Math.max(2.0, Math.min(scene.durationSec || fallbackDur, fallbackDur + 1.0));

    if (text) {
      const timings = computeWordTimingsFromAudio(text, dur, null);
      const wordsPerCue = project.aspectRatio === '9:16' ? 5 : 8;
      for (let i = 0; i < timings.length; i += wordsPerCue) {
        const chunk = timings.slice(i, i + wordsPerCue);
        const start = timelineCursor + chunk[0].startSec;
        const end = timelineCursor + chunk[chunk.length - 1].endSec;
        blocks.push(
          `${cueIndex++}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(
            Math.max(start + 0.25, end)
          )}\n${chunk.map((c) => c.word).join(' ')}`
        );
      }
    }
    timelineCursor += dur;
  }

  return blocks.join('\n\n') + (blocks.length ? '\n' : '');
}

export function createReverbImpulseBuffer(
  audioCtx: BaseAudioContext,
  preset: ReverbPreset
): AudioBuffer | null {
  if (preset === 'none') return null;
  const sampleRate = audioCtx.sampleRate;
  const spec =
    preset === 'studio'
      ? { duration: 0.45, decay: 3.4, preDelaySec: 0.008 }
      : preset === 'room'
      ? { duration: 1.05, decay: 2.6, preDelaySec: 0.015 }
      : { duration: 2.1, decay: 2.0, preDelaySec: 0.025 };

  const length = Math.max(512, Math.floor(sampleRate * spec.duration));
  const preDelaySamples = Math.floor(sampleRate * spec.preDelaySec);
  const impulse = audioCtx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const channelData = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      if (i < preDelaySamples) {
        channelData[i] = 0;
        continue;
      }
      const t = (i - preDelaySamples) / Math.max(1, length - preDelaySamples);
      const env = Math.pow(1 - t, spec.decay);
      const white = Math.random() * 2 - 1;
      // Gentle high-frequency damping over decay tail for natural acoustic warmth
      const damp = preset === 'studio' ? 0.55 : 0.42;
      lp = lp + damp * (white - lp);
      channelData[i] = lp * env * 0.72;
    }
  }
  return impulse;
}

export interface VoiceMasteringChain {
  input: AudioNode;
  disconnect: () => void;
}

export function createVoiceMasteringChain(
  audioCtx: BaseAudioContext,
  destination: AudioNode,
  opts?: {
    voiceEqPreset?: VoiceEqPreset;
    reverbPreset?: ReverbPreset;
    reverbMix?: number;
    outputGain?: number;
    voiceCloneEq?: VoiceCloneEq;
  }
): VoiceMasteringChain {
  const eqPreset = opts?.voiceEqPreset || 'broadcast';
  const reverbPreset = opts?.reverbPreset || 'none';
  const reverbMix = Math.max(0, Math.min(0.65, opts?.reverbMix ?? (reverbPreset === 'none' ? 0 : 0.22)));
  const nodes: AudioNode[] = [];
  const cloneEq = opts?.voiceCloneEq;

  const highpass = audioCtx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = eqPreset === 'broadcast' ? 90 : eqPreset === 'podcast' ? 80 : 70;

  const lowShelf = audioCtx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 165;
  lowShelf.gain.value =
    (eqPreset === 'podcast' ? 3.2 : eqPreset === 'broadcast' ? 1.8 : 0.5) +
    (cloneEq?.lowGainDb ?? 0);

  const midFormant = audioCtx.createBiquadFilter();
  midFormant.type = 'peaking';
  midFormant.frequency.value = cloneEq?.midFreqHz || 1000;
  midFormant.Q.value = 1.05;
  midFormant.gain.value = cloneEq?.midGainDb ?? 0;

  const presence = audioCtx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = eqPreset === 'broadcast' ? 3200 : eqPreset === 'podcast' ? 3800 : 2800;
  presence.Q.value = 1.1;
  presence.gain.value =
    (eqPreset === 'broadcast' ? 3.4 : eqPreset === 'podcast' ? 2.6 : 1.0) +
    (cloneEq?.presenceGainDb ?? 0);

  const airShelf = audioCtx.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 6800;
  airShelf.gain.value = cloneEq?.airGainDb ?? 0;

  const compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.value = eqPreset === 'natural' ? -18 : -22;
  compressor.knee.value = 16;
  compressor.ratio.value = eqPreset === 'broadcast' ? 4.2 : eqPreset === 'podcast' ? 3.5 : 2.2;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.16;

  const masterVoiceGain = audioCtx.createGain();
  masterVoiceGain.gain.value = opts?.outputGain ?? 1.24;

  highpass.connect(lowShelf);
  lowShelf.connect(midFormant);
  midFormant.connect(presence);
  presence.connect(airShelf);
  airShelf.connect(compressor);
  nodes.push(highpass, lowShelf, midFormant, presence, airShelf, compressor, masterVoiceGain);

  const dryGain = audioCtx.createGain();
  dryGain.gain.value = 1;
  compressor.connect(dryGain);
  dryGain.connect(masterVoiceGain);
  nodes.push(dryGain);

  const impulse = reverbMix > 0.01 ? createReverbImpulseBuffer(audioCtx, reverbPreset) : null;
  if (impulse) {
    const convolver = audioCtx.createConvolver();
    convolver.buffer = impulse;
    const wetGain = audioCtx.createGain();
    wetGain.gain.value = reverbMix;
    const wetFilter = audioCtx.createBiquadFilter();
    wetFilter.type = 'lowpass';
    wetFilter.frequency.value = 4600;

    compressor.connect(convolver);
    convolver.connect(wetFilter);
    wetFilter.connect(wetGain);
    wetGain.connect(masterVoiceGain);
    nodes.push(convolver, wetFilter, wetGain);
  }

  masterVoiceGain.connect(destination);

  return {
    input: highpass,
    disconnect: () => {
      nodes.forEach((n) => {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      });
    },
  };
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

type NarrativeMotionStyle = 'push-dynamic' | 'pull-reveal' | 'pan-right' | 'pan-up' | 'orbit-focus';

function inferNarrativeMotionStyle(scene: SceneSegment, sceneIndex: number): NarrativeMotionStyle {
  const txt = `${scene.title} ${scene.narration} ${scene.visualHint}`.toLowerCase();
  if (scene.role === 'hook' || /(stop|jangan|fakta|bahaya|cepat|viral|wow|terbongkar)/.test(txt)) {
    return 'push-dynamic';
  }
  if (/(rahasia|misteri|sejarah|mengapa|kenapa|dibalik|luar angkasa|alam)/.test(txt)) {
    return 'pull-reveal';
  }
  if (/(langkah|cara|urutan|grafik|naik|proses|alur|timeline)/.test(txt)) {
    return 'pan-right';
  }
  if (/(tinggi|puncak|masa depan|langit|sukses|roket|tumbuh)/.test(txt)) {
    return 'pan-up';
  }
  const cycle: NarrativeMotionStyle[] = ['push-dynamic', 'pull-reveal', 'pan-right', 'pan-up'];
  return cycle[sceneIndex % cycle.length];
}

function drawCoverDrawable(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  width: number,
  height: number,
  progress: number,
  sceneIndex: number,
  enableKenBurns: boolean,
  scene?: SceneSegment,
  voiceEnergy = 0
) {
  const imgRatio = Math.max(1, srcW) / Math.max(1, srcH);
  const canvasRatio = width / height;

  let baseW = width;
  let baseH = height;
  if (imgRatio > canvasRatio) {
    baseH = height;
    baseW = height * imgRatio;
  } else {
    baseW = width;
    baseH = width / imgRatio;
  }

  let scale = 1.04;
  let offsetX = 0;
  let offsetY = 0;

  if (enableKenBurns) {
    const p = Math.max(0, Math.min(1.25, progress));
    const easeP = smootherstep(Math.min(1, p)) + Math.max(0, p - 1) * 0.45;
    const motionStyle = scene ? inferNarrativeMotionStyle(scene, sceneIndex) : (['push-dynamic', 'pull-reveal', 'pan-right', 'pan-up'][sceneIndex % 4] as NarrativeMotionStyle);
    const beatPulse = voiceEnergy * 0.014;

    const entryPunch = p < 0.13 ? (1 - smootherstep(p / 0.13)) * 0.055 : 0;

    if (motionStyle === 'push-dynamic') {
      scale = 1.02 + easeP * 0.095 + beatPulse + entryPunch;
    } else if (motionStyle === 'pull-reveal') {
      scale = Math.max(1.01, 1.125 - easeP * 0.09 + beatPulse + entryPunch * 0.6);
    } else if (motionStyle === 'pan-right') {
      scale = 1.09 + beatPulse * 0.7 + entryPunch;
      const maxOx = Math.max(0, (baseW * scale - width) / 2);
      offsetX = Math.max(-maxOx, Math.min(maxOx, (easeP - 0.5) * width * 0.065));
    } else {
      scale = 1.09 + beatPulse * 0.7 + entryPunch;
      const maxOy = Math.max(0, (baseH * scale - height) / 2);
      offsetY = Math.max(-maxOy, Math.min(maxOy, (0.5 - easeP) * height * 0.065));
    }
  }

  const drawW = baseW * scale;
  const drawH = baseH * scale;
  const x = (width - drawW) / 2 + offsetX;
  const y = (height - drawH) / 2 + offsetY;

  ctx.drawImage(source, x, y, drawW, drawH);
}

function drawAtmosphericColorAndDepth(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  progress: number,
  sceneIndex: number,
  colorGrade: ColorGradePreset,
  voiceEnergy: number
) {
  ctx.save();

  // Subtle cinematic color LUT wash
  if (colorGrade === 'cinema-teal') {
    const g = ctx.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, 'rgba(14, 116, 144, 0.16)');
    g.addColorStop(1, 'rgba(245, 158, 11, 0.10)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  } else if (colorGrade === 'warm-film') {
    const g = ctx.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, 'rgba(234, 88, 12, 0.12)');
    g.addColorStop(1, 'rgba(30, 27, 75, 0.18)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  } else if (colorGrade === 'vivid-shorts') {
    const g = ctx.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0, 'rgba(229, 72, 77, 0.08)');
    g.addColorStop(1, 'rgba(15, 23, 42, 0.20)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }

  // Gentle drifting atmospheric dust/bokeh particles in 3D parallax planes
  const drift = progress * 1.4;
  for (let p = 0; p < 16; p++) {
    const depth = 0.4 + (p % 3) * 0.45;
    const px = ((p * 197 + sceneIndex * 73 + drift * 150 * depth) % width);
    const py = ((p * 263 + sceneIndex * 41 - drift * 110 * depth + height * 3) % (height * 0.9));
    const pr = (1.6 + (p % 3) * 1.3) * depth;
    const alpha = (0.14 + voiceEnergy * 0.16) * (p % 2 === 0 ? 1 : 0.7);
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
    ctx.fill();
  }

  // Optical vignette for depth focus
  const vig = ctx.createRadialGradient(
    width / 2,
    height * 0.46,
    Math.min(width, height) * 0.34,
    width / 2,
    height * 0.5,
    Math.max(width, height) * 0.78
  );
  vig.addColorStop(0, 'rgba(11, 14, 20, 0)');
  vig.addColorStop(1, 'rgba(11, 14, 20, 0.44)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  ctx.restore();
}

function drawTopicIllustrationMotif(
  ctx: CanvasRenderingContext2D,
  scene: SceneSegment,
  cx: number,
  cy: number,
  radius: number,
  motion: number,
  accentA: string,
  accentB: string,
  voiceEnergy = 0.4
) {
  const text = `${scene.title} ${scene.visualHint} ${scene.narration}`.toLowerCase();
  ctx.save();

  // Outer glowing spotlight halo synced softly with vocal energy
  const pulseR = radius * (1.42 + voiceEnergy * 0.18);
  const halo = ctx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, pulseR);
  halo.addColorStop(0, `${accentA}66`);
  halo.addColorStop(0.55, `${accentB}2B`);
  halo.addColorStop(1, 'transparent');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
  ctx.fill();

  if (/(dna|crispr|biologi|gen|sel|kesehatan|tubuh|jantung|medis)/.test(text)) {
    // 3D-projected double helix DNA + energy nodes
    const steps = 14;
    const spanH = radius * 1.75;
    const topY = cy - spanH / 2;
    const amp = radius * 0.52;
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const y = topY + t * spanH;
      const phase = t * Math.PI * 2.4 + motion * Math.PI * 2.2;
      const x1 = cx + Math.sin(phase) * amp;
      const x2 = cx - Math.sin(phase) * amp;
      const depth1 = (Math.cos(phase) + 1) * 0.5;

      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x1, y, 4.5 + depth1 * 4.5, 0, Math.PI * 2);
      ctx.fillStyle = accentA;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x2, y, 4.5 + (1 - depth1) * 4.5, 0, Math.PI * 2);
      ctx.fillStyle = accentB;
      ctx.fill();
    }
  } else if (/(angkasa|planet|bumi|alam|semesta|bintang|cosmos|space|matahari)/.test(text)) {
    // Illuminated planetary horizon with orbital rings
    ctx.beginPath();
    ctx.arc(cx, cy + radius * 0.15, radius * 0.68, 0, Math.PI * 2);
    const pGrad = ctx.createRadialGradient(
      cx - radius * 0.25,
      cy - radius * 0.15,
      radius * 0.1,
      cx,
      cy + radius * 0.15,
      radius * 0.72
    );
    pGrad.addColorStop(0, accentB);
    pGrad.addColorStop(0.55, accentA);
    pGrad.addColorStop(1, '#0F172A');
    ctx.fillStyle = pGrad;
    ctx.fill();

    ctx.save();
    ctx.translate(cx, cy + radius * 0.15);
    ctx.rotate(-0.28);
    ctx.scale(1.35, 0.34);
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.85, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.52)';
    ctx.lineWidth = 4;
    ctx.stroke();
    const satAng = motion * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(Math.cos(satAng) * radius * 0.85, Math.sin(satAng) * radius * 0.85, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#FBBF24';
    ctx.fill();
    ctx.restore();
  } else if (/(otak|fokus|mind|ai|kuantum|quantum|neural|sains|tech|data|sistem|algoritma)/.test(text)) {
    // Connected neural constellation + active data signal
    const nodes: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2 + motion * 1.1;
      const dist = radius * (i % 2 === 0 ? 0.88 : 0.48);
      nodes.push({ x: cx + Math.cos(ang) * dist, y: cy + Math.sin(ang) * dist });
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 2;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const b = nodes[(i + 1) % nodes.length];
      const c = nodes[(i + 3) % nodes.length];
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.stroke();

      // Traveling signal pulse along edges
      const pulseT = (motion * 2.2 + i * 0.17) % 1;
      const px = a.x + (c.x - a.x) * pulseT;
      const py = a.y + (c.y - a.y) * pulseT;
      ctx.beginPath();
      ctx.arc(px, py, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    }
    nodes.forEach((n, idx) => {
      ctx.beginPath();
      ctx.arc(n.x, n.y, (idx % 2 === 0 ? 9 : 6) + voiceEnergy * 2.5, 0, Math.PI * 2);
      ctx.fillStyle = idx % 2 === 0 ? accentA : accentB;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  } else if (/(waktu|pagi|jam|cepat|detik|langkah|kerja|produktif|kebiasaan|habit)/.test(text)) {
    // Precision studio chronograph dial
    for (let tick = 0; tick < 12; tick++) {
      const a = (tick / 12) * Math.PI * 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = tick % 3 === 0 ? 3.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * radius * 0.68, cy + Math.sin(a) * radius * 0.68);
      ctx.lineTo(cx + Math.cos(a) * radius * 0.8, cy + Math.sin(a) * radius * 0.8);
      ctx.stroke();
    }

    ctx.strokeStyle = accentB;
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.86, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (0.18 + motion * 0.82));
    ctx.stroke();

    const handAng = -Math.PI / 2 + motion * Math.PI * 2;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(handAng) * radius * 0.56, cy + Math.sin(handAng) * radius * 0.56);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fillStyle = accentA;
    ctx.fill();
  } else if (/(grafik|naik|uang|bisnis|sukses|growth|chart|viral|fyp|trending|youtube|angka)/.test(text)) {
    // Rising glass bars + glowing trend curve
    const barCount = 6;
    const totalW = radius * 1.65;
    const barW = totalW / (barCount * 1.55);
    const startX = cx - totalW / 2;
    const baseY = cy + radius * 0.68;
    const points: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < barCount; i++) {
      const reveal = Math.max(0.15, Math.min(1, motion * 1.35 - i * 0.08));
      const targetH = radius * (0.28 + i * 0.21) * reveal * (0.94 + voiceEnergy * 0.12);
      const bx = startX + i * barW * 1.55;
      const by = baseY - targetH;
      ctx.fillStyle = i === barCount - 1 ? accentA : i % 2 === 0 ? accentB : 'rgba(255,255,255,0.68)';
      drawRoundedRect(ctx, bx, by, barW, targetH, 6);
      ctx.fill();
      points.push({ x: bx + barW / 2, y: by - 12 });
    }

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    points.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();

    const tip = points[points.length - 1];
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 7 + voiceEnergy * 3, 0, Math.PI * 2);
    ctx.fillStyle = '#FBBF24';
    ctx.fill();
  } else {
    // Cinematic layered audio-reactive orbital rings + focal beacon
    for (let rIdx = 0; rIdx < 3; rIdx++) {
      const r = radius * (0.48 + rIdx * 0.25 + voiceEnergy * 0.06);
      ctx.beginPath();
      ctx.arc(cx, cy, r, motion * 2.2 + rIdx * 0.9, motion * 2.2 + rIdx * 0.9 + Math.PI * 1.45);
      ctx.strokeStyle = rIdx === 0 ? accentA : rIdx === 1 ? accentB : 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 5 - rIdx;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawRichVisualScene(
  ctx: CanvasRenderingContext2D,
  scene: SceneSegment,
  sceneIndex: number,
  width: number,
  height: number,
  progress: number,
  enableKenBurns: boolean,
  voiceEnergy = 0.4
) {
  const palettes = [
    ['#1B2E59', '#3B1D5E', '#F43F5E', '#FBBF24'],
    ['#0F3D5E', '#1E295B', '#38BDF8', '#A78BFA'],
    ['#103C3A', '#1B4B6B', '#10B981', '#FDE047'],
    ['#3D1629', '#1D294D', '#FB7185', '#38BDF8'],
  ];
  const [c1, c2, accentA, accentB] = palettes[sceneIndex % palettes.length];
  const motion = enableKenBurns ? progress : 0.35;

  const grad = ctx.createLinearGradient(0, 0, width * 0.9, height);
  grad.addColorStop(0, c1);
  grad.addColorStop(0.5, c2);
  grad.addColorStop(1, '#0F172A');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Diagonal volumetric light beams
  ctx.save();
  for (let b = 0; b < 3; b++) {
    const bx = width * (0.15 + b * 0.32 + Math.sin(motion * Math.PI + b) * 0.06);
    const beamGrad = ctx.createLinearGradient(bx, 0, bx + width * 0.18, height * 0.85);
    beamGrad.addColorStop(0, `${b % 2 === 0 ? accentA : accentB}30`);
    beamGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(bx - width * 0.08, 0);
    ctx.lineTo(bx + width * 0.08, 0);
    ctx.lineTo(bx + width * 0.32, height);
    ctx.lineTo(bx - width * 0.02, height);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Perspective animated studio horizon grid
  ctx.save();
  const horizonY = height * 0.62;
  ctx.strokeStyle = 'rgba(255,255,255,0.11)';
  ctx.lineWidth = 1.5;
  for (let i = -6; i <= 6; i++) {
    ctx.beginPath();
    ctx.moveTo(width * 0.5 + i * (width * 0.045), horizonY);
    ctx.lineTo(width * 0.5 + i * (width * 0.24), height);
    ctx.stroke();
  }
  for (let h = 0; h < 6; h++) {
    const t = (h / 6 + motion * 0.45) % 1;
    const y = horizonY + t * t * (height - horizonY);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.restore();

  // Topic-aware animated central illustration synced to voice energy
  const cx = width * 0.5;
  const cy = height * 0.34;
  const motifR = Math.min(width, height) * 0.22;
  drawTopicIllustrationMotif(ctx, scene, cx, cy, motifR, motion, accentA, accentB, voiceEnergy);

  // Crisp editorial visual focal card in middle zone
  ctx.save();
  const cardW = Math.min(width * 0.86, 860);
  const titleSize = Math.round(Math.min(width, height) * 0.044);
  ctx.font = `700 ${titleSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const titleLines = wrapTextLines(ctx, scene.title || `Adegan ${sceneIndex + 1}`, cardW * 0.88).slice(0, 2);
  const hintSize = Math.max(14, Math.round(titleSize * 0.5));
  const boxH = titleLines.length * titleSize * 1.25 + (scene.visualHint ? hintSize * 2.2 : 24) + 28;
  const boxX = (width - cardW) / 2;
  const boxY = height * 0.49 - boxH / 2;

  ctx.fillStyle = 'rgba(11, 14, 20, 0.62)';
  drawRoundedRect(ctx, boxX, boxY, cardW, boxH, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, width / 2, boxY + 26 + titleSize * 0.6 + idx * (titleSize * 1.2));
  });

  if (scene.visualHint) {
    ctx.font = `500 ${hintSize}px "DM Sans", sans-serif`;
    ctx.fillStyle = accentB;
    const hintLine = wrapTextLines(ctx, scene.visualHint, cardW * 0.88)[0] || '';
    ctx.fillText(hintLine, width / 2, boxY + boxH - hintSize * 1.1);
  }
  ctx.restore();
}

function drawTopRetentionBar(
  ctx: CanvasRenderingContext2D,
  width: number,
  overallProgress: number
) {
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(0, 0, width, 6);
  const barGrad = ctx.createLinearGradient(0, 0, width, 0);
  barGrad.addColorStop(0, '#E5484D');
  barGrad.addColorStop(1, '#FBBF24');
  ctx.fillStyle = barGrad;
  ctx.fillRect(0, 0, Math.max(4, width * Math.min(1, overallProgress)), 6);
  ctx.restore();
}

function drawSceneCornerTag(
  ctx: CanvasRenderingContext2D,
  sceneIndex: number,
  totalScenes: number,
  sceneTitle: string,
  width: number,
  height: number,
  energyLevel: number,
  watermark?: string
) {
  ctx.save();
  const fontSize = Math.max(12, Math.round(Math.min(width, height) * 0.02));
  ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;
  const tagText = `${String(sceneIndex + 1).padStart(2, '0')}/${String(totalScenes).padStart(
    2,
    '0'
  )} · ${String(sceneTitle || 'ADEGAN').slice(0, 22).toUpperCase()}`;
  const tw = ctx.measureText(tagText).width;
  const padX = Math.round(fontSize * 0.85);
  const eqWidth = 34;
  const boxW = Math.min(width * 0.72, tw + padX * 2 + eqWidth);
  const boxH = Math.round(fontSize * 1.9);
  const x = Math.round(width * 0.042);
  const y = Math.round(height * 0.032);

  ctx.fillStyle = 'rgba(11, 14, 20, 0.74)';
  drawRoundedRect(ctx, x, y, boxW, boxH, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Audio-reactive equalizer bars
  const barBaseX = x + padX * 0.7;
  const barCenterY = y + boxH / 2;
  for (let b = 0; b < 4; b++) {
    const h = Math.max(
      4,
      Math.min(boxH * 0.62, (0.28 + energyLevel * 0.72) * (7 + ((b * 5 + Math.round(energyLevel * 12)) % 10)))
    );
    ctx.fillStyle = b % 2 === 0 ? '#E5484D' : '#FBBF24';
    drawRoundedRect(ctx, barBaseX + b * 6, barCenterY - h / 2, 3.5, h, 2);
    ctx.fill();
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(tagText, barBaseX + 30, y + boxH / 2);

  // Optional clean Channel Brand Watermark on top-right
  if (watermark?.trim()) {
    const wmText = watermark.trim().slice(0, 24);
    ctx.font = `700 ${Math.max(12, Math.round(fontSize * 0.95))}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.fillText(wmText, width - Math.round(width * 0.042), y + boxH / 2);
  }

  ctx.restore();
}

function drawChapterIntroLowerThird(
  ctx: CanvasRenderingContext2D,
  sceneTitle: string,
  sceneIndex: number,
  width: number,
  height: number,
  sceneElapsedSec: number
) {
  if (!sceneTitle.trim() || sceneIndex === 0 || sceneElapsedSec > 2.2) return;
  const inAlpha = sceneElapsedSec < 0.35 ? smootherstep(sceneElapsedSec / 0.35) : 1;
  const outAlpha = sceneElapsedSec > 1.7 ? smootherstep((2.2 - sceneElapsedSec) / 0.5) : 1;
  const alpha = Math.max(0, Math.min(1, inAlpha * outAlpha));
  if (alpha <= 0.02) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  const slideOffset = (1 - inAlpha) * -28;
  const fontSize = Math.max(14, Math.round(Math.min(width, height) * 0.026));
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  const label = `BAGIAN ${String(sceneIndex + 1).padStart(2, '0')} · ${sceneTitle.slice(0, 34)}`;
  const tw = ctx.measureText(label).width;
  const boxX = Math.round(width * 0.045) + slideOffset;
  const boxY = Math.round(height * 0.145);
  const boxW = Math.min(width * 0.85, tw + 36);
  const boxH = Math.round(fontSize * 2.0);

  ctx.fillStyle = 'rgba(11, 14, 20, 0.78)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 8);
  ctx.fill();

  ctx.fillStyle = '#E5484D';
  drawRoundedRect(ctx, boxX, boxY, 5, boxH, 3);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, boxX + 16, boxY + boxH / 2);
  ctx.restore();
}

function drawSourceCitationBadge(
  ctx: CanvasRenderingContext2D,
  reference: KnowledgeReference | undefined,
  width: number,
  height: number,
  sceneElapsedSec: number
) {
  if (!reference) return;
  const inAlpha = sceneElapsedSec < 0.35 ? smootherstep(sceneElapsedSec / 0.35) : 1;
  if (inAlpha <= 0.02) return;

  const domainOrSource = (reference.domain || reference.source || 'Referensi Terverifikasi').replace(/^www\./, '');
  const engineLabel = reference.engine ? `${reference.engine} · ` : '';
  const label = `Sumber Data: ${engineLabel}${domainOrSource}`.slice(0, 46);

  ctx.save();
  ctx.globalAlpha = 0.88 * inAlpha;
  const fontSize = Math.max(11, Math.round(Math.min(width, height) * 0.0185));
  ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;
  const tw = ctx.measureText(label).width;
  const boxW = Math.min(width * 0.62, tw + 24);
  const boxH = Math.round(fontSize * 1.85);
  const boxX = width - boxW - Math.round(width * 0.042);
  const boxY = Math.round(height * 0.088);

  ctx.fillStyle = 'rgba(11, 14, 20, 0.72)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 6);
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#E2E8F0';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, boxX + 12, boxY + boxH / 2);
  ctx.restore();
}

function drawHookBanner(
  ctx: CanvasRenderingContext2D,
  hookHeadline: string,
  width: number,
  height: number,
  elapsedSec: number
) {
  if (!hookHeadline.trim() || elapsedSec > 3.2) return;

  const popScale = elapsedSec < 0.22 ? 0.88 + smootherstep(elapsedSec / 0.22) * 0.12 : 1;
  const alpha =
    elapsedSec < 0.18
      ? smootherstep(elapsedSec / 0.18)
      : elapsedSec > 2.65
      ? smootherstep(Math.max(0, (3.2 - elapsedSec) / 0.55))
      : 1;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(width / 2, Math.round(height * 0.13));
  ctx.scale(popScale, popScale);
  ctx.translate(-width / 2, -Math.round(height * 0.13));

  const fontSize = Math.max(20, Math.round(Math.min(width, height) * 0.04));
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapTextLines(ctx, hookHeadline.toUpperCase(), width * 0.84).slice(0, 2);
  const lh = fontSize * 1.25;
  const padX = Math.round(fontSize * 0.9);
  const padY = Math.round(fontSize * 0.45);

  let widest = 0;
  for (const l of lines) widest = Math.max(widest, ctx.measureText(l).width);

  const boxW = Math.min(width * 0.92, widest + padX * 2);
  const boxH = lines.length * lh + padY * 2;
  const boxX = (width - boxW) / 2;
  const boxY = Math.round(height * 0.095);

  ctx.fillStyle = '#E5484D';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 10);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  lines.forEach((line, idx) => {
    ctx.fillText(line, width / 2, boxY + padY + lh * (idx + 0.5));
  });

  ctx.restore();
}

function drawSubscribeCta(
  ctx: CanvasRenderingContext2D,
  ctaText: string,
  width: number,
  height: number,
  elapsedSec = 0
) {
  if (!ctaText.trim()) return;
  ctx.save();

  const pulse = 1 + Math.sin(elapsedSec * 5.2) * 0.025;
  const fontSize = Math.max(16, Math.round(Math.min(width, height) * 0.029));
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const label = `SUBSCRIBE · ${ctaText}`;
  const textW = ctx.measureText(label).width;
  const boxW = Math.min(width * 0.9, textW + fontSize * 2.2);
  const boxH = fontSize * 2.15;
  const boxX = (width - boxW) / 2;
  const boxY = Math.round(height * 0.115);

  ctx.translate(width / 2, boxY + boxH / 2);
  ctx.scale(pulse, pulse);
  ctx.translate(-width / 2, -(boxY + boxH / 2));

  ctx.fillStyle = 'rgba(11, 14, 20, 0.9)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 10);
  ctx.fill();
  ctx.strokeStyle = Math.sin(elapsedSec * 5.2) > 0 ? '#E5484D' : '#FBBF24';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(label, width / 2, boxY + boxH / 2);
  ctx.restore();
}

function drawAudioReactiveWaveform(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  elapsedSec: number,
  voiceEnergy: number
) {
  ctx.save();
  const barCount = width < height ? 18 : 26;
  const totalW = Math.min(width * 0.44, barCount * 10);
  const gap = 4;
  const barW = Math.max(2.5, (totalW - (barCount - 1) * gap) / barCount);
  const startX = (width - totalW) / 2;
  const baseY = Math.round(height * 0.975);
  const maxBarH = Math.max(14, Math.round(Math.min(width, height) * 0.028));

  for (let i = 0; i < barCount; i++) {
    const centerDist = 1 - Math.abs((i / (barCount - 1)) * 2 - 1);
    const wave = 0.35 + 0.65 * Math.abs(Math.sin(elapsedSec * 9.5 + i * 0.72));
    const bh = Math.max(3, maxBarH * (0.18 + voiceEnergy * 0.82) * wave * (0.45 + centerDist * 0.55));
    const bx = startX + i * (barW + gap);
    ctx.fillStyle = i % 3 === 0 ? 'rgba(251, 191, 36, 0.72)' : 'rgba(229, 72, 77, 0.78)';
    drawRoundedRect(ctx, bx, baseY - bh, barW, bh, 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSubtitles(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  height: number,
  options: RenderOptions,
  sceneProgress: number,
  opacity = 1,
  sceneElapsedSec = 0,
  wordTimings: WordTiming[] = []
) {
  if (!options.showSubtitles || !text.trim() || opacity <= 0.01) return;

  const allWords =
    wordTimings.length > 0
      ? wordTimings.map((t) => t.word)
      : text.trim().split(/\s+/).filter(Boolean);
  if (allWords.length === 0) return;

  let activeWordGlobalIdx = 0;
  let activeWordProgress = 0.5;
  let preSpeechHold = false;
  let gapHoldAfterSpoken = false;

  if (wordTimings.length > 0) {
    const leadTolerance = 0.025;
    if (sceneElapsedSec < wordTimings[0].startSec - leadTolerance) {
      activeWordGlobalIdx = 0;
      activeWordProgress = 0;
      preSpeechHold = true;
    } else {
      let foundIdx = wordTimings.length - 1;
      for (let i = 0; i < wordTimings.length; i++) {
        if (sceneElapsedSec < wordTimings[i].startSec - leadTolerance) {
          // Pause gap between word i-1 and word i: stay on word i-1 as completed instead of jumping early
          foundIdx = Math.max(0, i - 1);
          gapHoldAfterSpoken = true;
          break;
        }
        if (sceneElapsedSec <= wordTimings[i].endSec || i === wordTimings.length - 1) {
          foundIdx = i;
          break;
        }
      }
      activeWordGlobalIdx = foundIdx;
      const activeTiming = wordTimings[foundIdx];
      const wDur = Math.max(0.07, activeTiming.endSec - activeTiming.startSec);
      activeWordProgress = gapHoldAfterSpoken
        ? 1
        : Math.max(0, Math.min(1, (sceneElapsedSec - activeTiming.startSec) / wDur));
    }
  } else {
    const totalChars = allWords.reduce((sum, w) => sum + w.length + 1, 0);
    const targetChar = sceneProgress * totalChars;
    let charCursor = 0;
    for (let i = 0; i < allWords.length; i++) {
      const len = allWords[i].length + 1;
      if (targetChar <= charCursor + len || i === allWords.length - 1) {
        activeWordGlobalIdx = i;
        activeWordProgress = Math.max(0, Math.min(1, (targetChar - charCursor) / Math.max(1, len)));
        break;
      }
      charCursor += len;
    }
  }

  const subStyle: SubtitleStylePreset = options.subtitleStyle || 'karaoke-pill';
  const chunkSize = subStyle === 'hormozi-bold' ? (width < height ? 3 : 5) : width < height ? 4 : 7;
  const activeChunkIdx = Math.floor(activeWordGlobalIdx / chunkSize);
  const chunkStartIdx = activeChunkIdx * chunkSize;
  const chunkWords = allWords.slice(chunkStartIdx, chunkStartIdx + chunkSize);

  const sizeMultiplier =
    options.subtitleFontSize === 'sm' ? 0.032 : options.subtitleFontSize === 'lg' ? 0.048 : 0.04;
  const styleScale = subStyle === 'hormozi-bold' ? 1.18 : subStyle === 'cinema-clean' ? 0.9 : 1.05;
  const fontSize = Math.max(
    22,
    Math.round(Math.min(width, height) * sizeMultiplier * styleScale)
  );

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  ctx.font =
    subStyle === 'cinema-clean'
      ? `600 ${fontSize}px "DM Sans", sans-serif`
      : `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textBaseline = 'middle';

  const maxTextWidth = width * 0.86;
  interface KaraokeWordToken {
    word: string;
    state: 'spoken' | 'active' | 'upcoming';
    progress: number;
  }
  const lines: KaraokeWordToken[][] = [];
  let currentLine: KaraokeWordToken[] = [];
  let currentLineWidth = 0;
  const spaceW = ctx.measureText(' ').width + Math.round(fontSize * 0.08);

  chunkWords.forEach((rawWord, localIdx) => {
    const word = subStyle === 'hormozi-bold' ? rawWord.toUpperCase() : rawWord;
    const globalIdx = chunkStartIdx + localIdx;
    const state: KaraokeWordToken['state'] =
      globalIdx < activeWordGlobalIdx
        ? 'spoken'
        : globalIdx === activeWordGlobalIdx
        ? preSpeechHold
          ? 'upcoming'
          : gapHoldAfterSpoken
          ? 'spoken'
          : 'active'
        : 'upcoming';
    const token: KaraokeWordToken = {
      word,
      state,
      progress: state === 'active' ? activeWordProgress : state === 'spoken' ? 1 : 0,
    };
    const wWidth = ctx.measureText(word).width;
    if (currentLine.length > 0 && currentLineWidth + spaceW + wWidth > maxTextWidth) {
      lines.push(currentLine);
      currentLine = [token];
      currentLineWidth = wWidth;
    } else {
      currentLine.push(token);
      currentLineWidth += (currentLine.length > 1 ? spaceW : 0) + wWidth;
    }
  });
  if (currentLine.length > 0) lines.push(currentLine);

  const displayLines = lines.slice(0, 2);
  const lineHeight = fontSize * 1.4;
  const paddingX = Math.round(fontSize * 0.85);
  const paddingY = Math.round(fontSize * 0.45);

  let widest = 0;
  displayLines.forEach((line) => {
    let lw = 0;
    line.forEach((tok, idx) => {
      lw += ctx.measureText(tok.word).width + (idx > 0 ? spaceW : 0);
    });
    widest = Math.max(widest, lw);
  });

  const boxW = Math.min(width * 0.94, widest + paddingX * 2);
  const boxH = displayLines.length * lineHeight + paddingY * 2;
  const boxX = (width - boxW) / 2;
  const boxY =
    options.subtitlePosition === 'center'
      ? Math.round(height * 0.68 - boxH / 2)
      : height - boxH - Math.round(height * 0.06);

  if (subStyle !== 'hormozi-bold') {
    ctx.fillStyle = subStyle === 'cinema-clean' ? 'rgba(11, 14, 20, 0.72)' : 'rgba(11, 14, 20, 0.86)';
    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, subStyle === 'cinema-clean' ? 10 : 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  displayLines.forEach((line, lIdx) => {
    let lineW = 0;
    const widths = line.map((tok) => {
      const w = ctx.measureText(tok.word).width;
      lineW += w;
      return w;
    });
    lineW += Math.max(0, line.length - 1) * spaceW;

    let cursorX = width / 2 - lineW / 2;
    const ty = boxY + paddingY + lineHeight * (lIdx + 0.5);

    line.forEach((item, iIdx) => {
      const wW = widths[iIdx];
      ctx.textAlign = 'left';

      if (subStyle === 'hormozi-bold') {
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(5, Math.round(fontSize * 0.18));
        ctx.strokeStyle = '#0B0E14';
        if (item.state === 'active') {
          const pop = 1 + Math.sin(Math.min(1, item.progress) * Math.PI) * 0.08;
          ctx.save();
          ctx.translate(cursorX + wW / 2, ty);
          ctx.scale(pop, pop);
          ctx.strokeText(item.word, -wW / 2, 0);
          ctx.fillStyle = '#FBBF24';
          ctx.fillText(item.word, -wW / 2, 0);
          ctx.restore();
        } else {
          ctx.strokeText(item.word, cursorX, ty);
          ctx.fillStyle = item.state === 'spoken' ? '#FFFFFF' : '#CBD5E1';
          ctx.fillText(item.word, cursorX, ty);
        }
      } else if (subStyle === 'cinema-clean') {
        ctx.fillStyle = item.state === 'active' ? '#FBBF24' : item.state === 'spoken' ? '#FFFFFF' : '#CBD5E1';
        ctx.fillText(item.word, cursorX, ty);
      } else {
        if (item.state === 'active') {
          const pillX = cursorX - 7;
          const pillY = ty - fontSize * 0.64;
          const pillW = wW + 14;
          const pillH = fontSize * 1.28;

          ctx.fillStyle = 'rgba(229, 72, 77, 0.34)';
          drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 8);
          ctx.fill();

          const sweepW = Math.max(8, pillW * (0.18 + 0.82 * item.progress));
          ctx.save();
          drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 8);
          ctx.clip();
          const kGrad = ctx.createLinearGradient(pillX, 0, pillX + pillW, 0);
          kGrad.addColorStop(0, '#E5484D');
          kGrad.addColorStop(1, '#F59E0B');
          ctx.fillStyle = kGrad;
          ctx.fillRect(pillX, pillY, sweepW, pillH);
          ctx.restore();

          ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
          ctx.lineWidth = 1.5;
          drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 8);
          ctx.stroke();
          ctx.fillStyle = '#FFFFFF';
        } else if (item.state === 'spoken') {
          ctx.fillStyle = '#FBBF24';
        } else {
          ctx.fillStyle = '#E2E8F0';
        }
        ctx.fillText(item.word, cursorX, ty);
      }

      cursorX += wW + (iIdx < line.length - 1 ? spaceW : 0);
    });
  });

  ctx.restore();
}

function scheduleBackgroundMusicBed(params: {
  audioCtx: AudioContext;
  audioDest: AudioNode;
  mood: MusicMood;
  customBgmBuffer?: AudioBuffer | null;
  totalDurationSec: number;
  hasVoiceAudio: boolean;
  sceneStartsSec: number[];
  voiceTimelineBins: number[];
  binsPerSec: number;
  audioStartOrigin: number;
  autoDucking: boolean;
  duckingDepth: number;
  bgmVolume: number;
  transitionSfx: boolean;
}): AudioNode[] {
  const {
    audioCtx,
    audioDest,
    mood,
    customBgmBuffer,
    totalDurationSec,
    hasVoiceAudio,
    sceneStartsSec,
    voiceTimelineBins,
    binsPerSec,
    audioStartOrigin,
    autoDucking,
    duckingDepth,
    bgmVolume,
    transitionSfx,
  } = params;

  const createdNodes: AudioNode[] = [];
  const shouldPlayBed = Boolean(customBgmBuffer) || !(mood === 'none' && hasVoiceAudio);

  if (shouldPlayBed) {
    const effectiveMood: Exclude<MusicMood, 'none'> = mood === 'none' ? 'ambient' : mood;
    const masterGain = audioCtx.createGain();
    const volMult = Math.max(0.1, Math.min(1.4, bgmVolume));
    const baseLevel = (customBgmBuffer ? (hasVoiceAudio ? 0.22 : 0.42) : hasVoiceAudio ? 0.14 : 0.25) * volMult;
    const duckedLevel = baseLevel * Math.max(0.12, 1 - Math.max(0.2, Math.min(0.9, duckingDepth)) * 0.85);

    masterGain.gain.setValueAtTime(0.001, audioStartOrigin);
    masterGain.gain.linearRampToValueAtTime(baseLevel, audioStartOrigin + 0.3);

    // Envelope-driven Auto-Ducking BGM: smoothly attenuates whenever narrator speaks & swells during gaps
    if (hasVoiceAudio && autoDucking && voiceTimelineBins.length > 2) {
      const stepSec = 0.12;
      for (let t = 0.35; t < totalDurationSec - 0.35; t += stepSec) {
        const binStart = Math.max(0, Math.floor(t * binsPerSec));
        const binEnd = Math.min(voiceTimelineBins.length, Math.ceil((t + stepSec) * binsPerSec));
        let peak = 0;
        for (let b = binStart; b < binEnd; b++) {
          if (voiceTimelineBins[b] > peak) peak = voiceTimelineBins[b];
        }
        const targetGain = peak > 0.045 ? duckedLevel : baseLevel;
        masterGain.gain.linearRampToValueAtTime(targetGain, audioStartOrigin + t);
      }
    } else {
      masterGain.gain.setValueAtTime(
        baseLevel,
        Math.max(audioStartOrigin + 0.3, audioStartOrigin + totalDurationSec - 0.4)
      );
    }

    masterGain.gain.linearRampToValueAtTime(0.001, audioStartOrigin + totalDurationSec);

    if (customBgmBuffer) {
      const bgmSource = audioCtx.createBufferSource();
      bgmSource.buffer = customBgmBuffer;
      bgmSource.loop = true;
      bgmSource.connect(masterGain);
      masterGain.connect(audioDest);
      bgmSource.start(audioStartOrigin, 0);
      bgmSource.stop(audioStartOrigin + totalDurationSec + 0.1);
      createdNodes.push(bgmSource, masterGain);
    } else {
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = effectiveMood === 'upbeat' ? 2200 : effectiveMood === 'lofi' ? 1650 : 1450;

      masterGain.connect(filter);
      filter.connect(audioDest);
      createdNodes.push(masterGain, filter);

      const progressions: Record<Exclude<MusicMood, 'none'>, number[][]> = {
        ambient: [
          [130.81, 196.0, 233.08, 311.13],
          [103.83, 155.56, 207.65, 261.63],
          [87.31, 130.81, 174.61, 207.65],
          [98.0, 146.83, 196.0, 233.08],
        ],
        lofi: [
          [146.83, 220.0, 261.63, 329.63],
          [196.0, 246.94, 293.66, 349.23],
          [130.81, 196.0, 246.94, 329.63],
          [110.0, 164.81, 196.0, 246.94],
        ],
        upbeat: [
          [130.81, 261.63, 329.63, 392.0],
          [110.0, 220.0, 261.63, 329.63],
          [87.31, 174.61, 220.0, 261.63],
          [98.0, 196.0, 246.94, 293.66],
        ],
      };

      const chords = progressions[effectiveMood];
      const stepSec = effectiveMood === 'upbeat' ? 1.8 : 3.4;

      for (let t = 0, chordIdx = 0; t < totalDurationSec; t += stepSec, chordIdx++) {
        const chord = chords[chordIdx % chords.length];
        const dur = Math.min(stepSec, totalDurationSec - t);

        chord.forEach((freq) => {
          const osc = audioCtx.createOscillator();
          const noteGain = audioCtx.createGain();
          osc.type = effectiveMood === 'upbeat' ? 'triangle' : 'sine';
          osc.frequency.value = freq;

          noteGain.gain.setValueAtTime(0.001, audioStartOrigin + t);
          noteGain.gain.linearRampToValueAtTime(0.22, audioStartOrigin + t + 0.14);
          noteGain.gain.exponentialRampToValueAtTime(0.001, audioStartOrigin + t + dur);

          osc.connect(noteGain);
          noteGain.connect(masterGain);
          osc.start(audioStartOrigin + t);
          osc.stop(audioStartOrigin + t + dur + 0.05);
          createdNodes.push(osc, noteGain);
        });
      }
    }
  }

  // Soft cinematic filtered air-whoosh SFX at scene transitions
  if (transitionSfx && sceneStartsSec.length > 1) {
    const whooshDur = 0.28;
    const noiseLen = Math.floor(audioCtx.sampleRate * whooshDur);
    const noiseBuf = audioCtx.createBuffer(1, noiseLen, audioCtx.sampleRate);
    const nData = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) {
      const env = Math.sin((i / noiseLen) * Math.PI);
      nData[i] = (Math.random() * 2 - 1) * env;
    }

    sceneStartsSec.forEach((startSec, idx) => {
      if (idx === 0) return;
      const src = audioCtx.createBufferSource();
      src.buffer = noiseBuf;
      const bp = audioCtx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.6;
      const t0 = Math.max(audioStartOrigin, audioStartOrigin + startSec - 0.12);
      bp.frequency.setValueAtTime(280, t0);
      bp.frequency.exponentialRampToValueAtTime(1400, t0 + whooshDur);

      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(hasVoiceAudio ? 0.055 : 0.12, t0 + whooshDur * 0.45);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + whooshDur);

      src.connect(bp);
      bp.connect(g);
      g.connect(audioDest);
      src.start(t0);
      src.stop(t0 + whooshDur + 0.02);
      createdNodes.push(src, bp, g);
    });
  }

  return createdNodes;
}

export function generateOfflineCanvasCard(
  scene: SceneSegment,
  sceneIndex: number,
  aspectRatio: AspectRatio
): string {
  const width = aspectRatio === '16:9' ? 1280 : 720;
  const height = aspectRatio === '16:9' ? 720 : 1280;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  drawRichVisualScene(ctx, scene, sceneIndex, width, height, 0.35, true, 0.5);
  return canvas.toDataURL('image/jpeg', 0.9);
}

export async function generateHighCtrThumbnail(params: {
  aspectRatio: AspectRatio;
  thumbnailText: string;
  title: string;
  backgroundImageUrl?: string;
}): Promise<string> {
  const width = params.aspectRatio === '16:9' ? 1280 : 720;
  const height = params.aspectRatio === '16:9' ? 720 : 1280;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  if (params.backgroundImageUrl) {
    try {
      const img = await loadImage(params.backgroundImageUrl);
      drawCoverDrawable(ctx, img, img.naturalWidth, img.naturalHeight, width, height, 0.25, 0, false);
    } catch {
      const g = ctx.createLinearGradient(0, 0, width, height);
      g.addColorStop(0, '#132145');
      g.addColorStop(1, '#2D173A');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
    }
  } else {
    const g = ctx.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, '#132145');
    g.addColorStop(1, '#2D173A');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }

  const scrim = ctx.createLinearGradient(0, height * 0.2, 0, height);
  scrim.addColorStop(0, 'rgba(11, 14, 20, 0.2)');
  scrim.addColorStop(0.65, 'rgba(11, 14, 20, 0.78)');
  scrim.addColorStop(1, 'rgba(11, 14, 20, 0.94)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(229, 72, 77, 0.75)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, width - 8, height - 8);

  const headline = (params.thumbnailText || params.title || 'WAJIB TONTON').toUpperCase();
  const mainSize = Math.round(Math.min(width, height) * 0.105);
  ctx.font = `800 ${mainSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const marginX = Math.round(width * 0.065);
  const lines = wrapTextLines(ctx, headline, width * 0.86).slice(0, 3);
  const lh = mainSize * 1.12;
  const blockStartY = height - Math.round(height * 0.14) - (lines.length - 1) * lh;

  ctx.fillStyle = '#E5484D';
  ctx.fillRect(marginX, blockStartY - mainSize - 18, Math.round(width * 0.16), 8);

  lines.forEach((line, idx) => {
    const y = blockStartY + idx * lh;
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillText(line, marginX + 4, y + 4);
    ctx.fillStyle = idx === lines.length - 1 ? '#FBBF24' : '#FFFFFF';
    ctx.fillText(line, marginX, y);
  });

  return canvas.toDataURL('image/jpeg', 0.92);
}

export async function renderVideoInBrowser(params: {
  scenes: SceneSegment[];
  aspectRatio: AspectRatio;
  options: RenderOptions;
  canvasEl: HTMLCanvasElement;
  audioContext?: AudioContext;
  signal?: AbortSignal;
  onProgress?: (info: {
    percent: number;
    currentSceneIndex: number;
    totalScenes: number;
    elapsedSec: number;
    totalSec: number;
  }) => void;
}): Promise<RenderResult> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error(
      'Browser Anda tidak mendukung MediaRecorder API untuk render video. Gunakan Chrome, Edge, atau Firefox versi terbaru.'
    );
  }
  if (params.scenes.length === 0) {
    throw new Error('Tidak ada segmen adegan untuk dirender.');
  }

  const baseLong = params.options.resolution === '1080p' ? 1920 : 1280;
  const baseShort = params.options.resolution === '1080p' ? 1080 : 720;
  const width = params.aspectRatio === '16:9' ? baseLong : baseShort;
  const height = params.aspectRatio === '16:9' ? baseShort : baseLong;

  const canvas = params.canvasEl;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Konteks 2D Canvas gagal diinisialisasi.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const prevBuffer = document.createElement('canvas');
  prevBuffer.width = width;
  prevBuffer.height = height;
  const prevCtx = prevBuffer.getContext('2d');

  const currBuffer = document.createElement('canvas');
  currBuffer.width = width;
  currBuffer.height = height;
  const currCtx = currBuffer.getContext('2d');

  // Dedicated mask buffer for feathered wipes without sharp pixel seams
  const wipeBuffer = document.createElement('canvas');
  wipeBuffer.width = width;
  wipeBuffer.height = height;
  const wipeCtx = wipeBuffer.getContext('2d');

  [prevCtx, currCtx, wipeCtx].forEach((c) => {
    if (c) {
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
    }
  });

  const audioCtx =
    params.audioContext && params.audioContext.state !== 'closed'
      ? params.audioContext
      : new AudioContext();
  const audioDest = audioCtx.createMediaStreamDestination();

  interface PreparedScene {
    scene: SceneSegment;
    index: number;
    image: HTMLImageElement | null;
    video: HTMLVideoElement | null;
    audioBuffer: AudioBuffer | null;
    envelope: number[];
    wordTimings: WordTiming[];
    durationSec: number;
    startSec: number;
    endSec: number;
  }

  const prepared: PreparedScene[] = [];
  let timelineCursor = 0;
  let hasVoiceAudio = false;
  const envelopeBinsPerSec = 25;

  for (let i = 0; i < params.scenes.length; i++) {
    const s = params.scenes[i];

    let vid: HTMLVideoElement | null = null;
    if (s.videoDataUrl) {
      try {
        vid = await loadSceneVideo(s.videoDataUrl);
      } catch {
        vid = null;
      }
    }

    let img: HTMLImageElement | null = null;
    if (!vid && s.imageDataUrl && s.imageSource !== 'canvas-card') {
      try {
        img = await loadImage(s.imageDataUrl);
      } catch {
        img = null;
      }
    }

    let audioBuffer: AudioBuffer | null = null;
    if (s.audioDataUrl && s.audioDataUrl !== 'clip-baked-audio') {
      try {
        const resp = await fetch(s.audioDataUrl);
        const arr = await resp.arrayBuffer();
        const decoded = await audioCtx.decodeAudioData(arr);
        if (decoded && decoded.numberOfChannels > 0 && decoded.length > 0) {
          audioBuffer = trimAudioBufferSilence(audioCtx, decoded, 0.006, 0.025);
          hasVoiceAudio = true;
        }
      } catch {
        audioBuffer = null;
      }
    }

    const wordCount = (s.narration || '').trim().split(/\s+/).filter(Boolean).length;
    const wordBasedSec = Math.max(2.0, Math.round((wordCount / 2.65 + 0.4) * 10) / 10);
    const durationSec = audioBuffer
      ? Math.max(1.2, audioBuffer.duration)
      : Math.max(2.0, Math.min(s.audioDurationSec || s.durationSec || wordBasedSec, wordBasedSec + 1.0));

    const envelope = computeAudioEnvelope(audioBuffer, envelopeBinsPerSec);
    const wordTimings = computeWordTimingsFromAudio(s.narration, durationSec, audioBuffer);

    prepared.push({
      scene: s,
      index: i,
      image: img,
      video: vid,
      audioBuffer,
      envelope,
      wordTimings,
      durationSec,
      startSec: timelineCursor,
      endSec: timelineCursor + durationSec,
    });
    timelineCursor += durationSec;
  }

  const totalDurationSec = timelineCursor;
  let customBgmBuffer: AudioBuffer | null = null;
  if (params.options.customBgmDataUrl) {
    try {
      const bgmResp = await fetch(params.options.customBgmDataUrl);
      const bgmArr = await bgmResp.arrayBuffer();
      const decodedBgm = await audioCtx.decodeAudioData(bgmArr);
      if (decodedBgm && decodedBgm.numberOfChannels > 0 && decodedBgm.length > 0) {
        customBgmBuffer = decodedBgm;
      }
    } catch {
      customBgmBuffer = null;
    }
  }
  const fps = params.options.fps || 30;
  const canvasStream = canvas.captureStream(fps);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...audioDest.stream.getAudioTracks(),
  ]);

  const mimeType = pickSupportedMimeType();
  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: params.options.resolution === '1080p' ? 5_500_000 : 3_400_000,
    audioBitsPerSecond: 160_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  // Keepalive silent carrier guarantees Chrome's MediaStreamAudioDestination stays hot from frame 0
  const keepAliveOsc = audioCtx.createOscillator();
  const keepAliveGain = audioCtx.createGain();
  keepAliveOsc.frequency.value = 180;
  keepAliveGain.gain.value = 0.00001;
  keepAliveOsc.connect(keepAliveGain);
  keepAliveGain.connect(audioDest);
  keepAliveOsc.start();

  const shouldNormalize = params.options.normalizeLoudness !== false;
  let mixDestination: AudioNode = audioDest;
  const masterBusNodes: AudioNode[] = [];
  if (shouldNormalize) {
    const masterGainBus = audioCtx.createGain();
    masterGainBus.gain.value = 1.08;
    const brickwallLimiter = audioCtx.createDynamicsCompressor();
    brickwallLimiter.threshold.value = -2.2;
    brickwallLimiter.knee.value = 1.5;
    brickwallLimiter.ratio.value = 14;
    brickwallLimiter.attack.value = 0.002;
    brickwallLimiter.release.value = 0.09;
    masterGainBus.connect(brickwallLimiter);
    brickwallLimiter.connect(audioDest);
    mixDestination = masterGainBus;
    masterBusNodes.push(masterGainBus, brickwallLimiter);
  }

  const scheduledSources: AudioBufferSourceNode[] = [];
  const audioFx = params.options.audioFx;
  const masteringChain = createVoiceMasteringChain(audioCtx, mixDestination, {
    voiceEqPreset: audioFx?.voiceEqPreset || 'broadcast',
    reverbPreset: audioFx?.reverbPreset || 'none',
    reverbMix: audioFx?.reverbMix,
    outputGain: shouldNormalize ? 1.32 : 1.24,
    voiceCloneEq: audioFx?.voiceCloneEq,
  });

  const totalEnvBins = Math.max(10, Math.ceil(totalDurationSec * envelopeBinsPerSec));
  const voiceTimelineBins = new Array<number>(totalEnvBins).fill(0);

  for (const item of prepared) {
    if (item.audioBuffer) {
      const startBin = Math.floor(item.startSec * envelopeBinsPerSec);
      for (let b = 0; b < item.envelope.length; b++) {
        const targetBin = startBin + b;
        if (targetBin < totalEnvBins) {
          voiceTimelineBins[targetBin] = Math.max(voiceTimelineBins[targetBin], item.envelope[b]);
        }
      }
    }
  }

  let activePlayingVideoIdx = -1;
  let outgoingVideoIdx = -1;
  let smoothedEnergy = 0.25;
  const colorGrade: ColorGradePreset = params.options.colorGrade || 'natural';

  const drawSingleScene = (
    targetCtx: CanvasRenderingContext2D,
    item: PreparedScene,
    progress: number,
    voiceEnergy: number
  ) => {
    targetCtx.fillStyle = '#0B0E14';
    targetCtx.fillRect(0, 0, width, height);

    if (item.video && item.video.readyState >= 2) {
      drawCoverDrawable(
        targetCtx,
        item.video,
        item.video.videoWidth || width,
        item.video.videoHeight || height,
        width,
        height,
        progress,
        item.index,
        params.options.enableKenBurns,
        item.scene,
        voiceEnergy
      );
      drawAtmosphericColorAndDepth(
        targetCtx,
        width,
        height,
        progress,
        item.index,
        colorGrade,
        voiceEnergy
      );
      const bottomScrim = targetCtx.createLinearGradient(0, height * 0.64, 0, height);
      bottomScrim.addColorStop(0, 'rgba(11, 14, 20, 0)');
      bottomScrim.addColorStop(1, 'rgba(11, 14, 20, 0.62)');
      targetCtx.fillStyle = bottomScrim;
      targetCtx.fillRect(0, height * 0.64, width, height * 0.36);
    } else if (item.image) {
      drawCoverDrawable(
        targetCtx,
        item.image,
        item.image.naturalWidth,
        item.image.naturalHeight,
        width,
        height,
        progress,
        item.index,
        params.options.enableKenBurns,
        item.scene,
        voiceEnergy
      );
      drawAtmosphericColorAndDepth(
        targetCtx,
        width,
        height,
        progress,
        item.index,
        colorGrade,
        voiceEnergy
      );
      const bottomScrim = targetCtx.createLinearGradient(0, height * 0.63, 0, height);
      bottomScrim.addColorStop(0, 'rgba(11, 14, 20, 0)');
      bottomScrim.addColorStop(1, 'rgba(11, 14, 20, 0.66)');
      targetCtx.fillStyle = bottomScrim;
      targetCtx.fillRect(0, height * 0.63, width, height * 0.37);
    } else {
      drawRichVisualScene(
        targetCtx,
        item.scene,
        item.index,
        width,
        height,
        progress,
        params.options.enableKenBurns,
        voiceEnergy
      );
      drawAtmosphericColorAndDepth(
        targetCtx,
        width,
        height,
        progress,
        item.index,
        colorGrade,
        voiceEnergy
      );
    }
  };

  return await new Promise<RenderResult>((resolve, reject) => {
    let rafId = 0;
    let finished = false;

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      try {
        keepAliveOsc.stop();
        keepAliveOsc.disconnect();
        keepAliveGain.disconnect();
      } catch {
        // Ignore
      }
      scheduledSources.forEach((src) => {
        try {
          src.stop();
        } catch {
          // Ignore
        }
      });
      masteringChain.disconnect();
      masterBusNodes.forEach((n) => {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      });
      prepared.forEach((p) => {
        if (p.video) {
          try {
            p.video.pause();
            p.video.src = '';
          } catch {
            // Ignore
          }
        }
      });
      try {
        audioCtx.close();
      } catch {
        // Ignore
      }
      combinedStream.getTracks().forEach((t) => t.stop());
    };

    const handleAbort = () => {
      if (finished) return;
      finished = true;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // Ignore
      }
      cleanup();
      reject(new Error('Proses render dibatalkan oleh pengguna.'));
    };

    if (params.signal) {
      if (params.signal.aborted) {
        handleAbort();
        return;
      }
      params.signal.addEventListener('abort', handleAbort, { once: true });
    }

    recorder.onerror = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error('MediaRecorder mengalami kesalahan saat merekam video.'));
    };

    const activeReferences = (params.options.references || []).filter((r) => Boolean(r?.title || r?.domain || r?.url));
    const subtitleCueCount = prepared.reduce((sum, item) => sum + item.wordTimings.length, 0);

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
        durationSec: totalDurationSec,
        sizeBytes: blob.size,
        createdAt: new Date().toISOString(),
        hasBakedVoice: hasVoiceAudio,
        resolutionLabel: `${width}×${height}`,
        fps,
        subtitleCueCount,
        verifiedSourceCount: activeReferences.length,
        normalizedLoudness: shouldNormalize ? '-14 LUFS Broadcast' : 'Raw Mix',
      });
    };

    // Start MediaRecorder FIRST so Opus muxer is live before scheduling voice & BGM at audioStartOrigin
    recorder.start(250);
    const audioStartOrigin = audioCtx.currentTime + 0.18;

    for (const item of prepared) {
      if (item.audioBuffer) {
        const source = audioCtx.createBufferSource();
        source.buffer = item.audioBuffer;
        source.connect(masteringChain.input);
        source.start(audioStartOrigin + item.startSec);
        scheduledSources.push(source);
      }
    }

    scheduleBackgroundMusicBed({
      audioCtx,
      audioDest: mixDestination,
      mood: params.options.musicMood || 'ambient',
      customBgmBuffer,
      totalDurationSec,
      hasVoiceAudio,
      sceneStartsSec: prepared.map((p) => p.startSec),
      voiceTimelineBins,
      binsPerSec: envelopeBinsPerSec,
      audioStartOrigin,
      autoDucking: audioFx?.autoDucking ?? true,
      duckingDepth: audioFx?.duckingDepth ?? 0.65,
      bgmVolume: audioFx?.bgmVolume ?? 1.0,
      transitionSfx: audioFx?.transitionSfx ?? true,
    });

    const tick = () => {
      if (finished) return;
      // Exact lock to Web Audio hardware sample clock!
      const elapsedSec = Math.max(0, audioCtx.currentTime - audioStartOrigin);

      if (elapsedSec >= totalDurationSec) {
        params.onProgress?.({
          percent: 100,
          currentSceneIndex: prepared.length - 1,
          totalScenes: prepared.length,
          elapsedSec: totalDurationSec,
          totalSec: totalDurationSec,
        });
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        return;
      }

      const activeIdx = Math.max(
        0,
        prepared.findIndex((p) => elapsedSec >= p.startSec && elapsedSec < p.endSec)
      );
      const current = prepared[activeIdx] || prepared[prepared.length - 1];
      const sceneElapsed = Math.max(0, elapsedSec - current.startSec);
      const sceneProgress = Math.min(1, sceneElapsed / Math.max(0.1, current.durationSec));

      const env = current.envelope;
      const rawEnergy =
        env.length > 0
          ? env[Math.min(env.length - 1, Math.floor(sceneProgress * env.length))]
          : 0.3 + Math.abs(Math.sin(elapsedSec * 7.5)) * 0.35;
      smoothedEnergy = smoothedEnergy * 0.78 + rawEnergy * 0.22;

      const baseStyle: SceneTransitionStyle = !params.options.enableCrossfade
        ? 'none'
        : params.options.transitionStyle || 'fade';
      const configuredStyle: SceneTransitionStyle = current.scene.transitionIn || baseStyle;
      const prevScene = activeIdx > 0 ? prepared[activeIdx - 1] : null;
      const transitionSec = prevScene
        ? Math.min(
            Math.max(0.28, params.options.transitionDurationSec ?? 0.65),
            Math.max(0.25, Math.min(current.durationSec, prevScene.durationSec) * 0.45)
          )
        : 0;
      const isTransitioning =
        Boolean(prevScene) && configuredStyle !== 'none' && sceneElapsed < transitionSec;

      if (activeIdx !== activePlayingVideoIdx) {
        if (
          outgoingVideoIdx >= 0 &&
          outgoingVideoIdx !== activeIdx &&
          prepared[outgoingVideoIdx]?.video
        ) {
          prepared[outgoingVideoIdx].video?.pause();
        }
        outgoingVideoIdx = activePlayingVideoIdx;
        if (!isTransitioning && outgoingVideoIdx >= 0 && prepared[outgoingVideoIdx]?.video) {
          prepared[outgoingVideoIdx].video?.pause();
          outgoingVideoIdx = -1;
        }
        if (current.video) {
          current.video.currentTime = 0;
          void current.video.play().catch(() => undefined);
        }
        activePlayingVideoIdx = activeIdx;
      } else if (!isTransitioning && outgoingVideoIdx >= 0) {
        if (prepared[outgoingVideoIdx]?.video) {
          prepared[outgoingVideoIdx].video?.pause();
        }
        outgoingVideoIdx = -1;
      }

      ctx.fillStyle = '#0B0E14';
      ctx.fillRect(0, 0, width, height);

      let subtitleOpacity = 1;

      if (isTransitioning && prevScene && prevCtx && currCtx) {
        const rawT = Math.min(1, Math.max(0, sceneElapsed / Math.max(0.01, transitionSec)));
        const ease = smootherstep(rawT);
        subtitleOpacity = smootherstep(Math.min(1, rawT * 1.4));

        const prevContinueProgress = 1 + sceneElapsed / Math.max(2.2, prevScene.durationSec);
        drawSingleScene(prevCtx, prevScene, prevContinueProgress, smoothedEnergy * 0.5);
        drawSingleScene(currCtx, current, sceneProgress, smoothedEnergy);

        const autoPool: Exclude<SceneTransitionStyle, 'auto' | 'none'>[] = [
          'fade',
          'slide-left',
          'zoom-blur',
          'slide-up',
          'wipe',
        ];
        const activeTransition =
          configuredStyle === 'auto'
            ? autoPool[(activeIdx - 1) % autoPool.length]
            : configuredStyle;

        if (activeTransition === 'slide-left') {
          const outX = -width * 0.22 * ease;
          const outScale = 1 - 0.025 * ease;
          ctx.drawImage(
            prevBuffer,
            outX + (width * (1 - outScale)) / 2,
            (height * (1 - outScale)) / 2,
            width * outScale,
            height * outScale
          );
          ctx.fillStyle = `rgba(11, 14, 20, ${(0.32 * ease).toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);

          const inX = width * (1 - ease);
          const feather = Math.round(Math.min(72, width * 0.06));
          const edgeShadow = ctx.createLinearGradient(inX - feather, 0, inX, 0);
          edgeShadow.addColorStop(0, 'rgba(0, 0, 0, 0)');
          edgeShadow.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
          ctx.fillStyle = edgeShadow;
          ctx.fillRect(inX - feather, 0, feather, height);

          ctx.save();
          ctx.globalAlpha = 0.28 + 0.72 * ease;
          ctx.drawImage(currBuffer, inX, 0);
          ctx.restore();
        } else if (activeTransition === 'slide-up') {
          const outScale = 1 - 0.03 * ease;
          const outW = width * outScale;
          const outH = height * outScale;
          ctx.drawImage(
            prevBuffer,
            (width - outW) / 2,
            (height - outH) / 2 - height * 0.05 * ease,
            outW,
            outH
          );
          ctx.fillStyle = `rgba(11, 14, 20, ${(0.34 * ease).toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);

          const inY = height * (1 - ease);
          const feather = Math.round(Math.min(72, height * 0.06));
          const edgeShadow = ctx.createLinearGradient(0, inY - feather, 0, inY);
          edgeShadow.addColorStop(0, 'rgba(0, 0, 0, 0)');
          edgeShadow.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
          ctx.fillStyle = edgeShadow;
          ctx.fillRect(0, inY - feather, width, feather);

          ctx.save();
          ctx.globalAlpha = 0.28 + 0.72 * ease;
          ctx.drawImage(currBuffer, 0, inY);
          ctx.restore();
        } else if (activeTransition === 'wipe' && wipeCtx) {
          ctx.drawImage(prevBuffer, 0, 0);

          const featherW = Math.round(Math.min(110, width * 0.1));
          const wipeX = (width + featherW) * ease;
          wipeCtx.globalCompositeOperation = 'source-over';
          wipeCtx.clearRect(0, 0, width, height);
          wipeCtx.drawImage(currBuffer, 0, 0);
          wipeCtx.globalCompositeOperation = 'destination-in';
          const maskGrad = wipeCtx.createLinearGradient(wipeX - featherW, 0, wipeX, 0);
          maskGrad.addColorStop(0, 'rgba(255,255,255,1)');
          maskGrad.addColorStop(1, 'rgba(255,255,255,0)');
          wipeCtx.fillStyle = maskGrad;
          wipeCtx.fillRect(0, 0, width, height);
          wipeCtx.globalCompositeOperation = 'source-over';

          ctx.drawImage(wipeBuffer, 0, 0);
        } else if (activeTransition === 'zoom-blur') {
          const outScale = 1 + 0.05 * ease;
          const outW = width * outScale;
          const outH = height * outScale;
          ctx.drawImage(prevBuffer, (width - outW) / 2, (height - outH) / 2, outW, outH);
          ctx.fillStyle = `rgba(11, 14, 20, ${(0.22 * ease).toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);

          ctx.save();
          const inScale = 1.055 - 0.055 * ease;
          const inW = width * inScale;
          const inH = height * inScale;
          ctx.globalAlpha = ease;
          ctx.drawImage(currBuffer, (width - inW) / 2, (height - inH) / 2, inW, inH);
          ctx.restore();
        } else {
          // Cinema optical cross-dissolve: zero dip-to-black + gentle micro zoom settle
          const outScale = 1 + 0.015 * ease;
          ctx.drawImage(
            prevBuffer,
            (width * (1 - outScale)) / 2,
            (height * (1 - outScale)) / 2,
            width * outScale,
            height * outScale
          );

          ctx.save();
          ctx.globalAlpha = ease;
          if (params.options.enableKenBurns) {
            const inScale = 1.02 - 0.02 * ease;
            const inW = width * inScale;
            const inH = height * inScale;
            ctx.drawImage(currBuffer, (width - inW) / 2, (height - inH) / 2, inW, inH);
          } else {
            ctx.drawImage(currBuffer, 0, 0);
          }
          ctx.restore();
        }

        // Anamorphic light-sweep flare across transition
        ctx.save();
        const sweepX = width * (-0.15 + ease * 1.3);
        const flare = ctx.createLinearGradient(sweepX - width * 0.14, 0, sweepX + width * 0.14, height * 0.35);
        flare.addColorStop(0, 'rgba(229, 72, 77, 0)');
        flare.addColorStop(0.5, `rgba(251, 191, 36, ${(0.26 * Math.sin(rawT * Math.PI)).toFixed(3)})`);
        flare.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = flare;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      } else {
        drawSingleScene(ctx, current, sceneProgress, smoothedEnergy);
      }

      drawTopRetentionBar(ctx, width, elapsedSec / Math.max(0.1, totalDurationSec));
      drawSceneCornerTag(
        ctx,
        activeIdx,
        prepared.length,
        current.scene.title,
        width,
        height,
        smoothedEnergy,
        params.options.channelWatermark
      );

      if (params.options.showChapterIntro ?? true) {
        drawChapterIntroLowerThird(
          ctx,
          current.scene.title,
          activeIdx,
          width,
          height,
          sceneElapsed
        );
      }

      if ((params.options.showSourceCitations ?? true) && activeReferences.length > 0) {
        drawSourceCitationBadge(
          ctx,
          activeReferences[activeIdx % activeReferences.length],
          width,
          height,
          sceneElapsed
        );
      }

      if (params.options.showHookBanner) {
        drawHookBanner(ctx, params.options.hookHeadline, width, height, elapsedSec);
      }

      const isFinalScene = activeIdx === prepared.length - 1 || current.scene.role === 'cta';
      if (params.options.showSubscribeCta && isFinalScene) {
        drawSubscribeCta(ctx, params.options.ctaText, width, height, elapsedSec);
      }

      drawAudioReactiveWaveform(ctx, width, height, elapsedSec, smoothedEnergy);

      drawSubtitles(
        ctx,
        current.scene.narration,
        width,
        height,
        params.options,
        sceneProgress,
        subtitleOpacity,
        sceneElapsed,
        current.wordTimings
      );

      if (configuredStyle !== 'none') {
        if (elapsedSec < 0.25) {
          const introFade = 1 - smootherstep(elapsedSec / 0.25);
          ctx.fillStyle = `rgba(11, 14, 20, ${introFade.toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);
        } else if (totalDurationSec - elapsedSec < 0.35) {
          const outroFade = 1 - smootherstep(Math.max(0, totalDurationSec - elapsedSec) / 0.35);
          ctx.fillStyle = `rgba(11, 14, 20, ${Math.min(1, outroFade).toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);
        }
      }

      params.onProgress?.({
        percent: Math.min(99, Math.round((elapsedSec / totalDurationSec) * 100)),
        currentSceneIndex: activeIdx,
        totalScenes: prepared.length,
        elapsedSec,
        totalSec: totalDurationSec,
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}
