import type { FFmpeg } from '@ffmpeg/ffmpeg';

let ffmpegInstance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;
let activeProgressCb: ((pct: number) => void) | null = null;

const CORE_VERSION = '0.12.6';
const CORE_CDN_BASES = [
  `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
  `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
];

async function getLoadedFfmpeg(): Promise<FFmpeg> {
  if (ffmpegInstance && ffmpegInstance.loaded) {
    return ffmpegInstance;
  }
  if (loadPromise) {
    return loadPromise;
  }

  loadPromise = (async () => {
    const [{ FFmpeg: FFmpegClass }, { toBlobURL }] = await Promise.all([
      import('@ffmpeg/ffmpeg'),
      import('@ffmpeg/util'),
    ]);

    const instance = new FFmpegClass();
    instance.on('progress', ({ progress }) => {
      if (activeProgressCb && Number.isFinite(progress)) {
        activeProgressCb(Math.max(0, Math.min(99, Math.round(progress * 100))));
      }
    });

    let lastErr: unknown;
    for (const base of CORE_CDN_BASES) {
      try {
        const coreURL = await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript');
        const wasmURL = await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm');
        await instance.load({ coreURL, wasmURL });
        ffmpegInstance = instance;
        return instance;
      } catch (err) {
        lastErr = err;
      }
    }

    throw new Error(
      `Gagal memuat modul FFmpeg.wasm di browser (${
        lastErr instanceof Error ? lastErr.message : 'Koneksi CDN terputus'
      }). Pastikan koneksi internet aktif.`
    );
  })().finally(() => {
    loadPromise = null;
  });

  return loadPromise;
}

export async function transcodeExoticVideoInBrowser(
  file: File,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const maxBytes = 250 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(
      'Ukuran file melebihi batas konversi FFmpeg.wasm di browser (250 MB). Gunakan MP4/WebM/MOV untuk file hingga 2 GB.'
    );
  }

  const ffmpeg = await getLoadedFfmpeg();
  const extMatch = file.name.toLowerCase().match(/\.([a-z0-9]{2,6})$/);
  const ext = extMatch?.[1] || 'bin';
  const inputName = `input_src.${ext}`;
  const outputName = 'output_std.mp4';

  activeProgressCb = onProgress || null;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await ffmpeg.writeFile(inputName, bytes);

    const exitCode = await ffmpeg.exec([
      '-i',
      inputName,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '25',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      outputName,
    ]);

    if (exitCode !== 0) {
      throw new Error(`FFmpeg.wasm gagal mengonversi format .${ext.toUpperCase()} (kode ${exitCode}).`);
    }

    const outData = await ffmpeg.readFile(outputName);
    const outBytes = outData instanceof Uint8Array ? outData : new TextEncoder().encode(String(outData));
    const copy = new Uint8Array(outBytes.byteLength);
    copy.set(outBytes);
    const blob = new Blob([copy.buffer], { type: 'video/mp4' });
    if (blob.size < 512) {
      throw new Error('Hasil konversi FFmpeg.wasm kosong.');
    }
    onProgress?.(100);
    return blob;
  } finally {
    activeProgressCb = null;
    await Promise.allSettled([
      ffmpeg.deleteFile(inputName),
      ffmpeg.deleteFile(outputName),
    ]);
  }
}

export async function convertVideoBlobToMp4InBrowser(
  sourceBlob: Blob,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  if (sourceBlob.type.includes('mp4')) {
    return sourceBlob;
  }

  const ffmpeg = await getLoadedFfmpeg();
  const inputExt = sourceBlob.type.includes('quicktime') ? 'mov' : 'webm';
  const inputName = `render_in.${inputExt}`;
  const outputName = 'render_out.mp4';

  activeProgressCb = onProgress || null;
  try {
    const bytes = new Uint8Array(await sourceBlob.arrayBuffer());
    await ffmpeg.writeFile(inputName, bytes);

    const exitCode = await ffmpeg.exec([
      '-i',
      inputName,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '22',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-movflags',
      '+faststart',
      outputName,
    ]);

    if (exitCode !== 0) {
      throw new Error(`Konversi WebM ke MP4 gagal (kode ${exitCode}).`);
    }

    const outData = await ffmpeg.readFile(outputName);
    const outBytes = outData instanceof Uint8Array ? outData : new TextEncoder().encode(String(outData));
    const copy = new Uint8Array(outBytes.byteLength);
    copy.set(outBytes);
    const mp4Blob = new Blob([copy.buffer], { type: 'video/mp4' });
    if (mp4Blob.size < 512) {
      throw new Error('Hasil konversi MP4 kosong.');
    }
    onProgress?.(100);
    return mp4Blob;
  } finally {
    activeProgressCb = null;
    await Promise.allSettled([
      ffmpeg.deleteFile(inputName),
      ffmpeg.deleteFile(outputName),
    ]);
  }
}

export async function convertVideoBlobToMp4Best(
  sourceBlob: Blob,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  if (sourceBlob.type.includes('mp4')) {
    onProgress?.(100);
    return sourceBlob;
  }

  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');
  const serverMaxBytes = 95 * 1024 * 1024;

  // Prefer fast native server FFmpeg transcode when running with Express backend
  if (!isStaticHost && sourceBlob.size > 512 && sourceBlob.size <= serverMaxBytes) {
    try {
      onProgress?.(18);
      const extHint = sourceBlob.type.includes('quicktime') ? 'mov' : 'webm';
      const resp = await fetch('/api/video/transcode', {
        method: 'POST',
        headers: {
          'Content-Type': sourceBlob.type || 'video/webm',
          'X-File-Ext': extHint,
        },
        body: sourceBlob,
      });
      if (resp.ok) {
        onProgress?.(82);
        const mp4Blob = await resp.blob();
        if (mp4Blob.size >= 512) {
          onProgress?.(100);
          return mp4Blob.type.includes('mp4')
            ? mp4Blob
            : new Blob([mp4Blob], { type: 'video/mp4' });
        }
      }
    } catch {
      // Fallback transparently to browser FFmpeg.wasm below
    }
  }

  return convertVideoBlobToMp4InBrowser(sourceBlob, onProgress);
}
