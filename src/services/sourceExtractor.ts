import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedSourceDocument {
  title: string;
  description: string;
  text: string;
  sourceUrl?: string;
  fileName?: string;
  wordCount: number;
  pageCount?: number;
}

const isStaticHosted = (): boolean =>
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

function cleanExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 14000);
}

async function tryWikipediaDirectUrl(parsed: URL): Promise<ExtractedSourceDocument | null> {
  const hostMatch = parsed.hostname.match(/^([a-z]{2,3})\.(?:m\.)?wikipedia\.org$/i);
  if (!hostMatch) return null;
  const lang = hostMatch[1].toLowerCase();
  const wikiMatch = parsed.pathname.match(/^\/wiki\/(.+)$/);
  if (!wikiMatch) return null;
  const pageTitle = decodeURIComponent(wikiMatch[1]).replace(/_/g, ' ');

  const apiUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exsectionformat=plain&titles=${encodeURIComponent(
    pageTitle
  )}&format=json&origin=*`;
  const res = await fetch(apiUrl);
  if (!res.ok) return null;
  const data = (await res.json()) as {
    query?: { pages?: Record<string, { title?: string; extract?: string }> };
  };
  const pages = Object.values(data.query?.pages || {});
  const first = pages[0];
  if (!first?.extract || first.extract.length < 80) return null;
  const cleaned = cleanExtractedText(first.extract);
  return {
    title: first.title || pageTitle,
    description: cleaned.slice(0, 220),
    text: cleaned,
    sourceUrl: parsed.toString(),
    wordCount: cleaned.split(/\s+/).filter(Boolean).length,
  };
}

async function tryJinaReaderFallback(cleanUrl: string): Promise<ExtractedSourceDocument | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch(`https://r.jina.ai/${cleanUrl}`, {
      signal: controller.signal,
      headers: {
        Accept: 'text/plain',
      },
    });
    if (!res.ok) return null;
    const md = await res.text();
    if (!md || md.trim().length < 100) return null;

    const titleMatch = md.match(/^Title:\s*(.+)$/m);
    const title = titleMatch?.[1]?.trim() || new URL(cleanUrl).hostname;
    const stripped = cleanExtractedText(
      md
        .replace(/^Title:.*$/m, '')
        .replace(/^URL Source:.*$/m, '')
        .replace(/^Markdown Content:\s*/m, '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/^#{1,6}\s*/gm, '')
    );
    if (stripped.length < 80) return null;
    return {
      title,
      description: stripped.slice(0, 220),
      text: stripped,
      sourceUrl: cleanUrl,
      wordCount: stripped.split(/\s+/).filter(Boolean).length,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function extractTextFromUrl(rawUrl: string): Promise<ExtractedSourceDocument> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Masukkan tautan artikel atau blog terlebih dahulu.');
  }

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error('Format link artikel tidak valid.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Hanya link HTTP atau HTTPS yang didukung.');
  }

  const normalizedUrl = parsed.toString();

  // 1. Direct Wikipedia CORS API (fast & cleanest)
  const wikiDoc = await tryWikipediaDirectUrl(parsed).catch(() => null);
  if (wikiDoc) return wikiDoc;

  // 2. Backend SSRF-protected extractor when running with Node.js server
  if (!isStaticHosted()) {
    try {
      const res = await fetch('/api/extract-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: normalizedUrl }),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          title?: string;
          description?: string;
          content?: string;
          url?: string;
          wordCount?: number;
        };
        const text = cleanExtractedText(data.content || '');
        if (text.length >= 60) {
          return {
            title: String(data.title || parsed.hostname),
            description: String(data.description || ''),
            text,
            sourceUrl: data.url || normalizedUrl,
            wordCount: data.wordCount || text.split(/\s+/).filter(Boolean).length,
          };
        }
      } else if (res.status === 400 || res.status === 403 || res.status === 415) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `URL ditolak (${res.status}).`);
      }
    } catch (err) {
      if (err instanceof Error && (err.message.includes('diblokir') || err.message.includes('privat'))) {
        throw err;
      }
    }
  }

  // 3. CORS-friendly static fallback (works on GitHub Pages)
  const jinaDoc = await tryJinaReaderFallback(normalizedUrl);
  if (jinaDoc) return jinaDoc;

  throw new Error(
    'Gagal mengekstrak isi artikel dari link tersebut (situs memblokir akses otomatis). Salin teks atau unggah file PDF/TXT sebagai alternatif.'
  );
}

export async function extractTextFromDocumentFile(file: File): Promise<ExtractedSourceDocument> {
  const nameLower = file.name.toLowerCase();
  const maxBytes = 25 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error('Ukuran dokumen maksimal 25 MB.');
  }

  if (nameLower.endsWith('.txt') || nameLower.endsWith('.md') || file.type.startsWith('text/')) {
    const raw = await file.text();
    const cleaned = cleanExtractedText(raw);
    if (cleaned.length < 40) {
      throw new Error('Isi berkas teks terlalu singkat atau kosong.');
    }
    const baseTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    return {
      title: baseTitle || 'Dokumen Teks',
      description: cleaned.slice(0, 220),
      text: cleaned,
      fileName: file.name,
      wordCount: cleaned.split(/\s+/).filter(Boolean).length,
    };
  }

  if (nameLower.endsWith('.pdf') || file.type === 'application/pdf') {
    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    const pdf = await loadingTask.promise;
    const totalPages = pdf.numPages || 1;
    const maxPagesToRead = Math.min(totalPages, 30);

    const pageTexts: string[] = [];
    for (let p = 1; p <= maxPagesToRead; p++) {
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      const strings = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .filter(Boolean);
      const joined = strings.join(' ').replace(/\s+/g, ' ').trim();
      if (joined) {
        pageTexts.push(joined);
      }
      if (pageTexts.join('\n\n').length >= 14000) break;
    }

    const cleaned = cleanExtractedText(pageTexts.join('\n\n'));
    if (cleaned.length < 40) {
      throw new Error(
        'PDF tidak mengandung teks terbaca (kemungkinan PDF hasil scan gambar). Gunakan PDF berbasis teks atau tempel ringkasannya.'
      );
    }

    const baseTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    return {
      title: baseTitle || 'Dokumen PDF',
      description: cleaned.slice(0, 220),
      text: cleaned,
      fileName: file.name,
      pageCount: totalPages,
      wordCount: cleaned.split(/\s+/).filter(Boolean).length,
    };
  }

  throw new Error('Format dokumen belum didukung. Unggah berkas .PDF, .TXT, atau .MD.');
}
