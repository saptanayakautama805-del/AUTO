import {
  AspectRatio,
  MusicMood,
  RenderOptions,
  RenderResult,
  SceneSegment,
  SceneTransitionStyle,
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

function trimAudioBufferSilence(
  audioCtx: AudioContext,
  buffer: AudioBuffer,
  threshold = 0.014,
  padSec = 0.05
): AudioBuffer {
  const { sampleRate, length, numberOfChannels } = buffer;
  let firstActive = length;
  let lastActive = 0;

  for (let ch = 0; ch < numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      if (Math.abs(data[i]) > threshold) {
        if (i < firstActive) firstActive = i;
        break;
      }
    }
    for (let i = length - 1; i >= 0; i--) {
      if (Math.abs(data[i]) > threshold) {
        if (i > lastActive) lastActive = i;
        break;
      }
    }
  }

  if (firstActive >= lastActive) {
    return buffer;
  }

  const padSamples = Math.round(padSec * sampleRate);
  const startSample = Math.max(0, firstActive - padSamples);
  const endSample = Math.min(length, lastActive + padSamples);
  const trimmedLen = Math.max(Math.round(sampleRate * 0.4), endSample - startSample);

  if (trimmedLen >= length * 0.96) {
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

function computeAudioEnvelope(buffer: AudioBuffer | null, binsPerSec = 24): number[] {
  if (!buffer) return [];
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

interface WordTiming {
  word: string;
  startSec: number;
  endSec: number;
}

function estimateWordEffortWeight(word: string): number {
  const letters = word.replace(/[^a-zA-Z0-9\u00C0-\u024F]/g, '');
  const baseWeight = Math.max(1.15, letters.length * 0.7 + 0.55);
  let pauseBonus = 0;
  if (/[,;:]$/.test(word)) pauseBonus = 1.6;
  else if (/[.!?]$/.test(word)) pauseBonus = 2.8;
  else if (/[-–—]$/.test(word)) pauseBonus = 1.2;
  return baseWeight + pauseBonus;
}

function computeWordTimingsFromAudio(
  narration: string,
  durationSec: number,
  audioBuffer: AudioBuffer | null
): WordTiming[] {
  const words = narration.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const safeDur = Math.max(0.5, durationSec);
  const wordWeights = words.map(estimateWordEffortWeight);
  const totalWordWeight = wordWeights.reduce((acc, w) => acc + w, 0) || words.length;

  // Build cumulative voiced-energy CDF from decoded audioBuffer (~50 bins/sec)
  // so silent breathing/punctuation pauses hold the karaoke cursor instead of drifting ahead.
  if (audioBuffer && audioBuffer.duration > 0.25) {
    const binsPerSec = 50;
    const env = computeAudioEnvelope(audioBuffer, binsPerSec);
    if (env.length >= 6) {
      const sorted = [...env].sort((a, b) => a - b);
      const peak = sorted[Math.floor(sorted.length * 0.92)] || 0.25;
      const noiseFloor = sorted[Math.floor(sorted.length * 0.15)] || 0.02;
      const speechThreshold = Math.max(0.035, noiseFloor + (peak - noiseFloor) * 0.14);

      const binWeights = env.map((rms) => (rms >= speechThreshold ? 0.14 + rms : 0.04));
      const cdf: number[] = [0];
      let acc = 0;
      for (let i = 0; i < binWeights.length; i++) {
        acc += binWeights[i];
        cdf.push(acc);
      }

      if (acc > 0) {
        const normCdf = cdf.map((v) => v / acc);
        const binDur = safeDur / binWeights.length;

        const mapRatioToSec = (ratio: number): number => {
          const r = Math.max(0, Math.min(1, ratio));
          if (r <= 0) return 0;
          if (r >= 1) return safeDur;
          // Binary search monotonic CDF
          let lo = 0;
          let hi = normCdf.length - 1;
          while (lo < hi - 1) {
            const mid = (lo + hi) >> 1;
            if (normCdf[mid] <= r) lo = mid;
            else hi = mid;
          }
          const span = Math.max(1e-6, normCdf[hi] - normCdf[lo]);
          const frac = Math.max(0, Math.min(1, (r - normCdf[lo]) / span));
          return (lo + frac) * binDur;
        };

        let weightCursor = 0;
        return words.map((word, idx) => {
          const w = wordWeights[idx];
          const startRatio = weightCursor / totalWordWeight;
          weightCursor += w;
          const endRatio = weightCursor / totalWordWeight;
          const startSec = mapRatioToSec(startRatio);
          const endSec = Math.max(startSec + 0.08, mapRatioToSec(endRatio));
          return { word, startSec, endSec };
        });
      }
    }
  }

  // Fallback when no AudioBuffer is baked (e.g. Web Speech mode): syllable + punctuation weighted
  let weightCursor = 0;
  return words.map((word, idx) => {
    const w = wordWeights[idx];
    const startSec = (weightCursor / totalWordWeight) * safeDur;
    weightCursor += w;
    const endSec = (weightCursor / totalWordWeight) * safeDur;
    return { word, startSec, endSec };
  });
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

function drawCoverDrawable(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  width: number,
  height: number,
  progress: number,
  sceneIndex: number,
  enableKenBurns: boolean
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
    const mode = sceneIndex % 4;
    if (mode === 0) {
      scale = 1.02 + p * 0.085;
    } else if (mode === 1) {
      scale = Math.max(1.01, 1.11 - p * 0.08);
    } else if (mode === 2) {
      scale = 1.08;
      const maxOx = Math.max(0, (baseW * scale - width) / 2);
      offsetX = Math.max(-maxOx, Math.min(maxOx, (p - 0.5) * width * 0.055));
    } else {
      scale = 1.08;
      const maxOy = Math.max(0, (baseH * scale - height) / 2);
      offsetY = Math.max(-maxOy, Math.min(maxOy, (0.5 - p) * height * 0.055));
    }
  }

  const drawW = baseW * scale;
  const drawH = baseH * scale;
  const x = (width - drawW) / 2 + offsetX;
  const y = (height - drawH) / 2 + offsetY;

  ctx.drawImage(source, x, y, drawW, drawH);
}

function drawTopicIllustrationMotif(
  ctx: CanvasRenderingContext2D,
  scene: SceneSegment,
  cx: number,
  cy: number,
  radius: number,
  motion: number,
  accentA: string,
  accentB: string
) {
  const text = `${scene.title} ${scene.visualHint} ${scene.narration}`.toLowerCase();
  ctx.save();

  // Outer glowing spotlight halo
  const halo = ctx.createRadialGradient(cx, cy, radius * 0.1, cx, cy, radius * 1.45);
  halo.addColorStop(0, `${accentA}66`);
  halo.addColorStop(0.55, `${accentB}2B`);
  halo.addColorStop(1, 'transparent');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.45, 0, Math.PI * 2);
  ctx.fill();

  if (/(otak|fokus|mind|ai|kuantum|quantum|neural|sains|dna|crispr|tech|data|sistem)/.test(text)) {
    // Connected neural / quantum constellation motif
    const nodes: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + motion * 1.2;
      const dist = radius * (i % 2 === 0 ? 0.85 : 0.52);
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
    }
    nodes.forEach((n, idx) => {
      ctx.beginPath();
      ctx.arc(n.x, n.y, idx % 2 === 0 ? 9 : 6, 0, Math.PI * 2);
      ctx.fillStyle = idx % 2 === 0 ? accentA : accentB;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  } else if (/(waktu|pagi|jam|cepat|detik|langkah|kerja|produktif|kebiasaan|habit)/.test(text)) {
    // Dynamic kinetic clock / progress dial motif
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.82, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = accentB;
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.82, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (0.25 + motion * 0.75));
    ctx.stroke();

    // Clock hands
    const handAng = -Math.PI / 2 + motion * Math.PI * 2;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(handAng) * radius * 0.54, cy + Math.sin(handAng) * radius * 0.54);
    ctx.stroke();
  } else if (/(grafik|naik|uang|bisnis|sukses|growth|chart|viral|fyp|trending|youtube)/.test(text)) {
    // Animated upward growth bars + trend arrow
    const barCount = 5;
    const totalW = radius * 1.5;
    const barW = totalW / (barCount * 1.6);
    const startX = cx - totalW / 2;
    const baseY = cy + radius * 0.65;
    for (let i = 0; i < barCount; i++) {
      const targetH = radius * (0.35 + i * 0.24) * (0.7 + Math.min(0.3, motion * 0.5));
      const bx = startX + i * barW * 1.6;
      const by = baseY - targetH;
      ctx.fillStyle = i === barCount - 1 ? accentA : i % 2 === 0 ? accentB : 'rgba(255,255,255,0.75)';
      drawRoundedRect(ctx, bx, by, barW, targetH, 6);
      ctx.fill();
    }
  } else {
    // Cinematic layered spotlight rings
    for (let rIdx = 0; rIdx < 3; rIdx++) {
      const r = radius * (0.52 + rIdx * 0.26 + Math.sin(motion * Math.PI * 2 + rIdx) * 0.04);
      ctx.beginPath();
      ctx.arc(cx, cy, r, motion * 2.1 + rIdx, motion * 2.1 + rIdx + Math.PI * 1.4);
      ctx.strokeStyle = rIdx === 0 ? accentA : rIdx === 1 ? accentB : 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 5 - rIdx;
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
  enableKenBurns: boolean
) {
  const palettes = [
    ['#1B2E59', '#3B1D5E', '#F43F5E', '#FBBF24'],
    ['#0F3D5E', '#1E295B', '#38BDF8', '#A78BFA'],
    ['#103C3A', '#1B4B6B', '#10B981', '#FDE047'],
    ['#3D1629', '#1D294D', '#FB7185', '#38BDF8'],
  ];
  const [c1, c2, accentA, accentB] = palettes[sceneIndex % palettes.length];
  const motion = enableKenBurns ? progress : 0.35;

  // Vivid multi-stop cinematic backdrop (not flat black)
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
    const t = ((h / 6 + motion * 0.45) % 1);
    const y = horizonY + t * t * (height - horizonY);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.restore();

  // Topic-aware animated central illustration
  const cx = width * 0.5;
  const cy = height * 0.35;
  const motifR = Math.min(width, height) * 0.22;
  drawTopicIllustrationMotif(ctx, scene, cx, cy, motifR, motion, accentA, accentB);

  // Drifting foreground bokeh particles
  ctx.save();
  for (let p = 0; p < 22; p++) {
    const px = ((p * 173 + sceneIndex * 89 + motion * 210) % width);
    const py = ((p * 241 + sceneIndex * 53 - motion * 160 + height * 2) % (height * 0.88));
    const pr = 2.5 + (p % 4) * 1.8;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fillStyle = p % 2 === 0 ? 'rgba(255,255,255,0.45)' : `${accentB}88`;
    ctx.fill();
  }
  ctx.restore();

  // Crisp editorial visual focal card in upper-middle zone
  ctx.save();
  const cardW = Math.min(width * 0.86, 860);
  const titleSize = Math.round(Math.min(width, height) * 0.044);
  ctx.font = `700 ${titleSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const titleLines = wrapTextLines(ctx, scene.title || `Adegan ${sceneIndex + 1}`, cardW * 0.88).slice(0, 2);
  const hintSize = Math.max(14, Math.round(titleSize * 0.52));
  const boxH = titleLines.length * titleSize * 1.25 + (scene.visualHint ? hintSize * 2.2 : 24) + 28;
  const boxX = (width - cardW) / 2;
  const boxY = height * 0.48 - boxH / 2;

  ctx.fillStyle = 'rgba(11, 14, 20, 0.58)';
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
  energyLevel: number
) {
  ctx.save();
  const fontSize = Math.max(12, Math.round(Math.min(width, height) * 0.021));
  ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;
  const tagText = `${String(sceneIndex + 1).padStart(2, '0')}/${String(totalScenes).padStart(2, '0')} · ${String(sceneTitle || 'ADEGAN').slice(0, 22).toUpperCase()}`;
  const tw = ctx.measureText(tagText).width;
  const padX = Math.round(fontSize * 0.85);
  const eqWidth = 34;
  const boxW = Math.min(width * 0.78, tw + padX * 2 + eqWidth);
  const boxH = Math.round(fontSize * 1.95);
  const x = Math.round(width * 0.045);
  const y = Math.round(height * 0.032);

  ctx.fillStyle = 'rgba(11, 14, 20, 0.76)';
  drawRoundedRect(ctx, x, y, boxW, boxH, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Interactive audio-reactive equalizer bars
  const barBaseX = x + padX * 0.7;
  const barCenterY = y + boxH / 2;
  for (let b = 0; b < 4; b++) {
    const h = Math.max(4, Math.min(boxH * 0.62, (0.3 + energyLevel * 0.7) * (8 + ((b * 5 + Math.round(energyLevel * 12)) % 10))));
    ctx.fillStyle = b % 2 === 0 ? '#E5484D' : '#FBBF24';
    drawRoundedRect(ctx, barBaseX + b * 6, barCenterY - h / 2, 3.5, h, 2);
    ctx.fill();
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(tagText, barBaseX + 30, y + boxH / 2);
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

  const popScale = elapsedSec < 0.18 ? 0.85 + (elapsedSec / 0.18) * 0.15 : 1;
  const alpha = elapsedSec < 0.15 ? elapsedSec / 0.15 : elapsedSec > 2.7 ? Math.max(0, (3.2 - elapsedSec) / 0.5) : 1;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(width / 2, Math.round(height * 0.13));
  ctx.scale(popScale, popScale);
  ctx.translate(-width / 2, -Math.round(height * 0.13));

  const fontSize = Math.max(20, Math.round(Math.min(width, height) * 0.042));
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
  height: number
) {
  if (!ctaText.trim()) return;
  ctx.save();

  const fontSize = Math.max(16, Math.round(Math.min(width, height) * 0.03));
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const label = `SUBSCRIBE · ${ctaText}`;
  const textW = ctx.measureText(label).width;
  const boxW = Math.min(width * 0.9, textW + fontSize * 2.2);
  const boxH = fontSize * 2.2;
  const boxX = (width - boxW) / 2;
  const boxY = Math.round(height * 0.11);

  ctx.fillStyle = 'rgba(11, 14, 20, 0.9)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 10);
  ctx.fill();
  ctx.strokeStyle = '#E5484D';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(label, width / 2, boxY + boxH / 2);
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

  // Resolve exact active word index & within-word progress from audio-synced word timings
  let activeWordGlobalIdx = 0;
  let activeWordProgress = 0.5;

  if (wordTimings.length > 0) {
    let foundIdx = wordTimings.length - 1;
    for (let i = 0; i < wordTimings.length; i++) {
      if (sceneElapsedSec < wordTimings[i].endSec || i === wordTimings.length - 1) {
        foundIdx = i;
        break;
      }
    }
    activeWordGlobalIdx = foundIdx;
    const activeTiming = wordTimings[foundIdx];
    const wDur = Math.max(0.08, activeTiming.endSec - activeTiming.startSec);
    activeWordProgress = Math.max(
      0,
      Math.min(1, (sceneElapsedSec - activeTiming.startSec) / wDur)
    );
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

  // Punchy short bursts so viewers' eyes stay locked on kinetic karaoke captions
  const chunkSize = width < height ? 4 : 7;
  const activeChunkIdx = Math.floor(activeWordGlobalIdx / chunkSize);
  const chunkStartIdx = activeChunkIdx * chunkSize;
  const chunkWords = allWords.slice(chunkStartIdx, chunkStartIdx + chunkSize);

  const sizeMultiplier =
    options.subtitleFontSize === 'sm' ? 0.032 : options.subtitleFontSize === 'lg' ? 0.048 : 0.04;
  const fontSize = Math.max(
    22,
    Math.round(Math.min(width, height) * sizeMultiplier * (width > height ? 1.05 : 1.08))
  );

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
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

  chunkWords.forEach((word, localIdx) => {
    const globalIdx = chunkStartIdx + localIdx;
    const state: KaraokeWordToken['state'] =
      globalIdx < activeWordGlobalIdx
        ? 'spoken'
        : globalIdx === activeWordGlobalIdx
        ? 'active'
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
  const lineHeight = fontSize * 1.42;
  const paddingX = Math.round(fontSize * 0.85);
  const paddingY = Math.round(fontSize * 0.48);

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

  ctx.fillStyle = 'rgba(11, 14, 20, 0.88)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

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

      if (item.state === 'active') {
        const pillX = cursorX - 7;
        const pillY = ty - fontSize * 0.65;
        const pillW = wW + 14;
        const pillH = fontSize * 1.3;

        // Soft glowing base pill + smooth left-to-right karaoke sweep fill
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
        // Words already spoken stay lit in warm amber-gold
        ctx.fillStyle = '#FBBF24';
      } else {
        // Upcoming words stay crisp & legible
        ctx.fillStyle = '#E2E8F0';
      }

      ctx.fillText(item.word, cursorX, ty);
      cursorX += wW + (iIdx < line.length - 1 ? spaceW : 0);
    });
  });

  ctx.restore();
}

function scheduleBackgroundMusicBed(
  audioCtx: AudioContext,
  audioDest: MediaStreamAudioDestinationNode,
  mood: MusicMood,
  totalDurationSec: number,
  hasVoiceAudio: boolean,
  sceneStartsSec: number[] = []
): AudioNode[] {
  const createdNodes: AudioNode[] = [];
  if (mood === 'none' && hasVoiceAudio) return createdNodes;

  const effectiveMood: Exclude<MusicMood, 'none'> = mood === 'none' ? 'ambient' : mood;
  const masterGain = audioCtx.createGain();
  const baseLevel = hasVoiceAudio ? 0.085 : 0.25;
  masterGain.gain.setValueAtTime(0.001, audioCtx.currentTime);
  masterGain.gain.linearRampToValueAtTime(baseLevel, audioCtx.currentTime + 0.25);
  masterGain.gain.setValueAtTime(
    baseLevel,
    Math.max(audioCtx.currentTime + 0.25, audioCtx.currentTime + totalDurationSec - 0.4)
  );
  masterGain.gain.linearRampToValueAtTime(0.001, audioCtx.currentTime + totalDurationSec);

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
  const origin = audioCtx.currentTime + 0.04;

  for (let t = 0, chordIdx = 0; t < totalDurationSec; t += stepSec, chordIdx++) {
    const chord = chords[chordIdx % chords.length];
    const dur = Math.min(stepSec, totalDurationSec - t);

    chord.forEach((freq) => {
      const osc = audioCtx.createOscillator();
      const noteGain = audioCtx.createGain();
      osc.type = effectiveMood === 'upbeat' ? 'triangle' : 'sine';
      osc.frequency.value = freq;

      noteGain.gain.setValueAtTime(0.001, origin + t);
      noteGain.gain.linearRampToValueAtTime(0.24, origin + t + 0.12);
      noteGain.gain.exponentialRampToValueAtTime(0.001, origin + t + dur);

      osc.connect(noteGain);
      noteGain.connect(masterGain);
      osc.start(origin + t);
      osc.stop(origin + t + dur + 0.05);
      createdNodes.push(osc, noteGain);
    });
  }

  // Crisp subtle transition whoosh-chime at scene transitions
  sceneStartsSec.forEach((startSec, idx) => {
    if (idx === 0) return;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(480, origin + startSec);
    osc.frequency.exponentialRampToValueAtTime(720, origin + startSec + 0.12);
    g.gain.setValueAtTime(0.001, origin + startSec);
    g.gain.linearRampToValueAtTime(hasVoiceAudio ? 0.07 : 0.16, origin + startSec + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, origin + startSec + 0.18);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(origin + startSec);
    osc.stop(origin + startSec + 0.2);
    createdNodes.push(osc, g);
  });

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
  drawRichVisualScene(ctx, scene, sceneIndex, width, height, 0.35, true);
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

  // Reusable offscreen scene buffers so crossfades and slides composite cleanly without dip-to-black or shadowBlur lag
  const prevBuffer = document.createElement('canvas');
  prevBuffer.width = width;
  prevBuffer.height = height;
  const prevCtx = prevBuffer.getContext('2d');

  const currBuffer = document.createElement('canvas');
  currBuffer.width = width;
  currBuffer.height = height;
  const currCtx = currBuffer.getContext('2d');

  if (prevCtx) {
    prevCtx.imageSmoothingEnabled = true;
    prevCtx.imageSmoothingQuality = 'high';
  }
  if (currCtx) {
    currCtx.imageSmoothingEnabled = true;
    currCtx.imageSmoothingQuality = 'high';
  }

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
        // Strip leading/trailing silence so there are zero useless gaps between scenes
        audioBuffer = trimAudioBufferSilence(audioCtx, decoded, 0.014, 0.05);
        hasVoiceAudio = true;
      } catch {
        audioBuffer = null;
      }
    }

    // Tight zero-pause pacing: match trimmed audio exactly or fast narration rate (~2.7 words/sec)
    const wordCount = (s.narration || '').trim().split(/\s+/).filter(Boolean).length;
    const wordBasedSec = Math.max(2.2, Math.round((wordCount / 2.65 + 0.45) * 10) / 10);
    const durationSec = audioBuffer
      ? Math.max(1.2, audioBuffer.duration)
      : Math.max(2.0, Math.min(s.audioDurationSec || s.durationSec || wordBasedSec, wordBasedSec + 1.2));

    const envelope = computeAudioEnvelope(audioBuffer, 24);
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
  const fps = params.options.fps || 30;
  const canvasStream = canvas.captureStream(fps);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...audioDest.stream.getAudioTracks(),
  ]);

  const mimeType = pickSupportedMimeType();
  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: params.options.resolution === '1080p' ? 5_000_000 : 3_200_000,
    audioBitsPerSecond: 128_000,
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

  const audioStartOrigin = audioCtx.currentTime + 0.06;
  const scheduledSources: AudioBufferSourceNode[] = [];
  for (const item of prepared) {
    if (item.audioBuffer) {
      const source = audioCtx.createBufferSource();
      source.buffer = item.audioBuffer;
      const voiceGain = audioCtx.createGain();
      voiceGain.gain.value = 1.25;
      source.connect(voiceGain);
      voiceGain.connect(audioDest);
      source.start(audioStartOrigin + item.startSec);
      scheduledSources.push(source);
    }
  }

  scheduleBackgroundMusicBed(
    audioCtx,
    audioDest,
    params.options.musicMood || 'ambient',
    totalDurationSec,
    hasVoiceAudio,
    prepared.map((p) => p.startSec)
  );

  // Track active & outgoing scene videos so outgoing video keeps playing smoothly through transitions
  let activePlayingVideoIdx = -1;
  let outgoingVideoIdx = -1;

  const drawSingleScene = (
    targetCtx: CanvasRenderingContext2D,
    item: PreparedScene,
    progress: number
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
        params.options.enableKenBurns
      );
      const bottomScrim = targetCtx.createLinearGradient(0, height * 0.65, 0, height);
      bottomScrim.addColorStop(0, 'rgba(11, 14, 20, 0)');
      bottomScrim.addColorStop(1, 'rgba(11, 14, 20, 0.58)');
      targetCtx.fillStyle = bottomScrim;
      targetCtx.fillRect(0, height * 0.65, width, height * 0.35);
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
        params.options.enableKenBurns
      );
      const bottomScrim = targetCtx.createLinearGradient(0, height * 0.64, 0, height);
      bottomScrim.addColorStop(0, 'rgba(11, 14, 20, 0)');
      bottomScrim.addColorStop(1, 'rgba(11, 14, 20, 0.62)');
      targetCtx.fillStyle = bottomScrim;
      targetCtx.fillRect(0, height * 0.64, width, height * 0.36);
    } else {
      drawRichVisualScene(
        targetCtx,
        item.scene,
        item.index,
        width,
        height,
        progress,
        params.options.enableKenBurns
      );
    }
  };

  return await new Promise<RenderResult>((resolve, reject) => {
    let rafId = 0;
    let finished = false;
    const renderOriginMs = performance.now();

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      scheduledSources.forEach((src) => {
        try {
          src.stop();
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
      });
    };

    recorder.start(250);

    const tick = () => {
      if (finished) return;
      const elapsedSec = (performance.now() - renderOriginMs) / 1000;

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

      const baseStyle: SceneTransitionStyle = !params.options.enableCrossfade
        ? 'none'
        : params.options.transitionStyle || 'fade';
      const configuredStyle: SceneTransitionStyle =
        current.scene.transitionIn || baseStyle;
      const prevScene = activeIdx > 0 ? prepared[activeIdx - 1] : null;
      const transitionSec = prevScene
        ? Math.min(
            Math.max(0.2, params.options.transitionDurationSec ?? 0.5),
            Math.max(0.2, Math.min(current.durationSec, prevScene.durationSec) * 0.45)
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
        // Cosine S-curve for perceptually smooth cross-dissolves
        const fadeEase = 0.5 - 0.5 * Math.cos(Math.PI * rawT);
        // Smooth quartic ease-in-out for crisp, gentle slide glides
        const slideEase =
          rawT < 0.5
            ? 8 * rawT * rawT * rawT * rawT
            : 1 - Math.pow(-2 * rawT + 2, 4) / 2;

        subtitleOpacity = Math.min(1, rawT * 1.65);

        // Continue outgoing scene motion smoothly so it doesn't freeze on transition entry
        const prevContinueProgress = 1 + sceneElapsed / Math.max(2, prevScene.durationSec);
        drawSingleScene(prevCtx, prevScene, prevContinueProgress);
        drawSingleScene(currCtx, current, sceneProgress);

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
          // Outgoing parallax shift left + gentle depth veil (never exposing background gaps)
          const outX = -width * 0.28 * slideEase;
          ctx.drawImage(prevBuffer, outX, 0);
          if (slideEase > 0.01) {
            ctx.fillStyle = `rgba(11, 14, 20, ${(0.36 * slideEase).toFixed(3)})`;
            ctx.fillRect(0, 0, width, height);
          }

          // Incoming slide from right with fast hardware-accelerated edge shadow (no shadowBlur lag)
          const inX = width * (1 - slideEase);
          const shadowW = Math.round(Math.min(36, width * 0.035));
          const edgeShadow = ctx.createLinearGradient(inX - shadowW, 0, inX, 0);
          edgeShadow.addColorStop(0, 'rgba(0, 0, 0, 0)');
          edgeShadow.addColorStop(1, 'rgba(0, 0, 0, 0.48)');
          ctx.fillStyle = edgeShadow;
          ctx.fillRect(inX - shadowW, 0, shadowW, height);

          ctx.drawImage(currBuffer, inX, 0);
        } else if (activeTransition === 'slide-up') {
          // Outgoing subtle depth pushback
          const outScale = 1 - 0.035 * slideEase;
          const outW = width * outScale;
          const outH = height * outScale;
          const outX = (width - outW) / 2;
          const outY = (height - outH) / 2 - height * 0.06 * slideEase;
          ctx.drawImage(prevBuffer, outX, outY, outW, outH);
          if (slideEase > 0.01) {
            ctx.fillStyle = `rgba(11, 14, 20, ${(0.4 * slideEase).toFixed(3)})`;
            ctx.fillRect(0, 0, width, height);
          }

          // Incoming slide up with fast vertical edge shadow
          const inY = height * (1 - slideEase);
          const shadowH = Math.round(Math.min(36, height * 0.035));
          const edgeShadow = ctx.createLinearGradient(0, inY - shadowH, 0, inY);
          edgeShadow.addColorStop(0, 'rgba(0, 0, 0, 0)');
          edgeShadow.addColorStop(1, 'rgba(0, 0, 0, 0.48)');
          ctx.fillStyle = edgeShadow;
          ctx.fillRect(0, inY - shadowH, width, shadowH);

          ctx.drawImage(currBuffer, 0, inY);
        } else if (activeTransition === 'wipe') {
          ctx.drawImage(prevBuffer, 0, 0);

          const wipeW = Math.max(0, Math.min(width, width * slideEase));
          if (wipeW >= 1) {
            ctx.drawImage(currBuffer, 0, 0, wipeW, height, 0, 0, wipeW, height);
          }

          // Feathered crimson-white edge glow along wipe boundary
          const glow = ctx.createLinearGradient(wipeW - 22, 0, wipeW + 22, 0);
          glow.addColorStop(0, 'rgba(229, 72, 77, 0)');
          glow.addColorStop(0.5, 'rgba(229, 72, 77, 0.8)');
          glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = glow;
          ctx.fillRect(wipeW - 22, 0, 44, height);
        } else if (activeTransition === 'zoom-blur') {
          // Optical zoom-dissolve: full opaque outgoing base + fading-in incoming settle (zero dip-to-black)
          const outScale = 1 + 0.065 * fadeEase;
          const outW = width * outScale;
          const outH = height * outScale;
          ctx.drawImage(prevBuffer, (width - outW) / 2, (height - outH) / 2, outW, outH);
          ctx.fillStyle = `rgba(11, 14, 20, ${(0.28 * fadeEase).toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);

          ctx.save();
          const inScale = 1.07 - 0.07 * fadeEase;
          const inW = width * inScale;
          const inH = height * inScale;
          ctx.globalAlpha = fadeEase;
          ctx.drawImage(currBuffer, (width - inW) / 2, (height - inH) / 2, inW, inH);
          ctx.restore();
        } else {
          // True opaque cross-dissolve: prevBuffer stays 100% opaque underneath while currBuffer fades 0->1
          ctx.drawImage(prevBuffer, 0, 0);

          ctx.save();
          ctx.globalAlpha = fadeEase;
          if (params.options.enableKenBurns) {
            const inScale = 1.015 - 0.015 * fadeEase;
            const inW = width * inScale;
            const inH = height * inScale;
            ctx.drawImage(currBuffer, (width - inW) / 2, (height - inH) / 2, inW, inH);
          } else {
            ctx.drawImage(currBuffer, 0, 0);
          }
          ctx.restore();
        }
      } else {
        drawSingleScene(ctx, current, sceneProgress);
      }

      // Compute current vocal energy level for interactive equalizer bars
      const env = current.envelope;
      const energyLevel =
        env.length > 0
          ? env[Math.min(env.length - 1, Math.floor(sceneProgress * env.length))]
          : 0.35 + Math.abs(Math.sin(elapsedSec * 7.5)) * 0.45;

      // Top retention progress bar across entire video
      drawTopRetentionBar(ctx, width, elapsedSec / Math.max(0.1, totalDurationSec));

      // Interactive scene indicator + live voice equalizer
      drawSceneCornerTag(ctx, activeIdx, prepared.length, current.scene.title, width, height, energyLevel);

      // 3-second viral hook banner at start of video
      if (params.options.showHookBanner) {
        drawHookBanner(ctx, params.options.hookHeadline, width, height, elapsedSec);
      }

      // Subscribe CTA banner on final scene
      const isFinalScene = activeIdx === prepared.length - 1 || current.scene.role === 'cta';
      if (params.options.showSubscribeCta && isFinalScene) {
        drawSubscribeCta(ctx, params.options.ctaText, width, height);
      }

      // Kinetic karaoke word-by-word captions synced to voice audio envelope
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

      // Gentle 0.25s opening fade-in and 0.30s closing fade-out when transitions are active
      if (configuredStyle !== 'none') {
        if (elapsedSec < 0.22) {
          const introFade = 1 - elapsedSec / 0.22;
          ctx.fillStyle = `rgba(11, 14, 20, ${introFade.toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);
        } else if (totalDurationSec - elapsedSec < 0.3) {
          const outroFade = 1 - Math.max(0, totalDurationSec - elapsedSec) / 0.3;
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
