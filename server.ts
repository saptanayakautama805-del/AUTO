import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function escapeXmlForSsml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function formatEdgeRate(rate: number): string {
  const pct = Math.round((rate - 1) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

function formatEdgePitch(pitch: number): string {
  const hz = Math.round((pitch - 1) * 40);
  return hz >= 0 ? `+${hz}Hz` : `${hz}Hz`;
}

function resolveSafeEdgeVoice(requestedVoice: unknown, language: string): string {
  const fallback = language.toLowerCase().includes('english')
    ? 'en-US-AndrewNeural'
    : 'id-ID-GadisNeural';
  if (typeof requestedVoice !== 'string') return fallback;
  const trimmed = requestedVoice.trim();
  if (/^[a-z]{2,3}(-[A-Za-z]{2,4})?-[A-Z]{2}-[A-Za-z0-9-]+Neural$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

async function synthesizeEdgeNeuralTtsOnce(params: {
  text: string;
  voiceName: string;
  rate: number;
  pitch: number;
}): Promise<Buffer> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 8000,
    synthesisTimeoutMs: 15000,
  });
  try {
    await tts.setMetadata(params.voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const safeText = escapeXmlForSsml(params.text);
    const { audioStream } = tts.toStream(safeText, {
      rate: formatEdgeRate(params.rate),
      pitch: formatEdgePitch(params.pitch),
    });
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const merged = Buffer.concat(chunks);
    if (merged.length < 300) {
      throw new Error('Edge TTS mengembalikan audio kosong.');
    }
    return merged;
  } finally {
    tts.close();
  }
}

async function synthesizeEdgeNeuralTts(params: {
  text: string;
  voiceName: string;
  rate: number;
  pitch: number;
}): Promise<Buffer> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await synthesizeEdgeNeuralTtsOnce(params);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Edge TTS gagal memproses suara.');
}

function splitTtsChunks(text: string, maxLen = 175): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const chunks: string[] = [];
  const sentences = cleaned.split(/(?<=[.!?,;:])\s+/);
  let current = '';

  for (const sentence of sentences) {
    if ((current + ' ' + sentence).trim().length <= maxLen) {
      current = (current + ' ' + sentence).trim();
    } else {
      if (current) chunks.push(current);
      if (sentence.length <= maxLen) {
        current = sentence;
      } else {
        const words = sentence.split(/\s+/);
        let part = '';
        for (const w of words) {
          if ((part + ' ' + w).trim().length <= maxLen) {
            part = (part + ' ' + w).trim();
          } else {
            if (part) chunks.push(part);
            part = w.slice(0, maxLen);
          }
        }
        current = part;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function synthesizeGoogleTranslateTts(text: string, langCode: string): Promise<Buffer> {
  const chunks = splitTtsChunks(text, 175);
  if (chunks.length === 0) {
    throw new Error('Teks narasi kosong.');
  }

  const audioParts: Buffer[] = [];
  for (const chunk of chunks) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(
      langCode
    )}&q=${encodeURIComponent(chunk)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Referer: 'https://translate.google.com/',
        },
      });
      if (!resp.ok) {
        throw new Error(`TTS upstream HTTP ${resp.status}`);
      }
      const arrBuf = await resp.arrayBuffer();
      if (arrBuf.byteLength < 200) {
        throw new Error('Respons audio TTS terlalu kecil.');
      }
      audioParts.push(Buffer.from(arrBuf));
    } finally {
      clearTimeout(timer);
    }
  }

  return Buffer.concat(audioParts);
}

const ALLOWED_IMAGE_HOSTS = new Set([
  'image.pollinations.ai',
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'en.wikipedia.org',
  'id.wikipedia.org',
]);

const MAX_TRANSCODE_BYTES = 100 * 1024 * 1024; // 100 MB server fallback limit
const TRANSCODE_TMP_DIR = path.resolve(os.tmpdir(), 'faivs-transcode');

function sanitizeExtHint(raw: unknown): string {
  if (typeof raw !== 'string') return 'bin';
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^[a-z0-9]{2,6}$/.test(cleaned)) return cleaned;
  return 'bin';
}

function runFfmpegTranscode(inputPath: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-i',
      inputPath,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '24',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      '-t',
      '900',
      outputPath,
    ];

    const proc = spawn('ffmpeg', args, { shell: false });
    let stderrTail = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore
        }
        reject(new Error('Konversi video melewati batas waktu 90 detik.'));
      }
    }, 90_000);

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1200);
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg gagal mengonversi video (kode ${code}): ${stderrTail.slice(-240)}`));
      }
    });
  });
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const clean = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const ipVer = net.isIP(clean);
  if (ipVer === 4) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (ipVer === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true;
    }
    if (clean.startsWith('ff')) return true;
    const mappedV4 = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedV4) {
      return isPrivateOrReservedIpv4(mappedV4[1]);
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw Object.assign(new Error('Format URL artikel tidak valid.'), { statusCode: 400 });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Hanya URL HTTP/HTTPS publik yang diizinkan.'), { statusCode: 400 });
  }
  if (parsed.username || parsed.password) {
    throw Object.assign(new Error('URL berkredensial tidak diizinkan.'), { statusCode: 400 });
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw Object.assign(new Error('Akses ke host lokal/internal diblokir demi keamanan.'), { statusCode: 403 });
  }

  const literalIpType = net.isIP(host.replace(/^\[|\]$/g, ''));
  if (literalIpType !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw Object.assign(new Error('Alamat IP privat atau internal tidak diizinkan.'), { statusCode: 403 });
    }
    return parsed;
  }

  let resolved: Array<{ address: string }>;
  try {
    resolved = await dns.lookup(host, { all: true });
  } catch {
    throw Object.assign(new Error('Domain URL artikel tidak dapat dijangkau (DNS gagal).'), { statusCode: 400 });
  }

  if (!Array.isArray(resolved) || resolved.length === 0) {
    throw Object.assign(new Error('Domain URL tidak mengembalikan alamat IP.'), { statusCode: 400 });
  }
  for (const entry of resolved) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw Object.assign(new Error('Domain mengarah ke jaringan privat/lokal dan diblokir.'), { statusCode: 403 });
    }
  }
  return parsed;
}

function decodeHtmlEntitiesBasic(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code) || 32))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractReadableArticleFromHtml(html: string): {
  title: string;
  description: string;
  content: string;
} {
  const ogTitle =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1];
  const tagTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = decodeHtmlEntitiesBasic(ogTitle || tagTitle || '');

  const metaDesc =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    '';
  const description = decodeHtmlEntitiesBasic(metaDesc);

  const articleMatch =
    html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
    html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] ||
    html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ||
    html;

  const cleanedHtml = articleMatch
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ');

  const blockChunks: string[] = [];
  const blockRegex = /<(?:h1|h2|h3|p|li|blockquote)[^>]*>([\s\S]*?)<\/(?:h1|h2|h3|p|li|blockquote)>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRegex.exec(cleanedHtml)) !== null) {
    const plain = decodeHtmlEntitiesBasic(m[1].replace(/<[^>]+>/g, ' '));
    if (plain.length >= 25) {
      blockChunks.push(plain);
    }
    if (blockChunks.join('\n').length >= 14000) break;
  }

  let content = blockChunks.join('\n\n').trim();
  if (content.length < 180) {
    content = decodeHtmlEntitiesBasic(cleanedHtml.replace(/<[^>]+>/g, ' ')).slice(0, 12000);
  }

  return {
    title,
    description,
    content: content.slice(0, 14000),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasElevenLabsEnv: Boolean(process.env.ELEVENLABS_API_KEY?.trim()),
    });
  });

  app.post('/api/tts/edge', async (req, res) => {
    try {
      const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
      const language = typeof req.body?.language === 'string' ? req.body.language : 'Bahasa Indonesia';
      const voiceName = resolveSafeEdgeVoice(req.body?.voice, language);
      const rate = clampNumber(req.body?.rate, 0.6, 1.6, 1.04);
      const pitch = clampNumber(req.body?.pitch, 0.7, 1.3, 1.0);

      const cleanText = rawText.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanText) {
        res.status(400).json({ error: 'Teks narasi tidak boleh kosong.' });
        return;
      }

      const mp3Buffer = await synthesizeEdgeNeuralTts({
        text: cleanText.slice(0, 2000),
        voiceName,
        rate,
        pitch,
      });
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-TTS-Provider', 'edge-tts');
      res.send(mp3Buffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menghasilkan audio Edge TTS.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/tts/elevenlabs', async (req, res) => {
    try {
      const headerKey =
        typeof req.headers['x-elevenlabs-api-key'] === 'string'
          ? req.headers['x-elevenlabs-api-key'].trim()
          : '';
      const apiKey = headerKey || process.env.ELEVENLABS_API_KEY?.trim() || '';
      if (!apiKey) {
        res.status(400).json({
          error: 'API Key ElevenLabs belum diisi. Masukkan di panel ElevenLabs atau Settings.',
        });
        return;
      }

      const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
      const cleanText = rawText.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanText) {
        res.status(400).json({ error: 'Teks narasi tidak boleh kosong.' });
        return;
      }

      const requestedVoiceId = typeof req.body?.voiceId === 'string' ? req.body.voiceId.trim() : '';
      const voiceId = /^[A-Za-z0-9]{10,40}$/.test(requestedVoiceId)
        ? requestedVoiceId
        : '21m00Tcm4TlvDq8ikWAM';

      const requestedModel = typeof req.body?.modelId === 'string' ? req.body.modelId.trim() : '';
      const allowedModels = new Set([
        'eleven_multilingual_v2',
        'eleven_flash_v2_5',
        'eleven_turbo_v2_5',
      ]);
      const modelId = allowedModels.has(requestedModel) ? requestedModel : 'eleven_multilingual_v2';
      const stability = clampNumber(req.body?.stability, 0, 1, 0.45);
      const similarityBoost = clampNumber(req.body?.similarityBoost, 0, 1, 0.78);
      const style = clampNumber(req.body?.style, 0, 1, 0.32);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 24000);
      try {
        const upstream = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
          {
            method: 'POST',
            signal: controller.signal,
            headers: {
              'xi-api-key': apiKey,
              'Content-Type': 'application/json',
              Accept: 'audio/mpeg',
            },
            body: JSON.stringify({
              text: cleanText.slice(0, 2500),
              model_id: modelId,
              voice_settings: {
                stability,
                similarity_boost: similarityBoost,
                style,
                use_speaker_boost: true,
              },
            }),
          }
        );

        if (!upstream.ok) {
          let detail = `ElevenLabs HTTP ${upstream.status}`;
          if (upstream.status === 401) {
            detail = 'API Key ElevenLabs tidak valid atau ditolak (HTTP 401).';
          } else if (upstream.status === 429) {
            detail = 'Kuota ElevenLabs tercapai sementara (HTTP 429).';
          }
          res.status(upstream.status === 401 ? 401 : 502).json({ error: detail });
          return;
        }

        const arrBuf = await upstream.arrayBuffer();
        if (arrBuf.byteLength < 300) {
          res.status(502).json({ error: 'Respons audio ElevenLabs kosong.' });
          return;
        }

        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-TTS-Provider', 'elevenlabs');
        res.send(Buffer.from(arrBuf));
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memanggil ElevenLabs API.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/tts', async (req, res) => {
    try {
      const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
      const language = typeof req.body?.language === 'string' ? req.body.language : 'Bahasa Indonesia';
      const langCode = language.toLowerCase().includes('english') ? 'en' : 'id';

      const cleanText = rawText.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanText) {
        res.status(400).json({ error: 'Teks narasi tidak boleh kosong.' });
        return;
      }

      // Prefer natural Microsoft Edge Neural TTS first; fallback to Google Translate TTS
      try {
        const edgeBuffer = await synthesizeEdgeNeuralTts({
          text: cleanText.slice(0, 1800),
          voiceName: resolveSafeEdgeVoice(req.body?.voice, language),
          rate: clampNumber(req.body?.rate, 0.6, 1.6, 1.04),
          pitch: clampNumber(req.body?.pitch, 0.7, 1.3, 1.0),
        });
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-TTS-Provider', 'edge-tts');
        res.send(edgeBuffer);
        return;
      } catch {
        // Fallback below
      }

      const mp3Buffer = await synthesizeGoogleTranslateTts(cleanText.slice(0, 1600), langCode);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-TTS-Provider', 'free-tts');
      res.send(mp3Buffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menghasilkan audio TTS.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/image-proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Parameter url wajib diisi.' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'URL tidak valid.' });
      return;
    }

    if (parsed.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.has(parsed.hostname)) {
      res.status(403).json({ error: 'Host gambar tidak diizinkan.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        headers: {
          'User-Agent': 'FreeAIVideoStudio/1.0',
          Accept: 'image/*,*/*;q=0.8',
        },
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Upstream HTTP ${upstream.status}` });
        return;
      }
      const ct = upstream.headers.get('content-type') || '';
      if (!ct.startsWith('image/')) {
        res.status(415).json({ error: 'Respons bukan file gambar.' });
        return;
      }
      const arr = await upstream.arrayBuffer();
      if (arr.byteLength < 1000) {
        res.status(502).json({ error: 'File gambar kosong.' });
        return;
      }
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(Buffer.from(arr));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengambil gambar.';
      res.status(502).json({ error: message });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/extract-url', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'URL artikel wajib diisi.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 11000);

    try {
      let currentUrl = await assertSafePublicUrl(rawUrl);
      let upstream: Response | null = null;

      for (let hop = 0; hop < 4; hop++) {
        const resp = await fetch(currentUrl.toString(), {
          signal: controller.signal,
          redirect: 'manual',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (compatible; FreeAIVideoStudio/1.0; +https://github.com/features)',
            Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
          },
        });

        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          if (!loc) {
            throw Object.assign(new Error('Redirect tanpa tujuan.'), { statusCode: 502 });
          }
          const nextUrl = new URL(loc, currentUrl).toString();
          currentUrl = await assertSafePublicUrl(nextUrl);
          continue;
        }

        upstream = resp;
        break;
      }

      if (!upstream) {
        res.status(502).json({ error: 'Terlalu banyak redirect pada URL artikel.' });
        return;
      }

      if (!upstream.ok) {
        res.status(502).json({ error: `Situs mengembalikan HTTP ${upstream.status}.` });
        return;
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (ct && !ct.includes('text/html') && !ct.includes('text/plain') && !ct.includes('xhtml')) {
        res.status(415).json({ error: 'URL bukan halaman artikel/teks (mis. biner atau PDF langsung).' });
        return;
      }

      const maxBytes = 2 * 1024 * 1024;
      let rawText = '';
      if (upstream.body) {
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            received += value.byteLength;
            rawText += decoder.decode(value, { stream: true });
            if (received >= maxBytes) {
              await reader.cancel().catch(() => undefined);
              break;
            }
          }
        }
        rawText += decoder.decode();
      } else {
        rawText = (await upstream.text()).slice(0, maxBytes);
      }

      const extracted = ct.includes('text/plain')
        ? {
            title: currentUrl.hostname,
            description: '',
            content: rawText.slice(0, 14000).trim(),
          }
        : extractReadableArticleFromHtml(rawText);

      if (!extracted.content || extracted.content.length < 60) {
        res.status(422).json({
          error: 'Tidak cukup teks artikel terbaca dari halaman ini (kemungkinan halaman memakai proteksi JS penuh).',
        });
        return;
      }

      const wordCount = extracted.content.split(/\s+/).filter(Boolean).length;
      res.json({
        url: currentUrl.toString(),
        title: extracted.title || currentUrl.hostname,
        description: extracted.description,
        content: extracted.content,
        wordCount,
      });
    } catch (err: unknown) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'statusCode' in err &&
        typeof (err as { statusCode?: number }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 502;
      const msg = err instanceof Error ? err.message : 'Gagal mengekstrak konten artikel.';
      res.status(status).json({ error: msg });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/video/transcode', async (req, res) => {
    const contentLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_TRANSCODE_BYTES) {
      res.status(413).json({
        error:
          'Ukuran file melebihi batas konversi otomatis server (100 MB). Untuk file besar hingga 2 GB, gunakan MP4/WebM/MOV standar agar diproses langsung di browser.',
      });
      return;
    }

    const ext = sanitizeExtHint(req.headers['x-file-ext']);
    const jobId = randomUUID();
    const inPath = path.resolve(TRANSCODE_TMP_DIR, `${jobId}.${ext}`);
    const outPath = path.resolve(TRANSCODE_TMP_DIR, `${jobId}.mp4`);

    if (!inPath.startsWith(TRANSCODE_TMP_DIR + path.sep) || !outPath.startsWith(TRANSCODE_TMP_DIR + path.sep)) {
      res.status(400).json({ error: 'Path sementara tidak valid.' });
      return;
    }

    try {
      await fs.promises.mkdir(TRANSCODE_TMP_DIR, { recursive: true });

      const writtenBytes = await new Promise<number>((resolve, reject) => {
        const ws = fs.createWriteStream(inPath);
        let total = 0;
        let aborted = false;

        req.on('data', (chunk: Buffer) => {
          if (aborted) return;
          total += chunk.length;
          if (total > MAX_TRANSCODE_BYTES) {
            aborted = true;
            ws.destroy();
            req.destroy();
            reject(Object.assign(new Error('PAYLOAD_TOO_LARGE'), { statusCode: 413 }));
            return;
          }
          if (!ws.write(chunk)) {
            req.pause();
            ws.once('drain', () => req.resume());
          }
        });

        req.on('end', () => {
          if (!aborted) ws.end();
        });

        req.on('error', (err) => {
          if (!aborted) {
            aborted = true;
            ws.destroy();
            reject(err);
          }
        });

        ws.on('finish', () => {
          if (!aborted) resolve(total);
        });

        ws.on('error', (err) => {
          if (!aborted) {
            aborted = true;
            reject(err);
          }
        });
      });

      if (writtenBytes < 512) {
        res.status(400).json({ error: 'File video kosong atau terlalu kecil.' });
        return;
      }

      await runFfmpegTranscode(inPath, outPath);

      const stat = await fs.promises.stat(outPath);
      if (stat.size < 512) {
        res.status(422).json({ error: 'Hasil konversi video kosong.' });
        return;
      }

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'no-store');

      await new Promise<void>((resolve, reject) => {
        const rs = fs.createReadStream(outPath);
        rs.on('error', reject);
        res.on('close', resolve);
        rs.on('end', resolve);
        rs.pipe(res);
      });
    } catch (err: unknown) {
      const status =
        typeof err === 'object' && err !== null && 'statusCode' in err && (err as { statusCode?: number }).statusCode === 413
          ? 413
          : 422;
      if (!res.headersSent) {
        const msg =
          status === 413
            ? 'Ukuran file melebihi batas konversi otomatis server (100 MB). Gunakan MP4/WebM/MOV untuk file hingga 2 GB.'
            : err instanceof Error
              ? err.message
              : 'Gagal mengonversi format video.';
        res.status(status).json({ error: msg });
      }
    } finally {
      await Promise.allSettled([
        fs.promises.unlink(inPath),
        fs.promises.unlink(outPath),
      ]);
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Free AI Video Studio listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
