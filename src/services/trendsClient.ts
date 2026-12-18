import { callBestAi } from './multiAiClient';
import { AiTrendItem, StudioConfig, TrendCategoryId } from '../types/studio';

export interface LiveTrendsResponse {
  updatedAt: string;
  region: string;
  total: number;
  items: AiTrendItem[];
}

export async function fetchLiveAiTrends(params: {
  category?: TrendCategoryId;
  region?: 'ALL' | 'ID' | 'US';
  query?: string;
  forceRefresh?: boolean;
}): Promise<LiveTrendsResponse> {
  const sp = new URLSearchParams();
  if (params.category && params.category !== 'all') sp.set('category', params.category);
  if (params.region) sp.set('region', params.region);
  if (params.query?.trim()) sp.set('q', params.query.trim());
  if (params.forceRefresh) sp.set('refresh', '1');

  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

  if (!isStaticHost) {
    const res = await fetch(`/api/trends?${sp.toString()}`, {
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Gagal memuat tren (${res.status})`);
    }
    return (await res.json()) as LiveTrendsResponse;
  }

  // Static-host live fallback via Hacker News public CORS-friendly JSON API
  const idsResp = await fetch('https://hacker-news.firebaseio.com/v0/topstories.json', {
    signal: AbortSignal.timeout(6000),
  });
  const ids = ((await idsResp.json()) as number[]).slice(0, 10);
  const stories = await Promise.all(
    ids.map(async (id) => {
      const r = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`);
      return r.ok ? ((await r.json()) as { title?: string; url?: string; score?: number }) : null;
    })
  );
  const items: AiTrendItem[] = stories
    .filter((s): s is NonNullable<typeof s> => Boolean(s?.title))
    .map((st, idx) => ({
      id: `hn-static-${idx}`,
      title: String(st.title),
      category: 'tech',
      region: 'US',
      trafficLabel: `${st.score || 0} upvotes`,
      source: 'Hacker News Live',
      sourceUrl: st.url,
      summary: String(st.title),
      hookFormula: `Teknologi ini sedang ramai: ${st.title}`,
      promptTemplate: `Buat video explainer pendek tentang "${st.title}" yang padat fakta, visual konkret, dan CTA diskusi di komentar.`,
      recommendedStyle: 'Cinematic',
      recommendedSubtitle: 'hormozi-bold',
      recommendedColorGrade: 'cinema-teal',
      recommendedMusic: 'upbeat',
      recommendedAspectRatio: '9:16',
      recommendedDurationSec: 45,
      hashtags: ['#FYP', '#Teknologi', '#TrenAI', '#Shorts'],
    }));

  return {
    updatedAt: new Date().toISOString(),
    region: 'US',
    total: items.length,
    items,
  };
}

export async function remixTrendWithFreeAi(
  trend: AiTrendItem,
  config: StudioConfig
): Promise<{ hookFormula: string; promptTemplate: string }> {
  const prompt = `Anda adalah kreator konten viral spesialis CapCut Tren AI & Shorts/Reels Indonesia.
Ubah topik tren berikut menjadi sudut pandang video pendek yang unik, segar, bebas klikbait murahan, dan siap dibuat jadi video 30-45 detik:
- Judul Tren: "${trend.title}"
- Ringkasan: "${trend.summary}"
- Kategori: ${trend.category}

Kembalikan HANYA JSON valid:
{
  "hookFormula": "Kalimat hook 3 detik pertama (maks 16 kata, Indonesia)",
  "promptTemplate": "Instruksi prompt lengkap 2-3 kalimat untuk membuat naskah & visual video (Indonesia)"
}`;

  try {
    const out = await callBestAi(config, { prompt, jsonMode: true, useSearch: false });
    const match = out.text.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match ? match[0] : out.text) as {
      hookFormula?: string;
      promptTemplate?: string;
    };
    if (parsed.hookFormula && parsed.promptTemplate) {
      return {
        hookFormula: String(parsed.hookFormula).trim(),
        promptTemplate: String(parsed.promptTemplate).trim(),
      };
    }
  } catch {
    // Graceful local remix fallback
  }

  return {
    hookFormula: `3 sisi tersembunyi dari "${trend.title}" yang jarang dibahas!`,
    promptTemplate: `Buat video 45 detik bergaya ${trend.recommendedStyle} tentang "${trend.title}". Mulai dengan fakta pemicu rasa penasaran, lanjutkan dengan 3 poin dampak konkret, dan tutup dengan pertanyaan interaktif di komentar.`,
  };
}
