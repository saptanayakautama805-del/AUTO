import { normalizeFreeGeminiModel } from './geminiClient';
import { AspectRatio, RenderResult, ViralClipCandidate } from '../types/studio';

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

export async function transcodeVideoViaServerFallback(file: File): Promise<Blob> {
  const maxBytes = MAX_SERVER_TRANSCODE_MB * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(
      `Format video ini tidak didukung langsung oleh browser, dan ukurannya (${(
        file.size /
        (1024 * 1024)
      ).toFixed(0)} MB) melebihi batas konversi otomatis server (${MAX_SERVER_TRANSCODE_MB} MB). Untuk file besar hingga ${MAX_BROWSER_NATIVE_VIDEO_GB} GB+, gunakan MP4 (H.264), WebM, atau MOV.`
    );
  }

  const extMatch = file.name.toLowerCase().match(/\.([a-z0-9]{2,6})$/);
  const ext = extMatch?.[1] || 'bin';

  const res = await fetch('/api/video/transcode', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Ext': ext,
    },
    body: file,
  });

  if (res.status === 404 || res.status === 405) {
    throw new Error(
      `Konversi otomatis format non-browser (.${ext.toUpperCase()}) memerlukan mode server Node.js. Pada GitHub Pages statis, unggah video MP4, WebM, atau MOV secara langsung (kapasitas hingga ${MAX_BROWSER_NATIVE_VIDEO_GB}–4 GB).`
    );
  }

  if (!res.ok) {
    let detail = `Gagal mengonversi video (HTTP ${res.status}).`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json?.error) detail = json.error;
    } catch {
      // Ignore parse error
    }
    throw new Error(detail);
  }

  const blob = await res.blob();
  if (blob.size < 1000) {
    throw new Error('Hasil konversi video kosong atau tidak valid.');
  }
  return blob;
}

async function computeAudioEnergyPerSecond(file: File, durationSec: number): Promise<number[]> {
  const totalBuckets = Math.max(5, Math.ceil(durationSec));
  const fallback = Array.from({ length: totalBuckets }, (_, i) =>
    0.45 + 0.35 * Math.abs(Math.sin(i * 0.7))
  );

  // Skip full-buffer decode on huge >220MB files to protect browser RAM
  if (file.size > 220 * 1024 * 1024) {
    return fallback;
  }

  let audioCtx: AudioContext | null = null;
  try {
    const arr = await file.arrayBuffer();
    audioCtx = new AudioContext();
    const audioBuf = await audioCtx.decodeAudioData(arr);
    const ch = audioBuf.getChannelData(0);
    const sampleRate = audioBuf.sampleRate;
    const out: number[] = [];
    let maxRms = 0.001;

    for (let sec = 0; sec < totalBuckets; sec++) {
      const start = Math.floor(sec * sampleRate);
      const end = Math.min(ch.length, Math.floor((sec + 1) * sampleRate));
      if (end <= start) {
        out.push(0.2);
        continue;
      }
      let sumSq = 0;
      // Subsample every 4th sample for fast scanning
      let count = 0;
      for (let i = start; i < end; i += 4) {
        sumSq += ch[i] * ch[i];
        count++;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, count));
      if (rms > maxRms) maxRms = rms;
      out.push(rms);
    }

    return out.map((v) => Math.min(1, v / Math.max(0.01, maxRms)));
  } catch {
    return fallback;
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

async function computeVisualMotionProfile(
  objectUrl: string,
  durationSec: number,
  sampleCount = 18
): Promise<number[]> {
  const count = Math.max(5, Math.min(sampleCount, Math.floor(durationSec)));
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
    topicContext,
    geminiApiKey,
    geminiModel,
    onProgress,
  } = params;
  const totalDur = Math.max(6, metadata.durationSec);

  onProgress?.('Menganalisis puncak energi audio & perubahan adegan video...');
  const [audioEnergy, visualMotion] = await Promise.all([
    computeAudioEnergyPerSecond(file, totalDur),
    computeVisualMotionProfile(objectUrl, totalDur, 20),
  ]);

  // Determine ideal clip duration compliant with YouTube Shorts (<= 58s for 9:16)
  const targetClipCount = 5;
  const maxAllowedLen = targetRatio === '9:16' ? YOUTUBE_SHORTS_MAX_SEC : 90;
  const rawClipLen =
    totalDur >= 240
      ? 42
      : totalDur >= 150
      ? 32
      : totalDur >= 90
      ? 20
      : totalDur >= 45
      ? 10
      : Math.max(2.5, Math.floor((totalDur / targetClipCount) * 10) / 10);
  const desiredClipLen = Math.min(maxAllowedLen, rawClipLen);

  // Build candidate windows across timeline and score each by acoustic spikes + visual dynamics
  const candidates: Array<{
    startSec: number;
    endSec: number;
    score: number;
    energyPeakScore: number;
    motionScore: number;
    zoneLabel: string;
  }> = [];

  const stepSec = Math.max(1.5, (totalDur - desiredClipLen) / 18);
  for (let start = 0; start + desiredClipLen <= totalDur + 0.25; start += stepSec) {
    const clampedStart = Math.max(0, Math.round(start * 10) / 10);
    const clampedEnd = Math.min(totalDur, Math.round((clampedStart + desiredClipLen) * 10) / 10);
    if (clampedEnd - clampedStart < 2) continue;

    // Average + peak energy in this window
    const sIdx = Math.floor(clampedStart);
    const eIdx = Math.min(audioEnergy.length - 1, Math.ceil(clampedEnd));
    let sumE = 0;
    let maxE = 0;
    let countE = 0;
    for (let i = sIdx; i <= eIdx; i++) {
      const val = audioEnergy[i] ?? 0.5;
      sumE += val;
      if (val > maxE) maxE = val;
      countE++;
    }
    const avgE = sumE / Math.max(1, countE);
    const energyPeakScore = Math.round((avgE * 0.55 + maxE * 0.45) * 100);

    // Visual motion score in this window
    const mStart = Math.floor((clampedStart / totalDur) * visualMotion.length);
    const mEnd = Math.min(visualMotion.length - 1, Math.ceil((clampedEnd / totalDur) * visualMotion.length));
    let sumM = 0;
    let countM = 0;
    for (let i = mStart; i <= mEnd; i++) {
      sumM += visualMotion[i] ?? 0.5;
      countM++;
    }
    const motionScore = Math.round((sumM / Math.max(1, countM)) * 100);

    // Hook bonus for opening & climax sections
    const relPos = clampedStart / totalDur;
    const positionBonus = relPos < 0.2 ? 8 : relPos > 0.65 && relPos < 0.9 ? 6 : 2;
    const combined = Math.min(98, Math.max(68, Math.round(energyPeakScore * 0.55 + motionScore * 0.35 + positionBonus + 18)));

    const zoneLabel =
      relPos < 0.22
        ? 'Hook Pembuka Kuat'
        : relPos < 0.5
        ? 'Penjelasan & Inti Fakta'
        : relPos < 0.78
        ? 'Klimaks & Momen Puncak'
        : 'Kesimpulan Tajam';

    candidates.push({
      startSec: clampedStart,
      endSec: clampedEnd,
      score: combined,
      energyPeakScore,
      motionScore,
      zoneLabel,
    });
  }

  // Greedily pick 5 non-overlapping (or minimally overlapping if short video) top peaks
  candidates.sort((a, b) => b.score - a.score);
  const picked: typeof candidates = [];
  const minGap = totalDur >= desiredClipLen * 5 ? desiredClipLen * 0.85 : desiredClipLen * 0.5;

  for (const cand of candidates) {
    if (picked.length >= targetClipCount) break;
    const tooClose = picked.some((p) => Math.abs(p.startSec - cand.startSec) < minGap);
    if (!tooClose) {
      picked.push(cand);
    }
  }

  // Guarantee exactly 5 clips even on very short videos by partitioning cleanly
  if (picked.length < targetClipCount) {
    const sliceLen = totalDur / targetClipCount;
    for (let i = 0; i < targetClipCount && picked.length < targetClipCount; i++) {
      const s = Math.round(i * sliceLen * 10) / 10;
      const e = Math.min(totalDur, Math.round((i + 1) * sliceLen * 10) / 10);
      if (!picked.some((p) => Math.abs(p.startSec - s) < sliceLen * 0.45)) {
        picked.push({
          startSec: s,
          endSec: Math.max(s + 1.5, e),
          score: 82 - i * 2,
          energyPeakScore: 76,
          motionScore: 74,
          zoneLabel: `Bagian Sorotan ${i + 1}`,
        });
      }
    }
  }

  // Sort top 5 by score descending for rank 1..5
  picked.sort((a, b) => b.score - a.score);
  const top5 = picked.slice(0, 5);

  const cleanTopic = (topicContext || metadata.fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')).trim() || 'Momen Video';

  let clips: ViralClipCandidate[] = top5.map((seg, idx) => ({
    id: `clip-${Date.now()}-${idx + 1}`,
    rank: idx + 1,
    title: `Klip Viral #${idx + 1}: ${seg.zoneLabel} (${cleanTopic.slice(0, 32)})`,
    hookOverlay:
      idx === 0
        ? 'BAGIAN PALING VIRAL!'
        : idx === 1
        ? 'WAJIB TONTON SAMPAI HABIS'
        : idx === 2
        ? 'FAKTA MENGEJUTKAN DI SINI'
        : idx === 3
        ? 'MOMEN PUNCAK VIDEO'
        : 'INTI PALING PENTING',
    reason: `${seg.zoneLabel} · Lonjakan energi audio (${seg.energyPeakScore}/100) dan dinamika visual tinggi (${seg.motionScore}/100) di menit ${formatClipTime(seg.startSec)}–${formatClipTime(seg.endSec)}.`,
    viralScore: seg.score,
    startSec: seg.startSec,
    endSec: seg.endSec,
    energyPeakScore: seg.energyPeakScore,
    motionScore: seg.motionScore,
  }));

  // Optional Gemini AI enrichment for sharper viral hooks, titles & reasons
  if (geminiApiKey?.trim()) {
    onProgress?.('Mengoptimasi judul hook & alasan viral 5 klip dengan Gemini AI...');
    try {
      const model = normalizeFreeGeminiModel(geminiModel);
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(geminiApiKey.trim())}`;
      const prompt = `Anda adalah editor YouTube Shorts & TikTok Clipper profesional.
Video sumber: "${cleanTopic}" (durasi ${Math.round(totalDur)} detik).
Kami telah mendeteksi 5 segmen puncak energi audio & gerak visual berikut:
${clips
  .map(
    (c, i) =>
      `${i + 1}. ${formatClipTime(c.startSec)} - ${formatClipTime(c.endSec)} (AudioPeak: ${c.energyPeakScore}, Motion: ${c.motionScore}, Skor: ${c.viralScore})`
  )
  .join('\n')}

Buatkan untuk masing-masing dari 5 klip:
- "title": Judul High-CTR (maks 65 karakter, Bahasa Indonesia)
- "hookOverlay": Teks hook layar 3–4 kata KAPITAL yang bikin orang berhenti scroll
- "reason": Alasan spesifik kenapa potongan waktu ini berpotensi FYP/viral (1 kalimat singkat).

Kembalikan HANYA JSON valid:
{
  "clips": [
    { "rank": 1, "title": "...", "hookOverlay": "...", "reason": "..." }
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
        const raw = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') || '';
        const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
        const jsonText = fenced?.[1]?.trim() || raw.trim();
        const parsed = JSON.parse(jsonText) as {
          clips?: Array<{ rank?: number; title?: string; hookOverlay?: string; reason?: string }>;
        };
        if (Array.isArray(parsed.clips)) {
          clips = clips.map((c, idx) => {
            const match = parsed.clips?.find((x) => x.rank === c.rank) ?? parsed.clips?.[idx];
            if (!match) return c;
            return {
              ...c,
              title: match.title ? String(match.title).trim().slice(0, 80) : c.title,
              hookOverlay: match.hookOverlay ? String(match.hookOverlay).trim().toUpperCase().slice(0, 42) : c.hookOverlay,
              reason: match.reason ? String(match.reason).trim() : c.reason,
            };
          });
        }
      }
    } catch {
      // Keep deterministic viral labels on Gemini error
    }
  }

  return clips;
}

export async function renderSingleClipFromVideo(params: {
  objectUrl: string;
  clip: ViralClipCandidate;
  aspectRatio: AspectRatio;
  showHookBanner: boolean;
  enableViralEffects?: boolean;
  resolution?: '720p' | '1080p';
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}): Promise<RenderResult> {
  const {
    objectUrl,
    clip,
    aspectRatio,
    showHookBanner,
    enableViralEffects = true,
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

  // Enforce YouTube Shorts <= 58s safe limit when outputting vertical 9:16
  const rawDur = Math.max(1.5, clip.endSec - clip.startSec);
  const clipDur = aspectRatio === '9:16' ? Math.min(YOUTUBE_SHORTS_MAX_SEC, rawDur) : rawDur;
  const effectiveEndSec = clip.startSec + clipDur;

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

  // Seek cleanly to clip start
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
      // Broadcast loudness leveling for Shorts (compressor + punchy gain)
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

      // Subtle intro hook swoosh (0s -> 0.22s)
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
    videoBitsPerSecond: isHD ? 5_500_000 : 3_400_000,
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
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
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

    const drawRoundedRectPath = (x: number, y: number, w: number, h: number, r: number) => {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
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

      // Zoom-punch opening (0s..0.48s) + smooth kinetic Ken Burns zoom across the clip
      let zoomScale = 1;
      if (enableViralEffects) {
        const punch =
          currentElapsed < 0.48
            ? 0.11 * Math.pow(1 - currentElapsed / 0.48, 2.2)
            : 0;
        const kenBurns = 0.045 * pct;
        zoomScale = 1 + punch + kenBurns;
      }

      const colorPopFilter = enableViralEffects
        ? 'contrast(1.07) saturate(1.15) brightness(1.02)'
        : 'none';

      if (aspectRatio === '9:16' && srcRatio > dstRatio) {
        // Vertical Shorts layout: blurred ambient background + framed sharp foreground
        const bgH = height * (1 + (enableViralEffects ? 0.04 * pct : 0));
        const bgW = bgH * srcRatio;
        ctx.save();
        ctx.filter = enableViralEffects
          ? 'blur(22px) brightness(0.42) saturate(1.25)'
          : 'blur(18px) brightness(0.45)';
        ctx.drawImage(vid, (width - bgW) / 2, (height - bgH) / 2, bgW, bgH);
        ctx.restore();

        // Sharp centered video with subtle margins & rounded corners when viral effects enabled
        const marginX = enableViralEffects ? Math.round(width * 0.03) : 0;
        const fgW = width - marginX * 2;
        const fgH = Math.round(fgW / srcRatio);
        const fgY = Math.round((height - fgH) / 2);

        ctx.save();
        if (enableViralEffects) {
          drawRoundedRectPath(marginX, fgY, fgW, fgH, 20);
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

        // Glowing border frame
        ctx.save();
        ctx.strokeStyle = enableViralEffects ? 'rgba(229, 72, 77, 0.85)' : 'rgba(229, 72, 77, 0.55)';
        ctx.lineWidth = enableViralEffects ? 4 : 3;
        if (enableViralEffects) {
          drawRoundedRectPath(marginX, fgY, fgW, fgH, 20);
          ctx.stroke();
        } else {
          ctx.strokeRect(0, fgY, fgW, fgH);
        }
        ctx.restore();
      } else {
        // Cover fill cleanly with dynamic zoom-punch + color pop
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

      // Top & bottom subtle cinematic vignette when viral effects enabled
      if (enableViralEffects) {
        const topGrad = ctx.createLinearGradient(0, 0, 0, height * 0.24);
        topGrad.addColorStop(0, 'rgba(11, 14, 20, 0.62)');
        topGrad.addColorStop(1, 'rgba(11, 14, 20, 0)');
        ctx.fillStyle = topGrad;
        ctx.fillRect(0, 0, width, height * 0.24);

        const botGrad = ctx.createLinearGradient(0, height * 0.72, 0, height);
        botGrad.addColorStop(0, 'rgba(11, 14, 20, 0)');
        botGrad.addColorStop(1, 'rgba(11, 14, 20, 0.78)');
        ctx.fillStyle = botGrad;
        ctx.fillRect(0, height * 0.72, width, height * 0.28);
      }

      // Top retention progress bar with glowing tip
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

      // Viral hook overlay banner for first 3.6 seconds (pop-in animation)
      if (showHookBanner && clip.hookOverlay.trim() && currentElapsed <= 3.6) {
        ctx.save();
        const popScale =
          enableViralEffects && currentElapsed < 0.25
            ? 0.86 + 0.14 * (currentElapsed / 0.25)
            : 1;
        const boxCenterY = Math.round(height * (aspectRatio === '9:16' ? 0.14 : 0.13));
        ctx.translate(width / 2, boxCenterY);
        ctx.scale(popScale, popScale);

        const fontSize = Math.round(Math.min(width, height) * 0.045);
        ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const text = clip.hookOverlay.toUpperCase().slice(0, 38);
        const tw = ctx.measureText(text).width;
        const boxW = Math.min(width * 0.9, tw + 44);
        const boxH = fontSize * 1.95;

        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#E5484D';
        drawRoundedRectPath(-boxW / 2, -boxH / 2, boxW, boxH, 12);
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(text, 0, 1);
        ctx.restore();
      }

      // Dynamic lower-third Shorts callout + live audio-reactive equalizer bars
      if (enableViralEffects) {
        if (analyser && freqData) {
          analyser.getByteFrequencyData(freqData);
        }

        const pillW = Math.min(width * 0.88, aspectRatio === '9:16' ? width * 0.88 : width * 0.62);
        const pillH = Math.round(Math.min(width, height) * 0.088);
        const pillX = (width - pillW) / 2;
        const pillY = Math.round(height * (aspectRatio === '9:16' ? 0.77 : 0.83));

        ctx.save();
        ctx.fillStyle = 'rgba(11, 14, 20, 0.82)';
        drawRoundedRectPath(pillX, pillY, pillW, pillH, 14);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // 7 audio-reactive equalizer bars on the left of the pill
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
          drawRoundedRectPath(eqStartX + b * (barW + barGap), eqBaseY - bh, barW, bh, 2);
          ctx.fill();
        }

        // Viral Moment rank tag + clean single-line caption inside pill
        const textX = eqStartX + barCount * (barW + barGap) + Math.round(pillH * 0.24);
        const availTextW = pillX + pillW - textX - 16;
        const subFontSize = Math.round(pillH * 0.24);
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
        ctx.fillText(label, textX, pillY + pillH * 0.46);
        ctx.restore();

        // Closing "SUBSCRIBE · PART 2" CTA pill during last 2.4 seconds
        if (clipDur >= 5 && currentElapsed >= clipDur - 2.4) {
          ctx.save();
          const ctaFont = Math.round(Math.min(width, height) * 0.032);
          ctx.font = `800 ${ctaFont}px "Plus Jakarta Sans", sans-serif`;
          const ctaText = 'LIKE & SUBSCRIBE · PART 2';
          const cw = ctx.measureText(ctaText).width + 32;
          const ch = ctaFont * 1.85;
          const cx = (width - cw) / 2;
          const cy = Math.round(height * (aspectRatio === '9:16' ? 0.21 : 0.14));

          ctx.fillStyle = 'rgba(245, 158, 11, 0.94)';
          drawRoundedRectPath(cx, cy, cw, ch, 999);
          ctx.fill();

          ctx.fillStyle = '#0B0E14';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ctaText, width / 2, cy + ch / 2);
          ctx.restore();
        }
      }

      // Smooth fade-in (first 0.32s) and fade-out (last 0.32s)
      if (enableViralEffects) {
        const fadeDur = Math.min(0.32, clipDur * 0.18);
        let fadeAlpha = 0;
        if (currentElapsed < fadeDur) {
          fadeAlpha = 1 - currentElapsed / fadeDur;
        } else if (clipDur - currentElapsed < fadeDur) {
          fadeAlpha = 1 - (clipDur - currentElapsed) / fadeDur;
        }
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
          reject(new Error(`Gagal memutar video sumber untuk pemotongan: ${err?.message || 'playback error'}`));
        }
      });
  });
}
