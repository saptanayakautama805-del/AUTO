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
import { GoogleGenAI } from '@google/genai';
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
  'api.openverse.org',
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
  'commons.wikimedia.org',
  'en.wikipedia.org',
  'id.wikipedia.org',
  'images-assets.nasa.gov',
]);

function isAllowedMediaHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (ALLOWED_IMAGE_HOSTS.has(h)) return true;
  if (h === 'archive.org' || h.endsWith('.archive.org')) return true;
  if (h.endsWith('.nasa.gov')) return true;
  if (h.endsWith('.wikimedia.org')) return true;
  return false;
}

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
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '21',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '44100',
      '-ac',
      '2',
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
        reject(new Error('Konversi video melewati batas waktu 180 detik.'));
      }
    }, 180_000);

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

interface ServerSearchResultItem {
  title: string;
  url: string;
  source: string;
  engine: string;
  snippet?: string;
  publishedAt?: string;
  domain?: string;
  relevanceScore?: number;
  citationCount?: number;
  authorityTier?: 'tier1' | 'tier2' | 'tier3';
  isVerifiedConsensus?: boolean;
  corroboratedDomains?: number;
  citationLabel?: string;
}

interface VerifiedConsensusFact {
  text: string;
  citationTags: string[];
  corroboratedBy: string[];
  authorityTier: 'tier1' | 'tier2' | 'tier3';
  consensusLevel: 'high' | 'medium' | 'single';
}

function extractDomainSafe(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function stripXmlCdataAndTags(raw: string): string {
  const decoded = decodeHtmlEntitiesBasic(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
  return decoded.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseRssItems(xml: string, engineLabel: string, maxItems = 5): ServerSearchResultItem[] {
  const items: ServerSearchResultItem[] = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRegex.exec(xml)) !== null) {
    const block = m[1];
    const titleRaw = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
    const linkRaw = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '';
    const descRaw = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] || '';
    const pubDateRaw = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || '';
    const sourceTagRaw = block.match(/<source\b[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '';

    const title = stripXmlCdataAndTags(titleRaw).slice(0, 180);
    const url = stripXmlCdataAndTags(linkRaw).trim();
    const snippet = stripXmlCdataAndTags(descRaw).slice(0, 260);
    const publishedAt = stripXmlCdataAndTags(pubDateRaw).slice(0, 48);
    const publisher = stripXmlCdataAndTags(sourceTagRaw).slice(0, 64);

    if (!title || !url || !/^https?:\/\//i.test(url)) continue;
    items.push({
      title,
      url,
      source: publisher ? `${engineLabel} · ${publisher}` : engineLabel,
      engine: engineLabel,
      snippet: snippet && snippet !== title ? snippet : undefined,
      publishedAt: publishedAt || undefined,
      domain: extractDomainSafe(url),
    });
    if (items.length >= maxItems) break;
  }
  return items;
}

async function fetchTextSafe(url: string, timeoutMs = 5000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; FreeAIVideoStudio/2.0)',
        Accept: 'application/json, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchGoogleNewsRss(query: string, lang: 'id' | 'en'): Promise<ServerSearchResultItem[]> {
  const params = lang === 'id' ? 'hl=id&gl=ID&ceid=ID:id' : 'hl=en-US&gl=US&ceid=US:en';
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&${params}`;
  const xml = await fetchTextSafe(url, 5200);
  if (!xml) return [];
  return parseRssItems(xml, lang === 'id' ? 'Google News ID' : 'Google News Global', 5);
}

async function searchBingWebRss(query: string, lang: 'id' | 'en' = 'id'): Promise<ServerSearchResultItem[]> {
  const mkt = lang === 'id' ? 'cc=id&setlang=id&mkt=id-ID' : 'cc=us&setlang=en&mkt=en-US';
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&${mkt}&format=rss`;
  const xml = await fetchTextSafe(url, 5200);
  if (!xml) return [];
  return parseRssItems(xml, 'Bing Web Search', 5);
}

async function searchBingNewsRss(query: string, lang: 'id' | 'en' = 'id'): Promise<ServerSearchResultItem[]> {
  const mkt = lang === 'id' ? 'cc=id&setlang=id&mkt=id-ID' : 'cc=us&setlang=en&mkt=en-US';
  const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&${mkt}&format=rss`;
  const xml = await fetchTextSafe(url, 5200);
  if (!xml) return [];
  return parseRssItems(xml, 'Bing News', 5);
}

async function searchDuckDuckGoInstant(query: string): Promise<{
  facts: string[];
  items: ServerSearchResultItem[];
}> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    query
  )}&format=json&no_html=1&skip_disambig=1`;
  const raw = await fetchTextSafe(url, 4500);
  if (!raw) return { facts: [], items: [] };
  try {
    const data = JSON.parse(raw) as {
      AbstractText?: string;
      AbstractURL?: string;
      Heading?: string;
      AbstractSource?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    };
    const facts: string[] = [];
    const items: ServerSearchResultItem[] = [];
    if (data.AbstractText && data.AbstractURL) {
      facts.push(decodeHtmlEntitiesBasic(data.AbstractText).slice(0, 320));
      items.push({
        title: data.Heading || query,
        url: data.AbstractURL,
        source: data.AbstractSource ? `DuckDuckGo · ${data.AbstractSource}` : 'DuckDuckGo',
        engine: 'DuckDuckGo',
        snippet: decodeHtmlEntitiesBasic(data.AbstractText).slice(0, 220),
        domain: extractDomainSafe(data.AbstractURL),
      });
    }
    for (const rel of data.RelatedTopics || []) {
      if (rel.Text && rel.FirstURL && /^https?:\/\//i.test(rel.FirstURL)) {
        const clean = decodeHtmlEntitiesBasic(rel.Text);
        if (clean.length >= 25) {
          facts.push(clean.slice(0, 240));
          items.push({
            title: clean.split(' - ')[0].slice(0, 120),
            url: rel.FirstURL,
            source: 'DuckDuckGo Topics',
            engine: 'DuckDuckGo',
            snippet: clean.slice(0, 200),
            domain: extractDomainSafe(rel.FirstURL),
          });
        }
      }
      if (items.length >= 4) break;
    }
    return { facts, items };
  } catch {
    return { facts: [], items: [] };
  }
}

const GENERIC_RESEARCH_STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'dari', 'untuk', 'dengan', 'pada', 'dalam', 'secara', 'bisa', 'dapat',
  'akan', 'tidak', 'bukan', 'suka', 'sering', 'ternyata', 'diam', 'bikin', 'hancur', 'drastis',
  'kecil', 'besar', 'paling', 'sangat', 'banyak', 'orang', 'hari', 'pagi', 'siang', 'sore', 'malam',
  'waktu', 'saat', 'awal', 'akhir', 'cara', 'tips', 'trik', 'fakta', 'rahasia', 'kenapa', 'mengapa',
  'bagaimana', 'tentang', 'karena', 'supaya', 'agar', 'sudah', 'kalau', 'jika', 'lebih', 'justru',
  'membuat', 'menjadi', 'adalah', 'itu', 'ini', 'ada', 'apa', 'siapa', 'dimana', 'kapan', 'berapa',
  'penjelasan', 'lengkap', 'terbaru', 'viral', 'fyp', 'mendalam', 'singkat', 'menit', 'detik',
  'tutorial', 'panduan', 'kisah', 'cerita', 'asal', 'usul', 'fungsi', 'manfaat', 'bahaya', 'dampak',
  'risiko', 'detail', 'sejarah', 'turunnya', 'video', 'youtube', 'shorts', 'tiktok', 'reels',
  'kerja', 'surat', 'surah',
  'the', 'and', 'for', 'with', 'that', 'this', 'how', 'why', 'what', 'when', 'where', 'from',
  'into', 'your', 'about', 'small', 'secretly', 'ruin', 'make', 'more', 'most', 'very', 'some',
  'things', 'mistakes', 'mistake', 'kesalahan', 'facts', 'history', 'explained', 'story', 'complete',
  'guide', 'secrets', 'secret', 'truth', 'real', 'works', 'working',
]);

function extractRelevanceTokensServer(raw: string): string[] {
  const cleaned = raw
    .toLowerCase()
    .replace(/\bal[-\s]+(fatihah?|baqarah|kahfi|ikhlas|falaq|nas|qur'?an)\b/g, 'al$1 $1')
    .replace(/\bfatihah\b/g, 'fatiha')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const rawWords = cleaned
    .split(/[\s-]+/)
    .filter((w) => (w.length >= 3 || /^\d{3,4}$/.test(w)) && !GENERIC_RESEARCH_STOPWORDS.has(w) && w !== 'alfatiha');
  if (rawWords.length > 0) return Array.from(new Set(rawWords));
  return Array.from(new Set(cleaned.split(/[\s-]+/).filter((w) => w.length >= 3)));
}

function getDomainAuthorityTierServer(domain?: string, engine?: string): 'tier1' | 'tier2' | 'tier3' {
  const d = (domain || '').toLowerCase();
  const e = (engine || '').toLowerCase();
  if (e.includes('google search')) return 'tier1';
  if (
    /(wikipedia\.org|wikidata\.org|openalex\.org|arxiv\.org|crossref\.org|doi\.org|nature\.com|science\.org|nih\.gov|who\.int|unesco\.org|nasa\.gov|britannica\.com|kemenag\.go\.id|kemdikbud\.go\.id|brin\.go\.id|bps\.go\.id|reuters\.com|apnews\.com|bbc\.co|kompas\.com|tempo\.co|antaranews\.com|cnnindonesia\.com|cnbcindonesia\.com|quran\.com|islam\.nu\.or\.id)/.test(
      d
    ) ||
    /\.(gov|go\.id|edu|ac\.id)$/i.test(d)
  ) {
    return 'tier1';
  }
  if (
    /(duckduckgo|detik\.com|tirto\.id|katadata\.co\.id|liputan6\.com|kumparan\.com|idntimes\.com|healthline\.com|mayoclinic\.org|nationalgeographic\.com|history\.com|sciencedirect\.com|springer\.com|ieee\.org|mit\.edu|harvard\.edu|stanford\.edu|github\.com)/.test(
      d
    ) ||
    e.includes('bing news') ||
    e.includes('google news')
  ) {
    return 'tier2';
  }
  return 'tier3';
}

function isLowQualitySpamResultServer(
  title: string,
  bodyText: string,
  domain: string,
  rawQuery: string
): boolean {
  const combined = `${title} ${bodyText} ${domain}`.toLowerCase();
  const qLower = rawQuery.toLowerCase();
  const allowsCommercial = /\b(harga|beli|jual|promo|toko|shop|review|harga|lirik|lagu)\b/i.test(qLower);
  if (
    /\b(slot gacor|judi online|togel|casino|taruhan bola|situs judi|download apk mod|pinjaman online ilegal)\b/i.test(
      combined
    )
  ) {
    return true;
  }
  if (
    !allowsCommercial &&
    /(shopee\.co\.id|tokopedia\.com|lazada\.co\.id|blibli\.com|bukalapak\.com|olx\.co\.id|pinterest\.|scribd\.com)/.test(
      domain.toLowerCase()
    )
  ) {
    return true;
  }
  if (
    !allowsCommercial &&
    /\b(lowongan kerja|loker terbaru|jual murah|diskon \d+%|kode promo|cek ongkir)\b/i.test(combined)
  ) {
    return true;
  }
  return false;
}

function scoreTopicRelevanceServer(
  queryTokens: string[],
  rawQuery: string,
  title: string,
  bodyText: string,
  domain = ''
): number {
  const tLower = title.toLowerCase();
  const bLower = bodyText.toLowerCase();
  const qLower = rawQuery.toLowerCase().trim();
  if (isLowQualitySpamResultServer(title, bodyText, domain, rawQuery)) {
    return -30;
  }

  let score = 0;
  let titleHits = 0;
  let bodyHits = 0;
  for (const tok of queryTokens) {
    const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tokRegex = tok.length >= 4 ? new RegExp(`(?:^|[^a-z0-9])${escaped}`, 'i') : new RegExp(`\\b${escaped}\\b`, 'i');
    if (tokRegex.test(tLower)) {
      titleHits += 1;
      score += 6;
    } else if (tokRegex.test(bLower)) {
      bodyHits += 1;
      score += 2;
    }
  }

  // Bonus for contiguous multi-word anchor phrase
  if (queryTokens.length >= 2) {
    const compactAnchor = queryTokens.slice(0, 3).join(' ');
    if (tLower.includes(compactAnchor)) score += 10;
    else if (bLower.includes(compactAnchor)) score += 4;
  }

  // Reject unrelated bio/TV/geography/corporate-directory/list pages when query didn't ask for them
  const looksOffTopicEntity =
    /\((acara televisi|sinetron|film|seri televisi|album|lagu|penyanyi|politikus|kecamatan|kabupaten|kelurahan|author|actor|singer|politician)\)|\b(adalah pemeran|penyanyi dangdut|pesepak bola|politikus indonesia|kecamatan di kabupaten|kunjungan kerja|sebagai presiden|born\s+\d{4}|born\s+[a-z]+\s+\d{1,2},?\s+\d{4}|age\s+\d{2}\s+in\s+\d{4}|is an?\s+[a-z\s]{2,32}(journalist|anchor|presenter|host|correspondent|comedian|musician|athlete|player|businessman|executive|personality|actor|actress|singer|therapist|politician|writer))\b/i.test(
      `${title} ${bodyText.slice(0, 260)}`
    ) ||
    (!/\b(saham|perusahaan|company|inc|corp|stock|nasdaq|nyse|startup|bisnis)\b/i.test(qLower) &&
      /\b(company from|inc\.|inc:|corp\.|limited liability|nasdaq:|nyse:|publicly traded)\b/i.test(
        `${title} ${bodyText}`
      )) ||
    (/^(daftar|list of)\s+/i.test(title) && !/\b(daftar|list)\b/i.test(qLower));
  if (looksOffTopicEntity && !qLower.includes(tLower.split('(')[0].trim())) {
    return -20;
  }

  // Strict anchor gating: multi-token topics must match either title+support or deep body hits
  const totalMatchedTokens = titleHits + bodyHits;
  if (queryTokens.length >= 3) {
    if (!((titleHits >= 1 && totalMatchedTokens >= 2) || bodyHits >= 3)) {
      return -6;
    }
  } else if (queryTokens.length === 2) {
    if (!((titleHits >= 1 && totalMatchedTokens >= 2) || bodyHits >= 2)) {
      return -6;
    }
  } else if (queryTokens.length === 1 && totalMatchedTokens === 0) {
    return -6;
  }
  return score;
}

function tokenJaccardSimilarity(a: string, b: string): number {
  const tokA = new Set(extractRelevanceTokensServer(a));
  const tokB = new Set(extractRelevanceTokensServer(b));
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let intersect = 0;
  for (const t of tokA) {
    if (tokB.has(t)) intersect += 1;
  }
  return intersect / (tokA.size + tokB.size - intersect);
}

function extractCompactTopicKeywordsServer(raw: string): string {
  const tokens = extractRelevanceTokensServer(raw);
  return tokens.slice(0, 5).join(' ') || raw.trim();
}

async function searchWikipediaGlobal(
  lang: 'id' | 'en',
  query: string
): Promise<{ summary: string; facts: string[]; items: ServerSearchResultItem[] }> {
  const compactQuery = extractCompactTopicKeywordsServer(query);
  const queryTokens = extractRelevanceTokensServer(query);
  const queriesToTry = compactQuery && compactQuery.toLowerCase() !== query.toLowerCase()
    ? [query, compactQuery]
    : [query];

  const candidateMap = new Map<string, { title: string; snippet: string }>();
  for (const qTry of queriesToTry) {
    const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srlimit=5&srsearch=${encodeURIComponent(
      qTry
    )}&format=json`;
    const searchRaw = await fetchTextSafe(searchUrl, 4500);
    if (!searchRaw) continue;
    try {
      const searchData = JSON.parse(searchRaw) as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      };
      for (const hit of searchData?.query?.search || []) {
        if (!hit.title) continue;
        const cleanSnippet = (hit.snippet || '').replace(/<[^>]+>/g, ' ');
        if (!candidateMap.has(hit.title)) {
          candidateMap.set(hit.title, { title: hit.title, snippet: cleanSnippet });
        }
      }
      if (candidateMap.size >= 4) break;
    } catch {
      // Try next
    }
  }

  const rankedTitles = Array.from(candidateMap.values())
    .map((c) => ({
      title: c.title,
      score: scoreTopicRelevanceServer(queryTokens, query, c.title, c.snippet),
    }))
    .filter((c) => c.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((c) => c.title);

  if (rankedTitles.length === 0) return { summary: '', facts: [], items: [] };

  try {
    const extUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=true&exsentences=18&titles=${encodeURIComponent(
      rankedTitles.join('|')
    )}&format=json`;
    const extRaw = await fetchTextSafe(extUrl, 4800);
    if (!extRaw) return { summary: '', facts: [], items: [] };
    const extData = JSON.parse(extRaw) as {
      query?: { pages?: Record<string, { title?: string; extract?: string }> };
    };
    const pages = Object.values(extData?.query?.pages || {});
    const facts: string[] = [];
    const items: ServerSearchResultItem[] = [];
    let summary = '';
    const sourceLabel = lang === 'id' ? 'Wikipedia ID' : 'Wikipedia EN';

    for (const p of pages) {
      const title = p.title?.trim();
      const extract = decodeHtmlEntitiesBasic(
        (p.extract || '').replace(/==+[^=]+==+/g, ' ').replace(/\[[0-9]+\]/g, '')
      );
      if (!title || !extract) continue;
      if (scoreTopicRelevanceServer(queryTokens, query, title, extract.slice(0, 600)) < 2) {
        continue;
      }
      if (!summary) summary = extract.slice(0, 560);
      const sentences = extract
        .split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 28 && s.length <= 280);
      for (const s of sentences) {
        if (!facts.includes(s)) facts.push(s);
      }
      const pageUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
      items.push({
        title,
        url: pageUrl,
        source: sourceLabel,
        engine: sourceLabel,
        snippet: sentences[0] || extract.slice(0, 180),
        domain: `${lang}.wikipedia.org`,
      });
    }
    return { summary, facts: facts.slice(0, 12), items };
  } catch {
    return { summary: '', facts: [], items: [] };
  }
}

async function searchAcademicGlobal(query: string): Promise<{
  facts: string[];
  items: ServerSearchResultItem[];
}> {
  const [oaRaw, crRaw] = await Promise.all([
    fetchTextSafe(
      `https://api.openalex.org/works?search=${encodeURIComponent(query)}&sort=cited_by_count:desc&per-page=3`,
      5200
    ),
    fetchTextSafe(
      `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=3&select=title,URL,DOI,published,is-referenced-by-count,container-title`,
      5200
    ),
  ]);

  const items: ServerSearchResultItem[] = [];
  const facts: string[] = [];

  if (oaRaw) {
    try {
      const parsed = JSON.parse(oaRaw) as {
        results?: Array<{
          title?: string;
          doi?: string;
          id?: string;
          publication_year?: number;
          cited_by_count?: number;
          primary_location?: { source?: { display_name?: string } };
        }>;
      };
      for (const w of parsed.results || []) {
        const url = w.doi || w.id;
        if (!w.title || !url) continue;
        const cites = typeof w.cited_by_count === 'number' ? w.cited_by_count : undefined;
        const yr = w.publication_year ? ` (${w.publication_year})` : '';
        const journal = w.primary_location?.source?.display_name;
        const snippet = [journal, cites ? `${cites.toLocaleString('en-US')} sitasi` : '']
          .filter(Boolean)
          .join(' · ');
        items.push({
          title: `${w.title}${yr}`.slice(0, 180),
          url,
          source: 'OpenAlex Academic',
          engine: 'OpenAlex',
          snippet: snippet || 'Publikasi ilmiah terindeks OpenAlex',
          publishedAt: w.publication_year ? String(w.publication_year) : undefined,
          domain: extractDomainSafe(url),
          citationCount: cites,
        });
        if (cites && cites >= 10) {
          facts.push(`Riset "${w.title.slice(0, 110)}"${yr} dikutip ${cites.toLocaleString('en-US')} kali (${journal || 'OpenAlex'}).`);
        }
      }
    } catch {
      // Ignore parse issue
    }
  }

  if (crRaw) {
    try {
      const parsed = JSON.parse(crRaw) as {
        message?: {
          items?: Array<{
            title?: string[];
            URL?: string;
            'is-referenced-by-count'?: number;
            'container-title'?: string[];
            published?: { 'date-parts'?: number[][] };
          }>;
        };
      };
      for (const w of parsed.message?.items || []) {
        const title = w.title?.[0];
        const url = w.URL;
        if (!title || !url) continue;
        const yr = w.published?.['date-parts']?.[0]?.[0];
        const cites = typeof w['is-referenced-by-count'] === 'number' ? w['is-referenced-by-count'] : undefined;
        const journal = w['container-title']?.[0];
        items.push({
          title: `${title}${yr ? ` (${yr})` : ''}`.slice(0, 180),
          url,
          source: 'CrossRef DOI',
          engine: 'CrossRef',
          snippet: [journal, cites ? `${cites} sitasi` : ''].filter(Boolean).join(' · ') || undefined,
          publishedAt: yr ? String(yr) : undefined,
          domain: extractDomainSafe(url),
          citationCount: cites,
        });
      }
    } catch {
      // Ignore parse issue
    }
  }

  return { facts: facts.slice(0, 4), items: items.slice(0, 5) };
}

function normalizeIndoVisualInput(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\bal[-\s]?fatihah?\b/gi, ' alfatihah ')
    .replace(/\bal[-\s]?qur'?an\b/gi, ' quran ')
    .replace(/\bsurat\s+(al[-\s]?[a-z]+|an[-\s]?[a-z]+|at[-\s]?[a-z]+|ar[-\s]?[a-z]+|as[-\s]?[a-z]+|yasin|kahfi|mulk|rahman|ikhlas|falaq|nas)\b/gi, ' surah $1 ')
    .replace(/\bgua\s+hira\b/gi, ' hira ')
    .replace(/\bka'?bah\b/gi, ' kabah ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildLocalEnglishVisualFallback(rawQuery: string): string {
  const idToEn: Record<string, string> = {
    kucing: 'cat',
    anjing: 'dog',
    manusia: 'human',
    otak: 'human brain',
    jantung: 'human heart',
    tidur: 'sleeping',
    malam: 'night',
    pagi: 'morning sunrise',
    hutan: 'forest',
    laut: 'ocean underwater',
    samudra: 'deep ocean',
    angkasa: 'outer space',
    luar: 'outer',
    bumi: 'planet earth',
    bulan: 'moon',
    matahari: 'sun',
    bintang: 'stars galaxy',
    planet: 'planet cosmos',
    sejarah: 'history ancient',
    perang: 'historical battle',
    indonesia: 'indonesia',
    jakarta: 'jakarta city skyline',
    teknologi: 'futuristic technology',
    robot: 'robotics artificial intelligence',
    uang: 'finance money currency',
    bisnis: 'business',
    saham: 'stock market trading',
    emas: 'gold bullion',
    kesehatan: 'medical health science',
    makanan: 'culinary food',
    kopi: 'coffee beans',
    mobil: 'modern car',
    pesawat: 'commercial airplane',
    kereta: 'high speed train',
    gunung: 'mountain landscape',
    gunungberapi: 'volcano eruption',
    api: 'fire flames',
    air: 'water',
    es: 'glacier ice',
    dinosaurs: 'dinosaur fossil',
    dinosaurus: 'dinosaur fossil',
    piramida: 'egyptian pyramid',
    mesir: 'ancient egypt',
    roma: 'ancient rome',
    jepang: 'japan tokyo',
    korea: 'seoul korea',
    amerika: 'united states',
    islam: 'islamic architecture mosque',
    muslim: 'islamic mosque',
    masjid: 'grand mosque',
    alfatihah: 'al-fatiha quran',
    fatihah: 'al-fatiha quran',
    surah: 'quran surah',
    quran: 'quran calligraphy',
    ayat: 'quran calligraphy',
    wahyu: 'revelation mecca',
    turun: 'revelation mecca',
    turunnya: 'revelation mecca',
    diturunkan: 'revelation mecca',
    nuzul: 'quran revelation mecca',
    hira: 'jabal al-nour mecca',
    gua: 'mountain cave desert',
    jibril: 'heavenly light',
    malaikat: 'light beams sky',
    mekah: 'mecca kaaba',
    mekkah: 'mecca kaaba',
    makkah: 'mecca kaaba',
    kabah: 'kaaba mecca',
    madinah: 'medina mosque',
    nabi: 'medina mosque',
    rasul: 'medina mosque',
    rasulullah: 'medina mosque',
    muhammad: 'medina mosque',
    sholat: 'islamic prayer mosque',
    shalat: 'islamic prayer mosque',
    salat: 'islamic prayer mosque',
    doa: 'islamic prayer',
    ibadah: 'mosque prayer',
    ramadhan: 'ramadan mosque',
    puasa: 'ramadan crescent',
    kaligrafi: 'arabic calligraphy',
    manuskrip: 'ancient manuscript calligraphy',
    sains: 'science laboratory',
    fisika: 'physics quantum',
    kimia: 'chemistry lab',
    biologi: 'microscope biology cell',
    iklim: 'climate change earth',
    listrik: 'electricity lightning energy',
    nuklir: 'nuclear power plant',
    kapal: 'ship ocean',
    titanic: 'titanic ship',
    bencana: 'natural disaster storm',
    gempa: 'earthquake damage',
    tsunami: 'ocean wave tsunami',
    fokus: 'deep focus',
    kerja: 'workspace',
    kebiasaan: 'morning routine habit',
    modal: 'startup finance',
    usaha: 'small business',
    jualan: 'retail shop',
    investasi: 'stock market finance',
    belajar: 'learning education',
    tidurberkualitas: 'restful sleep bedroom',
    olahraga: 'fitness workout gym',
    kesuksesan: 'mountain summit',
    sukses: 'mountain summit',
    kafe: 'coffee shop barista',
    resep: 'cooking kitchen',
    coding: 'software programming',
    kreatif: 'creative design studio',
    peradaban: 'ancient civilization architecture',
    romawi: 'ancient rome colosseum',
    alam: 'scenic nature landscape',
    keluarga: 'family lifestyle',
    anak: 'children learning',
    buku: 'library books',
    meditasi: 'calm mindfulness meditation',
    stres: 'mental relaxation calm',
  };
  const stop = new Set([
    'kenapa', 'mengapa', 'bagaimana', 'apakah', 'fakta', 'rahasia', 'dibalik',
    'yang', 'dan', 'atau', 'dari', 'untuk', 'dengan', 'tentang', 'pada',
    'dalam', 'secara', 'paling', 'sangat', 'bisa', 'dapat', 'akan', 'tidak',
    'bukan', 'suka', 'sering', 'selalu', 'ternyata', 'viral', 'terbaru',
    'cara', 'tips', 'ide', 'langkah', 'kesalahan', 'kecil', 'diam', 'bikin', 'drastis',
    'kisah', 'cerita', 'asal', 'usul', 'mengenai', 'surat',
    'the', 'and', 'for', 'with', 'about', 'why', 'how', 'what', 'fact', 'facts', 'story',
  ]);
  const normalized = normalizeIndoVisualInput(rawQuery);
  const hasQuranMarkers = /\b(alfatihah|fatihah|surah|quran|ayat|wahyu|hira|mekah|mekkah|makkah|madinah|masjid|islam|sholat|shalat|nabi)\b/.test(
    normalized
  );
  const tokens = normalized
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !stop.has(t));
  const mapped: string[] = [];
  for (const t of tokens) {
    if (t === 'surat' && hasQuranMarkers) {
      mapped.push('quran', 'surah');
      continue;
    }
    const cleanRoot = t.replace(/(nya|kan|lah)$/i, '');
    const hit = idToEn[t] || idToEn[cleanRoot];
    if (hit) {
      mapped.push(...hit.split(/\s+/));
    } else {
      mapped.push(t);
    }
  }
  // Put proper religious/technical core nouns first before generic modifiers like history/ancient/revelation
  const priorityTerms = mapped.filter((w) => !['history', 'ancient', 'revelation'].includes(w));
  const modifierTerms = mapped.filter((w) => ['history', 'ancient', 'revelation'].includes(w));
  return Array.from(new Set([...priorityTerms, ...modifierTerms])).slice(0, 5).join(' ') || rawQuery;
}

const visualQueryTranslationCache = new Map<string, string>();

async function translateQueryToEnglishServer(rawQuery: string): Promise<string> {
  const clean = rawQuery.replace(/\s+/g, ' ').trim().slice(0, 140);
  if (!clean) return '';
  const cacheKey = clean.toLowerCase();
  const cached = visualQueryTranslationCache.get(cacheKey);
  if (cached) return cached;

  const normalized = normalizeIndoVisualInput(clean);
  const localMapped = buildLocalEnglishVisualFallback(clean);
  const hasDomainIndoMarkers =
    /\b(alfatihah|fatihah|quran|surah|wahyu|turunnya|diturunkan|nuzul|jibril|hira|mekah|mekkah|makkah|madinah|kabah|masjid|sholat|shalat|nabi|rasul)\b/i.test(
      normalized
    );

  // For domain-specific Indonesian phrases (e.g. Quranic/Islamic history), deterministic lexicon mapping
  // prevents machine translators from mistranslating "surat" as "letter"/"book" or truncating "quran".
  if (hasDomainIndoMarkers) {
    if (visualQueryTranslationCache.size > 200) {
      const firstKey = visualQueryTranslationCache.keys().next().value;
      if (firstKey) visualQueryTranslationCache.delete(firstKey);
    }
    visualQueryTranslationCache.set(cacheKey, localMapped);
    return localMapped;
  }

  const hasIndonAffix =
    /\b(ke|pe|per|ber|ter|me|mem|men|meng|meny)[a-z]{3,}(an|kan|i|nya)?\b/i.test(normalized) &&
    !/\b(the|what|how|why|when|where|with|from|into|about|which|their|should|would|could)\b/i.test(
      normalized
    );

  const hasIndonMarkers =
    hasIndonAffix ||
    /\b(kenapa|mengapa|bagaimana|fakta|rahasia|dibalik|sejarah|cara|kisah|cerita|penyebab|dampak|akibat|manfaat|bahaya|mengenai|menurut|perkembangan|fenomena|sistem|jaringan|ilmu|penelitian|kucing|anjing|tidur|bumi|laut|teknologi|kecerdasan|buatan|komputasi|kuantum|ekonomi|kesehatan|olahraga|makanan|tubuh|otak|uang|bisnis|hutan|gunung|indonesia|misteri|penyakit|luar\s+angkasa|dunia|hewan|tumbuhan|yang|dan|untuk|dengan|dari|pada|dalam|tentang|oleh|antara|saat|ketika|agar|karena|adalah|apa|itu|ini)\b/i.test(
      normalized
    );

  // Call MyMemory when Indonesian markers or affixes are detected (never mangle already-English queries)
  if (hasIndonMarkers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    try {
      const resp = await fetch(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=id|en`,
        { signal: controller.signal }
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          responseData?: { translatedText?: string };
        };
        const translated = (data.responseData?.translatedText || '').trim();
        if (translated && !/MYMEMORY WARNING/i.test(translated)) {
          const enStop = new Set([
            'why', 'how', 'what', 'when', 'where', 'who', 'which', 'do', 'does', 'did',
            'is', 'are', 'was', 'were', 'be', 'been', 'the', 'a', 'an', 'and', 'or',
            'for', 'of', 'in', 'on', 'at', 'to', 'from', 'with', 'about', 'into',
            'fact', 'facts', 'secret', 'secrets', 'truth', 'reason', 'reasons', 'story',
            'can', 'could', 'would', 'should', 'that', 'this', 'these', 'those',
            'hours', 'hour', 'minutes', 'seconds', 'day', 'days', 'many', 'most', 'really', 'your',
            'small', 'little', 'big', 'huge', 'secretly', 'silently', 'mistake', 'mistakes',
            'error', 'errors', 'thing', 'things', 'way', 'ways', 'ruin', 'ruins', 'destroy',
            'make', 'makes', 'actually', 'bad', 'worst', 'best', 'top', 'easy', 'fast',
          ]);
          const keywords = translated
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !enStop.has(w));
          const compact = Array.from(new Set(keywords)).slice(0, 5).join(' ').trim();
          if (compact.length >= 3) {
            if (visualQueryTranslationCache.size > 200) {
              const firstKey = visualQueryTranslationCache.keys().next().value;
              if (firstKey) visualQueryTranslationCache.delete(firstKey);
            }
            visualQueryTranslationCache.set(cacheKey, compact);
            return compact;
          }
        }
      }
    } catch {
      // Fallback to dictionary mapper below
    } finally {
      clearTimeout(timer);
    }
  }

  if (visualQueryTranslationCache.size > 200) {
    const firstKey = visualQueryTranslationCache.keys().next().value;
    if (firstKey) visualQueryTranslationCache.delete(firstKey);
  }
  visualQueryTranslationCache.set(cacheKey, localMapped);
  return localMapped;
}

async function searchWikidataEntities(query: string): Promise<{
  facts: string[];
  items: ServerSearchResultItem[];
}> {
  const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
    query
  )}&language=en&limit=4&format=json`;
  const raw = await fetchTextSafe(url, 4200);
  if (!raw) return { facts: [], items: [] };
  try {
    const data = JSON.parse(raw) as {
      search?: Array<{ id?: string; label?: string; description?: string; concepturi?: string }>;
    };
    const items: ServerSearchResultItem[] = [];
    const facts: string[] = [];
    for (const ent of data.search || []) {
      if (!ent.id || !ent.label) continue;
      const entityUrl = ent.concepturi || `https://www.wikidata.org/wiki/${encodeURIComponent(ent.id)}`;
      const desc = ent.description ? decodeHtmlEntitiesBasic(ent.description) : '';
      items.push({
        title: ent.label,
        url: entityUrl,
        source: 'Wikidata Knowledge Graph',
        engine: 'Wikidata',
        snippet: desc || undefined,
        domain: 'wikidata.org',
      });
      if (desc && desc.length >= 16) {
        facts.push(`${ent.label}: ${desc}.`);
      }
    }
    return { facts: facts.slice(0, 3), items };
  } catch {
    return { facts: [], items: [] };
  }
}

async function searchArxivPapers(query: string): Promise<{
  facts: string[];
  items: ServerSearchResultItem[];
}> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(
    query
  )}&start=0&max_results=3`;
  const xml = await fetchTextSafe(url, 4800);
  if (!xml) return { facts: [], items: [] };
  const items: ServerSearchResultItem[] = [];
  const facts: string[] = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let m: RegExpExecArray | null;
  while ((m = entryRegex.exec(xml)) !== null) {
    const block = m[1];
    const title = stripXmlCdataAndTags(block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').slice(0, 180);
    const idUrl = stripXmlCdataAndTags(block.match(/<id\b[^>]*>([\s\S]*?)<\/id>/i)?.[1] || '').trim();
    const summary = stripXmlCdataAndTags(block.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i)?.[1] || '').slice(0, 240);
    const published = stripXmlCdataAndTags(block.match(/<published\b[^>]*>([\s\S]*?)<\/published>/i)?.[1] || '').slice(0, 10);
    if (!title || !idUrl || !/^https?:\/\//i.test(idUrl)) continue;
    items.push({
      title,
      url: idUrl,
      source: 'arXiv Preprint',
      engine: 'arXiv',
      snippet: summary || undefined,
      publishedAt: published || undefined,
      domain: 'arxiv.org',
    });
    if (summary.length >= 35) {
      facts.push(`arXiv (${published || 'riset'}): ${title} — ${summary.slice(0, 140)}.`);
    }
  }
  return { facts: facts.slice(0, 2), items };
}

type UnifiedAiProvider = 'auto' | 'gemini' | 'openai' | 'claude' | 'free-ai';

function normalizeGeminiServerModel(requested?: string): string {
  const clean = (requested || '').trim();
  const blocked = new Set([
    'gemini-1.5-flash',
    'gemini-1.5-pro',
    'gemini-pro',
    'gemini-2.0-flash',
    'gemini-2.0-pro',
    'gemini-2.0-flash-thinking',
  ]);
  if (!clean || blocked.has(clean)) return 'gemini-4-hydrogen';
  if (clean === 'gemini-2.5-flash' || clean === 'gemini-2.5-flash-lite') {
    return 'gemini-4-hydrogen';
  }
  return clean;
}

async function callGeminiServerAi(params: {
  apiKey: string;
  model?: string;
  prompt: string;
  systemInstruction?: string;
  jsonMode?: boolean;
  useSearch?: boolean;
}): Promise<{ text: string; modelUsed: string; references: ServerSearchResultItem[] }> {
  const ai = new GoogleGenAI({
    apiKey: params.apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  const model = normalizeGeminiServerModel(params.model);
  const interaction = await ai.interactions.create({
    model,
    input: params.prompt,
    ...(params.systemInstruction ? { system_instruction: params.systemInstruction } : {}),
    ...(params.useSearch ? { tools: [{ type: 'google_search' }] } : {}),
    ...(params.jsonMode && !params.useSearch
      ? { response_format: { type: 'text', mime_type: 'application/json' } }
      : {}),
    store: false,
  });

  const text = (interaction.output_text || '').trim();
  if (!text) {
    throw new Error('Gemini tidak mengembalikan output teks.');
  }

  const references: ServerSearchResultItem[] = [];
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url) {
              references.push({
                title: ann.title || extractDomainSafe(ann.url) || 'Google Search Source',
                url: ann.url,
                source: 'Google Search Grounding',
                engine: 'Google Search',
                domain: extractDomainSafe(ann.url),
              });
            }
          }
        }
      }
    }
  }

  return { text, modelUsed: model, references };
}

async function callOpenAiCompatibleServer(params: {
  endpoint: string;
  apiKey?: string;
  model: string;
  prompt: string;
  systemInstruction?: string;
  jsonMode?: boolean;
  timeoutMs?: number;
}): Promise<{ text: string; modelUsed: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 28000);
  try {
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
    if (params.systemInstruction) {
      messages.push({ role: 'system', content: params.systemInstruction });
    }
    messages.push({
      role: 'user',
      content: params.jsonMode
        ? `${params.prompt}\n\nRespond strictly with valid JSON only (no markdown fences).`
        : params.prompt,
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (params.apiKey) {
      headers.Authorization = `Bearer ${params.apiKey}`;
    }

    const isPollinations = params.endpoint.includes('text.pollinations.ai');
    const resp = await fetch(params.endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        model: params.model,
        messages,
        ...(!isPollinations ? { temperature: 0.7 } : {}),
        ...(params.jsonMode && params.endpoint.includes('api.openai.com')
          ? { response_format: { type: 'json_object' } }
          : {}),
      }),
    });

    if (!resp.ok) {
      throw new Error(
        resp.status === 401
          ? 'API Key OpenAI/ChatGPT ditolak (HTTP 401).'
          : `OpenAI upstream HTTP ${resp.status}`
      );
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      model?: string;
    };
    const text = (data.choices?.[0]?.message?.content || '').trim();
    if (!text) {
      throw new Error('Model tidak mengembalikan respons teks.');
    }
    return { text, modelUsed: data.model || params.model };
  } finally {
    clearTimeout(timer);
  }
}

async function callClaudeServerAi(params: {
  apiKey: string;
  model?: string;
  prompt: string;
  systemInstruction?: string;
  jsonMode?: boolean;
}): Promise<{ text: string; modelUsed: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const model = (params.model || '').trim() || 'claude-sonnet-4-20250514';
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'x-api-key': params.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        ...(params.systemInstruction ? { system: params.systemInstruction } : {}),
        messages: [
          {
            role: 'user',
            content: params.jsonMode
              ? `${params.prompt}\n\nRespond strictly with valid JSON only (no markdown explanation).`
              : params.prompt,
          },
        ],
      }),
    });

    if (!resp.ok) {
      throw new Error(
        resp.status === 401
          ? 'API Key Claude AI ditolak (HTTP 401).'
          : `Claude upstream HTTP ${resp.status}`
      );
    }

    const data = (await resp.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      model?: string;
    };
    const text = (data.content || [])
      .filter((b) => b.type === 'text' && b.text)
      .map((b) => b.text)
      .join('\n')
      .trim();
    if (!text) {
      throw new Error('Claude AI tidak mengembalikan output teks.');
    }
    return { text, modelUsed: data.model || model };
  } finally {
    clearTimeout(timer);
  }
}

async function callUnifiedAiServer(params: {
  provider: UnifiedAiProvider;
  prompt: string;
  systemInstruction?: string;
  jsonMode?: boolean;
  useSearch?: boolean;
  geminiKey?: string;
  geminiModel?: string;
  openaiKey?: string;
  openaiModel?: string;
  claudeKey?: string;
  claudeModel?: string;
}): Promise<{
  text: string;
  providerUsed: 'gemini' | 'openai' | 'claude' | 'free-ai';
  modelUsed: string;
  tier: 'official-key' | 'free-tier';
  references: ServerSearchResultItem[];
}> {
  const geminiKey = (params.geminiKey || process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (params.openaiKey || process.env.OPENAI_API_KEY || '').trim();
  const claudeKey = (params.claudeKey || process.env.ANTHROPIC_API_KEY || '').trim();

  const tryPollinationsFree = async (preferredLabel: 'openai' | 'claude' | 'free-ai') => {
    const sysText =
      preferredLabel === 'claude'
        ? `${params.systemInstruction || ''}\nWrite with crisp, nuanced editorial storytelling depth and clear logical structure.`.trim()
        : preferredLabel === 'openai'
          ? `${params.systemInstruction || ''}\nWrite with sharp, high-retention ChatGPT pacing, concrete examples, and punchy hooks.`.trim()
          : params.systemInstruction || '';
    const userText = params.jsonMode
      ? `${params.prompt}\n\nRespond strictly with valid JSON only (no markdown fences).`
      : params.prompt;
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [
      ...(sysText ? [{ role: 'system' as const, content: sysText }] : []),
      { role: 'user' as const, content: userText },
    ];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    try {
      const resp = await fetch('https://text.pollinations.ai/', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages, jsonMode: Boolean(params.jsonMode) }),
      });
      if (resp.status === 402 || resp.status === 429 || resp.status === 400) {
        throw new Error('Free AI endpoint sedang batas antrean — langsung memakai mesin fakta lokal.');
      }
      const raw = (await resp.text()).trim();
      if (
        !resp.ok ||
        !raw ||
        /^Free limit reached:/i.test(raw) ||
        raw.startsWith('{"status":') ||
        raw.startsWith('{"success":false')
      ) {
        throw new Error('Free AI engine sedang batas antrean sementara, beralih ke mesin naskah lokal.');
      }
      return {
        text: raw,
        providerUsed: preferredLabel,
        modelUsed:
          preferredLabel === 'openai'
            ? 'gpt-free-engine'
            : preferredLabel === 'claude'
              ? 'claude-free-engine'
              : 'pollinations-free-engine',
        tier: 'free-tier' as const,
        references: [],
      };
    } finally {
      clearTimeout(timer);
    }
  };

  if (params.provider === 'gemini') {
    if (geminiKey) {
      const res = await callGeminiServerAi({
        apiKey: geminiKey,
        model: params.geminiModel,
        prompt: params.prompt,
        systemInstruction: params.systemInstruction,
        jsonMode: params.jsonMode,
        useSearch: params.useSearch,
      });
      return { ...res, providerUsed: 'gemini', tier: 'official-key' };
    }
    return tryPollinationsFree('free-ai');
  }

  if (params.provider === 'openai') {
    if (openaiKey) {
      const res = await callOpenAiCompatibleServer({
        endpoint: 'https://api.openai.com/v1/chat/completions',
        apiKey: openaiKey,
        model: (params.openaiModel || '').trim() || 'gpt-4o-mini',
        prompt: params.prompt,
        systemInstruction: params.systemInstruction,
        jsonMode: params.jsonMode,
      });
      return { ...res, providerUsed: 'openai', tier: 'official-key', references: [] };
    }
    // 100% Free zero-key ChatGPT-compatible engine
    return tryPollinationsFree('openai');
  }

  if (params.provider === 'claude') {
    if (claudeKey) {
      const res = await callClaudeServerAi({
        apiKey: claudeKey,
        model: params.claudeModel,
        prompt: params.prompt,
        systemInstruction: params.systemInstruction,
        jsonMode: params.jsonMode,
      });
      return { ...res, providerUsed: 'claude', tier: 'official-key', references: [] };
    }
    // 100% Free zero-key fallback with Claude-style editorial framing
    return tryPollinationsFree('claude');
  }

  if (params.provider === 'free-ai') {
    return tryPollinationsFree('free-ai');
  }

  // 'auto': try configured official keys in best order, then 100% free Pollinations AI
  if (geminiKey) {
    try {
      const res = await callGeminiServerAi({
        apiKey: geminiKey,
        model: params.geminiModel,
        prompt: params.prompt,
        systemInstruction: params.systemInstruction,
        jsonMode: params.jsonMode,
        useSearch: params.useSearch,
      });
      return { ...res, providerUsed: 'gemini', tier: 'official-key' };
    } catch {
      // Fall through to next provider
    }
  }
  if (openaiKey) {
    try {
      const res = await callOpenAiCompatibleServer({
        endpoint: 'https://api.openai.com/v1/chat/completions',
        apiKey: openaiKey,
        model: (params.openaiModel || '').trim() || 'gpt-4o-mini',
        prompt: params.prompt,
        systemInstruction: params.systemInstruction,
        jsonMode: params.jsonMode,
      });
      return { ...res, providerUsed: 'openai', tier: 'official-key', references: [] };
    } catch {
      // Fall through
    }
  }
  if (claudeKey) {
    try {
      const res = await callClaudeServerAi({
        apiKey: claudeKey,
        model: params.claudeModel,
        prompt: params.prompt,
        systemInstruction: params.systemInstruction,
        jsonMode: params.jsonMode,
      });
      return { ...res, providerUsed: 'claude', tier: 'official-key', references: [] };
    } catch {
      // Fall through
    }
  }

  return tryPollinationsFree('free-ai');
}

async function searchWithGeminiGroundingServer(
  query: string,
  language: string,
  optionalKey?: string
): Promise<{ facts: string[]; items: ServerSearchResultItem[]; summary: string }> {
  const apiKey = (optionalKey || process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return { facts: [], items: [], summary: '' };

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: `Lakukan verifikasi fakta ketat (maks 4 poin padat berbahasa ${language}) berbasis Google Search hanya untuk topik: "${query}".
Aturan: setiap poin WAJIB memuat fakta objektif, angka, tahun, atau mekanisme terverifikasi langsung dari sumber tepercaya tanpa opini, basa-basi, atau topik sampingan.`,
      tools: [{ type: 'google_search' }],
      store: false,
    });

    const summary = (interaction.output_text || '').trim();
    const facts = summary
      .split(/\n+/)
      .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
      .filter((l) => l.length >= 24 && l.length <= 280)
      .slice(0, 5);

    const items: ServerSearchResultItem[] = [];
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url) {
                items.push({
                  title: ann.title || extractDomainSafe(ann.url) || 'Google Search Source',
                  url: ann.url,
                  source: 'Google Search Grounding',
                  engine: 'Google Search',
                  domain: extractDomainSafe(ann.url),
                });
              }
            }
          }
        }
      }
    }

    return { facts, items: items.slice(0, 5), summary: summary.slice(0, 520) };
  } catch {
    return { facts: [], items: [], summary: '' };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.use((req, res, next) => {
    if (req.path === '/' || req.path.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  app.get(['/github-pages', '/github-pages/', '/github-pages/index.html'], (req, res, next) => {
    if (req.query.static === '1') {
      next();
      return;
    }
    res.redirect(302, '/');
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiEnv: Boolean(process.env.GEMINI_API_KEY?.trim()),
      hasOpenAiEnv: Boolean(process.env.OPENAI_API_KEY?.trim()),
      hasClaudeEnv: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
      hasElevenLabsEnv: Boolean(process.env.ELEVENLABS_API_KEY?.trim()),
    });
  });

  app.post('/api/ai/generate', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      if (!prompt || prompt.length < 2) {
        res.status(400).json({ error: 'Prompt AI wajib diisi.' });
        return;
      }

      const rawProvider = typeof req.body?.provider === 'string' ? req.body.provider : 'auto';
      const provider: UnifiedAiProvider =
        rawProvider === 'gemini' ||
        rawProvider === 'openai' ||
        rawProvider === 'claude' ||
        rawProvider === 'free-ai'
          ? rawProvider
          : 'auto';

      const systemInstruction =
        typeof req.body?.systemInstruction === 'string' ? req.body.systemInstruction.slice(0, 4000) : undefined;
      const jsonMode = Boolean(req.body?.jsonMode);
      const useSearch = Boolean(req.body?.useSearch);

      const geminiKey =
        typeof req.headers['x-gemini-api-key'] === 'string' ? req.headers['x-gemini-api-key'].trim() : '';
      const openaiKey =
        typeof req.headers['x-openai-api-key'] === 'string' ? req.headers['x-openai-api-key'].trim() : '';
      const claudeKey =
        typeof req.headers['x-claude-api-key'] === 'string' ? req.headers['x-claude-api-key'].trim() : '';

      const result = await callUnifiedAiServer({
        provider,
        prompt: prompt.slice(0, 24000),
        systemInstruction,
        jsonMode,
        useSearch,
        geminiKey,
        geminiModel: typeof req.body?.geminiModel === 'string' ? req.body.geminiModel : undefined,
        openaiKey,
        openaiModel: typeof req.body?.openaiModel === 'string' ? req.body.openaiModel : undefined,
        claudeKey,
        claudeModel: typeof req.body?.claudeModel === 'string' ? req.body.claudeModel : undefined,
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menjalankan generasi AI.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/tts/openai', async (req, res) => {
    try {
      const headerKey =
        typeof req.headers['x-openai-api-key'] === 'string' ? req.headers['x-openai-api-key'].trim() : '';
      const apiKey = headerKey || process.env.OPENAI_API_KEY?.trim() || '';
      if (!apiKey) {
        res.status(400).json({
          error: 'API Key OpenAI belum diisi untuk suara ChatGPT TTS. Gunakan Suara Gratis Edge Neural atau AI Voice Cloning Gratis.',
        });
        return;
      }

      const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
      const cleanText = rawText.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanText) {
        res.status(400).json({ error: 'Teks narasi tidak boleh kosong.' });
        return;
      }

      const allowedVoices = new Set([
        'alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer',
      ]);
      const requestedVoice = typeof req.body?.voice === 'string' ? req.body.voice.trim().toLowerCase() : '';
      const voice = allowedVoices.has(requestedVoice) ? requestedVoice : 'coral';
      const speed = clampNumber(req.body?.rate, 0.5, 2.0, 1.0);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 24000);
      try {
        const upstream = await fetch('https://api.openai.com/v1/audio/speech', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini-tts',
            voice,
            input: cleanText.slice(0, 2400),
            speed,
            response_format: 'mp3',
          }),
        });

        if (!upstream.ok) {
          const detail =
            upstream.status === 401
              ? 'API Key OpenAI ditolak (HTTP 401).'
              : `OpenAI TTS HTTP ${upstream.status}`;
          res.status(upstream.status === 401 ? 401 : 502).json({ error: detail });
          return;
        }

        const arrBuf = await upstream.arrayBuffer();
        if (arrBuf.byteLength < 300) {
          res.status(502).json({ error: 'Respons audio OpenAI TTS kosong.' });
          return;
        }
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-TTS-Provider', 'openai-tts');
        res.send(Buffer.from(arrBuf));
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memanggil OpenAI TTS.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/voice-clone/elevenlabs', async (req, res) => {
    try {
      const headerKey =
        typeof req.headers['x-elevenlabs-api-key'] === 'string'
          ? req.headers['x-elevenlabs-api-key'].trim()
          : '';
      const apiKey = headerKey || process.env.ELEVENLABS_API_KEY?.trim() || '';
      if (!apiKey) {
        res.status(400).json({
          error: 'API Key ElevenLabs diperlukan untuk Instant Cloud Voice Cloning. Gunakan mode Kloning Suara Gratis (Neural Voiceprint) jika tanpa API key.',
        });
        return;
      }

      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 60) : '';
      const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
      const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : 'audio/wav';
      const allowedMime = new Set(['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp3', 'audio/webm', 'audio/ogg', 'audio/mp4']);
      const mimeType = allowedMime.has(rawMime) ? rawMime : 'audio/wav';

      if (name.length < 2 || !audioBase64) {
        res.status(400).json({ error: 'Nama suara dan sampel audio wajib diisi.' });
        return;
      }

      const cleanB64 = audioBase64.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(cleanB64, 'base64');
      if (buf.byteLength < 2000 || buf.byteLength > 10 * 1024 * 1024) {
        res.status(400).json({ error: 'Ukuran sampel audio harus antara 2 KB hingga 10 MB.' });
        return;
      }

      const ext = mimeType.includes('mpeg') || mimeType.includes('mp3')
        ? 'mp3'
        : mimeType.includes('webm')
          ? 'webm'
          : mimeType.includes('ogg')
            ? 'ogg'
            : 'wav';

      const form = new FormData();
      form.append('name', name);
      form.append('description', 'Cloned via Free AI Video Studio');
      form.append('files', new Blob([buf], { type: mimeType }), `voice-sample.${ext}`);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      try {
        const upstream = await fetch('https://api.elevenlabs.io/v1/voices/add', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'xi-api-key': apiKey,
          },
          body: form,
        });
        if (!upstream.ok) {
          res.status(upstream.status === 401 ? 401 : 502).json({
            error:
              upstream.status === 401
                ? 'API Key ElevenLabs ditolak atau tidak memiliki izin Instant Voice Cloning.'
                : `ElevenLabs Voice Clone HTTP ${upstream.status}`,
          });
          return;
        }
        const data = (await upstream.json()) as { voice_id?: string };
        if (!data.voice_id) {
          res.status(502).json({ error: 'ElevenLabs tidak mengembalikan voice_id.' });
          return;
        }
        res.json({ voiceId: data.voice_id, name });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat voice clone di ElevenLabs.';
      res.status(502).json({ error: msg });
    }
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
      parsed = await assertSafePublicUrl(rawUrl);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode: number }).statusCode)
          : 400;
      res.status(code).json({ error: err instanceof Error ? err.message : 'URL tidak valid.' });
      return;
    }

    if (parsed.protocol !== 'https:' || !isAllowedMediaHost(parsed.hostname)) {
      res.status(403).json({ error: 'Host gambar tidak diizinkan.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      let currentUrl = parsed;
      let upstream: Response | null = null;

      for (let hop = 0; hop < 4; hop++) {
        const resp = await fetch(currentUrl.toString(), {
          signal: controller.signal,
          redirect: 'manual',
          headers: {
            'User-Agent': 'FreeAIVideoStudio/2.0',
            Accept: 'image/*,*/*;q=0.8',
          },
        });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          if (!loc) {
            res.status(502).json({ error: 'Redirect gambar tidak valid.' });
            return;
          }
          const nextParsed = await assertSafePublicUrl(new URL(loc, currentUrl).toString());
          if (nextParsed.protocol !== 'https:' || !isAllowedMediaHost(nextParsed.hostname)) {
            res.status(403).json({ error: 'Host tujuan redirect gambar tidak diizinkan.' });
            return;
          }
          currentUrl = nextParsed;
          continue;
        }
        upstream = resp;
        break;
      }

      if (!upstream) {
        res.status(502).json({ error: 'Terlalu banyak redirect pada gambar.' });
        return;
      }
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Upstream HTTP ${upstream.status}` });
        return;
      }
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) {
        res.status(415).json({ error: 'Respons bukan file gambar.' });
        return;
      }
      const maxImgBytes = 15 * 1024 * 1024;
      const declaredLen = Number(upstream.headers.get('content-length') || 0);
      if (Number.isFinite(declaredLen) && declaredLen > maxImgBytes) {
        res.status(413).json({ error: 'Ukuran gambar melebihi batas 15 MB.' });
        return;
      }
      const arr = await upstream.arrayBuffer();
      if (arr.byteLength < 1000 || arr.byteLength > maxImgBytes) {
        res.status(502).json({ error: 'Ukuran file gambar tidak valid.' });
        return;
      }
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(Buffer.from(arr));
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode: number }).statusCode)
          : 502;
      const message = err instanceof Error ? err.message : 'Gagal mengambil gambar.';
      res.status(code).json({ error: message });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get('/api/media-proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Parameter url wajib diisi.' });
      return;
    }

    let parsed: URL;
    try {
      parsed = await assertSafePublicUrl(rawUrl);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode: number }).statusCode)
          : 400;
      res.status(code).json({ error: err instanceof Error ? err.message : 'URL tidak valid.' });
      return;
    }

    if (parsed.protocol !== 'https:' || !isAllowedMediaHost(parsed.hostname)) {
      res.status(403).json({ error: 'Host media terbuka tidak diizinkan.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 22000);
    try {
      let currentUrl = parsed;
      let upstream: Response | null = null;

      for (let hop = 0; hop < 4; hop++) {
        const resp = await fetch(currentUrl.toString(), {
          signal: controller.signal,
          redirect: 'manual',
          headers: {
            'User-Agent': 'FreeAIVideoStudio/2.0',
            Accept: 'video/mp4,video/webm,image/*,*/*;q=0.8',
          },
        });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          if (!loc) {
            res.status(502).json({ error: 'Redirect media tidak valid.' });
            return;
          }
          const nextParsed = await assertSafePublicUrl(new URL(loc, currentUrl).toString());
          if (nextParsed.protocol !== 'https:' || !isAllowedMediaHost(nextParsed.hostname)) {
            res.status(403).json({ error: 'Host tujuan redirect media tidak diizinkan.' });
            return;
          }
          currentUrl = nextParsed;
          continue;
        }
        upstream = resp;
        break;
      }

      if (!upstream) {
        res.status(502).json({ error: 'Terlalu banyak redirect pada media.' });
        return;
      }
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Upstream HTTP ${upstream.status}` });
        return;
      }
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('video/') && !ct.startsWith('image/')) {
        res.status(415).json({ error: 'Respons bukan file video atau gambar.' });
        return;
      }

      const maxMediaBytes = 30 * 1024 * 1024;
      const declaredLen = Number(upstream.headers.get('content-length') || 0);
      if (Number.isFinite(declaredLen) && declaredLen > maxMediaBytes) {
        res.status(413).json({ error: 'Ukuran file media melebihi batas pratinjau 30 MB.' });
        return;
      }

      const arr = await upstream.arrayBuffer();
      if (arr.byteLength < 1000 || arr.byteLength > maxMediaBytes) {
        res.status(502).json({ error: 'Ukuran media tidak valid atau melebihi batas.' });
        return;
      }

      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(Buffer.from(arr));
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode: number }).statusCode)
          : 502;
      const msg = err instanceof Error ? err.message : 'Gagal mengambil media.';
      res.status(code).json({ error: msg });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/search/multi', async (req, res) => {
    try {
      const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
      const originalTopic =
        typeof req.body?.originalTopic === 'string' && req.body.originalTopic.trim().length >= 2
          ? req.body.originalTopic.trim().slice(0, 220)
          : rawQuery;
      const language = typeof req.body?.language === 'string' ? req.body.language : 'Bahasa Indonesia';
      const userGeminiKey =
        typeof req.headers['x-gemini-api-key'] === 'string' ? req.headers['x-gemini-api-key'].trim() : '';
      const userOpenAiKey =
        typeof req.headers['x-openai-api-key'] === 'string' ? req.headers['x-openai-api-key'].trim() : '';
      const userClaudeKey =
        typeof req.headers['x-claude-api-key'] === 'string' ? req.headers['x-claude-api-key'].trim() : '';
      const preferredAi = typeof req.body?.aiProvider === 'string' ? req.body.aiProvider : 'auto';

      if (!rawQuery || rawQuery.length < 2) {
        res.status(400).json({ error: 'Query riset minimal 2 karakter.' });
        return;
      }
      const query = rawQuery.slice(0, 180);
      const preferEnglish = language.toLowerCase() === 'english';
      const englishQuery = await translateQueryToEnglishServer(originalTopic || query);
      const intlQuery = englishQuery && englishQuery.toLowerCase() !== query.toLowerCase() ? englishQuery : query;

      const [
        geminiGrounded,
        googleNewsId,
        googleNewsGlobal,
        bingWeb,
        bingNews,
        ddg,
        wikiId,
        wikiEn,
        wikidata,
        academic,
        arxiv,
      ] = await Promise.all([
        searchWithGeminiGroundingServer(originalTopic || query, language, userGeminiKey),
        searchGoogleNewsRss(query, 'id'),
        searchGoogleNewsRss(intlQuery, 'en'),
        searchBingWebRss(query, preferEnglish ? 'en' : 'id'),
        searchBingNewsRss(query, preferEnglish ? 'en' : 'id'),
        searchDuckDuckGoInstant(intlQuery),
        searchWikipediaGlobal('id', query),
        searchWikipediaGlobal('en', intlQuery),
        searchWikidataEntities(intlQuery),
        searchAcademicGlobal(intlQuery),
        searchArxivPapers(intlQuery),
      ]);

      const enginesQueried = [
        'Google News ID',
        'Google News Global',
        'Bing Web Search',
        'Bing News',
        'DuckDuckGo',
        'Wikipedia ID',
        'Wikipedia EN',
        'Wikidata',
        'OpenAlex',
        'CrossRef',
        'arXiv',
        ...(geminiGrounded.items.length > 0 || geminiGrounded.facts.length > 0 ? ['Google Search Grounding'] : []),
      ];

      const rawPool: ServerSearchResultItem[] = [
        ...geminiGrounded.items,
        ...(preferEnglish ? wikiEn.items : wikiId.items),
        ...(preferEnglish ? wikiId.items : wikiEn.items),
        ...wikidata.items,
        ...bingWeb,
        ...(preferEnglish ? googleNewsGlobal : googleNewsId),
        ...(preferEnglish ? googleNewsId : googleNewsGlobal),
        ...bingNews,
        ...ddg.items,
        ...academic.items,
        ...arxiv.items,
      ];

      const primaryTokens = extractRelevanceTokensServer(query);
      const originalTokens = extractRelevanceTokensServer(originalTopic);
      const intlTokens = extractRelevanceTokensServer(intlQuery);
      const combinedTopicTokens = Array.from(
        new Set([...primaryTokens, ...originalTokens, ...intlTokens])
      ).slice(0, 12);

      const compactSubject = extractCompactTopicKeywordsServer(originalTopic || query);
      const wikiEnTarget =
        compactSubject && compactSubject.toLowerCase() !== intlQuery.toLowerCase()
          ? compactSubject
          : query.toLowerCase() !== intlQuery.toLowerCase()
            ? query
            : '';
      const [wikiEnExtra, wikiIdExtra] = await Promise.all([
        wikiEnTarget ? searchWikipediaGlobal('en', wikiEnTarget) : Promise.resolve(null),
        compactSubject && compactSubject.toLowerCase() !== query.toLowerCase()
          ? searchWikipediaGlobal('id', compactSubject)
          : Promise.resolve(null),
      ]);
      const wikiEnMergedItems = wikiEnExtra ? [...wikiEnExtra.items, ...wikiEn.items] : wikiEn.items;
      const wikiEnMergedFacts = wikiEnExtra ? [...wikiEnExtra.facts, ...wikiEn.facts] : wikiEn.facts;
      const wikiIdMergedItems = wikiIdExtra ? [...wikiIdExtra.items, ...wikiId.items] : wikiId.items;
      const wikiIdMergedFacts = wikiIdExtra ? [...wikiIdExtra.facts, ...wikiId.facts] : wikiId.facts;

      const coreAnchors = primaryTokens.length > 0 ? primaryTokens : originalTokens;
      const normalizeStem = (s: string) =>
        s
          .toLowerCase()
          .replace(/al[-\s]+/g, 'al')
          .replace(/fatihah/g, 'fatiha')
          .replace(/comput(ing|ation|er)/g, 'comput')
          .replace(/komput(asi|er)/g, 'comput')
          .replace(/kuantum/g, 'quantum');

      const allValidCoreStems = Array.from(
        new Set([...coreAnchors, ...intlTokens].map(normalizeStem).filter((w) => w.length >= 3))
      );
      const distinctCorePairs = Array.from(
        new Set(coreAnchors.map(normalizeStem).filter((w) => w.length >= 3))
      );
      const distinctIntlPairs = Array.from(
        new Set(intlTokens.map(normalizeStem).filter((w) => w.length >= 3))
      );

      const hitsCoreAnchor = (title: string, body: string, strictMulti = true) => {
        if (allValidCoreStems.length === 0) return true;
        const text = normalizeStem(`${title} ${body}`);
        const hitCountCore = distinctCorePairs.filter((tok) => text.includes(tok)).length;
        const hitCountIntl = distinctIntlPairs.filter((tok) => text.includes(tok)).length;
        const maxDistinctHits = Math.max(hitCountCore, hitCountIntl);
        if (strictMulti && distinctCorePairs.length >= 2) {
          return maxDistinctHits >= 2;
        }
        return allValidCoreStems.some((tok) => text.includes(tok));
      };

      const minRefScore = coreAnchors.length >= 2 ? 5 : 3;
      const seenUrls = new Set<string>();
      const scoredRefs: Array<{ item: ServerSearchResultItem; score: number }> = [];
      const enginesRespondedSet = new Set<string>();
      let rejectedOffTopicCount = 0;

      const fullRawPool = [...wikiIdMergedItems, ...wikiEnMergedItems, ...rawPool];
      for (const item of fullRawPool) {
        if (!item.url || seenUrls.has(item.url)) continue;
        seenUrls.add(item.url);
        const domain = item.domain || extractDomainSafe(item.url);
        const tier = getDomainAuthorityTierServer(domain, item.engine);
        const textBody = item.snippet || '';
        const isEncyclopediaOrGrounding =
          item.engine === 'Google Search' ||
          item.engine === 'Wikipedia ID' ||
          item.engine === 'Wikipedia EN' ||
          item.engine === 'Wikidata';
        if (!hitsCoreAnchor(item.title, textBody, !isEncyclopediaOrGrounding)) {
          rejectedOffTopicCount += 1;
          continue;
        }
        const relScore = scoreTopicRelevanceServer(
          combinedTopicTokens,
          originalTopic || query,
          item.title,
          textBody,
          domain
        );

        if (relScore >= minRefScore) {
          enginesRespondedSet.add(item.engine);
          const tierBonus = tier === 'tier1' ? 7 : tier === 'tier2' ? 3 : 0;
          scoredRefs.push({
            item: {
              ...item,
              domain,
              authorityTier: tier,
              relevanceScore: relScore + tierBonus,
            },
            score: relScore + tierBonus,
          });
        } else {
          rejectedOffTopicCount += 1;
        }
      }

      // Cross-source & cross-domain reference consensus verification
      for (let i = 0; i < scoredRefs.length; i += 1) {
        const cur = scoredRefs[i].item;
        const curText = `${cur.title} ${cur.snippet || ''}`;
        const matchingDomains = new Set<string>(cur.domain ? [cur.domain] : []);
        for (let j = 0; j < scoredRefs.length; j += 1) {
          if (i === j) continue;
          const other = scoredRefs[j].item;
          if (!other.domain || other.domain === cur.domain) continue;
          const otherText = `${other.title} ${other.snippet || ''}`;
          if (tokenJaccardSimilarity(curText, otherText) >= 0.19) {
            matchingDomains.add(other.domain);
          }
        }
        cur.corroboratedDomains = Math.max(1, matchingDomains.size);
        if (cur.corroboratedDomains >= 2 || cur.authorityTier === 'tier1') {
          cur.isVerifiedConsensus = true;
        }
        scoredRefs[i].score +=
          (cur.isVerifiedConsensus ? 4 : 0) + Math.min(6, (cur.corroboratedDomains - 1) * 3);
      }

      scoredRefs.sort((a, b) => b.score - a.score);
      const references: ServerSearchResultItem[] = scoredRefs.map((r, idx) => ({
        ...r.item,
        citationLabel: `S${idx + 1}`,
      }));
      const tier1Count = references.filter((r) => r.authorityTier === 'tier1').length;

      const minFactScore = coreAnchors.length >= 2 ? 4 : 2;
      const newsSnippetsWithSource = [...googleNewsId, ...googleNewsGlobal, ...bingNews, ...bingWeb]
        .filter(
          (n) =>
            hitsCoreAnchor(n.title, n.snippet || '', true) &&
            scoreTopicRelevanceServer(
              combinedTopicTokens,
              originalTopic || query,
              n.title,
              n.snippet || '',
              n.domain || ''
            ) >= minFactScore
        )
        .map((n) => {
          const t = n.title.trim();
          const s = (n.snippet || '').trim();
          if (!s) return null;
          const sNorm = s.toLowerCase().replace(/[^a-z0-9]+/g, '');
          const tNorm = t.toLowerCase().replace(/[^a-z0-9]+/g, '');
          const text =
            sNorm === tNorm || sNorm.startsWith(tNorm.slice(0, 28)) ? s : `${t}: ${s}`;
          return {
            text,
            engine: n.engine,
            domain: n.domain || extractDomainSafe(n.url),
            tier: getDomainAuthorityTierServer(n.domain, n.engine),
          };
        })
        .filter(
          (
            item
          ): item is {
            text: string;
            engine: string;
            domain: string;
            tier: 'tier1' | 'tier2' | 'tier3';
          } => Boolean(item && item.text.length >= 42 && item.text.length <= 280 && item.text.split(/\s+/).length >= 7)
        );

      interface TaggedFactCandidate {
        text: string;
        engine: string;
        domain: string;
        tier: 'tier1' | 'tier2' | 'tier3';
        score: number;
      }

      const rawFactCandidates: TaggedFactCandidate[] = [];
      const pushTaggedFacts = (
        pool: Array<{ text: string; engine: string; domain: string; tier: 'tier1' | 'tier2' | 'tier3' }>,
        baseWeight: number,
        strictMulti = true
      ) => {
        for (const entry of pool) {
          const clean = decodeHtmlEntitiesBasic(entry.text).replace(/\s+/g, ' ').trim();
          if (clean.length < 32 || clean.length > 320) continue;
          if (!hitsCoreAnchor(clean.slice(0, 96), clean, strictMulti)) {
            rejectedOffTopicCount += 1;
            continue;
          }
          const rel = scoreTopicRelevanceServer(
            combinedTopicTokens,
            originalTopic || query,
            clean.slice(0, 96),
            clean,
            entry.domain
          );
          if (rel < minFactScore) {
            rejectedOffTopicCount += 1;
            continue;
          }
          const hasQuantitativeOrDate =
            /\b(\d{2,4}%?|\d+\s?(persen|juta|miliar|tahun|abad|km|meter|detik|menit|ayat|surah|masehi|hijriah|qubit|bit|nm|ghz))\b/i.test(
              clean
            );
          rawFactCandidates.push({
            text: clean,
            engine: entry.engine,
            domain: entry.domain,
            tier: entry.tier,
            score: baseWeight + rel + (hasQuantitativeOrDate ? 6 : 0),
          });
        }
      };

      const wrapFacts = (
        list: string[],
        engine: string,
        domain: string,
        tier: 'tier1' | 'tier2' | 'tier3'
      ) => list.map((text) => ({ text, engine, domain, tier }));

      pushTaggedFacts(
        wrapFacts(geminiGrounded.facts, 'Google Search Grounding', 'google.com', 'tier1'),
        22,
        false
      );
      if (preferEnglish) {
        pushTaggedFacts(wrapFacts(wikiEnMergedFacts, 'Wikipedia EN', 'en.wikipedia.org', 'tier1'), 19, false);
        pushTaggedFacts(wrapFacts(academic.facts, 'OpenAlex', 'openalex.org', 'tier1'), 16, true);
        pushTaggedFacts(wrapFacts(ddg.facts, 'DuckDuckGo', 'duckduckgo.com', 'tier2'), 13, false);
        pushTaggedFacts(wrapFacts(wikidata.facts, 'Wikidata', 'wikidata.org', 'tier1'), 12, false);
        pushTaggedFacts(wrapFacts(arxiv.facts, 'arXiv', 'arxiv.org', 'tier1'), 13, true);
        pushTaggedFacts(wrapFacts(wikiIdMergedFacts, 'Wikipedia ID', 'id.wikipedia.org', 'tier1'), 12, false);
        pushTaggedFacts(newsSnippetsWithSource, 8, true);
      } else {
        pushTaggedFacts(wrapFacts(wikiIdMergedFacts, 'Wikipedia ID', 'id.wikipedia.org', 'tier1'), 19, false);
        pushTaggedFacts(wrapFacts(wikiEnMergedFacts, 'Wikipedia EN', 'en.wikipedia.org', 'tier1'), 17, false);
        pushTaggedFacts(wrapFacts(academic.facts, 'OpenAlex', 'openalex.org', 'tier1'), 15, true);
        pushTaggedFacts(wrapFacts(wikidata.facts, 'Wikidata', 'wikidata.org', 'tier1'), 13, false);
        pushTaggedFacts(wrapFacts(ddg.facts, 'DuckDuckGo', 'duckduckgo.com', 'tier2'), 12, false);
        pushTaggedFacts(wrapFacts(arxiv.facts, 'arXiv', 'arxiv.org', 'tier1'), 12, true);
        pushTaggedFacts(newsSnippetsWithSource, 8, true);
      }

      // Claim-level cross-engine consensus clustering
      const claimClusters: Array<{
        bestText: string;
        bestScore: number;
        engines: Set<string>;
        domains: Set<string>;
        bestTier: 'tier1' | 'tier2' | 'tier3';
      }> = [];

      const tierRank = { tier1: 3, tier2: 2, tier3: 1 };
      for (const cand of rawFactCandidates) {
        const matchCluster = claimClusters.find(
          (cl) => cl.bestText === cand.text || tokenJaccardSimilarity(cl.bestText, cand.text) >= 0.34
        );
        if (matchCluster) {
          matchCluster.engines.add(cand.engine);
          if (cand.domain) matchCluster.domains.add(cand.domain);
          if (cand.score > matchCluster.bestScore) {
            matchCluster.bestText = cand.text;
            matchCluster.bestScore = cand.score;
          }
          if (tierRank[cand.tier] > tierRank[matchCluster.bestTier]) {
            matchCluster.bestTier = cand.tier;
          }
        } else {
          claimClusters.push({
            bestText: cand.text,
            bestScore: cand.score,
            engines: new Set([cand.engine]),
            domains: new Set(cand.domain ? [cand.domain] : []),
            bestTier: cand.tier,
          });
        }
      }

      // Also corroborate each claim cluster against retrieved top web references
      let verifiedFactsRaw: Array<VerifiedConsensusFact & { rankScore: number }> = claimClusters.map(
        (cl) => {
          const matchedCitations: string[] = [];
          for (const ref of references.slice(0, 12)) {
            const refText = `${ref.title} ${ref.snippet || ''}`;
            const sim = tokenJaccardSimilarity(cl.bestText, refText);
            if (sim >= 0.16 || (ref.engine === cl.engines.values().next().value && sim >= 0.1)) {
              cl.engines.add(ref.engine);
              if (ref.domain) cl.domains.add(ref.domain);
              if (ref.citationLabel) matchedCitations.push(ref.citationLabel);
            }
          }
          const distinctDomainsCount = cl.domains.size;
          const distinctEnginesCount = cl.engines.size;
          const consensusLevel: 'high' | 'medium' | 'single' =
            distinctDomainsCount >= 2 || (cl.bestTier === 'tier1' && distinctEnginesCount >= 2)
              ? 'high'
              : cl.bestTier === 'tier1' || distinctEnginesCount >= 2
                ? 'medium'
                : 'single';
          const levelBonus = consensusLevel === 'high' ? 16 : consensusLevel === 'medium' ? 8 : 0;
          return {
            text: cl.bestText,
            citationTags: Array.from(new Set(matchedCitations)).slice(0, 3),
            corroboratedBy: Array.from(cl.engines).slice(0, 4),
            authorityTier: cl.bestTier,
            consensusLevel,
            rankScore: cl.bestScore + levelBonus + distinctDomainsCount * 4,
          };
        }
      );

      verifiedFactsRaw.sort((a, b) => b.rankScore - a.rankScore);
      const nonSingleCount = verifiedFactsRaw.filter((f) => f.consensusLevel !== 'single').length;
      if (nonSingleCount >= 3) {
        const beforeFilterLen = verifiedFactsRaw.length;
        verifiedFactsRaw = verifiedFactsRaw.filter((f) => f.consensusLevel !== 'single');
        rejectedOffTopicCount += Math.max(0, beforeFilterLen - verifiedFactsRaw.length);
      }

      const verifiedFacts: VerifiedConsensusFact[] = verifiedFactsRaw
        .slice(0, 12)
        .map(({ rankScore: _rank, ...rest }) => rest);
      const orderedFacts: string[] = verifiedFacts.map((f) => f.text);

      // Multi-AI Consensus Synthesis (Gemini AI, ChatGPT, Claude & Free AI citation check)
      let aiSummary = geminiGrounded.summary;
      let aiConsensusProvider: string | undefined = geminiGrounded.summary ? 'gemini-grounding' : undefined;
      const consensusModels: string[] = [];
      if (geminiGrounded.summary || geminiGrounded.items.length > 0) {
        consensusModels.push('Google Gemini Grounding');
      }

      const webCorpusText = [
        ...references.slice(0, 10).map((r) => `${r.title} ${r.snippet || ''}`),
        ...orderedFacts.slice(0, 8),
      ].join(' ');
      const hasCorpusGrounding = (claimText: string): boolean => {
        if (!webCorpusText.trim()) return true;
        const claimTokens = extractRelevanceTokensServer(claimText);
        if (claimTokens.length === 0) return false;
        const corpusLow = webCorpusText.toLowerCase();
        const sharedTokens = claimTokens.filter((t) => corpusLow.includes(t)).length;
        return sharedTokens >= Math.min(2, claimTokens.length);
      };

      const hasOfficialGemini = Boolean(userGeminiKey || process.env.GEMINI_API_KEY?.trim());
      const hasOfficialOpenAi = Boolean(userOpenAiKey || process.env.OPENAI_API_KEY?.trim());
      const hasOfficialClaude = Boolean(userClaudeKey || process.env.ANTHROPIC_API_KEY?.trim());

      const refSnippetsForSynth = references
        .slice(0, 8)
        .map(
          (r, i) =>
            `[S${i + 1}] (${r.engine}${r.authorityTier === 'tier1' ? ' · Tier-1' : ''}) ${r.title}${
              r.snippet ? ` — ${r.snippet}` : ''
            }`
        )
        .join('\n');

      const synthPrompt = `Topik Utama: "${originalTopic}" (query: "${query}", kata kunci EN: "${intlQuery}").
Kata Kunci Jangkar Wajib: ${combinedTopicTokens.join(', ') || query}
Referensi Multi-Sumber Web Terfilter:
${refSnippetsForSynth || '(tidak ada snippet eksternal tambahan; rangkum hanya dari fakta konsensus di bawah)'}
Fakta Konsensus Terkoroborasi:
${orderedFacts.slice(0, 6).map((f, idx) => `${idx + 1}. ${f}`).join('\n') || '-'}

Aturan Konsensus Ketat (Standar Gemini Grounding, ChatGPT Search & Claude Citations):
- Tulis 1 paragraf ringkasan faktual (2-3 kalimat, bahasa ${language}) yang HANYA menyintesis klaim yang didukung oleh [S1]..[S8] atau Fakta Konsensus di atas.
- Cantumkan penanda sitasi seperti [S1] pada kalimat utama bila cocok dengan sumber [S1]..[S8].
- Sertakan 2-4 poin fakta terverifikasi paling akurat yang lolos cek relevansi.
- DILARANG mengarang angka, tahun, atau topik sampingan di luar sumber web di atas.
Kembalikan JSON valid: {"summary":"...","facts":["..."]}`;

      const synthProvidersToRun: Array<UnifiedAiProvider> = [];
      if (hasOfficialOpenAi) synthProvidersToRun.push('openai');
      if (hasOfficialClaude) synthProvidersToRun.push('claude');
      if (hasOfficialGemini && !geminiGrounded.summary) synthProvidersToRun.push('gemini');
      if (synthProvidersToRun.length === 0 && references.length > 0 && orderedFacts.length > 0) {
        synthProvidersToRun.push(
          preferredAi === 'openai' || preferredAi === 'claude' ? preferredAi : 'free-ai'
        );
      }

      if (synthProvidersToRun.length > 0) {
        const synthResults = await Promise.allSettled(
          synthProvidersToRun.slice(0, 3).map((prov) =>
            callUnifiedAiServer({
              provider: prov,
              prompt: synthPrompt,
              systemInstruction:
                'You are a strict web-fact verification judge adhering to Gemini Grounding, ChatGPT Web Search, and Claude Citations standards. Output valid JSON only. Reject any claim not directly grounded in the provided web snippets.',
              jsonMode: true,
              geminiKey: userGeminiKey,
              openaiKey: userOpenAiKey,
              claudeKey: userClaudeKey,
            })
          )
        );

        const synthSummaries: Array<{ provider: string; model: string; summary: string }> = [];
        for (const resPromise of synthResults) {
          if (resPromise.status !== 'fulfilled') continue;
          const synth = resPromise.value;
          const cleanedJson = synth.text.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
          const start = cleanedJson.indexOf('{');
          const end = cleanedJson.lastIndexOf('}');
          if (start === -1 || end <= start) continue;
          try {
            const parsedSynth = JSON.parse(cleanedJson.slice(start, end + 1)) as {
              summary?: string;
              facts?: string[];
            };
            const niceName =
              synth.providerUsed === 'openai'
                ? 'ChatGPT Citations Standard'
                : synth.providerUsed === 'claude'
                  ? 'Claude Citations Standard'
                  : synth.providerUsed === 'gemini'
                    ? 'Gemini Grounding'
                    : 'Free AI Consensus Engine';
            if (!consensusModels.includes(niceName)) {
              consensusModels.push(niceName);
            }
            if (typeof parsedSynth.summary === 'string' && parsedSynth.summary.trim().length > 30) {
              const sText = parsedSynth.summary.trim().slice(0, 560);
              const summaryScore = scoreTopicRelevanceServer(
                combinedTopicTokens,
                originalTopic || query,
                originalTopic,
                sText
              );
              if (summaryScore >= 2 && hasCorpusGrounding(sText)) {
                synthSummaries.push({
                  provider: synth.providerUsed,
                  model: synth.modelUsed,
                  summary: sText,
                });
                enginesRespondedSet.add(`AI Consensus (${synth.providerUsed.toUpperCase()})`);
              }
            }
            if (Array.isArray(parsedSynth.facts)) {
              for (const f of parsedSynth.facts) {
                const trimmedFact = typeof f === 'string' ? f.trim() : '';
                if (
                  trimmedFact.length >= 24 &&
                  hitsCoreAnchor(trimmedFact.slice(0, 96), trimmedFact, false) &&
                  scoreTopicRelevanceServer(
                    combinedTopicTokens,
                    originalTopic || query,
                    trimmedFact.slice(0, 96),
                    trimmedFact
                  ) >= minFactScore &&
                  hasCorpusGrounding(trimmedFact) &&
                  !orderedFacts.some((ex) => ex === trimmedFact || tokenJaccardSimilarity(ex, trimmedFact) >= 0.58)
                ) {
                  orderedFacts.unshift(trimmedFact);
                  verifiedFacts.unshift({
                    text: trimmedFact,
                    citationTags: references[0]?.citationLabel ? [references[0].citationLabel] : [],
                    corroboratedBy: [niceName],
                    authorityTier: references[0]?.authorityTier || 'tier2',
                    consensusLevel: 'high',
                  });
                }
              }
            }
          } catch {
            // Skip malformed JSON from individual model
          }
        }

        if (!aiSummary && synthSummaries.length > 0) {
          aiSummary = synthSummaries[0].summary;
          aiConsensusProvider = synthSummaries.map((s) => `${s.provider}:${s.model}`).join(' + ');
        } else if (synthSummaries.length > 0 && aiConsensusProvider) {
          aiConsensusProvider = `${aiConsensusProvider} + ${synthSummaries
            .map((s) => `${s.provider}:${s.model}`)
            .join(' + ')}`;
        }
      }

      if (consensusModels.length === 0 && references.length > 0) {
        consensusModels.push('Deterministic Multi-Engine Verifier');
      }

      const enginesResponded = Array.from(enginesRespondedSet);
      const uniqueDomains = Array.from(
        new Set(references.map((r) => r.domain).filter((d): d is string => Boolean(d)))
      );

      const wikiIdOk =
        wikiId.summary &&
        scoreTopicRelevanceServer(
          combinedTopicTokens,
          originalTopic || query,
          wikiId.items[0]?.title || '',
          wikiId.summary,
          'id.wikipedia.org'
        ) >= minFactScore
          ? wikiId.summary
          : '';
      const wikiEnOk =
        wikiEn.summary &&
        scoreTopicRelevanceServer(
          combinedTopicTokens,
          originalTopic || query,
          wikiEn.items[0]?.title || '',
          wikiEn.summary,
          'en.wikipedia.org'
        ) >= minFactScore
          ? wikiEn.summary
          : '';

      const summary =
        aiSummary ||
        (preferEnglish
          ? wikiEnOk || orderedFacts.slice(0, 3).join(' ') || wikiIdOk
          : wikiIdOk || orderedFacts.slice(0, 3).join(' ') || wikiEnOk) ||
        newsSnippetsWithSource.slice(0, 2).map((n) => n.text).join(' ') ||
        references
          .slice(0, 3)
          .map((r) => (r.snippet ? `${r.title}: ${r.snippet}` : r.title))
          .join(' · ') ||
        '';

      // Evaluate explicit alignment with the 3 industry web-research verification pillars
      const combinedEvidenceText = `${summary} ${references
        .slice(0, 6)
        .map((r) => `${r.title} ${r.snippet || ''}`)
        .join(' ')} ${orderedFacts.slice(0, 4).join(' ')}`.toLowerCase();
      const matchedAnchors = combinedTopicTokens.filter((tok) => combinedEvidenceText.includes(tok)).length;
      const anchorRatio = combinedTopicTokens.length > 0 ? matchedAnchors / combinedTopicTokens.length : 1;

      const corroboratedFactCount = verifiedFacts.filter(
        (f) => f.consensusLevel === 'high' || f.corroboratedBy.length >= 2
      ).length;
      const consensusStandardsPassed: string[] = [];
      if (tier1Count >= 1 && anchorRatio >= 0.45) {
        consensusStandardsPassed.push('Standar Gemini Grounding (Tier-1 + URL)');
      }
      if (uniqueDomains.length >= 2 && enginesResponded.length >= 2) {
        consensusStandardsPassed.push('Standar ChatGPT Search (Lintas Domain)');
      }
      if (verifiedFacts.some((f) => f.citationTags.length > 0) && corroboratedFactCount >= 1) {
        consensusStandardsPassed.push('Standar Claude Citations (Klaim Terindeks)');
      }

      // Honest strictSyncScore (0..100) reflecting anchor coverage, Tier-1 authority, claim corroboration, and standard compliance
      const anchorPts = Math.round(anchorRatio * 30);
      const consensusRefRatio =
        references.length > 0
          ? references.filter((r) => r.isVerifiedConsensus).length / Math.min(8, references.length)
          : 0;
      const authorityPts = Math.min(25, Math.round(consensusRefRatio * 15) + Math.min(10, tier1Count * 3));
      const claimConsensusRatio =
        verifiedFacts.length > 0 ? corroboratedFactCount / Math.min(6, verifiedFacts.length) : 0;
      const claimPts = Math.min(
        30,
        Math.round(Math.min(1, claimConsensusRatio) * 18) + Math.min(12, verifiedFacts.length * 2)
      );
      const standardPts = Math.min(
        15,
        consensusStandardsPassed.length * 4 + (enginesResponded.length >= 3 ? 3 : enginesResponded.length)
      );
      const strictSyncScore = Math.max(0, Math.min(100, anchorPts + authorityPts + claimPts + standardPts));

      res.json({
        query: originalTopic || query,
        englishQuery: intlQuery,
        summary,
        keyFacts: orderedFacts.slice(0, 12),
        verifiedFacts: verifiedFacts.slice(0, 12),
        corroboratedFactCount,
        consensusModels,
        consensusStandardsPassed,
        relatedTopics: ddg.facts.slice(0, 4),
        references: references.slice(0, 16),
        enginesQueried,
        enginesResponded,
        uniqueDomains,
        academicCount: academic.items.length + arxiv.items.length,
        newsCount: googleNewsId.length + googleNewsGlobal.length + bingNews.length,
        aiConsensusProvider,
        strictSyncScore,
        tier1Count,
        rejectedOffTopicCount,
        anchorTerms: combinedTopicTokens.slice(0, 8),
        researchStandard: `Konsensus Ketat (${consensusStandardsPassed.length}/3 Standar: Gemini · ChatGPT · Claude)`,
        researchedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menjalankan riset multi-search.',
      });
    }
  });

  app.get('/api/media/search', async (req, res) => {
    try {
      const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const rawTopic = typeof req.query.topic === 'string' ? req.query.topic.trim() : '';
      const rawNarration = typeof req.query.narration === 'string' ? req.query.narration.trim() : '';
      const mediaType = typeof req.query.type === 'string' ? req.query.type : 'all';
      if (!rawQuery || rawQuery.length < 2) {
        res.status(400).json({ error: 'Parameter q wajib diisi minimal 2 karakter.' });
        return;
      }
      const query = rawQuery.slice(0, 140);
      const [translatedQuery, translatedTopic, translatedNarration] = await Promise.all([
        translateQueryToEnglishServer(query),
        rawTopic && rawTopic.toLowerCase() !== query.toLowerCase()
          ? translateQueryToEnglishServer(rawTopic)
          : Promise.resolve(''),
        rawNarration && rawNarration.length >= 6
          ? translateQueryToEnglishServer(rawNarration.slice(0, 140))
          : Promise.resolve(''),
      ]);
      const searchEn = translatedQuery || query;
      const compactSearchEn = searchEn.split(/\s+/).slice(0, 3).join(' ').trim() || searchEn;
      const fallbackSearchEn = (translatedTopic || extractCompactTopicKeywordsServer(searchEn) || searchEn)
        .split(/\s+/)
        .slice(0, 3)
        .join(' ');

      interface MediaCandidate {
        id: string;
        title: string;
        mediaType: 'video' | 'image';
        url: string;
        previewUrl: string;
        source: string;
        sourcePageUrl: string;
        width?: number;
        height?: number;
        score: number;
      }

      const candidates: MediaCandidate[] = [];
      const GENERIC_MEDIA_STOP = new Set([
        'the', 'and', 'for', 'with', 'about', 'from', 'into', 'your', 'this', 'that',
        'story', 'history', 'fact', 'facts', 'secret', 'secrets', 'close', 'shot', 'wide',
        'cinematic', 'lighting', 'light', 'photo', 'image', 'video', 'scene', 'view',
        'surah', 'chapter', 'list', 'first', 'part', 'how', 'why', 'what',
      ]);
      const tokenize = (s: string) =>
        s
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 3 && !GENERIC_MEDIA_STOP.has(w));

      const expandTokenVariants = (tok: string): string[] => {
        if (tok === 'fatiha' || tok === 'fatihah' || tok === 'alfatihah') {
          return ['fatiha', 'fatihah', 'alfatihah'];
        }
        if (tok === 'quran' || tok === 'koran') {
          return ['quran', 'koran', 'quranic'];
        }
        if (tok === 'mecca' || tok === 'makkah' || tok === 'mekkah' || tok === 'mekah') {
          return ['mecca', 'makkah', 'mekkah'];
        }
        if (tok === 'medina' || tok === 'madinah') {
          return ['medina', 'madinah'];
        }
        if (tok === 'kaaba' || tok === 'kaba' || tok === 'kabah') {
          return ['kaaba', 'kaba', 'kaabah'];
        }
        if (tok === 'islamic' || tok === 'islam' || tok === 'muslim') {
          return ['islam', 'islamic', 'muslim', 'mosque'];
        }
        return [tok];
      };

      const hasWholeTokenMatch = (haystackLower: string, tok: string): boolean => {
        const variants = expandTokenVariants(tok);
        return variants.some((v) => {
          const esc = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const re = v.length >= 5
            ? new RegExp(`(?:^|[^a-z0-9])${esc}`, 'i')
            : new RegExp(`(?:^|[^a-z0-9])${esc}(?:s|es)?(?:$|[^a-z0-9])`, 'i');
          return re.test(haystackLower);
        });
      };

      const allQueryTokens = Array.from(
        new Set([
          ...tokenize(searchEn),
          ...tokenize(query),
          ...tokenize(translatedTopic),
          ...tokenize(rawTopic),
          ...tokenize(translatedNarration),
        ])
      );
      const coreTokens = Array.from(new Set([...tokenize(searchEn), ...tokenize(query)]));
      const primaryAnchorTokens = Array.from(
        new Set([...tokenize(searchEn), ...tokenize(translatedTopic)])
      ).slice(0, 4);

      const combinedUserIntent = `${rawQuery} ${rawTopic} ${rawNarration} ${searchEn} ${translatedTopic}`.toLowerCase();
      const hasBookIntent = /\b(book|books|novel|library|bookshelf|notebook|textbook|diary|journal|stationery|buku|perpustakaan|catatan|menulis)\b/i.test(
        combinedUserIntent
      );
      const hasDocumentScanIntent = /\b(pdf|scan|manuscript|page|halaman|dokumen)\b/i.test(combinedUserIntent);

      const isNoisyWikimediaAsset = (title: string) => {
        const low = title.toLowerCase();
        if (/(flag of|coat of arms|emblem of|locator map|blank map|map of|diagram|icon|logo|signature|autograph|disambig|wikimedia commons)/.test(low)) {
          return !/(flag|map|logo|diagram|peta|bendera)/.test(query.toLowerCase());
        }
        return false;
      };

      const isGenericBookOrOfficeTrap = (haystackLower: string): boolean => {
        if (hasBookIntent) return false;
        const looksLikeBookOrOffice = /\b(open book|bookshelf|library|textbook|notebook|paperback|hardcover|bookstore|diary|journal|stationery|office desk|study desk|laptop|planner|book cover|reading a book|flipping pages|stack of books|school book|novel|encyclopedia)\b/i.test(
          haystackLower
        ) || (/^book\b|\bbooks?\b/i.test(haystackLower) && !/\b(quran|koran|fatiha|calligraphy|mosque|mecca|kaaba|arab|islamic)\b/i.test(haystackLower));
        if (!looksLikeBookOrOffice) return false;
        const hasSpecificNonBookAnchor = primaryAnchorTokens.some(
          (tok) => tok !== 'book' && tok !== 'books' && hasWholeTokenMatch(haystackLower, tok)
        );
        return !hasSpecificNonBookAnchor;
      };

      const isWrongNamedSurah = (titleLower: string): boolean => {
        const asksFatiha = /\b(fatiha|fatihah|alfatihah)\b/i.test(combinedUserIntent);
        if (!asksFatiha) return false;
        if (/\bsurah\b|\bsura\b/i.test(titleLower) && !/\b(fatiha|fatihah|quran|chapters in the quran)\b/i.test(titleLower)) {
          return true;
        }
        return /\b(saba \(surah\)|al-an'am|al-baqarah|al-fajr|al-kahf|yasin)\b/i.test(titleLower);
      };

      const scoreMatch = (
        title: string,
        base: number,
        exactMatchBonus = 0,
        extraContext = '',
        requireStrongMultiMatch = false
      ): number | null => {
        if (isNoisyWikimediaAsset(title)) return null;
        const titleLower = title.toLowerCase();
        if (isWrongNamedSurah(titleLower)) return null;

        const haystack = `${titleLower} ${extraContext.toLowerCase()}`.trim();
        if (isGenericBookOrOfficeTrap(haystack)) return null;

        const coreHits = coreTokens.filter((t) => hasWholeTokenMatch(haystack, t)).length;
        const topicHits = allQueryTokens.filter((t) => hasWholeTokenMatch(haystack, t)).length;
        const titleOnlyHits = allQueryTokens.filter((t) => hasWholeTokenMatch(titleLower, t)).length;

        if (coreHits === 0 && topicHits === 0) {
          return null;
        }
        if (requireStrongMultiMatch && topicHits < 2 && coreHits < 2) {
          return null;
        }
        if (coreTokens.length >= 2 && coreHits === 0 && titleOnlyHits === 0) {
          return null;
        }

        const ratio = coreTokens.length > 0 ? coreHits / coreTokens.length : 0;
        const titleBonus = titleOnlyHits >= 2 ? 8 : titleOnlyHits === 1 ? 3 : 0;
        const computed = Math.round(
          base + coreHits * 11 + topicHits * 4 + ratio * 16 + titleBonus + exactMatchBonus
        );
        return Math.min(99, computed);
      };

      const [openverseRaw, commonsRaw, wikiEnRaw, wikiIdRaw, nasaRaw, archiveRaw] = await Promise.all([
        fetchTextSafe(
          `https://api.openverse.org/v1/images/?q=${encodeURIComponent(
            compactSearchEn
          )}&page_size=20&mature=false`,
          5200
        ),
        fetchTextSafe(
          `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
            compactSearchEn
          )}&gsrlimit=12&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1280&format=json`,
          5200
        ),
        fetchTextSafe(
          `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
            searchEn
          )}&gsrlimit=6&prop=pageimages&piprop=thumbnail&pithumbsize=1280&format=json`,
          4800
        ),
        fetchTextSafe(
          `https://id.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
            query
          )}&gsrlimit=5&prop=pageimages&piprop=thumbnail&pithumbsize=1280&format=json`,
          4800
        ),
        mediaType === 'image'
          ? Promise.resolve(null)
          : fetchTextSafe(
              `https://images-api.nasa.gov/search?q=${encodeURIComponent(
                compactSearchEn
              )}&media_type=video,image&page_size=6`,
              5000
            ),
        mediaType === 'image'
          ? Promise.resolve(null)
          : fetchTextSafe(
              `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
                `${compactSearchEn} AND mediatype:movies`
              )}&fl[]=identifier,title,description,subject&rows=6&output=json`,
              4500
            ),
      ]);

      // 0. Openverse Creative Commons High-Quality Photography (strict keyword & anti-trap filtering)
      if (openverseRaw) {
        try {
          const ovData = JSON.parse(openverseRaw) as {
            results?: Array<{
              id?: string;
              title?: string;
              url?: string;
              thumbnail?: string;
              foreign_landing_url?: string;
              width?: number;
              height?: number;
              source?: string;
              tags?: Array<{ name?: string }>;
            }>;
          };
          for (const [idx, item] of (ovData.results || []).entries()) {
            const thumb = item.thumbnail || (item.id ? `https://api.openverse.org/v1/images/${item.id}/thumb/` : '');
            if (!thumb || !thumb.startsWith('https://api.openverse.org/')) continue;
            const cleanTitle = (item.title || '').trim();
            if (!cleanTitle) continue;
            const tagsText = (item.tags || [])
              .map((t) => t.name || '')
              .filter(Boolean)
              .join(' ');
            const sc = scoreMatch(cleanTitle, 70, idx < 3 ? 6 : 0, tagsText);
            if (sc === null) continue;
            candidates.push({
              id: `openverse-${item.id || idx + 1}`,
              title: cleanTitle,
              mediaType: 'image',
              url: item.url || thumb,
              previewUrl: `/api/image-proxy?url=${encodeURIComponent(thumb)}`,
              source: `Openverse CC (${item.source || 'Photo'})`,
              sourcePageUrl: item.foreign_landing_url || thumb,
              width: item.width,
              height: item.height,
              score: sc,
            });
          }
        } catch {
          // Ignore parse error
        }
      }

      // 1. Wikimedia Commons high-resolution real photographs (skip PDF/DJVU page scans)
      if (commonsRaw) {
        try {
          const data = JSON.parse(commonsRaw) as {
            query?: {
              pages?: Record<
                string,
                {
                  index?: number;
                  title?: string;
                  imageinfo?: Array<{
                    url?: string;
                    thumburl?: string;
                    width?: number;
                    height?: number;
                    mime?: string;
                    descriptionurl?: string;
                  }>;
                }
              >;
            };
          };
          for (const p of Object.values(data?.query?.pages || {})) {
            const info = p.imageinfo?.[0];
            const src = info?.thumburl || info?.url;
            if (!src || !/\.(jpe?g|png|webp)(\?|$)/i.test(src)) continue;
            if (!hasDocumentScanIntent && /\.(pdf|djvu)\//i.test(src)) continue;
            if (info?.mime && !/^image\/(jpeg|png|webp)/i.test(info.mime)) continue;
            const cleanTitle = (p.title || '').replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '').trim();
            if (!cleanTitle) continue;
            const sc = scoreMatch(cleanTitle, 64, p.index === 1 ? 8 : 0);
            if (sc === null) continue;
            candidates.push({
              id: `commons-${candidates.length + 1}`,
              title: cleanTitle,
              mediaType: 'image',
              url: src,
              previewUrl: `/api/image-proxy?url=${encodeURIComponent(src)}`,
              source: 'Wikimedia Commons',
              sourcePageUrl: info?.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title || '')}`,
              width: info?.width,
              height: info?.height,
              score: sc,
            });
          }
        } catch {
          // Ignore parse error
        }
      }

      const parseWikiImages = (raw: string | null, lang: 'en' | 'id') => {
        if (!raw) return;
        try {
          const data = JSON.parse(raw) as {
            query?: {
              pages?: Record<
                string,
                { index?: number; title?: string; thumbnail?: { source?: string; width?: number; height?: number } }
              >;
            };
          };
          for (const p of Object.values(data?.query?.pages || {})) {
            const src = p.thumbnail?.source;
            if (!src || !/\.(jpe?g|png|webp)(\?|$)/i.test(src)) continue;
            if (!hasDocumentScanIntent && /\.(pdf|djvu)\//i.test(src)) continue;
            const title = (p.title || '').trim();
            if (!title) continue;
            const sc = scoreMatch(title, 62, p.index === 1 ? 10 : 0);
            if (sc === null) continue;
            candidates.push({
              id: `wiki-${lang}-${candidates.length + 1}`,
              title,
              mediaType: 'image',
              url: src,
              previewUrl: `/api/image-proxy?url=${encodeURIComponent(src)}`,
              source: lang === 'id' ? 'Wikipedia Indonesia' : 'Wikipedia English',
              sourcePageUrl: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(
                title.replace(/\s+/g, '_')
              )}`,
              width: p.thumbnail?.width,
              height: p.thumbnail?.height,
              score: sc,
            });
          }
        } catch {
          // Ignore
        }
      };

      parseWikiImages(wikiEnRaw, 'en');
      parseWikiImages(wikiIdRaw, 'id');

      if (nasaRaw) {
        try {
          const data = JSON.parse(nasaRaw) as {
            collection?: {
              items?: Array<{
                href?: string;
                data?: Array<{ nasa_id?: string; title?: string; media_type?: string }>;
                links?: Array<{ href?: string; rel?: string }>;
              }>;
            };
          };
          const nasaItems = (data.collection?.items || []).slice(0, 4);
          await Promise.all(
            nasaItems.map(async (item, idx) => {
              const meta = item.data?.[0];
              if (!meta?.title) return;
              const thumb = item.links?.find((l) => l.rel === 'preview')?.href || '';
              if (meta.media_type === 'video' && item.href && mediaType !== 'image') {
                const manifestRaw = await fetchTextSafe(item.href.replace(/^http:/, 'https:'), 3800);
                if (manifestRaw) {
                  try {
                    const assets = JSON.parse(manifestRaw) as string[];
                    const httpsAssets = assets.map((u) => u.replace(/^http:/, 'https:'));
                    const mp4Url =
                      httpsAssets.find((u) => /~preview\.mp4$/i.test(u)) ||
                      httpsAssets.find((u) => /~mobile\.mp4$/i.test(u)) ||
                      httpsAssets.find((u) => /~small\.mp4$/i.test(u)) ||
                      httpsAssets.find((u) => /~medium\.mp4$/i.test(u));
                    if (mp4Url) {
                      const sc = scoreMatch(meta.title, 70, 0, '', coreTokens.length >= 2);
                      if (sc !== null) {
                        candidates.push({
                          id: `nasa-vid-${idx + 1}`,
                          title: meta.title,
                          mediaType: 'video',
                          url: mp4Url,
                          previewUrl: `/api/media-proxy?url=${encodeURIComponent(mp4Url)}`,
                          source: 'NASA Open Video Library',
                          sourcePageUrl: `https://images.nasa.gov/details/${encodeURIComponent(
                            meta.nasa_id || ''
                          )}`,
                          score: sc,
                        });
                        return;
                      }
                    }
                  } catch {
                    // Fallback to thumb below
                  }
                }
              }
              if (thumb && /\.(jpe?g|png|webp)(\?|$)/i.test(thumb)) {
                const httpsThumb = thumb.replace(/^http:/, 'https:');
                const sc = scoreMatch(meta.title, 60, 0, '', coreTokens.length >= 2);
                if (sc !== null) {
                  candidates.push({
                    id: `nasa-img-${idx + 1}`,
                    title: meta.title,
                    mediaType: 'image',
                    url: httpsThumb,
                    previewUrl: `/api/image-proxy?url=${encodeURIComponent(httpsThumb)}`,
                    source: 'NASA Open Library',
                    sourcePageUrl: `https://images.nasa.gov/details/${encodeURIComponent(
                      meta.nasa_id || ''
                    )}`,
                    score: sc,
                  });
                }
              }
            })
          );
        } catch {
          // Ignore
        }
      }

      // Internet Archive Open Video Clips (ultra-selective: reject book scans, audiobooks, unrelated films)
      if (archiveRaw && mediaType !== 'image') {
        try {
          const arc = JSON.parse(archiveRaw) as {
            response?: {
              docs?: Array<{
                identifier?: string;
                title?: string;
                description?: string | string[];
                subject?: string | string[];
              }>;
            };
          };
          const docs = (arc.response?.docs || []).slice(0, 4);
          await Promise.all(
            docs.map(async (doc, idx) => {
              if (!doc.identifier || !doc.title) return;
              const desc = Array.isArray(doc.description)
                ? doc.description.join(' ')
                : doc.description || '';
              const subj = Array.isArray(doc.subject) ? doc.subject.join(' ') : doc.subject || '';
              const archiveMetaText = `${doc.title} ${subj} ${desc}`.slice(0, 600);
              if (
                !hasBookIntent &&
                /\b(audiobook|ebook|scanned\s+book|book\s+review|textbook|librivox|reading\s+of\s+the\s+book|page\s+turn)\b/i.test(
                  archiveMetaText
                )
              ) {
                return;
              }
              const sc = scoreMatch(doc.title, 64, 0, `${subj} ${desc.slice(0, 220)}`, true);
              if (sc === null) return;
              const metaRaw = await fetchTextSafe(
                `https://archive.org/metadata/${encodeURIComponent(doc.identifier)}/files`,
                3500
              );
              if (!metaRaw) return;
              try {
                const filesData = JSON.parse(metaRaw) as {
                  result?: Array<{ name?: string; size?: string; format?: string }>;
                };
                const mp4 = (filesData.result || []).find(
                  (f) =>
                    f.name &&
                    /\.mp4$/i.test(f.name) &&
                    Number(f.size || 0) > 50_000 &&
                    Number(f.size || 0) < 22 * 1024 * 1024
                );
                if (mp4?.name) {
                  const vidUrl = `https://archive.org/download/${encodeURIComponent(
                    doc.identifier
                  )}/${encodeURIComponent(mp4.name)}`;
                  candidates.push({
                    id: `archive-vid-${idx + 1}`,
                    title: doc.title,
                    mediaType: 'video',
                    url: vidUrl,
                    previewUrl: `/api/media-proxy?url=${encodeURIComponent(vidUrl)}`,
                    source: 'Internet Archive Video',
                    sourcePageUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`,
                    score: sc,
                  });
                }
              } catch {
                // Ignore
              }
            })
          );
        } catch {
          // Ignore
        }
      }

      // Secondary Openverse query using broader topic keyword ONLY if still strictly verified by scoreMatch
      if (candidates.length < 2 && fallbackSearchEn && fallbackSearchEn !== compactSearchEn) {
        const fbRaw = await fetchTextSafe(
          `https://api.openverse.org/v1/images/?q=${encodeURIComponent(
            fallbackSearchEn
          )}&page_size=12&mature=false`,
          4200
        );
        if (fbRaw) {
          try {
            const ovFb = JSON.parse(fbRaw) as {
              results?: Array<{
                id?: string;
                title?: string;
                url?: string;
                thumbnail?: string;
                foreign_landing_url?: string;
                width?: number;
                height?: number;
                source?: string;
                tags?: Array<{ name?: string }>;
              }>;
            };
            for (const [idx, item] of (ovFb.results || []).slice(0, 8).entries()) {
              const thumb = item.thumbnail || (item.id ? `https://api.openverse.org/v1/images/${item.id}/thumb/` : '');
              if (!thumb || !thumb.startsWith('https://api.openverse.org/')) continue;
              const cleanTitle = (item.title || '').trim();
              if (!cleanTitle) continue;
              const tagsText = (item.tags || [])
                .map((t) => t.name || '')
                .filter(Boolean)
                .join(' ');
              const sc = scoreMatch(cleanTitle, 64, 0, tagsText);
              if (sc === null) continue;
              candidates.push({
                id: `openverse-fb-${item.id || idx + 1}`,
                title: cleanTitle,
                mediaType: 'image',
                url: item.url || thumb,
                previewUrl: `/api/image-proxy?url=${encodeURIComponent(thumb)}`,
                source: `Openverse CC (${item.source || 'Topic'})`,
                sourcePageUrl: item.foreign_landing_url || thumb,
                width: item.width,
                height: item.height,
                score: sc,
              });
            }
          } catch {
            // Ignore
          }
        }
      }

      const uniqueByUrl = new Map<string, MediaCandidate>();
      for (const c of candidates) {
        if (c.score < 70) continue;
        if (!uniqueByUrl.has(c.url)) uniqueByUrl.set(c.url, c);
      }

      const ranked = Array.from(uniqueByUrl.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, 12);

      res.json({ query, englishQuery: searchEn, items: ranked });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal mencari media referensi.',
      });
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

  // Live AI Trends Discovery Hub (100% free real-time RSS + public API aggregator)
  type TrendCacheEntry = { expiresAt: number; items: Array<Record<string, unknown>> };
  const trendsMemoryCache = new Map<string, TrendCacheEntry>();

  function decodeXmlText(raw: string): string {
    return raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractXmlTag(block: string, tagName: string): string {
    const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = block.match(new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)</${escaped}>`, 'i'));
    return match && match[1] ? decodeXmlText(match[1]) : '';
  }

  function classifyTrendCategory(
    text: string
  ): 'tech' | 'education' | 'lifestyle' | 'business' | 'history' | 'viral' {
    const lower = text.toLowerCase();
    if (
      /\b(ai|openai|gemini|chatgpt|robot|tech|teknologi|aplikasi|google|apple|iphone|android|chip|software|startup|cyber|kode|coding|data|gadget)\b/i.test(
        lower
      )
    ) {
      return 'tech';
    }
    if (
      /\b(sejarah|kisah|islam|nabi|alquran|al-fatihah|masjid|kuno|peradaban|history|ancient|empire|war|kerajaan|sultan|nusantara)\b/i.test(
        lower
      )
    ) {
      return 'history';
    }
    if (
      /\b(saham|ihsg|ekonomi|bisnis|rupiah|investasi|kripto|crypto|bitcoin|cuan|omzet|umkm|harga|pajak|finance|market|bank|dollar|emas)\b/i.test(
        lower
      )
    ) {
      return 'business';
    }
    if (
      /\b(sains|science|fakta|riset|penelitian|edukasi|belajar|kesehatan|otak|psikologi|universitas|nasa|angkasa|biologi|fisika|tips)\b/i.test(
        lower
      )
    ) {
      return 'education';
    }
    if (
      /\b(kuliner|resep|wisata|travel|film|musik|olahraga|timnas|bola|fashion|gaya hidup|kopi|skincare|konser|drama)\b/i.test(
        lower
      )
    ) {
      return 'lifestyle';
    }
    return 'viral';
  }

  function buildCapCutPresetForTrend(
    title: string,
    category: 'tech' | 'education' | 'lifestyle' | 'business' | 'history' | 'viral',
    region: string,
    summaryText: string
  ) {
    const cleanTitle = title.replace(/\s*[-–|]\s*[^-–|]{2,40}$/, '').trim() || title.trim();
    const compactTag = cleanTitle
      .replace(/[^a-zA-Z0-9\s]/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .join('');
    const baseTag = compactTag.length > 2 ? `#${compactTag}` : '#TrendingHariIni';

    if (category === 'history') {
      return {
        hookFormula: `Kisah nyata di balik ${cleanTitle} yang jarang diceritakan...`,
        promptTemplate: `Buat video dokumenter pendek yang menyentuh dan faktual tentang "${cleanTitle}". Mulai dengan hook 3 detik yang memancing rasa ingin tahu, uraikan kronologi & fakta utamanya secara akurat, dan tutup dengan refleksi bermakna. Konteks: ${summaryText.slice(0, 160)}`,
        recommendedStyle: 'Documentary',
        recommendedSubtitle: 'cinema-clean',
        recommendedColorGrade: 'warm-film',
        recommendedMusic: 'ambient',
        recommendedAspectRatio: '9:16',
        recommendedDurationSec: 45,
        hashtags: ['#FYP', '#Sejarah', '#KisahNyata', baseTag, '#Shorts'],
      };
    }
    if (category === 'tech') {
      return {
        hookFormula: `${cleanTitle} baru saja mengubah cara kerja kita — ini dampaknya!`,
        promptTemplate: `Buat video explainer ritme cepat tentang tren teknologi "${cleanTitle}". Jelaskan apa yang terjadi, kenapa penting sekarang, dan 3 dampak nyatanya bagi pengguna sehari-hari. Konteks: ${summaryText.slice(0, 160)}`,
        recommendedStyle: 'Cyberpunk Neon',
        recommendedSubtitle: 'hormozi-bold',
        recommendedColorGrade: 'cinema-teal',
        recommendedMusic: 'upbeat',
        recommendedAspectRatio: '9:16',
        recommendedDurationSec: 45,
        hashtags: ['#FYP', '#Teknologi', '#TrenAI', baseTag, '#Shorts'],
      };
    }
    if (category === 'business') {
      return {
        hookFormula: `Angka di balik ${cleanTitle} ini bikin banyak orang kaget...`,
        promptTemplate: `Buat video edukasi bisnis & keuangan yang tajam tentang "${cleanTitle}". Buka dengan fakta/angka mengejutkan, jelaskan penyebab & peluangnya secara objektif, dan beri 1 langkah praktis untuk penonton. Konteks: ${summaryText.slice(0, 160)}`,
        recommendedStyle: 'Cinematic',
        recommendedSubtitle: 'hormozi-bold',
        recommendedColorGrade: 'vivid-shorts',
        recommendedMusic: 'lofi',
        recommendedAspectRatio: '9:16',
        recommendedDurationSec: 45,
        hashtags: ['#FYP', '#Bisnis', '#EdukasiKeuangan', baseTag, '#Shorts'],
      };
    }
    if (category === 'education') {
      return {
        hookFormula: `Fakta sains & riset terbaru di balik ${cleanTitle}!`,
        promptTemplate: `Buat video edukasi faktual dan mudah dipahami tentang "${cleanTitle}". Ubah konsep kompleks menjadi visual yang konkret untuk setiap adegan tanpa jargon rumit. Konteks: ${summaryText.slice(0, 160)}`,
        recommendedStyle: 'Realistic Photography',
        recommendedSubtitle: 'karaoke-pill',
        recommendedColorGrade: 'natural',
        recommendedMusic: 'lofi',
        recommendedAspectRatio: '9:16',
        recommendedDurationSec: 45,
        hashtags: ['#FYP', '#FaktaUnik', '#Edukasi', baseTag, '#Shorts'],
      };
    }
    if (category === 'lifestyle') {
      return {
        hookFormula: `Kenapa ${cleanTitle} lagi ramai dibicarakan minggu ini?`,
        promptTemplate: `Buat video gaya hidup estetik & komunikatif membahas "${cleanTitle}". Gunakan transisi cepat, visual konkret per segmen, dan ajakan diskusi di komentar. Konteks: ${summaryText.slice(0, 160)}`,
        recommendedStyle: 'Cinematic',
        recommendedSubtitle: 'karaoke-pill',
        recommendedColorGrade: 'warm-film',
        recommendedMusic: 'lofi',
        recommendedAspectRatio: '9:16',
        recommendedDurationSec: 30,
        hashtags: ['#FYP', '#Lifestyle', '#Trending2026', baseTag, '#Shorts'],
      };
    }
    return {
      hookFormula:
        region === 'US'
          ? `Everyone is talking about ${cleanTitle} — here is what actually happened!`
          : `Lagi ramai dibahas: ini fakta sebenarnya soal ${cleanTitle}!`,
      promptTemplate: `Buat video singkat FYP yang padat fakta dan visual konkret membahas topik trending "${cleanTitle}". Buka langsung ke inti peristiwa tanpa basa-basi. Konteks: ${summaryText.slice(0, 160)}`,
      recommendedStyle: 'Documentary',
      recommendedSubtitle: 'hormozi-bold',
      recommendedColorGrade: 'vivid-shorts',
      recommendedMusic: 'upbeat',
      recommendedAspectRatio: '9:16',
      recommendedDurationSec: 45,
      hashtags: ['#FYP', '#Viral', '#TrendingHariIni', baseTag, '#Shorts'],
    };
  }

  async function fetchLiveTrendsFromSources(regionParam: string) {
    const regions = regionParam === 'US' ? ['US'] : regionParam === 'ID' ? ['ID'] : ['ID', 'US'];
    const collected: Array<Record<string, unknown>> = [];
    const seenKeys = new Set<string>();

    const pushTrend = (raw: {
      title: string;
      summary: string;
      trafficLabel: string;
      source: string;
      sourceUrl?: string;
      publishedAt?: string;
      region: string;
      forcedCategory?: 'tech' | 'education' | 'lifestyle' | 'business' | 'history' | 'viral';
    }) => {
      const cleanTitle = raw.title.replace(/\s+/g, ' ').trim();
      if (cleanTitle.length < 4) return;
      const key = cleanTitle.toLowerCase().slice(0, 64);
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      const category = raw.forcedCategory || classifyTrendCategory(`${cleanTitle} ${raw.summary}`);
      const preset = buildCapCutPresetForTrend(cleanTitle, category, raw.region, raw.summary || cleanTitle);
      collected.push({
        id: `trend-${Buffer.from(key).toString('base64url').slice(0, 16)}-${collected.length}`,
        title: cleanTitle,
        category,
        region: raw.region,
        trafficLabel: raw.trafficLabel,
        source: raw.source,
        sourceUrl: raw.sourceUrl,
        publishedAt: raw.publishedAt,
        summary: raw.summary || cleanTitle,
        ...preset,
      });
    };

    const tasks: Array<Promise<void>> = [];

    for (const geo of regions) {
      // 1. Google Trends Daily RSS (free, no key)
      tasks.push(
        (async () => {
          try {
            const resp = await fetch(`https://trends.google.com/trending/rss?geo=${geo}`, {
              headers: { 'User-Agent': 'FreeAIVideoStudio/1.0' },
              signal: AbortSignal.timeout(5500),
            });
            if (!resp.ok) return;
            const xml = await resp.text();
            const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
            for (const block of items.slice(0, 12)) {
              const title = extractXmlTag(block, 'title');
              const traffic = extractXmlTag(block, 'ht:approx_traffic') || 'Trending';
              const newsTitle = extractXmlTag(block, 'ht:news_item_title');
              const newsUrl = extractXmlTag(block, 'ht:news_item_url') || extractXmlTag(block, 'link');
              const pubDate = extractXmlTag(block, 'pubDate');
              pushTrend({
                title,
                summary: newsTitle || `Pencarian populer di Google Trends ${geo}`,
                trafficLabel: `${traffic} pencarian`,
                source: `Google Trends ${geo}`,
                sourceUrl: newsUrl || undefined,
                publishedAt: pubDate || undefined,
                region: geo,
              });
            }
          } catch {
            // Skip unreachable feed
          }
        })()
      );

      // 2. Google News Top Stories RSS (free, no key)
      const newsUrl =
        geo === 'ID'
          ? 'https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id'
          : 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en';
      tasks.push(
        (async () => {
          try {
            const resp = await fetch(newsUrl, {
              headers: { 'User-Agent': 'FreeAIVideoStudio/1.0' },
              signal: AbortSignal.timeout(5500),
            });
            if (!resp.ok) return;
            const xml = await resp.text();
            const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
            for (const block of items.slice(0, 12)) {
              const fullTitle = extractXmlTag(block, 'title');
              const parts = fullTitle.split(/\s+[-–]\s+/);
              const mediaOutlet = parts.length > 1 ? parts.pop() : '';
              const title = parts.join(' - ') || fullTitle;
              const link = extractXmlTag(block, 'link');
              const pubDate = extractXmlTag(block, 'pubDate');
              pushTrend({
                title,
                summary: mediaOutlet ? `Sorotan berita terbaru dari ${mediaOutlet}` : fullTitle,
                trafficLabel: mediaOutlet ? `Media: ${mediaOutlet}` : 'Berita Populer',
                source: `Google News ${geo}`,
                sourceUrl: link || undefined,
                publishedAt: pubDate || undefined,
                region: geo,
              });
            }
          } catch {
            // Skip unreachable feed
          }
        })()
      );
    }

    // 3. Google News Technology & Business Indonesia RSS (so categories always have rich real topics)
    if (regions.includes('ID')) {
      tasks.push(
        (async () => {
          try {
            const techResp = await fetch(
              'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=id&gl=ID&ceid=ID:id',
              { headers: { 'User-Agent': 'FreeAIVideoStudio/1.0' }, signal: AbortSignal.timeout(5500) }
            );
            if (!techResp.ok) return;
            const xml = await techResp.text();
            const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
            for (const block of items.slice(0, 8)) {
              const fullTitle = extractXmlTag(block, 'title');
              const title = fullTitle.replace(/\s+[-–]\s+[^-–]+$/, '').trim() || fullTitle;
              const link = extractXmlTag(block, 'link');
              const pubDate = extractXmlTag(block, 'pubDate');
              pushTrend({
                title,
                summary: fullTitle,
                trafficLabel: 'Teknologi & AI Populer',
                source: 'Google News Tech ID',
                sourceUrl: link || undefined,
                publishedAt: pubDate || undefined,
                region: 'ID',
                forcedCategory: 'tech',
              });
            }
          } catch {
            // Ignore
          }
        })()
      );
    }

    // 4. Hacker News live top stories JSON (free global tech/AI pulse)
    tasks.push(
      (async () => {
        try {
          const idsResp = await fetch('https://hacker-news.firebaseio.com/v0/topstories.json', {
            signal: AbortSignal.timeout(5000),
          });
          if (!idsResp.ok) return;
          const ids = (await idsResp.json()) as number[];
          const topIds = Array.isArray(ids) ? ids.slice(0, 8) : [];
          const stories = await Promise.all(
            topIds.map(async (id) => {
              const r = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {
                signal: AbortSignal.timeout(4000),
              });
              if (!r.ok) return null;
              return (await r.json()) as {
                title?: string;
                url?: string;
                score?: number;
                descendants?: number;
                time?: number;
              };
            })
          );
          for (const st of stories) {
            if (!st?.title) continue;
            pushTrend({
              title: st.title,
              summary: `Diskusi teknologi global (${st.score || 0} poin · ${st.descendants || 0} komentar)`,
              trafficLabel: `${st.score || 0} upvotes`,
              source: 'Hacker News Live',
              sourceUrl: st.url,
              publishedAt: st.time ? new Date(st.time * 1000).toISOString() : undefined,
              region: 'US',
              forcedCategory: 'tech',
            });
          }
        } catch {
          // Ignore
        }
      })()
    );

    await Promise.allSettled(tasks);
    return collected;
  }

  app.get('/api/trends', async (req, res) => {
    const regionRaw = String(req.query.region || 'ALL').toUpperCase();
    const region = regionRaw === 'ID' || regionRaw === 'US' ? regionRaw : 'ALL';
    const category = String(req.query.category || 'all').toLowerCase();
    const query = String(req.query.q || '').trim().toLowerCase();
    const forceRefresh = String(req.query.refresh || '') === '1';

    try {
      let cached = trendsMemoryCache.get(region);
      if (forceRefresh || !cached || Date.now() > cached.expiresAt) {
        const fresh = await fetchLiveTrendsFromSources(region);
        cached = {
          expiresAt: Date.now() + 5 * 60 * 1000,
          items: fresh,
        };
        trendsMemoryCache.set(region, cached);
      }

      let items = cached.items;
      if (category && category !== 'all') {
        items = items.filter((item) => item.category === category);
      }
      if (query) {
        items = items.filter((item) => {
          const hay = `${String(item.title || '')} ${String(item.summary || '')} ${String(
            item.source || ''
          )}`.toLowerCase();
          return hay.includes(query);
        });
      }

      res.json({
        updatedAt: new Date().toISOString(),
        region,
        total: items.length,
        items: items.slice(0, 36),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Gagal mengambil daftar tren langsung.',
        items: [],
      });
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
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.html')) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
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
