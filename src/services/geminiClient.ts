import { AspectRatio, KnowledgeReference, ResearchObservation, SceneSegment, SeoPackage, VisualStyle } from '../types/studio';
import { KnowledgeBrief } from './knowledgeClient';

export const FREE_TIER_GEMINI_MODELS = [
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Gemini 4 Flash 2026 · Gratis)' },
  { id: 'gemini-4-neon', label: 'gemini-4-neon (Gemini 4 Pro Penalaran · Free Limit)' },
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Flash Lite Ultra Cepat · Gratis)' },
  { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash (Cadangan Free Tier Stabil)' },
];

export function normalizeFreeGeminiModel(model?: string): string {
  const clean = (model || '').trim();
  if (
    !clean ||
    clean === 'gemini-3.8-flash' ||
    clean === 'gemini-3.6-flash' ||
    clean === 'gemini-2.0-flash'
  ) {
    return 'gemini-4-hydrogen';
  }
  return clean;
}

export class GeminiQuotaError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'GeminiQuotaError';
    this.status = status;
  }
}

function extractJsonPayload(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

interface GeminiCallOutput {
  text: string;
  groundingReferences: KnowledgeReference[];
}

async function callGeminiWithOptionalSearch(
  apiKey: string,
  model: string,
  prompt: string,
  jsonMode = true,
  useSearchGrounding = false
): Promise<GeminiCallOutput> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error(
      'Gemini API Key belum diisi. Buka menu "Layanan & Key" untuk memasukkan API key gratis dari Google AI Studio, atau gunakan mode otomatis gratis.'
    );
  }

  const primaryModel = normalizeFreeGeminiModel(model);
  const candidateModels = Array.from(
    new Set([primaryModel, 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'])
  );

  let chosenModel = primaryModel;
  let response: Response | null = null;

  for (const candidateModel of candidateModels) {
    chosenModel = candidateModel;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      candidateModel
    )}:generateContent?key=${encodeURIComponent(cleanKey)}`;

    const execute = async (withSearch: boolean): Promise<Response> => {
      const body: Record<string, unknown> = {
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          temperature: 0.7,
          ...(jsonMode && !withSearch ? { responseMimeType: 'application/json' } : {}),
        },
        ...(withSearch ? { tools: [{ google_search: {} }] } : {}),
      };

      return fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    };

    try {
      response = await execute(useSearchGrounding);
      if (useSearchGrounding && (response.status === 400 || response.status === 404)) {
        response = await execute(false);
      }
    } catch {
      throw new Error(
        'Gagal terhubung ke Gemini API. Periksa koneksi internet Anda, atau lanjutkan dengan mode riset lokal gratis.'
      );
    }

    if (response.ok) {
      break;
    }

    // Automatically rotate to next free-tier model if this model hits 404 or 429
    if (response.status !== 404 && response.status !== 429) {
      break;
    }
  }

  if (!response) {
    throw new Error('Gagal menghubungi endpoint Gemini API.');
  }

  if (!response.ok) {
    let apiErrorMsg = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      if (errJson?.error?.message) {
        apiErrorMsg = errJson.error.message;
      }
    } catch {
      // Ignore parse failure
    }

    if (response.status === 429) {
      throw new GeminiQuotaError(
        `Kuota atau rate-limit Free Tier Gemini API tercapai (HTTP 429). Tunggu 30–60 detik, ganti ke model free-tier lain di Settings, atau lanjutkan dengan riset lokal gratis. Detail: ${apiErrorMsg}`,
        429
      );
    }

    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new GeminiQuotaError(
        `Gemini API Key tidak valid atau akses ditolak (HTTP ${response.status}). Periksa kembali key Anda di Settings. Detail: ${apiErrorMsg}`,
        response.status
      );
    }

    if (response.status === 404) {
      throw new GeminiQuotaError(
        `Model "${chosenModel}" tidak ditemukan pada endpoint API Anda (HTTP 404). Coba pilih model lain di Settings, misalnya gemini-3.5-flash-lite atau gemini-2.5-flash.`,
        404
      );
    }

    throw new Error(`Permintaan Gemini API gagal (${response.status}): ${apiErrorMsg}`);
  }

  const data = await response.json();
  const candidate = data?.candidates?.[0];
  const text = candidate?.content?.parts
    ?.map((part: { text?: string }) => part.text ?? '')
    .join('')
    .trim();

  if (!text) {
    throw new Error(
      'Gemini mengembalikan respons kosong. Coba ulangi permintaan atau sesuaikan topik agar lebih spesifik.'
    );
  }

  const chunks = candidate?.groundingMetadata?.groundingChunks;
  const groundingReferences: KnowledgeReference[] = Array.isArray(chunks)
    ? chunks
        .map((c: { web?: { uri?: string; title?: string } }) =>
          c?.web?.uri
            ? {
                title: String(c.web.title || c.web.uri),
                url: String(c.web.uri),
                source: 'Google Search Grounding',
              }
            : null
        )
        .filter((x: KnowledgeReference | null): x is KnowledgeReference => Boolean(x))
        .slice(0, 5)
    : [];

  return { text, groundingReferences };
}

async function callGeminiGenerateContent(
  apiKey: string,
  model: string,
  prompt: string,
  jsonMode = true
): Promise<string> {
  const out = await callGeminiWithOptionalSearch(apiKey, model, prompt, jsonMode, false);
  return out.text;
}

export interface GeneratedScriptResult {
  titleOptions: string[];
  hookHeadline: string;
  thumbnailText: string;
  ctaText: string;
  knowledgeSummary?: string;
  references?: KnowledgeReference[];
  researchObservation?: ResearchObservation;
  scenes: SceneSegment[];
}

export interface SeriesContextInput {
  seriesName?: string;
  episodeNumber?: number;
  previousEpisodeSummary?: string;
}

export interface SourceContentInput {
  title?: string;
  text: string;
  url?: string;
}

function splitSourceSentences(raw: string): string[] {
  return raw
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 30 && s.length <= 260);
}

export function buildViralTemplateFallback(params: {
  topic: string;
  aspectRatio: AspectRatio;
  targetDurationSec: number;
  language: string;
  knowledge?: KnowledgeBrief;
  seriesContext?: SeriesContextInput;
  dialogueMode?: boolean;
  sourceContent?: SourceContentInput;
}): GeneratedScriptResult {
  const topicLabel = params.topic.trim() || params.sourceContent?.title?.trim() || 'Rahasia Produktivitas Harian';
  const isEnglish = params.language === 'English';
  const isShorts = params.aspectRatio === '9:16' || params.targetDurationSec <= 60;
  const sceneDur = isShorts
    ? Math.max(4, Math.round(params.targetDurationSec / 5))
    : Math.max(8, Math.round(params.targetDurationSec / 5));

  const epNum = params.seriesContext?.episodeNumber;
  const seriesLabel = params.seriesContext?.seriesName?.trim();
  const epPrefixId = seriesLabel ? `[${seriesLabel} · Ep ${epNum || 2}] ` : '';
  const epPrefixEn = seriesLabel ? `[${seriesLabel} · Ep ${epNum || 2}] ` : '';

  const sourceSentences = params.sourceContent?.text
    ? splitSourceSentences(params.sourceContent.text)
    : [];

  const facts = sourceSentences.length >= 3 ? sourceSentences : (params.knowledge?.keyFacts ?? []);
  const f1 = facts[0] || '';
  const f2 = facts[1] || '';
  const f3 = facts[2] || '';
  const f4 = facts[3] || '';
  const baseRefs = params.knowledge?.references ?? [];
  const refs: KnowledgeReference[] = params.sourceContent?.url
    ? [
        {
          title: params.sourceContent.title || topicLabel,
          url: params.sourceContent.url,
          source: 'Sumber Artikel Utama',
          snippet: params.sourceContent.text.slice(0, 180),
        },
        ...baseRefs,
      ].slice(0, 6)
    : baseRefs;

  const isDialogue = Boolean(params.dialogueMode);
  const visualBase = (params.knowledge?.englishQuery || topicLabel)
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join(' ');

  if (isEnglish) {
    return {
      titleOptions: [
        `${epPrefixEn}The Real Truth About ${topicLabel}`,
        `${epPrefixEn}How ${topicLabel} Actually Works`,
        `${epPrefixEn}What Most People Miss About ${topicLabel}`,
      ],
      hookHeadline: seriesLabel ? `PART ${epNum || 2}: THE NEXT STEP` : 'HERE IS THE REAL TRUTH',
      thumbnailText: seriesLabel
        ? `EP ${epNum || 2}: ${(topicLabel.split(/\s+/).slice(0, 2).join(' ') || 'SERIES').toUpperCase()}`
        : topicLabel.split(/\s+/).slice(0, 3).join(' ').toUpperCase() || 'DEEP DIVE',
      ctaText: 'Subscribe for the next episode',
      knowledgeSummary: params.knowledge?.summary || params.sourceContent?.text?.slice(0, 300),
      references: refs,
      researchObservation: params.knowledge?.observation,
      scenes: [
        {
          id: `scene-${Date.now()}-1`,
          role: 'hook',
          speakerRole: isDialogue ? 'A' : undefined,
          title: seriesLabel ? `Episode ${epNum || 2} Hook` : isDialogue ? 'Host A · 3-Second Hook' : '3-Second Hook',
          narration: f1
            ? `${seriesLabel ? `Continuing ${seriesLabel} in Episode ${epNum || 2}: ` : ''}${isDialogue ? 'Wait, have you checked this angle on ' : 'Did you know this about '}${topicLabel}? ${f1}`
            : `${seriesLabel ? `Welcome back to Episode ${epNum || 2} of ${seriesLabel}. ` : ''}Most people misunderstand ${topicLabel}, and that gap changes everything.`,
          durationSec: Math.min(8, sceneDur),
          visualHint: 'Dramatic focal shot introducing the core question',
          visualSearchQuery: `${visualBase} close up`,
          visualPrompt: `Dramatic cinematic focal shot illustrating ${topicLabel}, moody studio lighting, sharp detail`,
        },
        {
          id: `scene-${Date.now()}-2`,
          role: 'body',
          speakerRole: isDialogue ? 'B' : undefined,
          title: isDialogue ? 'Host B · Core Context' : 'Core Concept & Context',
          narration: f2
            ? (isDialogue ? `Exactly! What stands out is this: ${f2}` : f2)
            : `At its core, ${topicLabel} operates on clear underlying principles rather than guesswork.`,
          durationSec: sceneDur,
          visualHint: 'Visualizing the foundational concept clearly',
          visualSearchQuery: `${visualBase} documentary`,
          visualPrompt: `High-contrast editorial visual explaining the concept of ${topicLabel}, deep obsidian tones and warm rim light`,
        },
        {
          id: `scene-${Date.now()}-3`,
          role: 'body',
          speakerRole: isDialogue ? 'A' : undefined,
          title: isDialogue ? 'Host A · Key Mechanism' : 'Key Mechanism',
          narration: f3
            ? (isDialogue ? `And if we look closer at the mechanism: ${f3}` : f3)
            : `The decisive mechanism behind ${topicLabel} connects theory directly to real-world outcomes.`,
          durationSec: sceneDur,
          visualHint: 'Step-by-step analytical breakdown visual',
          visualSearchQuery: `${visualBase} anatomy detail`,
          visualPrompt: `Clean modern studio visual showing analytical precision and structure for ${topicLabel}, cinematic depth of field`,
        },
        {
          id: `scene-${Date.now()}-4`,
          role: 'body',
          speakerRole: isDialogue ? 'B' : undefined,
          title: isDialogue ? 'Host B · Real Impact' : 'Real-World Impact',
          narration: f4
            ? (isDialogue ? `That leads to the biggest takeaway: ${f4}` : f4)
            : `Understanding this nuance in ${topicLabel} gives you a massive clarity advantage.`,
          durationSec: sceneDur,
          visualHint: 'Real-world application atmosphere',
          visualSearchQuery: `${visualBase} environment`,
          visualPrompt: `Uplifting realistic documentary frame representing real-world impact of ${topicLabel}, shallow depth of field`,
        },
        {
          id: `scene-${Date.now()}-5`,
          role: 'cta',
          speakerRole: isDialogue ? 'A' : undefined,
          title: isDialogue ? 'Host A · Subscribe CTA' : 'Subscribe CTA',
          narration: `Save this breakdown for reference, share your take in the comments, and subscribe for more deep dives.`,
          durationSec: Math.min(8, sceneDur),
          visualHint: 'Clean closing frame with call to action space',
          visualSearchQuery: `${visualBase} landscape`,
          visualPrompt: `Sleek dark studio abstract backdrop with warm crimson rim light, clean negative space for end screen`,
        },
      ],
    };
  }

  return {
    titleOptions: [
      `${epPrefixId}Penjelasan Lengkap & Fakta Penting ${topicLabel}`,
      `${epPrefixId}Mengapa ${topicLabel} Penting Dipahami?`,
      `${epPrefixId}Membedah ${topicLabel} Secara Jelas`,
    ],
    hookHeadline: seriesLabel ? `LANJUTAN SERI EPISODE ${epNum || 2}` : 'FAKTA PENTING YANG JARANG DIBAHAS',
    thumbnailText: seriesLabel
      ? `EP ${epNum || 2} · ${(topicLabel.split(/\s+/).slice(0, 2).join(' ') || 'LANJUTAN').toUpperCase()}`
      : topicLabel.split(/\s+/).slice(0, 3).join(' ').toUpperCase() || 'BEDAH TUNTAS',
    ctaText: 'Subscribe untuk episode berikutnya',
    knowledgeSummary: params.knowledge?.summary || params.sourceContent?.text?.slice(0, 300),
    references: refs,
    researchObservation: params.knowledge?.observation,
    scenes: [
      {
        id: `scene-${Date.now()}-1`,
        role: 'hook',
        speakerRole: isDialogue ? 'A' : undefined,
        title: seriesLabel ? `Hook Episode ${epNum || 2}` : isDialogue ? 'Host A · Hook Pembuka' : 'Hook 3 Detik Pertama',
        narration: f1
          ? `${seriesLabel ? `Melanjutkan seri ${seriesLabel} di Episode ${epNum || 2}: ` : ''}${isDialogue ? 'Tahukah kamu fakta menarik soal ' : 'Tahukah Anda fakta penting soal '}${topicLabel}? ${f1}`
          : `${seriesLabel ? `Selamat datang di Episode ${epNum || 2} seri ${seriesLabel}. ` : ''}Banyak orang sering mendengar tentang ${topicLabel}, tetapi jarang memahami inti cara kerjanya. Simak lanjutan pembahasannya berikut ini.`,
        durationSec: Math.min(8, sceneDur),
        visualHint: 'Visual pembuka kontras tinggi yang memicu rasa penasaran',
        visualSearchQuery: `${visualBase} close up`,
        visualPrompt: `Dramatic cinematic focal shot symbolizing ${topicLabel}, moody studio lighting, sharp detail`,
      },
      {
        id: `scene-${Date.now()}-2`,
        role: 'body',
        speakerRole: isDialogue ? 'B' : undefined,
        title: isDialogue ? 'Host B · Konteks Utama' : 'Definisi & Konteks Utama',
        narration: f2
          ? (isDialogue ? `Betul banget! Yang sering terlewat adalah fakta berikut: ${f2}` : f2)
          : `Secara mendasar, ${topicLabel} berkaitan erat dengan bagaimana sistem, bukti, dan prinsip utamanya saling terhubung.`,
        durationSec: sceneDur,
        visualHint: 'Ilustrasi konsep dasar yang jernih dan terstruktur',
        visualSearchQuery: `${visualBase} photography`,
        visualPrompt: `Editorial documentary visual illustrating the core context of ${topicLabel}, deep obsidian tones and subtle warm rim light`,
      },
      {
        id: `scene-${Date.now()}-3`,
        role: 'body',
        speakerRole: isDialogue ? 'A' : undefined,
        title: isDialogue ? 'Host A · Fakta Kunci' : 'Mekanisme & Fakta Kunci',
        narration: f3
          ? (isDialogue ? `Lalu bagaimana mekanisme kerjanya di lapangan? ${f3}` : f3)
          : `Poin penentu di balik ${topicLabel} terletak pada pola dan mekanisme utamanya yang membuat dampaknya begitu signifikan.`,
        durationSec: sceneDur,
        visualHint: 'Visual langkah terstruktur dan analisis mendalam',
        visualSearchQuery: `${visualBase} science study`,
        visualPrompt: `Clean modern studio visual showing clear mechanism and precision for ${topicLabel}, cinematic depth of field`,
      },
      {
        id: `scene-${Date.now()}-4`,
        role: 'body',
        speakerRole: isDialogue ? 'B' : undefined,
        title: isDialogue ? 'Host B · Dampak Nyata' : 'Dampak & Penerapan Nyata',
        narration: f4
          ? (isDialogue ? `Nah, dampak langsung yang paling terasa adalah ini: ${f4}` : f4)
          : `Memahami ${topicLabel} membantu kita melihat gambaran besarnya secara akurat dan menerapkannya dalam konteks nyata.`,
        durationSec: sceneDur,
        visualHint: 'Suasana penerapan nyata yang berdampak luas',
        visualSearchQuery: `${visualBase} real life`,
        visualPrompt: `Inspiring wide cinematic scene showing real-world impact of ${topicLabel}, crisp natural lighting, rich dark color grading`,
      },
      {
        id: `scene-${Date.now()}-5`,
        role: 'cta',
        speakerRole: isDialogue ? 'A' : undefined,
        title: isDialogue ? 'Host A · Ajakan Subscribe' : 'Ajakan Subscribe (CTA)',
        narration: `Simpan video ini sebagai referensi, tulis topik menarik berikutnya di kolom komentar, dan klik Subscribe untuk pembahasan cerdas lainnya.`,
        durationSec: Math.min(8, sceneDur),
        visualHint: 'Penutup bersih dengan ruang untuk CTA Subscribe',
        visualSearchQuery: `${visualBase} wide view`,
        visualPrompt: `Minimalist dark studio closing background with subtle vermilion accent light, clean composition`,
      },
    ],
  };
}

export async function generateScriptWithGemini(params: {
  apiKey: string;
  model: string;
  topic: string;
  aspectRatio: AspectRatio;
  targetDurationSec: number;
  tone: string;
  language: string;
  knowledge?: KnowledgeBrief;
  seriesContext?: SeriesContextInput;
  dialogueMode?: boolean;
  sourceContent?: SourceContentInput;
}): Promise<GeneratedScriptResult> {
  const isShorts = params.aspectRatio === '9:16' || params.targetDurationSec <= 60;
  const recommendedScenes = Math.max(4, Math.min(9, Math.round(params.targetDurationSec / (isShorts ? 9 : 14))));

  const knowledgeContext = params.knowledge?.keyFacts?.length
    ? `\nREFERENSI FAKTA TERVERIFIKASI (Gunakan untuk memastikan akurasi ilmiah/faktual):\n${params.knowledge.keyFacts
        .map((f, idx) => `${idx + 1}. ${f}`)
        .join('\n')}`
    : '';

  const sourcePromptNote = params.sourceContent?.text?.trim()
    ? `\nSUMBER DOKUMEN / ARTIKEL UTAMA YANG WAJIB DIRANGKUM MENJADI VIDEO:\n- Judul Sumber: ${params.sourceContent.title || params.topic}\n${params.sourceContent.url ? `- URL Sumber: ${params.sourceContent.url}\n` : ''}- Isi Teks Sumber:\n"""\n${params.sourceContent.text.slice(0, 8500)}\n"""\nSajikan poin-poin terpenting dari artikel/dokumen ini secara akurat, padat, dan menarik tanpa mengarang fakta di luar konteks.`
    : '';

  const seriesPromptNote = params.seriesContext?.seriesName
    ? `\nKONTEKS VIDEO BERSERI:\n- Nama Seri: ${params.seriesContext.seriesName}\n- Nomor Episode Sekarang: Episode ${params.seriesContext.episodeNumber || 2}\n- Ringkasan Episode Sebelumnya: ${params.seriesContext.previousEpisodeSummary || 'Pembahasan pengantar seri ini'}\nPastikan Hook membuka kesinambungan dari episode sebelumnya tanpa mengulang materi yang sudah dibahas, dan CTA mengajak menonton episode berikutnya.`
    : '';

  const dialoguePromptNote = params.dialogueMode
    ? `\nMODE DIALOG 2 SUARA (PODCAST / TALKSHOW):\nSusun naskah sebagai percakapan interaktif bergantian antara Host A ("speakerRole": "A", pembawa acara/penanya kritis) dan Host B ("speakerRole": "B", narasumber/analis). Buat setiap segmen bergantian secara natural antara "A" dan "B" seolah-olah sedang berdiskusi langsung (tanpa menulis label "Host A:" di dalam teks narration).`
    : '';

  const prompt = `Anda adalah YouTube Growth Strategist, periset ensiklopedis setara Google, dan sutradara visual.
Gunakan pengetahuan faktual mendalam (termasuk Google Search grounding bila tersedia) untuk membuat paket naskah video yang AKURAT secara ilmiah/faktual sekaligus dirancang agar retensi tinggi, klik tinggi (CTR), dan layak masuk FYP / Rekomendasi YouTube—sekalipun topiknya sangat sulit, teknis, atau kompleks:
- Topik: "${params.topic}"
- Format & Rasio: ${params.aspectRatio} (${isShorts ? 'YouTube Shorts / ritme cepat' : 'YouTube Reguler / storytelling mendalam'})
- Estimasi Total Durasi: ${params.targetDurationSec} detik (pecah menjadi ${recommendedScenes} segmen)
- Gaya Bahasa / Tone: ${params.tone}
- Bahasa Naskah: ${params.language}
${knowledgeContext}${sourcePromptNote}${seriesPromptNote}${dialoguePromptNote}

ATURAN KUALITAS & STRATEGI FYP:
1. Terjemahkan konsep sulit/teknis menjadi penjelasan yang jernih, faktual, dan mudah dicerna penonton awam tanpa kehilangan akurasi.
2. Scene 1 WAJIB berupa "Hook 3 Detik Pertama" (role: "hook") yang memicu rasa penasaran kuat atau fakta mengejutkan agar penonton tidak skip.
3. Segmen tengah (role: "body") memaparkan mekanisme inti, data/fakta kunci, dan dampak nyata secara padat.
4. Scene terakhir WAJIB berupa penutup + ajakan komentar & Subscribe yang natural (role: "cta").
5. Buat 3 opsi judul high-CTR (memicu klik tanpa clickbait palsu).
6. Buat "hookHeadline" (maksimal 5 kata KAPITAL untuk teks pembuka layar 3 detik pertama).
7. Buat "thumbnailText" (maksimal 4 kata KAPITAL super kontras untuk teks Thumbnail YouTube).
8. Buat "ctaText" (ajakan singkat 4-7 kata untuk banner Subscribe di akhir video).

Kembalikan HANYA JSON valid:
{
  "titleOptions": ["Judul High-CTR 1", "Judul High-CTR 2", "Judul High-CTR 3"],
  "hookHeadline": "TEKS HOOK 3 DETIK",
  "thumbnailText": "TEKS THUMBNAIL",
  "ctaText": "Subscribe untuk tips berikutnya",
  "scenes": [
    {
      "role": "hook",
      "speakerRole": "A",
      "title": "Hook Pembuka",
      "narration": "Teks voiceover natural tanpa emoji dan tanpa tag panggung",
      "durationSec": 6,
      "visualHint": "Deskripsi singkat adegan"
    }
  ]
}`;

  const output = await callGeminiWithOptionalSearch(
    params.apiKey,
    params.model,
    prompt,
    true,
    !params.sourceContent?.text
  );
  const parsed = JSON.parse(extractJsonPayload(output.text)) as {
    titleOptions?: string[];
    hookHeadline?: string;
    thumbnailText?: string;
    ctaText?: string;
    scenes?: Array<{
      role?: 'hook' | 'body' | 'cta';
      speakerRole?: 'A' | 'B';
      title?: string;
      narration?: string;
      durationSec?: number;
      visualHint?: string;
    }>;
  };

  const titleOptions =
    Array.isArray(parsed.titleOptions) && parsed.titleOptions.length > 0
      ? parsed.titleOptions.slice(0, 3).map((t) => String(t).trim())
      : [params.topic, `${params.topic} - Fakta Penting`, `Memahami ${params.topic}`];

  const scenesRaw = Array.isArray(parsed.scenes) ? parsed.scenes : [];
  if (scenesRaw.length === 0) {
    throw new Error('Format JSON naskah tidak berisi daftar segmen. Silakan coba generate ulang.');
  }

  const scenes: SceneSegment[] = scenesRaw.map((item, idx) => ({
    id: `scene-${Date.now()}-${idx + 1}`,
    role:
      item.role ||
      (idx === 0 ? 'hook' : idx === scenesRaw.length - 1 ? 'cta' : 'body'),
    speakerRole: params.dialogueMode
      ? item.speakerRole === 'B' || (item.speakerRole !== 'A' && idx % 2 === 1)
        ? 'B'
        : 'A'
      : undefined,
    title: String(item.title || `Scene ${idx + 1}`).trim(),
    narration: String(item.narration || '').trim(),
    durationSec: Math.max(3, Math.min(45, Math.round(Number(item.durationSec) || 8))),
    visualHint: String(item.visualHint || '').trim(),
    visualPrompt: '',
  }));

  const sourceRef: KnowledgeReference[] = params.sourceContent?.url
    ? [
        {
          title: params.sourceContent.title || params.topic,
          url: params.sourceContent.url,
          source: 'Sumber Artikel Utama',
        },
      ]
    : [];

  const mergedReferences = [
    ...sourceRef,
    ...output.groundingReferences,
    ...(params.knowledge?.references ?? []),
  ].slice(0, 6);

  return {
    titleOptions,
    hookHeadline: String(parsed.hookHeadline || 'WAJIB TAHU INI!').trim().slice(0, 48),
    thumbnailText: String(parsed.thumbnailText || 'RAHASIA TERBONGKAR').trim().slice(0, 36),
    ctaText: String(parsed.ctaText || 'Subscribe & nyalakan loncengnya').trim().slice(0, 60),
    knowledgeSummary: params.knowledge?.summary || params.sourceContent?.text?.slice(0, 300),
    references: mergedReferences,
    researchObservation: params.knowledge?.observation,
    scenes,
  };
}

export async function generateVisualPromptsWithGemini(params: {
  apiKey: string;
  model: string;
  topic: string;
  aspectRatio: AspectRatio;
  visualStyle: VisualStyle;
  scenes: SceneSegment[];
}): Promise<Array<{ id: string; visualPrompt: string }>> {
  const scenePayload = params.scenes.map((s, idx) => ({
    index: idx + 1,
    id: s.id,
    role: s.role || 'body',
    title: s.title,
    narration: s.narration,
    visualHint: s.visualHint,
  }));

  const framingNote =
    params.aspectRatio === '9:16'
      ? 'vertical portrait composition (9:16), central subject framing for mobile Shorts'
      : 'wide cinematic composition (16:9), dramatic rule-of-thirds';

  const prompt = `You are an elite YouTube visual director creating scroll-stopping English text-to-image prompts.
Project Topic: "${params.topic}"
Target Visual Style: "${params.visualStyle}"
Framing: ${framingNote}

For each scene below, write a vivid, cohesive English image generation prompt (25-45 words) describing subject, environment, dramatic lighting, camera angle, texture, and matching "${params.visualStyle}". Scene 1 (hook) must be visually arresting. Avoid any embedded text or watermarks.

Scenes:
${JSON.stringify(scenePayload, null, 2)}

Return ONLY valid JSON:
{
  "prompts": [
    { "id": "exact-scene-id", "visualPrompt": "Detailed English prompt..." }
  ]
}`;

  const rawText = await callGeminiGenerateContent(params.apiKey, params.model, prompt, true);
  const parsed = JSON.parse(extractJsonPayload(rawText)) as {
    prompts?: Array<{ id?: string; visualPrompt?: string }>;
  };

  if (!Array.isArray(parsed.prompts)) {
    throw new Error('Respons Gemini tidak berisi array prompt gambar.');
  }

  return parsed.prompts.map((p, idx) => ({
    id: String(p.id || params.scenes[idx]?.id || ''),
    visualPrompt: String(p.visualPrompt || '').trim(),
  }));
}

export function buildLocalVisualPromptsFallback(params: {
  topic: string;
  aspectRatio: AspectRatio;
  visualStyle: VisualStyle;
  scenes: SceneSegment[];
}): Array<{ id: string; visualPrompt: string }> {
  const styleDesc: Record<VisualStyle, string> = {
    Cinematic: 'cinematic dramatic rim lighting, ultra crisp 8k editorial photography, shallow depth of field',
    'Realistic Photography': 'authentic 8k documentary editorial photography, natural directional lighting, ultra realistic skin & material texture',
    Anime: 'modern vibrant anime studio key visual, expressive lighting, clean linework, rich color palette',
    '3D Stylized': 'stylized 3D Pixar-inspired digital render, soft global illumination, vivid tactile textures',
    Documentary: 'investigative documentary cinema shot, moody ambient lighting, grounded authentic atmosphere',
    'Minimalist Illustration': 'minimalist modern editorial vector illustration, clean negative space, refined architectural contrast',
    'Retro Film': 'classic 35mm analog film photography aesthetic, warm halation grain, nostalgic editorial framing',
    'Cyberpunk Neon': 'modern futuristic neon studio aesthetic, dark obsidian backdrop, cyan and crimson rim accents',
  };
  const framing =
    params.aspectRatio === '9:16'
      ? 'vertical portrait 9:16 mobile framing'
      : 'widescreen cinematic 16:9 rule-of-thirds framing';

  return params.scenes.map((scene, idx) => {
    const contextHint = (scene.visualHint || scene.title || scene.narration || params.topic)
      .replace(/["\n\r]+/g, ' ')
      .trim()
      .slice(0, 120);
    const punch = idx === 0 ? 'scroll-stopping dramatic opening focal subject,' : 'dynamic storytelling visual,';
    return {
      id: scene.id,
      visualPrompt: `${punch} depicting "${contextHint}" related to "${params.topic}", ${styleDesc[params.visualStyle] || styleDesc.Cinematic}, ${framing}, zero embedded text, no watermark`,
    };
  });
}

function pcmBase64ToWavBlob(base64Pcm: string, sampleRate = 24000): Blob {
  const binary = atob(base64Pcm);
  const pcmBytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    pcmBytes[i] = binary.charCodeAt(i);
  }
  const buffer = new ArrayBuffer(44 + pcmBytes.length);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, pcmBytes.length, true);
  new Uint8Array(buffer, 44).set(pcmBytes);

  return new Blob([buffer], { type: 'audio/wav' });
}

export interface GeminiTtsVoicePreset {
  id: string;
  label: string;
  tone: string;
}

export const GEMINI_TTS_VOICES: GeminiTtsVoicePreset[] = [
  { id: 'Kore', label: 'Kore — Wanita Tegas & Jernih (Multilingual)', tone: 'Jelas · Edukatif' },
  { id: 'Puck', label: 'Puck — Pria Energik & Dinamis (Multilingual)', tone: 'Cepat · Shorts/FYP' },
  { id: 'Aoede', label: 'Aoede — Wanita Hangat & Storytelling (Multilingual)', tone: 'Lembut · Narasi' },
  { id: 'Charon', label: 'Charon — Pria Berwibawa & Dalam (Multilingual)', tone: 'Dokumenter · Podcast' },
  { id: 'Fenrir', label: 'Fenrir — Pria Ekspresif & Kuat (Multilingual)', tone: 'Trailer · Hook' },
  { id: 'Zephyr', label: 'Zephyr — Wanita Cerah & Ramah (Multilingual)', tone: 'Vlog · Tutorial' },
  { id: 'Leda', label: 'Leda — Wanita Muda & Natural (Multilingual)', tone: 'Kasual · Review' },
  { id: 'Orus', label: 'Orus — Pria Stabil & Informatif (Multilingual)', tone: 'Berita · Bisnis' },
];

export async function tryGeminiFreeTts(params: {
  apiKey: string;
  text: string;
  voiceName?: string;
}): Promise<Blob | null> {
  const cleanKey = params.apiKey.trim();
  const cleanText = params.text.trim();
  if (!cleanKey || !cleanText) return null;

  const ttsModels = [
    'gemini-3.8-flash-lite-tts',
    'gemini-3.8-flash-tts',
    'gemini-2.5-flash-preview-tts',
  ];
  for (const model of ttsModels) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        cleanKey
      )}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: cleanText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: params.voiceName || 'Kore',
                },
              },
            },
          },
        }),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const inline = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (inline?.data) {
        const mime = String(inline.mimeType || '');
        if (mime.includes('wav') || mime.includes('mp3') || mime.includes('ogg')) {
          const bin = atob(inline.data);
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          return new Blob([arr], { type: mime });
        }
        return pcmBase64ToWavBlob(inline.data, 24000);
      }
    } catch {
      // Try next candidate or return null cleanly
    }
  }
  return null;
}

export function formatSecondsToTimestamp(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(
      2,
      '0'
    )}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildAutoTimestamps(scenes: SceneSegment[]): string {
  let cursor = 0;
  return scenes
    .map((scene, idx) => {
      const stamp = formatSecondsToTimestamp(cursor);
      const dur =
        scene.audioDurationSec && scene.audioDurationSec > 0
          ? scene.audioDurationSec
          : scene.durationSec;
      cursor += Math.max(1, Math.round(dur));
      const label = scene.title?.trim() || `Bagian ${idx + 1}`;
      return `${stamp} ${label}`;
    })
    .join('\n');
}

export function buildLocalSeoFallback(params: {
  topic: string;
  selectedTitle: string;
  aspectRatio: AspectRatio;
  language: string;
  scenes: SceneSegment[];
  references?: KnowledgeReference[];
}): SeoPackage {
  const timestampsText = buildAutoTimestamps(params.scenes);
  const title = (params.selectedTitle || params.topic || 'Video Studio FYP').trim().slice(0, 95);
  const isShorts = params.aspectRatio === '9:16';
  const hookLine = params.scenes[0]?.narration || `Pembahasan lengkap tentang ${params.topic}`;
  const refsBlock =
    params.references && params.references.length > 0
      ? `\n\nReferensi Sumber:\n${params.references
          .map((r) => `- ${r.title} (${r.source}): ${r.url}`)
          .join('\n')}`
      : '';

  const hashtags = isShorts
    ? ['#Shorts', '#YouTubeShorts', '#FYP', '#Edukasi']
    : ['#YouTubeIndonesia', '#Tutorial', '#TipsProduktif', '#FYP'];

  return {
    title,
    description: `${hookLine}\n\nJika video ini bermanfaat, klik Like, Subscribe, dan bagikan pendapat Anda di kolom komentar.\n\nChapters:\n${timestampsText}${refsBlock}`,
    timestampsText,
    tags: [
      params.topic || 'tips youtube',
      'tutorial',
      'edukasi',
      isShorts ? 'youtube shorts' : 'video edukasi',
      'fyp youtube',
    ],
    hashtags,
    thumbnailPrompt: `High-contrast YouTube thumbnail for "${title}", dramatic studio rim lighting, expressive focal subject, clean space for bold headline text`,
  };
}

export async function generateYouTubeSeoWithGemini(params: {
  apiKey: string;
  model: string;
  topic: string;
  selectedTitle: string;
  aspectRatio: AspectRatio;
  language: string;
  scenes: SceneSegment[];
}): Promise<SeoPackage> {
  const timestampsText = buildAutoTimestamps(params.scenes);
  const combinedNarration = params.scenes
    .map((s, i) => `Scene ${i + 1} (${s.title}): ${s.narration}`)
    .join('\n');
  const isShorts = params.aspectRatio === '9:16';

  const prompt = `Anda adalah spesialis algoritma & SEO YouTube.
Susun metadata YouTube yang dioptimalkan untuk CTR tinggi, retensi, dan peluang masuk FYP / Rekomendasi YouTube:
- Judul awal: "${params.selectedTitle || params.topic}"
- Format: ${params.aspectRatio} (${isShorts ? 'YouTube Shorts — sertakan #Shorts di hashtags' : 'YouTube Reguler'})
- Bahasa target: ${params.language}
- Ringkasan naskah:
${combinedNarration}

Timestamps yang wajib dimasukkan di deskripsi:
${timestampsText}

Kembalikan HANYA JSON valid:
{
  "title": "Judul YouTube high-CTR max 90 karakter",
  "description": "Baris pertama memancing rasa penasaran + ringkasan nilai + CTA Subscribe & komentar + daftar timestamps di atas",
  "tags": ["kata kunci 1", "kata kunci 2", "kata kunci 3", "kata kunci 4", "kata kunci 5", "kata kunci 6", "kata kunci 7", "kata kunci 8"],
  "hashtags": ["#hashtag1", "#hashtag2", "#hashtag3"${isShorts ? ', "#Shorts"' : ''}],
  "thumbnailPrompt": "Detailed English image prompt for high-CTR YouTube thumbnail with strong focal subject and negative space for headline text"
}`;

  const rawText = await callGeminiGenerateContent(params.apiKey, params.model, prompt, true);
  const parsed = JSON.parse(extractJsonPayload(rawText)) as Partial<SeoPackage>;

  return {
    title: String(parsed.title || params.selectedTitle || params.topic).trim().slice(0, 100),
    description: String(
      parsed.description || `${params.topic}\n\nChapters:\n${timestampsText}`
    ).trim(),
    timestampsText,
    tags: Array.isArray(parsed.tags)
      ? parsed.tags.map((t) => String(t).trim()).filter(Boolean)
      : [],
    hashtags: Array.isArray(parsed.hashtags)
      ? parsed.hashtags.map((h) => String(h).trim()).filter(Boolean)
      : isShorts
      ? ['#Shorts', '#FYP']
      : ['#FYP'],
    thumbnailPrompt: String(parsed.thumbnailPrompt || '').trim(),
  };
}
