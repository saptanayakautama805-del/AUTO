import { AspectRatio, SceneSegment, SeoPackage, VisualStyle } from '../types/studio';

export const FREE_TIER_GEMINI_MODELS = [
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash (Free Tier Prioritas)' },
  { id: 'gemini-3.6-flash', label: 'gemini-3.6-flash (Free Tier Alternatif)' },
  { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash (Free Tier Stabil)' },
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Gemini Flash Terbaru)' },
];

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

async function callGeminiGenerateContent(
  apiKey: string,
  model: string,
  prompt: string,
  jsonMode = true
): Promise<string> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error(
      'Gemini API Key belum diisi. Buka menu "Settings (Free Mode)" untuk memasukkan API key gratis dari Google AI Studio, atau gunakan mode template otomatis gratis.'
    );
  }

  const chosenModel = (model || 'gemini-3.8-flash').trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    chosenModel
  )}:generateContent?key=${encodeURIComponent(cleanKey)}`;

  const body: Record<string, unknown> = {
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }],
      },
    ],
    generationConfig: {
      temperature: 0.75,
      ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
    },
  };

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(
      'Gagal terhubung ke Gemini API. Periksa koneksi internet Anda, atau lanjutkan dengan mode template lokal gratis.'
    );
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
        `Kuota atau rate-limit Free Tier Gemini API tercapai (HTTP 429). Tunggu 30–60 detik, ganti ke model free-tier lain di Settings, atau lanjutkan dengan template FYP lokal. Detail: ${apiErrorMsg}`,
        429
      );
    }

    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new GeminiQuotaError(
        `Gemini API Key tidak valid atau akses ditolak (HTTP ${response.status}). Periksa kembali key Anda di Settings (Free Mode). Detail: ${apiErrorMsg}`,
        response.status
      );
    }

    if (response.status === 404) {
      throw new GeminiQuotaError(
        `Model "${chosenModel}" tidak ditemukan pada endpoint API Anda (HTTP 404). Coba pilih model lain di menu Settings (Free Mode), misalnya gemini-3.6-flash atau gemini-2.5-flash.`,
        404
      );
    }

    throw new Error(`Permintaan Gemini API gagal (${response.status}): ${apiErrorMsg}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((part: { text?: string }) => part.text ?? '')
    .join('')
    .trim();

  if (!text) {
    throw new Error(
      'Gemini mengembalikan respons kosong. Coba ulangi permintaan atau sesuaikan topik agar lebih spesifik.'
    );
  }

  return text;
}

export interface GeneratedScriptResult {
  titleOptions: string[];
  hookHeadline: string;
  thumbnailText: string;
  ctaText: string;
  scenes: SceneSegment[];
}

export function buildViralTemplateFallback(params: {
  topic: string;
  aspectRatio: AspectRatio;
  targetDurationSec: number;
  language: string;
}): GeneratedScriptResult {
  const topicLabel = params.topic.trim() || 'Rahasia Produktivitas Harian';
  const isEnglish = params.language === 'English';
  const isShorts = params.aspectRatio === '9:16' || params.targetDurationSec <= 60;
  const sceneDur = isShorts
    ? Math.max(4, Math.round(params.targetDurationSec / 5))
    : Math.max(8, Math.round(params.targetDurationSec / 5));

  if (isEnglish) {
    return {
      titleOptions: [
        `Stop Doing This Wrong: ${topicLabel}`,
        `The Hidden Truth About ${topicLabel} (Watch Before It's Late)`,
        `3 Simple Shifts That Master ${topicLabel}`,
      ],
      hookHeadline: 'WAIT — DON’T SCROLL!',
      thumbnailText: 'THE HIDDEN TRUTH',
      ctaText: 'Subscribe for daily breakdowns',
      scenes: [
        {
          id: `scene-${Date.now()}-1`,
          role: 'hook',
          title: '3-Second Hook',
          narration: `Most people get ${topicLabel} completely backwards, and it silently costs them hours every week. Here is what actually works.`,
          durationSec: Math.min(7, sceneDur),
          visualHint: 'Dramatic close-up contrast shot representing the common mistake',
          visualPrompt: `Dramatic cinematic close-up illustrating the challenge of ${topicLabel}, moody studio rim lighting, sharp focus`,
        },
        {
          id: `scene-${Date.now()}-2`,
          role: 'body',
          title: 'Why Most Fail',
          narration: `The biggest trap is trying to fix everything at once without focusing on the core lever behind ${topicLabel}.`,
          durationSec: sceneDur,
          visualHint: 'Overwhelmed workspace contrasting with clean clarity',
          visualPrompt: `High-contrast editorial visual showing chaos shifting to clean clarity, warm highlights against deep slate shadows`,
        },
        {
          id: `scene-${Date.now()}-3`,
          role: 'body',
          title: 'The Core Shift',
          narration: `Instead, simplify your first step down to two minutes a day. Consistency beats intensity every single time.`,
          durationSec: sceneDur,
          visualHint: 'Clean step-by-step progress in motion',
          visualPrompt: `Minimalist architectural composition showing momentum and clarity, golden hour light rays, cinematic framing`,
        },
        {
          id: `scene-${Date.now()}-4`,
          role: 'body',
          title: 'Real Payoff',
          narration: `Once that habit locks in, your results compound automatically—even on your busiest days.`,
          durationSec: sceneDur,
          visualHint: 'Confident achievement atmosphere',
          visualPrompt: `Uplifting realistic documentary frame of focused execution and calm success, shallow depth of field`,
        },
        {
          id: `scene-${Date.now()}-5`,
          role: 'cta',
          title: 'Subscribe CTA',
          narration: `Save this video for later, drop your thoughts in the comments, and subscribe so you never miss the next breakdown.`,
          durationSec: Math.min(8, sceneDur),
          visualHint: 'Clean closing frame with call to action space',
          visualPrompt: `Sleek dark studio abstract backdrop with warm crimson rim light, clean negative space for end screen`,
        },
      ],
    };
  }

  return {
    titleOptions: [
      `Jangan Salah Langkah! Rahasia ${topicLabel} yang Jarang Dibahas`,
      `Kenapa Banyak Orang Gagal di ${topicLabel}? Ini Kuncinya`,
      `3 Pola Simpel Menguasai ${topicLabel} Lebih Cepat`,
    ],
    hookHeadline: 'STOP! INI KESALAHAN TERBESARNYA',
    thumbnailText: 'RAHASIA YANG JARANG DIBAHAS',
    ctaText: 'Subscribe & nyalakan loncengnya',
    scenes: [
      {
        id: `scene-${Date.now()}-1`,
        role: 'hook',
        title: 'Hook 3 Detik Pertama',
        narration: `Hampir semua orang keliru saat memulai ${topicLabel}, dan kesalahan kecil ini sering membuat hasilnya nol besar. Simak sampai akhir.`,
        durationSec: Math.min(7, sceneDur),
        visualHint: 'Visual pembuka kontras tinggi yang memicu rasa penasaran',
        visualPrompt: `Dramatic cinematic focal shot symbolizing a surprising discovery about ${topicLabel}, moody studio lighting, sharp detail`,
      },
      {
        id: `scene-${Date.now()}-2`,
        role: 'body',
        title: 'Masalah Utama & Mitos',
        narration: `Banyak yang mengira ${topicLabel} butuh modal besar atau waktu berjam-jam. Padahal, hambatan terbesarnya ada pada strategi awal yang terlalu rumit.`,
        durationSec: sceneDur,
        visualHint: 'Ilustrasi kerumitan berubah menjadi fokus yang jernih',
        visualPrompt: `Editorial documentary visual contrasting clutter with sharp minimalist focus, deep obsidian tones and subtle warm rim light`,
      },
      {
        id: `scene-${Date.now()}-3`,
        role: 'body',
        title: 'Strategi Inti yang Terbukti',
        narration: `Mulailah dari satu kebiasaan inti yang bisa langsung dieksekusi dalam lima menit pertama. Pola sederhana inilah yang mendorong hasil konsisten.`,
        durationSec: sceneDur,
        visualHint: 'Visual langkah terstruktur dan progres nyata',
        visualPrompt: `Clean modern studio visual showing clear step-by-step progress and precision, cinematic depth of field`,
      },
      {
        id: `scene-${Date.now()}-4`,
        role: 'body',
        title: 'Dampak & Bukti Nyata',
        narration: `Saat ritme ini terjaga selama beberapa minggu, efek berantainya terasa jelas dan membuat Anda unggul jauh di depan.`,
        durationSec: sceneDur,
        visualHint: 'Suasana keberhasilan dan ketenangan hasil kerja',
        visualPrompt: `Inspiring wide cinematic scene of calm mastery and momentum, crisp natural lighting, rich dark color grading`,
      },
      {
        id: `scene-${Date.now()}-5`,
        role: 'cta',
        title: 'Ajakan Subscribe (CTA)',
        narration: `Setuju atau punya pengalaman lain soal ${topicLabel}? Tulis di komentar, simpan video ini, dan klik Subscribe untuk pembahasan berikutnya.`,
        durationSec: Math.min(8, sceneDur),
        visualHint: 'Penutup bersih dengan ruang untuk CTA Subscribe',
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
}): Promise<GeneratedScriptResult> {
  const isShorts = params.aspectRatio === '9:16' || params.targetDurationSec <= 60;
  const recommendedScenes = Math.max(4, Math.min(9, Math.round(params.targetDurationSec / (isShorts ? 9 : 14))));

  const prompt = `Anda adalah YouTube Growth Strategist, penulis naskah viral (FYP), dan sutradara visual.
Buatlah paket naskah video yang dirancang khusus untuk retensi tinggi, klik tinggi (CTR), dan layak masuk FYP / Rekomendasi YouTube:
- Topik: "${params.topic}"
- Format & Rasio: ${params.aspectRatio} (${isShorts ? 'YouTube Shorts / ritme cepat' : 'YouTube Reguler / storytelling mendalam'})
- Estimasi Total Durasi: ${params.targetDurationSec} detik (pecah menjadi ${recommendedScenes} segmen)
- Gaya Bahasa / Tone: ${params.tone}
- Bahasa Naskah: ${params.language}

ATURAN STRATEGI FYP & SUBSCRIBER:
1. Scene 1 WAJIB berupa "Hook 3 Detik Pertama" (role: "hook") yang memicu rasa penasaran kuat, fakta mengejutkan, atau pertanyaan menohok agar penonton tidak skip.
2. Segmen tengah (role: "body") memiliki ritme padat, kalimat langsung, dan loop retensi ("tunggu sampai poin terakhir").
3. Scene terakhir WAJIB berupa penutup + ajakan komentar & Subscribe yang natural (role: "cta").
4. Buat 3 opsi judul high-CTR (memicu klik tanpa clickbait palsu).
5. Buat "hookHeadline" (maksimal 5 kata KAPITAL untuk teks pembuka layar 3 detik pertama).
6. Buat "thumbnailText" (maksimal 4 kata KAPITAL super kontras untuk teks Thumbnail YouTube).
7. Buat "ctaText" (ajakan singkat 4-7 kata untuk banner Subscribe di akhir video).

Kembalikan HANYA JSON valid:
{
  "titleOptions": ["Judul High-CTR 1", "Judul High-CTR 2", "Judul High-CTR 3"],
  "hookHeadline": "TEKS HOOK 3 DETIK",
  "thumbnailText": "TEKS THUMBNAIL",
  "ctaText": "Subscribe untuk tips berikutnya",
  "scenes": [
    {
      "role": "hook",
      "title": "Hook Pembuka",
      "narration": "Teks voiceover natural tanpa emoji dan tanpa tag panggung",
      "durationSec": 6,
      "visualHint": "Deskripsi singkat adegan"
    }
  ]
}`;

  const rawText = await callGeminiGenerateContent(params.apiKey, params.model, prompt, true);
  const parsed = JSON.parse(extractJsonPayload(rawText)) as {
    titleOptions?: string[];
    hookHeadline?: string;
    thumbnailText?: string;
    ctaText?: string;
    scenes?: Array<{
      role?: 'hook' | 'body' | 'cta';
      title?: string;
      narration?: string;
      durationSec?: number;
      visualHint?: string;
    }>;
  };

  const titleOptions =
    Array.isArray(parsed.titleOptions) && parsed.titleOptions.length > 0
      ? parsed.titleOptions.slice(0, 3).map((t) => String(t).trim())
      : [params.topic, `${params.topic} - Fakta Penting`, `Strategi ${params.topic}`];

  const scenesRaw = Array.isArray(parsed.scenes) ? parsed.scenes : [];
  if (scenesRaw.length === 0) {
    throw new Error('Format JSON naskah tidak berisi daftar segmen. Silakan coba generate ulang.');
  }

  const scenes: SceneSegment[] = scenesRaw.map((item, idx) => ({
    id: `scene-${Date.now()}-${idx + 1}`,
    role:
      item.role ||
      (idx === 0 ? 'hook' : idx === scenesRaw.length - 1 ? 'cta' : 'body'),
    title: String(item.title || `Scene ${idx + 1}`).trim(),
    narration: String(item.narration || '').trim(),
    durationSec: Math.max(3, Math.min(45, Math.round(Number(item.durationSec) || 8))),
    visualHint: String(item.visualHint || '').trim(),
    visualPrompt: '',
  }));

  return {
    titleOptions,
    hookHeadline: String(parsed.hookHeadline || 'WAJIB TAHU INI!').trim().slice(0, 48),
    thumbnailText: String(parsed.thumbnailText || 'RAHASIA TERBONGKAR').trim().slice(0, 36),
    ctaText: String(parsed.ctaText || 'Subscribe & nyalakan loncengnya').trim().slice(0, 60),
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

export async function tryGeminiFreeTts(params: {
  apiKey: string;
  text: string;
  voiceName?: string;
}): Promise<Blob | null> {
  const cleanKey = params.apiKey.trim();
  const cleanText = params.text.trim();
  if (!cleanKey || !cleanText) return null;

  const ttsModels = ['gemini-2.5-flash-preview-tts', 'gemini-3.8-flash-lite-tts'];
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
}): SeoPackage {
  const timestampsText = buildAutoTimestamps(params.scenes);
  const title = (params.selectedTitle || params.topic || 'Video Studio FYP').trim().slice(0, 95);
  const isShorts = params.aspectRatio === '9:16';
  const hookLine = params.scenes[0]?.narration || `Pembahasan lengkap tentang ${params.topic}`;

  const hashtags = isShorts
    ? ['#Shorts', '#YouTubeShorts', '#FYP', '#Edukasi']
    : ['#YouTubeIndonesia', '#Tutorial', '#TipsProduktif', '#FYP'];

  return {
    title,
    description: `${hookLine}\n\nJika video ini bermanfaat, klik Like, Subscribe, dan bagikan pendapat Anda di kolom komentar.\n\nChapters:\n${timestampsText}`,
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
