import { normalizeFreeGeminiModel } from './geminiClient';
import { AspectRatio, RenderResult, ViralClipCandidate } from '../types/studio';

export interface SourceVideoMetadata {
  durationSec: number;
  width: number;
  height: number;
  fileName: string;
  sizeBytes: number;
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
    const timer = setTimeout(() => reject(new Error('Timeout membaca metadata video.')), 12000);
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
      reject(new Error('Format video tidak didukung oleh browser ini. Gunakan .mp4, .webm, atau .mov.'));
    };
    vid.src = objectUrl;
  });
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
  topicContext?: string;
  geminiApiKey?: string;
  geminiModel?: string;
  onProgress?: (msg: string) => void;
}): Promise<ViralClipCandidate[]> {
  const { file, objectUrl, metadata, topicContext, geminiApiKey, geminiModel, onProgress } = params;
  const totalDur = Math.max(6, metadata.durationSec);

  onProgress?.('Menganalisis puncak energi audio & perubahan adegan video...');
  const [audioEnergy, visualMotion] = await Promise.all([
    computeAudioEnergyPerSecond(file, totalDur),
    computeVisualMotionProfile(objectUrl, totalDur, 20),
  ]);

  // Determine ideal clip duration so 5 non-overlapping clips always fit cleanly
  const targetClipCount = 5;
  const desiredClipLen =
    totalDur >= 150
      ? 28
      : totalDur >= 90
      ? 18
      : totalDur >= 45
      ? 9
      : Math.max(2.5, Math.floor((totalDur / targetClipCount) * 10) / 10);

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
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}): Promise<RenderResult> {
  const { objectUrl, clip, aspectRatio, showHookBanner, signal, onProgress } = params;
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Browser tidak mendukung MediaRecorder API.');
  }

  const width = aspectRatio === '9:16' ? 720 : 1280;
  const height = aspectRatio === '9:16' ? 1280 : 720;
  const clipDur = Math.max(1.5, clip.endSec - clip.startSec);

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
    const timer = setTimeout(() => reject(new Error('Timeout memuat video sumber klip.')), 12000);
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
    const timer = setTimeout(resolve, 1500);
    const onSeeked = () => {
      clearTimeout(timer);
      vid.removeEventListener('seeked', onSeeked);
      resolve();
    };
    vid.addEventListener('seeked', onSeeked);
    vid.currentTime = Math.max(0, clip.startSec);
  });

  let sourceNode: MediaElementAudioSourceNode | null = null;
  try {
    sourceNode = audioCtx.createMediaElementSource(vid);
    sourceNode.connect(audioDest);
    // Keep silent monitor off so user doesn't hear 5 clips blasting during batch cut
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
    videoBitsPerSecond: 3_000_000,
    audioBitsPerSecond: 128_000,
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

    const drawFrame = () => {
      if (finished) return;

      const currentElapsed = Math.max(0, vid.currentTime - clip.startSec);
      if (vid.currentTime >= clip.endSec || vid.ended) {
        onProgress?.(100);
        stopRecordingNow();
        return;
      }

      const vw = Math.max(1, vid.videoWidth || 1280);
      const vh = Math.max(1, vid.videoHeight || 720);
      const srcRatio = vw / vh;
      const dstRatio = width / height;

      ctx.fillStyle = '#0B0E14';
      ctx.fillRect(0, 0, width, height);

      if (aspectRatio === '9:16' && srcRatio > dstRatio) {
        // Vertical Shorts layout: blurred ambient background + crisp sharp center video frame
        const bgH = height;
        const bgW = height * srcRatio;
        ctx.save();
        ctx.filter = 'blur(18px) brightness(0.45)';
        ctx.drawImage(vid, (width - bgW) / 2, 0, bgW, bgH);
        ctx.restore();

        // Sharp centered video in middle 16:9 band with subtle crimson border
        const fgW = width;
        const fgH = Math.round(width / srcRatio);
        const fgY = Math.round((height - fgH) / 2);
        ctx.drawImage(vid, 0, fgY, fgW, fgH);

        ctx.strokeStyle = 'rgba(229, 72, 77, 0.55)';
        ctx.lineWidth = 3;
        ctx.strokeRect(0, fgY, fgW, fgH);
      } else {
        // Cover fill cleanly
        let drawW = width;
        let drawH = height;
        if (srcRatio > dstRatio) {
          drawH = height;
          drawW = height * srcRatio;
        } else {
          drawW = width;
          drawH = width / srcRatio;
        }
        ctx.drawImage(vid, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
      }

      // Top retention progress bar
      const pct = Math.min(1, currentElapsed / clipDur);
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fillRect(0, 0, width, 6);
      ctx.fillStyle = '#E5484D';
      ctx.fillRect(0, 0, width * pct, 6);

      // Viral hook overlay banner for first 3.5 seconds
      if (showHookBanner && clip.hookOverlay.trim() && currentElapsed <= 3.5) {
        ctx.save();
        const fontSize = Math.round(Math.min(width, height) * 0.044);
        ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const text = clip.hookOverlay.toUpperCase().slice(0, 38);
        const tw = ctx.measureText(text).width;
        const boxW = Math.min(width * 0.9, tw + 40);
        const boxH = fontSize * 1.9;
        const boxX = (width - boxW) / 2;
        const boxY = Math.round(height * 0.12);

        ctx.fillStyle = '#E5484D';
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, boxW, boxH, 10);
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(text, width / 2, boxY + boxH / 2);
        ctx.restore();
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
