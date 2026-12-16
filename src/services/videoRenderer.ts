import { AspectRatio, MusicMood, RenderOptions, RenderResult, SceneSegment } from '../types/studio';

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

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number,
  progress: number,
  sceneIndex: number,
  enableKenBurns: boolean
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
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

  let scale = 1.0;
  let offsetX = 0;
  let offsetY = 0;

  if (enableKenBurns) {
    const mode = sceneIndex % 4;
    if (mode === 0) {
      scale = 1.0 + progress * 0.09;
    } else if (mode === 1) {
      scale = 1.09 - progress * 0.09;
    } else if (mode === 2) {
      scale = 1.06;
      offsetX = (progress - 0.5) * width * 0.045;
    } else {
      scale = 1.06;
      offsetY = (0.5 - progress) * height * 0.045;
    }
  }

  const drawW = baseW * scale;
  const drawH = baseH * scale;
  const x = (width - drawW) / 2 + offsetX;
  const y = (height - drawH) / 2 + offsetY;

  ctx.drawImage(img, x, y, drawW, drawH);
}

function drawFallbackSceneCard(
  ctx: CanvasRenderingContext2D,
  scene: SceneSegment,
  sceneIndex: number,
  width: number,
  height: number,
  progress: number,
  enableKenBurns: boolean
) {
  const palettes = [
    ['#10192D', '#243B6B', '#E5484D', '#F59E0B'],
    ['#18132B', '#31235E', '#38BDF8', '#A855F7'],
    ['#0E2228', '#164552', '#10B981', '#FBBF24'],
    ['#241118', '#4A1D2B', '#F97316', '#E5484D'],
  ];
  const [c1, c2, accentA, accentB] = palettes[sceneIndex % palettes.length];
  const motion = enableKenBurns ? progress : 0.35;

  // Rich atmospheric gradient sky/backdrop
  const grad = ctx.createLinearGradient(0, 0, width * 0.85, height);
  grad.addColorStop(0, c1);
  grad.addColorStop(0.55, c2);
  grad.addColorStop(1, '#090D16');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Moving dual aurora glows
  const glow1X = width * (0.25 + motion * 0.45);
  const glow1Y = height * (0.28 + Math.sin(motion * Math.PI) * 0.08);
  const g1 = ctx.createRadialGradient(glow1X, glow1Y, width * 0.03, glow1X, glow1Y, width * 0.58);
  g1.addColorStop(0, `${accentA}55`);
  g1.addColorStop(1, 'transparent');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, width, height);

  const glow2X = width * (0.78 - motion * 0.35);
  const glow2Y = height * 0.62;
  const g2 = ctx.createRadialGradient(glow2X, glow2Y, width * 0.02, glow2X, glow2Y, width * 0.5);
  g2.addColorStop(0, `${accentB}42`);
  g2.addColorStop(1, 'transparent');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, width, height);

  // Perspective dynamic horizon / motion waves
  ctx.save();
  for (let wIdx = 0; wIdx < 4; wIdx++) {
    ctx.beginPath();
    const baseY = height * (0.48 + wIdx * 0.075);
    const amp = Math.min(width, height) * (0.035 + wIdx * 0.008);
    const phase = motion * Math.PI * 2 + wIdx * 1.1 + sceneIndex;
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += Math.max(16, Math.round(width / 32))) {
      const y = baseY + Math.sin((x / width) * Math.PI * 2.5 + phase) * amp;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = wIdx % 2 === 0 ? `${accentA}18` : `${accentB}14`;
    ctx.fill();
    ctx.strokeStyle = wIdx === 0 ? `${accentA}66` : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = wIdx === 0 ? 2 : 1;
    ctx.stroke();
  }

  // Animated focal emblem rings in upper visual zone
  const cx = width * 0.5;
  const cy = height * 0.36;
  const baseR = Math.min(width, height) * 0.16;
  for (let rIdx = 0; rIdx < 3; rIdx++) {
    const r = baseR * (0.72 + rIdx * 0.42 + Math.sin(motion * Math.PI * 2 + rIdx) * 0.06);
    ctx.beginPath();
    ctx.arc(cx, cy, r, motion * 1.4 + rIdx, motion * 1.4 + rIdx + Math.PI * 1.45);
    ctx.strokeStyle = rIdx === 0 ? accentA : rIdx === 1 ? accentB : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 3 - rIdx * 0.6;
    ctx.stroke();
  }

  // Drifting ambient light particles
  for (let p = 0; p < 18; p++) {
    const px = ((p * 173 + sceneIndex * 89 + motion * 190) % width);
    const py = ((p * 241 + sceneIndex * 53 - motion * 140 + height * 2) % (height * 0.85));
    const pr = 2 + (p % 4) * 1.4;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fillStyle = p % 2 === 0 ? 'rgba(255,255,255,0.38)' : `${accentB}77`;
    ctx.fill();
  }

  // Scene topic visual headline subtly anchored above center
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  const titleSize = Math.round(Math.min(width, height) * 0.045);
  ctx.font = `700 ${titleSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  const titleLines = wrapTextLines(ctx, scene.title || `Adegan ${sceneIndex + 1}`, width * 0.78).slice(0, 2);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, width / 2, cy - ((titleLines.length - 1) * titleSize * 0.55) + idx * (titleSize * 1.2));
  });
  ctx.restore();
}

function drawSceneCornerTag(
  ctx: CanvasRenderingContext2D,
  sceneIndex: number,
  totalScenes: number,
  sceneTitle: string,
  width: number,
  height: number
) {
  ctx.save();
  const fontSize = Math.max(12, Math.round(Math.min(width, height) * 0.022));
  ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;
  const tagText = `${String(sceneIndex + 1).padStart(2, '0')}/${String(totalScenes).padStart(2, '0')} · ${String(sceneTitle || 'ADEGAN').slice(0, 24).toUpperCase()}`;
  const tw = ctx.measureText(tagText).width;
  const padX = Math.round(fontSize * 0.85);
  const boxW = Math.min(width * 0.7, tw + padX * 2);
  const boxH = Math.round(fontSize * 1.9);
  const x = Math.round(width * 0.045);
  const y = Math.round(height * 0.032);

  ctx.fillStyle = 'rgba(11, 14, 20, 0.72)';
  drawRoundedRect(ctx, x, y, boxW, boxH, 6);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(tagText, x + padX, y + boxH / 2);
  ctx.restore();
}

function drawHookBanner(
  ctx: CanvasRenderingContext2D,
  hookHeadline: string,
  width: number,
  height: number,
  elapsedSec: number
) {
  if (!hookHeadline.trim() || elapsedSec > 3.5) return;

  const alpha = elapsedSec < 0.25 ? elapsedSec / 0.25 : elapsedSec > 3.0 ? Math.max(0, (3.5 - elapsedSec) / 0.5) : 1;
  ctx.save();
  ctx.globalAlpha = alpha;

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
  const boxY = Math.round(height * 0.08);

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
  ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const label = `SUBSCRIBE · ${ctaText}`;
  const textW = ctx.measureText(label).width;
  const boxW = Math.min(width * 0.9, textW + fontSize * 2.2);
  const boxH = fontSize * 2.2;
  const boxX = (width - boxW) / 2;
  const boxY = Math.round(height * 0.12);

  ctx.fillStyle = 'rgba(11, 14, 20, 0.88)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 10);
  ctx.fill();
  ctx.strokeStyle = '#E5484D';
  ctx.lineWidth = 2;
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
  sceneProgress: number
) {
  if (!options.showSubtitles || !text.trim()) return;

  // Progressive kinetic chunking for Shorts/FYP readability (shows active 8-12 word window)
  const allWords = text.trim().split(/\s+/).filter(Boolean);
  const chunkSize = width < height ? 7 : 12;
  const totalChunks = Math.max(1, Math.ceil(allWords.length / chunkSize));
  const activeChunkIdx = Math.min(totalChunks - 1, Math.floor(sceneProgress * totalChunks));
  const chunkWords = allWords.slice(activeChunkIdx * chunkSize, (activeChunkIdx + 1) * chunkSize);
  const displayText = chunkWords.join(' ');

  const sizeMultiplier =
    options.subtitleFontSize === 'sm' ? 0.03 : options.subtitleFontSize === 'lg' ? 0.044 : 0.036;
  const fontSize = Math.max(
    20,
    Math.round(Math.min(width, height) * sizeMultiplier * (width > height ? 1.05 : 1.08))
  );

  ctx.save();
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxTextWidth = width * 0.84;
  const lines = wrapTextLines(ctx, displayText, maxTextWidth).slice(0, 3);
  const lineHeight = fontSize * 1.32;
  const paddingX = Math.round(fontSize * 0.85);
  const paddingY = Math.round(fontSize * 0.5);

  let widest = 0;
  for (const line of lines) {
    widest = Math.max(widest, ctx.measureText(line).width);
  }

  const boxW = Math.min(width * 0.92, widest + paddingX * 2);
  const boxH = lines.length * lineHeight + paddingY * 2;
  const boxX = (width - boxW) / 2;
  const boxY =
    options.subtitlePosition === 'center'
      ? Math.round(height * 0.62 - boxH / 2)
      : height - boxH - Math.round(height * 0.065);

  ctx.fillStyle = 'rgba(11, 14, 20, 0.82)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 12);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  lines.forEach((line, idx) => {
    const ty = boxY + paddingY + lineHeight * (idx + 0.5);
    ctx.fillText(line, width / 2, ty);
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
  const baseLevel = hasVoiceAudio ? 0.1 : 0.28;
  masterGain.gain.setValueAtTime(0.001, audioCtx.currentTime);
  masterGain.gain.linearRampToValueAtTime(baseLevel, audioCtx.currentTime + 0.4);
  masterGain.gain.setValueAtTime(
    baseLevel,
    Math.max(audioCtx.currentTime + 0.4, audioCtx.currentTime + totalDurationSec - 0.6)
  );
  masterGain.gain.linearRampToValueAtTime(0.001, audioCtx.currentTime + totalDurationSec);

  const filter = audioCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = effectiveMood === 'upbeat' ? 2200 : effectiveMood === 'lofi' ? 1650 : 1450;

  masterGain.connect(filter);
  filter.connect(audioDest);
  createdNodes.push(masterGain, filter);

  // Copyright-free procedural chord progression (C minor -> Ab -> Fm -> G)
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
  const stepSec = effectiveMood === 'upbeat' ? 2.0 : 4.0;
  const origin = audioCtx.currentTime + 0.05;

  for (let t = 0, chordIdx = 0; t < totalDurationSec; t += stepSec, chordIdx++) {
    const chord = chords[chordIdx % chords.length];
    const dur = Math.min(stepSec, totalDurationSec - t);

    chord.forEach((freq) => {
      const osc = audioCtx.createOscillator();
      const noteGain = audioCtx.createGain();
      osc.type = effectiveMood === 'upbeat' ? 'triangle' : 'sine';
      osc.frequency.value = freq;

      noteGain.gain.setValueAtTime(0.001, origin + t);
      noteGain.gain.linearRampToValueAtTime(0.24, origin + t + 0.15);
      noteGain.gain.exponentialRampToValueAtTime(0.001, origin + t + dur);

      osc.connect(noteGain);
      noteGain.connect(masterGain);
      osc.start(origin + t);
      osc.stop(origin + t + dur + 0.05);
      createdNodes.push(osc, noteGain);
    });
  }

  // Subtle audible transition chime at each scene change so viewers hear pacing clearly
  sceneStartsSec.forEach((startSec, idx) => {
    if (idx === 0) return;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, origin + startSec);
    osc.frequency.exponentialRampToValueAtTime(659.25, origin + startSec + 0.14);
    g.gain.setValueAtTime(0.001, origin + startSec);
    g.gain.linearRampToValueAtTime(hasVoiceAudio ? 0.08 : 0.18, origin + startSec + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, origin + startSec + 0.25);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(origin + startSec);
    osc.stop(origin + startSec + 0.28);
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
  drawFallbackSceneCard(ctx, scene, sceneIndex, width, height, 0.35, false);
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

  // Base background
  if (params.backgroundImageUrl) {
    try {
      const img = await loadImage(params.backgroundImageUrl);
      drawCoverImage(ctx, img, width, height, 0.25, 0, false);
    } catch {
      const g = ctx.createLinearGradient(0, 0, width, height);
      g.addColorStop(0, '#0B0E14');
      g.addColorStop(1, '#1E2638');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
    }
  } else {
    const g = ctx.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, '#0B0E14');
    g.addColorStop(1, '#1D2436');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }

  // Dark contrast gradient scrim for readability
  const scrim = ctx.createLinearGradient(0, height * 0.2, 0, height);
  scrim.addColorStop(0, 'rgba(11, 14, 20, 0.25)');
  scrim.addColorStop(0.65, 'rgba(11, 14, 20, 0.78)');
  scrim.addColorStop(1, 'rgba(11, 14, 20, 0.94)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, width, height);

  // Subtle crimson border frame
  ctx.strokeStyle = 'rgba(229, 72, 77, 0.65)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, width - 8, height - 8);

  // Main high-CTR text
  const headline = (params.thumbnailText || params.title || 'WAJIB TONTON').toUpperCase();
  const mainSize = Math.round(Math.min(width, height) * 0.105);
  ctx.font = `700 ${mainSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const marginX = Math.round(width * 0.065);
  const lines = wrapTextLines(ctx, headline, width * 0.86).slice(0, 3);
  const lh = mainSize * 1.12;
  const blockStartY = height - Math.round(height * 0.14) - (lines.length - 1) * lh;

  // Crimson accent rule above headline
  ctx.fillStyle = '#E5484D';
  ctx.fillRect(marginX, blockStartY - mainSize - 18, Math.round(width * 0.14), 8);

  lines.forEach((line, idx) => {
    const y = blockStartY + idx * lh;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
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

  const audioCtx = params.audioContext && params.audioContext.state !== 'closed'
    ? params.audioContext
    : new AudioContext();
  const audioDest = audioCtx.createMediaStreamDestination();

  interface PreparedScene {
    scene: SceneSegment;
    index: number;
    image: HTMLImageElement | null;
    audioBuffer: AudioBuffer | null;
    durationSec: number;
    startSec: number;
    endSec: number;
  }

  const prepared: PreparedScene[] = [];
  let timelineCursor = 0;
  let hasVoiceAudio = false;

  for (let i = 0; i < params.scenes.length; i++) {
    const s = params.scenes[i];
    let img: HTMLImageElement | null = null;
    if (s.imageDataUrl) {
      try {
        img = await loadImage(s.imageDataUrl);
      } catch {
        img = null;
      }
    }

    let audioBuffer: AudioBuffer | null = null;
    if (s.audioDataUrl) {
      try {
        const resp = await fetch(s.audioDataUrl);
        const arr = await resp.arrayBuffer();
        audioBuffer = await audioCtx.decodeAudioData(arr);
        hasVoiceAudio = true;
      } catch {
        audioBuffer = null;
      }
    }

    const durationSec = audioBuffer
      ? Math.max(1.5, audioBuffer.duration)
      : Math.max(2, s.audioDurationSec || s.durationSec || 6);

    prepared.push({
      scene: s,
      index: i,
      image: img,
      audioBuffer,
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
    videoBitsPerSecond: params.options.resolution === '1080p' ? 5_000_000 : 2_800_000,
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

  const audioStartOrigin = audioCtx.currentTime + 0.08;
  const scheduledSources: AudioBufferSourceNode[] = [];
  for (const item of prepared) {
    if (item.audioBuffer) {
      const source = audioCtx.createBufferSource();
      source.buffer = item.audioBuffer;
      const voiceGain = audioCtx.createGain();
      voiceGain.gain.value = 1.15;
      source.connect(voiceGain);
      voiceGain.connect(audioDest);
      source.start(audioStartOrigin + item.startSec);
      scheduledSources.push(source);
    }
  }

  // Schedule procedural free background music bed + subtle transition cues
  scheduleBackgroundMusicBed(
    audioCtx,
    audioDest,
    params.options.musicMood || 'ambient',
    totalDurationSec,
    hasVoiceAudio,
    prepared.map((p) => p.startSec)
  );

  const drawSingleScene = (item: PreparedScene, progress: number) => {
    if (item.image && item.scene.imageSource !== 'canvas-card') {
      drawCoverImage(
        ctx,
        item.image,
        width,
        height,
        progress,
        item.index,
        params.options.enableKenBurns
      );
      // Light bottom scrim for subtitle readability without darkening the scene imagery
      const bottomScrim = ctx.createLinearGradient(0, height * 0.68, 0, height);
      bottomScrim.addColorStop(0, 'rgba(11, 14, 20, 0)');
      bottomScrim.addColorStop(1, 'rgba(11, 14, 20, 0.55)');
      ctx.fillStyle = bottomScrim;
      ctx.fillRect(0, height * 0.68, width, height * 0.32);
    } else {
      drawFallbackSceneCard(
        ctx,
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

      ctx.fillStyle = '#0B0E14';
      ctx.fillRect(0, 0, width, height);

      const crossfadeSec = 0.35;
      if (params.options.enableCrossfade && activeIdx > 0 && sceneElapsed < crossfadeSec) {
        const prev = prepared[activeIdx - 1];
        const blend = sceneElapsed / crossfadeSec;
        ctx.save();
        ctx.globalAlpha = 1 - blend;
        drawSingleScene(prev, 1);
        ctx.globalAlpha = blend;
        drawSingleScene(current, sceneProgress);
        ctx.restore();
      } else {
        drawSingleScene(current, sceneProgress);
      }

      // Subtle corner scene indicator
      drawSceneCornerTag(ctx, activeIdx, prepared.length, current.scene.title, width, height);

      // 3-second viral hook banner at start of video
      if (params.options.showHookBanner) {
        drawHookBanner(ctx, params.options.hookHeadline, width, height, elapsedSec);
      }

      // Subscribe CTA banner on final scene
      const isFinalScene = activeIdx === prepared.length - 1 || current.scene.role === 'cta';
      if (params.options.showSubscribeCta && isFinalScene) {
        drawSubscribeCta(ctx, params.options.ctaText, width, height);
      }

      // Progressive FYP captions
      drawSubtitles(ctx, current.scene.narration, width, height, params.options, sceneProgress);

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
