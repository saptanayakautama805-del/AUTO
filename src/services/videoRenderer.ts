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
    ['#0D111A', '#1A2234', '#E5484D'],
    ['#0F141D', '#1B2538', '#F59E0B'],
    ['#11131E', '#20263D', '#3B82F6'],
    ['#0C161B', '#152B33', '#10B981'],
  ];
  const [c1, c2, accent] = palettes[sceneIndex % palettes.length];
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient glow
  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.36,
    width * 0.04,
    width * 0.5,
    height * 0.36,
    width * 0.55
  );
  glow.addColorStop(0, `${accent}26`);
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 1;
  const step = Math.round(width / 10);
  const drift = enableKenBurns ? progress * 20 : 0;
  for (let gx = -step; gx < width + step; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx + drift, 0);
    ctx.lineTo(gx + drift, height);
    ctx.stroke();
  }

  ctx.save();
  const centerY = height * 0.38;
  ctx.fillStyle = accent;
  const badgeFont = Math.round(Math.min(width, height) * 0.032);
  ctx.font = `600 ${badgeFont}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'center';
  ctx.fillText(`ADEGAN ${String(sceneIndex + 1).padStart(2, '0')}`, width / 2, centerY - badgeFont * 1.9);

  ctx.fillStyle = '#F8FAFC';
  const titleSize = Math.round(Math.min(width, height) * 0.055);
  ctx.font = `700 ${titleSize}px "Plus Jakarta Sans", sans-serif`;
  const titleLines = wrapTextLines(ctx, scene.title || `Scene ${sceneIndex + 1}`, width * 0.8).slice(0, 2);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, width / 2, centerY + idx * (titleSize * 1.25));
  });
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
  hasVoiceAudio: boolean
): AudioNode[] {
  if (mood === 'none') return [];

  const createdNodes: AudioNode[] = [];
  const masterGain = audioCtx.createGain();
  const baseLevel = hasVoiceAudio ? 0.06 : 0.14;
  masterGain.gain.setValueAtTime(0.001, audioCtx.currentTime);
  masterGain.gain.linearRampToValueAtTime(baseLevel, audioCtx.currentTime + 0.6);
  masterGain.gain.setValueAtTime(
    baseLevel,
    Math.max(audioCtx.currentTime + 0.6, audioCtx.currentTime + totalDurationSec - 0.8)
  );
  masterGain.gain.linearRampToValueAtTime(0.001, audioCtx.currentTime + totalDurationSec);

  const filter = audioCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = mood === 'upbeat' ? 1400 : mood === 'lofi' ? 950 : 720;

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

  const chords = progressions[mood];
  const stepSec = mood === 'upbeat' ? 2.0 : 4.0;
  const origin = audioCtx.currentTime + 0.05;

  for (let t = 0, chordIdx = 0; t < totalDurationSec; t += stepSec, chordIdx++) {
    const chord = chords[chordIdx % chords.length];
    const dur = Math.min(stepSec, totalDurationSec - t);

    chord.forEach((freq) => {
      const osc = audioCtx.createOscillator();
      const noteGain = audioCtx.createGain();
      osc.type = mood === 'upbeat' ? 'triangle' : 'sine';
      osc.frequency.value = freq;

      noteGain.gain.setValueAtTime(0.001, origin + t);
      noteGain.gain.linearRampToValueAtTime(0.22, origin + t + 0.15);
      noteGain.gain.exponentialRampToValueAtTime(0.001, origin + t + dur);

      osc.connect(noteGain);
      noteGain.connect(masterGain);
      osc.start(origin + t);
      osc.stop(origin + t + dur + 0.05);
      createdNodes.push(osc, noteGain);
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

  const audioCtx = new AudioContext();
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
      source.connect(audioDest);
      source.start(audioStartOrigin + item.startSec);
      scheduledSources.push(source);
    }
  }

  // Schedule procedural free background music bed
  scheduleBackgroundMusicBed(
    audioCtx,
    audioDest,
    params.options.musicMood || 'ambient',
    totalDurationSec,
    hasVoiceAudio
  );

  const drawSingleScene = (item: PreparedScene, progress: number) => {
    if (item.image) {
      drawCoverImage(
        ctx,
        item.image,
        width,
        height,
        progress,
        item.index,
        params.options.enableKenBurns
      );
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
