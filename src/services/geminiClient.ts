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
    .filter((s) => s.length >= 24 && s.length <= 280);
}

export function getTargetScenePlan(targetDurationSec: number, aspectRatio: AspectRatio): {
  sceneCount: number;
  wordsPerSec: number;
  targetWords: number;
  wordsPerScene: number;
} {
  const safeDur = Math.max(20, Math.min(420, Math.round(targetDurationSec || 45)));
  const isShorts = aspectRatio === '9:16' && safeDur <= 60;
  const wordsPerSec = isShorts ? 2.55 : 2.42;
  let sceneCount = 5;
  if (safeDur <= 35) sceneCount = 4;
  else if (safeDur <= 55) sceneCount = 5;
  else if (safeDur <= 75) sceneCount = 6;
  else if (safeDur <= 110) sceneCount = 8;
  else if (safeDur <= 145) sceneCount = 10;
  else if (safeDur <= 210) sceneCount = 12;
  else sceneCount = 15;

  const targetWords = Math.round(safeDur * wordsPerSec);
  const wordsPerScene = Math.max(16, Math.round(targetWords / sceneCount));
  return { sceneCount, wordsPerSec, targetWords, wordsPerScene };
}

const ID_EN_VISUAL_LEXICON: Record<string, string> = {
  kucing: 'cat',
  anjing: 'dog',
  hewan: 'animal wildlife',
  tidur: 'sleeping',
  pagi: 'morning sunrise',
  malam: 'night sky',
  kebiasaan: 'daily routine',
  fokus: 'deep focus',
  kerja: 'work',
  kopi: 'coffee',
  susu: 'milk latte',
  teh: 'tea cup',
  minuman: 'iced drink',
  es: 'ice glacier',
  gula: 'sugar crystals',
  roti: 'bakery bread',
  kue: 'pastry cake',
  warung: 'street cafe',
  toko: 'retail shop',
  jualan: 'retail shop',
  pelanggan: 'customer',
  promosi: 'digital marketing',
  omzet: 'cash register',
  resep: 'kitchen cooking',
  bisnis: 'business',
  usaha: 'small business',
  modal: 'finance',
  uang: 'money currency',
  investasi: 'stock market',
  saham: 'stock exchange',
  emas: 'gold bullion',
  teknologi: 'technology',
  ai: 'artificial intelligence',
  robot: 'robotics engineering',
  komputer: 'computer hardware',
  kuantum: 'quantum physics',
  internet: 'global network',
  hp: 'smartphone mobile',
  media: 'studio microphone',
  video: 'cinema camera',
  youtube: 'creator studio',
  makanan: 'culinary food',
  masak: 'cooking chef',
  kesehatan: 'medical health',
  olahraga: 'fitness workout',
  diet: 'healthy meal',
  otak: 'human brain',
  jantung: 'human heart',
  stres: 'calm meditation',
  belajar: 'learning',
  bahasa: 'linguistics',
  sejarah: 'ancient history',
  peradaban: 'ancient civilization',
  romawi: 'ancient rome',
  mesir: 'egypt pyramids',
  piramida: 'pyramid desert',
  indonesia: 'indonesia landscape',
  jakarta: 'jakarta skyline',
  jepang: 'japan tokyo',
  bumi: 'planet earth',
  angkasa: 'outer space',
  planet: 'planet cosmos',
  bulan: 'lunar moon',
  matahari: 'solar sun',
  laut: 'ocean sea',
  hutan: 'rainforest nature',
  gunung: 'mountain peak',
  energi: 'solar energy',
  listrik: 'lightning electricity',
  mobil: 'electric car',
  pesawat: 'aviation airplane',
  dna: 'dna helix',
  crispr: 'genetics lab',
  sains: 'science laboratory',
  psikologi: 'human psychology',
  komunikasi: 'discussion',
  sukses: 'mountain summit',
  produktivitas: 'productivity',
  laptop: 'laptop',
  kantor: 'office building',
  rumah: 'architecture house',
  dapur: 'kitchen',
  kamera: 'camera lens',
  // Islamic, Quranic & historical storytelling domain
  alfatihah: 'al-fatiha quran',
  fatihah: 'al-fatiha quran',
  surah: 'quran surah',
  quran: 'quran calligraphy',
  alquran: 'quran calligraphy',
  ayat: 'quran calligraphy',
  wahyu: 'mecca mount hira',
  turun: 'revelation mecca',
  nuzul: 'quran revelation mecca',
  jibril: 'heavenly light cave',
  malaikat: 'light beams sky',
  hira: 'jabal al-nour mecca',
  gua: 'mountain cave desert',
  mekah: 'mecca kaaba',
  mekkah: 'mecca kaaba',
  makkah: 'mecca kaaba',
  kabah: 'kaaba mecca',
  kaabah: 'kaaba mecca',
  madinah: 'medina mosque',
  nabi: 'islamic mosque medina',
  rasul: 'islamic mosque medina',
  rasulullah: 'medina mosque',
  muhammad: 'medina mosque calligraphy',
  islam: 'islamic architecture mosque',
  muslim: 'islamic mosque',
  masjid: 'islamic mosque',
  sholat: 'islamic prayer mosque',
  shalat: 'islamic prayer mosque',
  salat: 'islamic prayer mosque',
  doa: 'islamic prayer hands',
  ibadah: 'mosque prayer',
  ramadhan: 'ramadan mosque lantern',
  puasa: 'ramadan crescent moon',
  hijrah: 'arabian desert journey',
  ummah: 'islamic mosque',
  umat: 'mosque congregation',
  pahala: 'mosque light',
  berkah: 'islamic calligraphy',
  rahmat: 'golden sunlight mosque',
  ampunan: 'serene mosque light',
  kitab: 'ancient manuscript calligraphy',
  manuskrip: 'ancient parchment manuscript',
  kaligrafi: 'arabic calligraphy',
  arab: 'arabian calligraphy',
  perang: 'historical battle',
  kerajaan: 'ancient palace architecture',
  bencana: 'storm clouds nature',
  gempa: 'earthquake',
  gunungberapi: 'volcano eruption',
  kapal: 'ocean ship',
  astronomi: 'astronomy telescope stars',
};

const ID_EN_STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'dengan', 'atau', 'pada', 'dalam',
  'cara', 'tips', 'fakta', 'rahasia', 'kenapa', 'mengapa', 'bagaimana', 'apa', 'itu',
  'ini', 'adalah', 'bisa', 'dapat', 'agar', 'supaya', 'bikin', 'membuat', 'secara',
  'tanpa', 'lebih', 'paling', 'sangat', 'sering', 'jarang', 'diam', 'ternyata',
  'hal', 'poin', 'langkah', 'kesalahan', 'kecil', 'besar', 'drastis', 'mudah', 'cepat',
  'orang', 'kita', 'kamu', 'anda', 'ide', 'baru', 'lama', 'punya', 'harus', 'wajib',
  'perlu', 'sudah', 'belum', 'bukan', 'tidak', 'jangan', 'hanya', 'saja', 'juga',
  'lagi', 'kali', 'jam', 'menit', 'detik', 'hari', 'bulan', 'tahun', 'meningkat',
  'menurun', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan',
  'kisah', 'cerita', 'tentang', 'mengenai', 'asal', 'usul', 'awal', 'mula', 'titik',
  'balik', 'bagian', 'pembahasan', 'penjelasan', 'lengkap', 'praktis', 'menampilkan',
  'visual', 'nyata', 'penutup', 'ajakan', 'subscribe', 'komen', 'komentar', 'bagikan',
  'simpan', 'video', 'tonton', 'berikutnya', 'lanjutan', 'sebenarnya', 'penting',
  'the', 'and', 'for', 'with', 'about', 'why', 'how', 'what', 'that', 'this',
  'from', 'into', 'your', 'most', 'real', 'truth', 'modern', 'detailed', 'story',
  'closing', 'scene', 'hook', 'body', 'cta',
]);

function normalizeIndonesianRoot(token: string): string {
  let w = token.toLowerCase().trim();
  if (w === 'al-fatihah' || w === 'alfatihah' || w === 'fatihah') return 'alfatihah';
  if (w === 'al-quran' || w === 'alquran' || w === "qur'an") return 'quran';
  if (w === "ka'bah" || w === 'kabah') return 'kabah';
  w = w.replace(/(nya|kan|lah|kah|pun)$/i, '');
  w = w.replace(/^(di|ke|se|me|mem|men|meng|meny|ber|ter|pe|per|peng|pen)/i, '');
  return w;
}

export function extractEnglishVisualQuery(rawText: string, fallbackEnglish?: string): string {
  const base = (fallbackEnglish || '').trim();
  const normalizedRaw = rawText
    .toLowerCase()
    .replace(/\bal[-\s]?fatihah?\b/gi, ' alfatihah ')
    .replace(/\bal[-\s]?qur'?an\b/gi, ' quran ')
    .replace(/\bsurat\s+(al[-\s]?[a-z]+|an[-\s]?[a-z]+|at[-\s]?[a-z]+|ar[-\s]?[a-z]+|as[-\s]?[a-z]+|yasin|kahfi|mulk|rahman|ikhlas|falaq|nas)\b/gi, ' surah $1 ')
    .replace(/\bgua\s+hira\b/gi, ' hira ')
    .replace(/\bka'?bah\b/gi, ' kabah ');

  const tokens = normalizedRaw
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !ID_EN_STOPWORDS.has(t));

  const mapped: string[] = [];
  const passThrough: string[] = [];
  const indonesianMorphology = /^(mem|men|meng|meny|ber|ter|per|peng|pen)|((nya|kan|lah))$/i;
  const hasQuranContext = /\b(alfatihah|fatihah|surah|quran|ayat|wahyu|jibril|hira|mekah|mekkah|makkah|madinah|masjid|islam|sholat|shalat|nabi)\b/.test(
    normalizedRaw
  );

  for (const t of tokens) {
    if (t === 'surat' && hasQuranContext) {
      mapped.push('quran', 'surah');
      continue;
    }
    if (ID_EN_VISUAL_LEXICON[t]) {
      mapped.push(...ID_EN_VISUAL_LEXICON[t].split(/\s+/));
      continue;
    }
    const root = normalizeIndonesianRoot(t);
    if (root && ID_EN_VISUAL_LEXICON[root]) {
      mapped.push(...ID_EN_VISUAL_LEXICON[root].split(/\s+/));
      continue;
    }
    if (/^[a-z0-9-]+$/.test(t) && !indonesianMorphology.test(t) && t.length >= 3) {
      passThrough.push(t);
    }
  }

  const primaryPool = mapped.length > 0 ? [...mapped, ...passThrough] : passThrough;
  const baseWords = base
    ? base
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !ID_EN_STOPWORDS.has(w))
    : [];

  const combined = Array.from(
    new Set(primaryPool.length >= 2 ? primaryPool : [...primaryPool, ...baseWords])
  ).filter(Boolean);

  return combined.slice(0, 4).join(' ').trim() || base || 'cinematic documentary';
}

function cleanTopicCore(rawTopic: string): string {
  const stripped = rawTopic
    .replace(
      /^(cara kerja|cara|bagaimana|kenapa|mengapa|apa itu|sejarah|fakta|rahasia|penjelasan|tips|panduan|strategi|tutorial|\d+\s+(kesalahan|kebiasaan|cara|tips|alasan|fakta|ide|langkah|strategi|manfaat|tanda|rahasia|hal)(\s+(kecil|besar|fatal|sepele|utama|penting))?(\s+(yang|untuk|agar))?(\s+(diam-diam|sering|ternyata|bisa|dapat))?(\s+(bikin|membuat|merusak|menghancurkan))?)\s+/i,
      ''
    )
    .replace(/[?!.]+$/g, '')
    .trim();
  return stripped.length >= 6 ? stripped : rawTopic.replace(/[?!.]+$/g, '').trim();
}

function detectTopicCategory(topic: string): {
  listCount: number | null;
  listUnit: string;
  isHowTo: boolean;
  isBusiness: boolean;
  isStory: boolean;
} {
  const numMatch = topic.match(/\b([2-9]|10)\s+(kesalahan|kebiasaan|cara|tips|alasan|fakta|ide|langkah|strategi|manfaat|tanda|rahasia|hal|mistakes|habits|ways|tips|reasons|facts|ideas|steps)\b/i);
  const lower = topic.toLowerCase();
  return {
    listCount: numMatch ? Number(numMatch[1]) : null,
    listUnit: numMatch ? numMatch[2].toLowerCase() : 'poin',
    isHowTo: /\b(cara|tips|panduan|tutorial|langkah|strategi|metode|belajar|meningkatkan|mengatasi|how to|guide|steps)\b/i.test(lower),
    isBusiness: /\b(bisnis|usaha|modal|jualan|omzet|cuan|profit|marketing|produk|karir|keuangan|investasi|saham|freelance|startup|uang)\b/i.test(lower),
    isStory: /\b(kisah|cerita|sejarah|biografi|perjalanan|tragedi|misteri|asal usul|history|story|journey)\b/i.test(lower),
  };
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
  const topicLabel = params.topic.trim() || params.sourceContent?.title?.trim() || 'Ide Konten Kreatif';
  const coreSubject = cleanTopicCore(topicLabel) || topicLabel;
  const isEnglish = params.language === 'English';
  const plan = getTargetScenePlan(params.targetDurationSec, params.aspectRatio);
  const sceneCount = plan.sceneCount;
  const bodyCount = Math.max(2, sceneCount - 2);
  const intent = detectTopicCategory(topicLabel);

  const epNum = params.seriesContext?.episodeNumber;
  const seriesLabel = params.seriesContext?.seriesName?.trim();
  const epPrefix = seriesLabel ? `[${seriesLabel} · Ep ${epNum || 2}] ` : '';

  const sourceSentences = params.sourceContent?.text
    ? splitSourceSentences(params.sourceContent.text)
    : [];

  const allFacts = Array.from(
    new Set([
      ...sourceSentences,
      ...(params.knowledge?.keyFacts ?? []),
      ...(params.knowledge?.relatedTopics ?? []),
    ])
  ).filter((s) => s.length >= 24);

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
  const visualBase = extractEnglishVisualQuery(topicLabel, params.knowledge?.englishQuery);
  const visualModifiersEn = [
    'cinematic lighting',
    'dramatic close up',
    'atmospheric wide shot',
    'natural light',
    'editorial photography',
    'golden hour light',
    'moody depth of field',
    'authentic documentary angle',
    'architectural detail',
    'soft rim lighting',
  ];

  const padSceneWords = (text: string, targetWords: number, extensionBank: string[]): string => {
    let out = text.replace(/\s+/g, ' ').trim();
    let count = out.split(/\s+/).filter(Boolean).length;
    let idx = 0;
    while (count < targetWords - 4 && idx < extensionBank.length) {
      const extra = extensionBank[idx++].trim();
      if (!extra || out.includes(extra.slice(0, 28))) continue;
      const extraWords = extra.split(/\s+/).filter(Boolean).length;
      if (count + extraWords > targetWords + 6 && count >= Math.max(16, targetWords - 10)) {
        break;
      }
      out = `${out}${/[.!?]$/.test(out) ? '' : '.'} ${extra}`;
      count = out.split(/\s+/).filter(Boolean).length;
    }
    return out;
  };

  const wordRate = plan.wordsPerSec;
  const scenes: SceneSegment[] = [];
  const targetBodyWords = Math.max(15, Math.round((plan.targetWords - 64) / bodyCount));

  // 1. HOOK SCENE (3-5 detik tajam, langsung menyinggung ide user)
  const hookFact = allFacts[0] || '';
  const hookRaw = isEnglish
    ? `${seriesLabel ? `Episode ${epNum || 2} of ${seriesLabel}: ` : ''}${isDialogue ? 'Wait, look closely at ' : 'Stop scrolling—almost everyone overlooks this about '}${coreSubject}. ${hookFact ? hookFact.split(/(?<=[.!?])\s+/)[0] : `Here is what actually drives real results in ${topicLabel}.`}`
    : `${seriesLabel ? `Episode ${epNum || 2} seri ${seriesLabel}: ` : ''}${isDialogue ? 'Pernah sadar nggak sih soal ' : 'Banyak orang salah kaprah tentang '}${topicLabel}! Padahal, detail kecil inilah yang paling menentukan hasilnya.`;

  const hookWords = hookRaw.split(/\s+/).filter(Boolean).length;
  scenes.push({
    id: `scene-${Date.now()}-1`,
    role: 'hook',
    speakerRole: isDialogue ? 'A' : undefined,
    title: seriesLabel ? `Hook Episode ${epNum || 2}` : 'Hook 3 Detik Pertama',
    narration: hookRaw,
    durationSec: Math.max(4, Math.min(9, Math.round(hookWords / wordRate + 0.5))),
    visualHint: isEnglish ? `Arresting opener directly depicting ${topicLabel}` : `Visual pembuka yang langsung menampilkan ${topicLabel}`,
    visualSearchQuery: visualBase,
    visualPrompt: `Dramatic cinematic focal shot directly depicting ${visualBase}, crisp atmospheric lighting, high detail, zero text`,
  });

  // 2. BODY SCENES (skala dinamis 2 s.d. 13 segmen agar durasi 30s / 45s / 60s / 90s / 180s / 300s pas)
  const buildIdTopicAngles = (): Array<{ title: string; lead: string; ext: string[] }> => {
    const unitCap = intent.listUnit.charAt(0).toUpperCase() + intent.listUnit.slice(1);
    const angles: Array<{ title: string; lead: string; ext: string[] }> = [];
    const summarySentences = params.knowledge?.summary
      ? splitSourceSentences(params.knowledge.summary)
      : [];

    if (intent.listCount && intent.listCount >= 2) {
      angles.push({
        title: `Pemicu Utama ${coreSubject}`,
        lead: `Sebelum membahas ${intent.listCount} ${intent.listUnit} utama tentang ${topicLabel}, perhatikan bagaimana kebiasaan kecil sehari-hari membentuk pola ini secara otomatis.`,
        ext: [
          `Kebanyakan orang berfokus pada hasil akhir dari ${coreSubject} tanpa mengecek langkah awal yang justru menjadi penentu utamanya.`,
          `Saat pemicu awalnya dipetakan dengan jelas, setiap perbaikan berikutnya bekerja jauh lebih efektif.`,
        ],
      });
      for (let n = 1; n <= intent.listCount; n++) {
        angles.push({
          title: `${unitCap} #${n}: ${coreSubject}`,
          lead: `${unitCap} ke-${n} dalam ${topicLabel} terjadi ketika keputusan kecil diulang terus-menerus hingga memengaruhi produktivitas dan kualitas hasil.`,
          ext: [
            `Jika bagian ke-${n} pada ${coreSubject} ini dibiarkan tanpa koreksi, dampaknya langsung terasa pada alur kerja maupun target harian Anda.`,
            `Langkah koreksi paling praktis adalah menggantinya dengan kebiasaan terukur yang bisa dijalankan dalam hitungan menit setiap hari.`,
          ],
        });
      }
    }

    if (intent.isBusiness) {
      angles.push(
        {
          title: `Validasi Pasar ${coreSubject}`,
          lead: `Untuk menjalankan ${topicLabel}, langkah pertama adalah memvalidasi kebutuhan pembeli nyata sebelum mengeluarkan modal besar.`,
          ext: [
            `Hitung struktur biaya pokok, margin bersih per unit, dan seberapa cepat modal dari ${coreSubject} bisa berputar kembali.`,
            `Dengan fokus pada satu masalah spesifik pelanggan, penawaran Anda lebih mudah dipercaya dan direkomendasikan.`,
          ],
        },
        {
          title: `Eksekusi Operasional ${coreSubject}`,
          lead: `Dalam praktik ${topicLabel}, konsistensi kualitas layanan dan pencatatan arus kas harian jauh lebih penting daripada tampilan mewah di awal.`,
          ext: [
            `Gunakan umpan balik dari sepuluh pembeli pertama untuk menyempurnakan produk ${coreSubject} secara cepat.`,
            `Pisahkan kas operasional dari kas pribadi agar pertumbuhan usaha mudah dipantau tiap minggu.`,
          ],
        },
        {
          title: `Distribusi & Pertumbuhan ${coreSubject}`,
          lead: `Strategi agar ${topicLabel} cepat berkembang adalah memadukan konten pendek yang memperlihatkan proses asli dengan penawaran yang jelas.`,
          ext: [
            `Tunjukkan bukti nyata proses pembuatan, manfaat produk, dan testimoni pelanggan supaya kepercayaan terbangun organik.`,
            `Setelah pemesanan stabil, tingkatkan kapasitas produksi pada item dengan permintaan tertinggi.`,
          ],
        }
      );
    } else if (intent.isHowTo) {
      angles.push(
        {
          title: `Prinsip Kerja ${coreSubject}`,
          lead: `Cara kerja ${topicLabel} bertumpu pada bagaimana setiap komponen utamanya saling terhubung dan memicu reaksi berantai yang terukur.`,
          ext: [
            `Memahami mekanisme inti di balik ${coreSubject} membuat kita tidak hanya meniru langkah permukaan, tetapi tahu alasan setiap tahapannya.`,
            `Dari sinilah penerapan ${coreSubject} dapat disesuaikan secara presisi dengan kondisi nyata di lapangan.`,
          ],
        },
        {
          title: `Tahapan Teknis ${coreSubject}`,
          lead: `Pada tahap inti ${topicLabel}, urutan eksekusi yang tepat menjaga efisiensi energi sekaligus meminimalkan kesalahan teknis.`,
          ext: [
            `Fokuslah pada dua puluh persen variabel paling krusial dalam ${coreSubject} sebelum menambah variasi lanjutan.`,
            `Begitu fondasinya stabil, peningkatan performa akan berjalan jauh lebih cepat dan konsisten.`,
          ],
        },
        {
          title: `Kesalahan Kritis Saat Menerapkan ${coreSubject}`,
          lead: `Jebakan paling sering dalam mempraktikkan ${topicLabel} adalah terburu-buru melompati tahap dasar demi hasil instan.`,
          ext: [
            `Akibatnya proses menjadi tidak stabil dan mudah gagal saat menghadapi kondisi atau tekanan yang lebih kompleks.`,
            `Solusinya adalah melakukan evaluasi singkat berkala untuk memastikan indikator utama tetap berada di jalur yang benar.`,
          ],
        }
      );
    } else if (intent.isStory) {
      angles.push(
        {
          title: `Awal Mula ${coreSubject}`,
          lead: `Latar belakang ${topicLabel} bermula dari kondisi dan tantangan spesifik yang memicu perubahan besar pada masanya.`,
          ext: [
            `Tekanan keterbatasan saat itu justru mendorong lahirnya pendekatan baru yang sebelumnya dianggap mustahil.`,
            `Jejak historis inilah yang menjelaskan mengapa dampak ${coreSubject} masih terasa hingga sekarang.`,
          ],
        },
        {
          title: `Titik Balik ${coreSubject}`,
          lead: `Titik balik paling menentukan dalam ${topicLabel} muncul saat keputusan krusial mengubah arah perkembangan selanjutnya secara permanen.`,
          ext: [
            `Peristiwa kunci ini memperlihatkan bagaimana ketepatan momentum dan strategi saling menguatkan.`,
            `Pelajaran terpenting dari fase ini menjadi rujukan penting bagi generasi setelahnya.`,
          ],
        }
      );
    }

    const analyticalAnglesId: Array<{ title: string; lead: string; ext: string[] }> = [
      {
        title: `Definisi & Fakta Inti ${coreSubject}`,
        lead:
          summarySentences[0] ||
          `Secara mendasar, ${topicLabel} bekerja melalui mekanisme spesifik yang menghubungkan penyebab utama dengan dampak nyatanya di lapangan.`,
        ext: [
          summarySentences[1] ||
            `Ketika kita membedah komponen utama di balik ${coreSubject}, terlihat jelas bagaimana satu perubahan kecil memengaruhi keseluruhan sistem.`,
          `Inilah yang membedakan pemahaman faktual mengenai ${topicLabel} dengan sekadar asumsi populer yang sering keliru.`,
        ],
      },
      {
        title: `Mekanisme di Balik ${coreSubject}`,
        lead: `Jika dilihat lebih dekat, ${topicLabel} digerakkan oleh proses bertahap yang memiliki aturan dan batasan terukur.`,
        ext: [
          `Setiap elemen dalam ${coreSubject} memainkan peran saling melengkapi sehingga hasilnya bisa diprediksi apabila parameternya dijaga.`,
          `Banyak riset modern menyoroti bagian mekanisme ini karena di sanalah kunci peningkatan efisiensi ditemukan.`,
        ],
      },
      {
        title: `Data & Bukti Nyata ${coreSubject}`,
        lead: `Berbagai pengamatan lapangan menunjukkan bahwa pengelolaan ${topicLabel} secara terstruktur menghasilkan selisih performa yang signifikan.`,
        ext: [
          `Perbedaan antara pendekatan biasa dan pendekatan berbasis fakta terlihat jelas pada stabilitas hasil jangka menengah.`,
          `Mengukur indikator utama dari ${coreSubject} membantu kita mengambil keputusan berdasarkan bukti, bukan tebakan.`,
        ],
      },
      {
        title: `Aplikasi Sehari-hari ${coreSubject}`,
        lead: `Dalam skenario nyata, prinsip ${topicLabel} dapat langsung diterapkan untuk memecahkan kendala praktis di pekerjaan maupun keseharian.`,
        ext: [
          `Ambil satu contoh konkret dari ${coreSubject}, uji selama satu minggu penuh, lalu catat perubahan paling terasa.`,
          `Pendekatan bertahap semacam ini membuat teori langsung berubah menjadi hasil nyata yang mudah diulang.`,
        ],
      },
      {
        title: `Tantangan & Batasan ${coreSubject}`,
        lead: `Selain keunggulannya, ${topicLabel} juga memiliki batasan dan risiko teknis yang wajib diantisipasi sejak awal.`,
        ext: [
          `Mengenali batas aman pada ${coreSubject} mencegah kesalahan berulang sekaligus menghemat banyak waktu serta sumber daya.`,
          `Keseimbangan antara inovasi dan pengendalian risiko adalah kunci menjaga kualitas tetap tinggi.`,
        ],
      },
      {
        title: `Masa Depan & Tren ${coreSubject}`,
        lead: `Ke depan, perkembangan ${topicLabel} terus bergerak ke arah metode yang lebih cepat, akurat, dan mudah diakses oleh lebih banyak orang.`,
        ext: [
          `Siapa yang lebih dulu memahami fondasi ${coreSubject} akan memiliki keunggulan adaptasi jauh lebih siap dibanding rata-rata.`,
          `Karena itu, memperbarui wawasan dengan sumber terpercaya menjadi investasi jangka panjang yang sangat bernilai.`,
        ],
      },
    ];

    return [...angles, ...analyticalAnglesId];
  };

  const idAngles = buildIdTopicAngles();

  for (let b = 0; b < bodyCount; b++) {
    const factIndex = b + 1;
    const factText = allFacts[factIndex];
    const extraFact = allFacts[factIndex + bodyCount];
    const thirdFact = allFacts[factIndex + bodyCount * 2];
    const speaker: 'A' | 'B' | undefined = isDialogue ? (b % 2 === 0 ? 'B' : 'A') : undefined;
    const mod = visualModifiersEn[(b + 1) % visualModifiersEn.length];

    let title = '';
    let narration = '';

    if (isEnglish) {
      const enAngles = [
        {
          title: `Core Mechanism: ${coreSubject}`,
          lead: factText || `At its core, ${topicLabel} relies on a specific mechanism connecting cause and measurable effect.`,
          ext: [
            extraFact || `Breaking ${coreSubject} down step by step reveals why small adjustments trigger outsized changes.`,
            thirdFact || `Once you understand this mechanism in ${topicLabel}, outdated myths fall apart immediately.`,
          ],
        },
        {
          title: `Key Evidence #${b + 1}`,
          lead: factText || `Research and field testing around ${topicLabel} point to one critical factor most people overlook.`,
          ext: [
            extraFact || `Focusing on this specific variable inside ${coreSubject} produces reliable improvements without guesswork.`,
            thirdFact || `Notice how tracking concrete metrics keeps execution consistent week after week.`,
          ],
        },
        {
          title: `Real-World Impact`,
          lead: factText || `In practical application, ${topicLabel} changes outcomes fastest when paired with disciplined execution.`,
          ext: [
            extraFact || `Top practitioners treat ${coreSubject} as a repeatable system rather than a one-off trick.`,
            thirdFact || `Applying these principles systematically turns short-term gains into a lasting advantage.`,
          ],
        },
      ];
      const chosen = enAngles[b % enAngles.length];
      title = chosen.title.slice(0, 64);
      const baseLine = isDialogue
        ? `${b % 2 === 0 ? 'Exactly! ' : 'And look at this next detail: '}${chosen.lead}`
        : chosen.lead;
      narration = padSceneWords(baseLine, targetBodyWords, chosen.ext);
    } else {
      const angle = idAngles[b % idAngles.length];
      title = angle.title.slice(0, 64);
      let lead = angle.lead;
      if (factText && factText.length >= 28) {
        lead = isDialogue
          ? `${b % 2 === 0 ? 'Menariknya, ' : 'Nah, lanjut ke fakta berikutnya: '}${factText}`
          : factText;
      }
      const extPool = [
        ...(extraFact ? [extraFact] : []),
        ...(thirdFact ? [thirdFact] : []),
        ...angle.ext,
      ];
      narration = padSceneWords(lead, targetBodyWords, extPool);
    }

    const words = narration.split(/\s+/).filter(Boolean).length;
    const dur = Math.max(4, Math.round(words / wordRate));
    const sceneSpecific = extractEnglishVisualQuery(narration.slice(0, 180), visualBase);
    const sceneQuery = sceneSpecific.split(/\s+/).slice(0, 4).join(' ');

    scenes.push({
      id: `scene-${Date.now()}-${b + 2}`,
      role: 'body',
      speakerRole: speaker,
      title,
      narration,
      durationSec: dur,
      visualHint: isEnglish ? `Visualizing ${title}` : `Menampilkan visual nyata untuk: ${title}`,
      visualSearchQuery: sceneQuery,
      visualKeywordTags: sceneQuery.split(/\s+/).slice(0, 5),
      visualPrompt: `Editorial documentary photo clearly depicting ${sceneSpecific} (${visualBase}), ${mod}, sharp focus, zero text`,
    });
  }

  // 3. CTA CLOSING SCENE
  const ctaNarration = isEnglish
    ? `Now you have the full picture of ${topicLabel}. Save this video, share your thoughts in the comments, and subscribe for the next breakdown.`
    : `Itulah pembahasan lengkap mengenai ${topicLabel}. Simpan video ini supaya mudah dipraktikkan, tulis pendapat Anda di komentar, dan klik Subscribe untuk pembahasan berikutnya.`;
  const ctaWords = ctaNarration.split(/\s+/).filter(Boolean).length;
  scenes.push({
    id: `scene-${Date.now()}-${sceneCount}`,
    role: 'cta',
    speakerRole: isDialogue ? (scenes.length % 2 === 0 ? 'A' : 'B') : undefined,
    title: isEnglish ? 'Closing & Subscribe CTA' : 'Penutup & Ajakan Subscribe',
    narration: ctaNarration,
    durationSec: Math.max(5, Math.round(ctaWords / wordRate + 0.6)),
    visualHint: isEnglish ? 'Clean closing scene with space for Subscribe CTA' : 'Penutup bersih dengan ruang CTA Subscribe',
    visualSearchQuery: visualBase,
    visualPrompt: `Minimalist atmospheric closing scene subtly featuring ${visualBase}, clean negative space for subscribe CTA, zero text`,
  });

  if (isEnglish) {
    return {
      titleOptions: [
        `${epPrefix}The Real Truth About ${topicLabel}`,
        `${epPrefix}How ${topicLabel} Actually Works`,
        `${epPrefix}What Most People Miss About ${topicLabel}`,
      ],
      hookHeadline: seriesLabel ? `PART ${epNum || 2}: THE NEXT STEP` : 'HERE IS THE REAL TRUTH',
      thumbnailText: seriesLabel
        ? `EP ${epNum || 2}: ${(topicLabel.split(/\s+/).slice(0, 2).join(' ') || 'SERIES').toUpperCase()}`
        : topicLabel.split(/\s+/).slice(0, 3).join(' ').toUpperCase() || 'DEEP DIVE',
      ctaText: 'Subscribe for the next episode',
      knowledgeSummary: params.knowledge?.summary || params.sourceContent?.text?.slice(0, 300),
      references: refs,
      researchObservation: params.knowledge?.observation,
      scenes,
    };
  }

  return {
    titleOptions: [
      `${epPrefix}${topicLabel} — Penjelasan Lengkap & Praktis`,
      `${epPrefix}Rahasia & Fakta Penting di Balik ${coreSubject}`,
      `${epPrefix}Membedah ${topicLabel} Agar Hasilnya Maksimal`,
    ],
    hookHeadline: seriesLabel ? `LANJUTAN SERI EPISODE ${epNum || 2}` : 'WAJIB TAHU POLA INI!',
    thumbnailText: seriesLabel
      ? `EP ${epNum || 2} · ${(coreSubject.split(/\s+/).slice(0, 2).join(' ') || 'LANJUTAN').toUpperCase()}`
      : coreSubject.split(/\s+/).slice(0, 3).join(' ').toUpperCase() || 'BEDAH TUNTAS',
    ctaText: 'Simpan & Subscribe untuk lanjutannya!',
    knowledgeSummary: params.knowledge?.summary || params.sourceContent?.text?.slice(0, 300),
    references: refs,
    researchObservation: params.knowledge?.observation,
    scenes,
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
  const isShorts = params.aspectRatio === '9:16' && params.targetDurationSec <= 60;
  const plan = getTargetScenePlan(params.targetDurationSec, params.aspectRatio);
  const recommendedScenes = plan.sceneCount;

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
- Estimasi Total Durasi: ${params.targetDurationSec} detik (WAJIB pecah menjadi ${recommendedScenes} segmen dengan total panjang narasi lisan sekitar ${plan.targetWords} kata, rata-rata ~${plan.wordsPerScene} kata per segmen agar durasi video benar-benar mencapai ~${params.targetDurationSec} detik)
- Gaya Bahasa / Tone: ${params.tone}
- Bahasa Naskah: ${params.language}
${knowledgeContext}${sourcePromptNote}${seriesPromptNote}${dialoguePromptNote}

ATURAN KUALITAS & STRATEGI FYP:
1. Terjemahkan konsep sulit/teknis menjadi penjelasan yang jernih, faktual, dan mudah dicerna penonton awam tanpa kehilangan akurasi.
2. Scene 1 WAJIB berupa "Hook 3 Detik Pertama" (role: "hook") yang memicu rasa penasaran kuat atau fakta mengejutkan agar penonton tidak skip.
3. Segmen tengah (role: "body") memaparkan mekanisme inti, data/fakta kunci, dan contoh nyata secara terperinci sesuai durasi target.
4. Scene terakhir WAJIB berupa penutup + ajakan komentar & Subscribe yang natural (role: "cta").
5. Setiap segmen WAJIB memiliki "visualSearchQuery" berupa 3-5 kata benda bahasa Inggris konkret (misalnya: "barista pouring latte coffee", "developer coding dark room") yang benar-benar cocok dengan isi kalimat narration segmen tersebut.
6. Buat 3 opsi judul high-CTR (memicu klik tanpa clickbait palsu).
7. Buat "hookHeadline" (maksimal 5 kata KAPITAL untuk teks pembuka layar 3 detik pertama).
8. Buat "thumbnailText" (maksimal 4 kata KAPITAL super kontras untuk teks Thumbnail YouTube).
9. Buat "ctaText" (ajakan singkat 4-7 kata untuk banner Subscribe di akhir video).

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
      "visualHint": "Deskripsi singkat adegan",
      "visualSearchQuery": "concrete english scene nouns"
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
      visualSearchQuery?: string;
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

  const fallbackEnglishTopic = extractEnglishVisualQuery(
    params.knowledge?.englishQuery || params.topic,
    'modern concept illustration'
  );

  const scenes: SceneSegment[] = scenesRaw.map((item, idx) => {
    const narration = String(item.narration || '').trim();
    const wordCount = narration.split(/\s+/).filter(Boolean).length;
    const rawDur = Math.round(Number(item.durationSec) || Math.max(4, Math.round(wordCount / 2.4)));
    const rawQuery = String(item.visualSearchQuery || '').trim();
    const cleanQuery =
      rawQuery && /^[a-zA-Z0-9\s,'-]+$/.test(rawQuery) && rawQuery.split(/\s+/).length >= 2
        ? rawQuery
        : extractEnglishVisualQuery(`${item.visualHint || ''} ${narration}`, fallbackEnglishTopic);

    return {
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
      narration,
      durationSec: Math.max(3, Math.min(45, Math.max(rawDur, Math.round(wordCount / 2.5)))),
      visualHint: String(item.visualHint || '').trim(),
      visualSearchQuery: cleanQuery,
      visualPrompt: '',
    };
  });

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
    '3D Stylized': 'stylized 3D digital render, soft global illumination, vivid tactile textures',
    Documentary: 'investigative documentary cinema shot, moody ambient lighting, grounded authentic atmosphere',
    'Minimalist Illustration': 'minimalist modern editorial vector illustration, clean negative space, refined architectural contrast',
    'Retro Film': 'classic 35mm analog film photography aesthetic, warm halation grain, nostalgic editorial framing',
    'Cyberpunk Neon': 'modern futuristic neon studio aesthetic, dark obsidian backdrop, cyan and crimson rim accents',
  };
  const framing =
    params.aspectRatio === '9:16'
      ? 'vertical portrait 9:16 mobile framing'
      : 'widescreen cinematic 16:9 rule-of-thirds framing';

  const topicEnglish = extractEnglishVisualQuery(params.topic);
  return params.scenes.map((scene, idx) => {
    const sceneSubject = (
      scene.visualSearchQuery?.trim() ||
      extractEnglishVisualQuery(`${scene.title} ${scene.narration}`, topicEnglish)
    )
      .replace(/["\n\r]+/g, ' ')
      .trim()
      .slice(0, 80);
    const punch = idx === 0 ? 'scroll-stopping dramatic opening focal subject,' : 'dynamic documentary scene,';
    return {
      id: scene.id,
      visualPrompt: `${punch} clearly illustrating ${sceneSubject} for ${topicEnglish}, ${styleDesc[params.visualStyle] || styleDesc.Cinematic}, ${framing}, zero embedded text, no watermark`,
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
