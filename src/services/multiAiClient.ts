import {
  AiProvider,
  AspectRatio,
  KnowledgeReference,
  ResearchObservation,
  SceneSegment,
  SeoPackage,
  SeoSocialKits,
  StudioConfig,
  VisualStyle,
} from '../types/studio';
import {
  buildAutoTimestamps,
  buildLocalSeoFallback,
  buildLocalVisualPromptsFallback,
  buildViralTemplateFallback,
  extractEnglishVisualQuery,
  GeneratedScriptResult,
  getTargetScenePlan,
  SeriesContextInput,
  SourceContentInput,
} from './geminiClient';
import { KnowledgeBrief } from './knowledgeClient';

export const AI_PROVIDER_OPTIONS: Array<{
  id: AiProvider;
  label: string;
  badge: string;
  description: string;
}> = [
  {
    id: 'auto',
    label: 'Auto AI Terbaik & Gratis',
    badge: 'Rekomendasi',
    description: 'Otomatis memilih Gemini / ChatGPT / Claude / Free AI terbaik yang aktif (0 API key tetap jalan).',
  },
  {
    id: 'gemini',
    label: 'Google Gemini AI',
    badge: 'Google',
    description: 'Gemini 4 Flash/Pro + Google Search Grounding (otomatis ke Free AI bila key belum diisi).',
  },
  {
    id: 'openai',
    label: 'ChatGPT (OpenAI)',
    badge: 'OpenAI',
    description: 'Hook viral & storytelling gaya ChatGPT GPT-4o (gratis via Free Engine atau pakai OpenAI key Anda).',
  },
  {
    id: 'claude',
    label: 'Claude AI (Anthropic)',
    badge: 'Anthropic',
    description: 'Penulisan naskah bernuansa editorial & tajam gaya Claude (gratis via Free Engine atau Anthropic key).',
  },
  {
    id: 'free-ai',
    label: '100% Free AI Engine',
    badge: 'Gratis Total',
    description: 'Mesin LLM gratis tanpa batas & tanpa perlu memasukkan API key apa pun.',
  },
];

export const OPENAI_MODELS = [
  { id: 'gpt-4o-mini', label: 'gpt-4o-mini (Cepat & Hemat)' },
  { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini (Naskah Tajam 2026)' },
  { id: 'gpt-4o', label: 'gpt-4o (Kreativitas Flagship)' },
];

export const CLAUDE_MODELS = [
  { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4 (Storytelling Terbaik)' },
  { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku (Cepat & Padat)' },
];

export const OPENAI_TTS_VOICES = [
  { id: 'coral', label: 'Coral — Hangat & Ekspresif (ChatGPT Smart Voice)', lang: 'multi' },
  { id: 'ash', label: 'Ash — Pria Jernih & Tegas (ChatGPT Smart Voice)', lang: 'multi' },
  { id: 'sage', label: 'Sage — Wanita Tenang & Edukatif (ChatGPT Smart Voice)', lang: 'multi' },
  { id: 'onyx', label: 'Onyx — Pria Dokumenter Dalam (ChatGPT Smart Voice)', lang: 'multi' },
  { id: 'nova', label: 'Nova — Wanita Energik Shorts/TikTok (ChatGPT Smart Voice)', lang: 'multi' },
  { id: 'echo', label: 'Echo — Pria Storytelling Halus (ChatGPT Smart Voice)', lang: 'multi' },
  { id: 'shimmer', label: 'Shimmer — Wanita Ramah & Cerah (ChatGPT Smart Voice)', lang: 'multi' },
];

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

export interface UnifiedAiCallResponse {
  text: string;
  providerUsed: string;
  modelUsed: string;
  tier: 'official-key' | 'free-tier';
  references: KnowledgeReference[];
}

export async function callBestAi(
  config: StudioConfig,
  params: {
    prompt: string;
    systemInstruction?: string;
    jsonMode?: boolean;
    useSearch?: boolean;
    overrideProvider?: AiProvider;
  }
): Promise<UnifiedAiCallResponse> {
  const provider = params.overrideProvider || config.aiProvider || 'auto';
  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

  if (!isStaticHost) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (config.geminiApiKey?.trim()) headers['x-gemini-api-key'] = config.geminiApiKey.trim();
      if (config.openaiApiKey?.trim()) headers['x-openai-api-key'] = config.openaiApiKey.trim();
      if (config.claudeApiKey?.trim()) headers['x-claude-api-key'] = config.claudeApiKey.trim();

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 32000);
      try {
        const res = await fetch('/api/ai/generate', {
          method: 'POST',
          signal: controller.signal,
          headers,
          body: JSON.stringify({
            provider,
            prompt: params.prompt,
            systemInstruction: params.systemInstruction,
            jsonMode: params.jsonMode ?? true,
            useSearch: params.useSearch ?? false,
            geminiModel: config.geminiModel,
            openaiModel: config.openaiModel,
            claudeModel: config.claudeModel,
          }),
        });
        if (res.ok) {
          return (await res.json()) as UnifiedAiCallResponse;
        }
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || `AI endpoint HTTP ${res.status}`);
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      throw err instanceof Error ? err : new Error('Gagal menghubungi layanan AI.');
    }
  }

  // Static host / zero-backend fallback via Pollinations Free AI
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
    if (params.systemInstruction) {
      messages.push({ role: 'system', content: params.systemInstruction });
    }
    messages.push({
      role: 'user',
      content: params.jsonMode
        ? `${params.prompt}\n\nRespond strictly with valid JSON only.`
        : params.prompt,
    });
    const resp = await fetch('https://text.pollinations.ai/', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, jsonMode: Boolean(params.jsonMode) }),
    });
    if (resp.status === 402 || resp.status === 429 || resp.status === 400) {
      throw new Error(`Free AI HTTP ${resp.status}`);
    }
    const text = (await resp.text()).trim();
    if (
      !resp.ok ||
      !text ||
      /^Free limit reached:/i.test(text) ||
      text.startsWith('{"status":') ||
      text.startsWith('{"success":false')
    ) {
      throw new Error(`Free AI HTTP ${resp.status}`);
    }
    return {
      text,
      providerUsed: provider === 'openai' || provider === 'claude' ? provider : 'free-ai',
      modelUsed: 'pollinations-free-engine',
      tier: 'free-tier',
      references: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

export function buildSocialKitsFallback(params: {
  topic: string;
  title: string;
  hookHeadline?: string;
  narrationSample?: string;
  hashtags?: string[];
  aspectRatio: AspectRatio;
  language: string;
}): SeoSocialKits {
  const isEnglish = params.language === 'English';
  const topic = (params.topic || params.title || 'Video FYP').trim();
  const cleanTitle = (params.title || topic).trim();
  const hook = (params.hookHeadline || (isEnglish ? 'STOP SCROLLING!' : 'WAJIB TAHU INI!')).trim();
  const baseTags = params.hashtags && params.hashtags.length > 0 ? params.hashtags : [];
  const topicTag = `#${topic
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join('')}`.slice(0, 24);

  const universalTag = topicTag.length > 2 ? topicTag : '#FaktaUnik';

  if (isEnglish) {
    return {
      tiktokCaption: `${hook} ${cleanTitle} — Watch until the end because the last fact changes everything! ${universalTag} #TikTok #FYP #Viral #LearnOnTikTok #ForYou`,
      instagramCaption: `${cleanTitle}\n\n${params.narrationSample || `Here is the verified breakdown behind ${topic}.`}\n\nSave this Reel so you can revisit it later, and drop your thoughts below!\n.\n.\n${universalTag} #Reels #InstagramReels #TrendingReels #ExplorePage #ViralReels`,
      facebookCaption: `${hook} — ${cleanTitle}\n\nMost people miss the real mechanism behind ${topic}. Watch this quick breakdown and share with a friend who needs to see it!\n\n${universalTag} #FacebookReels #ReelsFB #ViralVideo #TrendingNow`,
      pinnedComment: `Which part of "${topic}" surprised you the most? Comment below — I read every reply!`,
      viralHookOptions: [
        `Nobody tells you this about ${topic}...`,
        `Wait 3 seconds before scrolling — look at ${topic}.`,
        `Here is why ${topic} works differently than you thought.`,
      ],
    };
  }

  return {
    tiktokCaption: `${hook} ${cleanTitle} — Tonton sampai habis karena fakta terakhirnya jarang dibahas! ${universalTag} #TikTokIndonesia #FYP #ForYou #TrendingTikTok #Edukasi`,
    instagramCaption: `${cleanTitle}\n\n${params.narrationSample || `Ringkasan fakta terverifikasi seputar ${topic}.`}\n\nSimpan (Save) Reel ini biar nggak lupa, dan bagikan ke temanmu!\n.\n.\n${universalTag} #ReelsIndonesia #IGReels #FYP #TrendingReels #WajibTahu`,
    facebookCaption: `${hook} — ${cleanTitle}\n\nBanyak orang sering keliru soal ${topic}. Tonton penjelasan singkat ini sampai selesai dan tulis pendapatmu di komentar!\n\n${universalTag} #FacebookReels #ReelsFB #VideoViral #FYP`,
    pinnedComment: `Bagian mana dari pembahasan "${topic}" yang paling bikin kamu kaget? Tulis di komentar ya, bakal kita bahas lanjutannya!`,
    viralHookOptions: [
      `Jarang ada yang sadar fakta di balik ${topic}...`,
      `Jangan skip 3 detik pertama kalau kamu penasaran soal ${topic}!`,
      `Ternyata begini fakta sebenarnya tentang ${topic}.`,
    ],
  };
}

function calibrateScenesToTargetDuration(params: {
  scenes: SceneSegment[];
  targetDurationSec: number;
  aspectRatio: AspectRatio;
  topic: string;
  language: string;
  knowledge?: KnowledgeBrief;
  seriesContext?: SeriesContextInput;
  dialogueMode?: boolean;
  sourceContent?: SourceContentInput;
}): SceneSegment[] {
  const plan = getTargetScenePlan(params.targetDurationSec, params.aspectRatio);
  const minTargetWords = Math.round(plan.targetWords * 0.86);
  const englishTopic = extractEnglishVisualQuery(params.topic, params.knowledge?.englishQuery);

  const hasBookIntent = /\b(buku|kitab|novel|perpustakaan|catatan|menulis|book|books|notebook|library|novel|diary|study|desk|office)\b/i.test(
    params.topic
  );
  const isCleanEnglishSearch = (q: string) => {
    if (!q || !/^[a-zA-Z0-9\s,'-]+$/.test(q)) return false;
    const words = q.trim().split(/\s+/);
    if (words.length < 2 || words.length > 6) return false;
    if (!hasBookIntent && /\b(book|books|notebook|textbook|diary|journal|desk|office)\b/i.test(q)) {
      return false;
    }
    return true;
  };

  let working: SceneSegment[] = params.scenes.map((sc, idx) => {
    const cleanSearch = (sc.visualSearchQuery || '').trim();
    const enSearch = isCleanEnglishSearch(cleanSearch)
      ? cleanSearch
      : extractEnglishVisualQuery(`${sc.narration.slice(0, 180)} ${sc.visualHint || ''}`, englishTopic);
    const words = sc.narration.split(/\s+/).filter(Boolean).length;
    return {
      ...sc,
      id: sc.id || `scene-${Date.now()}-${idx + 1}`,
      visualSearchQuery: enSearch,
      visualKeywordTags: enSearch.split(/\s+/).slice(0, 5),
      durationSec: Math.max(4, Math.round(words / plan.wordsPerSec + 0.5)),
    };
  });

  const countWords = (list: SceneSegment[]) =>
    list.reduce((sum, s) => sum + (s.narration || '').split(/\s+/).filter(Boolean).length, 0);

  // If AI output fell noticeably short of the requested duration (e.g. 34s instead of 180s),
  // enrich body scenes & splice topic-focused fallback chapters so actual voiceover matches targetDurationSec.
  if (countWords(working) < minTargetWords) {
    const expansion = buildViralTemplateFallback({
      topic: params.topic,
      aspectRatio: params.aspectRatio,
      targetDurationSec: params.targetDurationSec,
      language: params.language,
      knowledge: params.knowledge,
      seriesContext: params.seriesContext,
      dialogueMode: params.dialogueMode,
      sourceContent: params.sourceContent,
    });

    const extraBodyPool = expansion.scenes.filter((s) => s.role !== 'hook' && s.role !== 'cta');
    let poolIdx = 0;

    // Step A: enrich short middle scenes first
    const bodyWordTarget = Math.max(24, Math.round(plan.wordsPerScene * 0.92));
    working = working.map((sc, idx) => {
      if (idx === 0 || idx === working.length - 1 || sc.role === 'hook' || sc.role === 'cta') {
        return sc;
      }
      let curText = sc.narration.trim();
      let curWords = curText.split(/\s+/).filter(Boolean).length;
      while (curWords < bodyWordTarget && poolIdx < extraBodyPool.length) {
        const donor = extraBodyPool[poolIdx++];
        const firstTwoSentences = donor.narration
          .split(/(?<=[.!?])\s+/)
          .slice(0, 2)
          .join(' ')
          .trim();
        if (firstTwoSentences && !curText.includes(firstTwoSentences.slice(0, 28))) {
          curText = `${curText}${/[.!?]$/.test(curText) ? '' : '.'} ${firstTwoSentences}`;
          curWords = curText.split(/\s+/).filter(Boolean).length;
        }
      }
      return {
        ...sc,
        narration: curText,
        durationSec: Math.max(5, Math.round(curWords / plan.wordsPerSec + 0.5)),
      };
    });

    // Step B: if still below target words/sceneCount, insert remaining topic-focused scenes before CTA
    const hasTailCta = working.length >= 2;
    const headAndBody = hasTailCta ? working.slice(0, working.length - 1) : [...working];
    const tailCta = hasTailCta ? working[working.length - 1] : null;

    while (countWords([...headAndBody, ...(tailCta ? [tailCta] : [])]) < minTargetWords && poolIdx < extraBodyPool.length) {
      const nextScene = extraBodyPool[poolIdx++];
      headAndBody.push({
        ...nextScene,
        id: `scene-${Date.now()}-cal-${headAndBody.length + 1}`,
        speakerRole: params.dialogueMode ? (headAndBody.length % 2 === 0 ? 'A' : 'B') : undefined,
      });
    }

    working = tailCta ? [...headAndBody, tailCta] : headAndBody;
  }

  return working;
}

export async function generateScriptWithBestAi(params: {
  config: StudioConfig;
  topic: string;
  aspectRatio: AspectRatio;
  targetDurationSec: number;
  tone: string;
  language: string;
  knowledge?: KnowledgeBrief;
  seriesContext?: SeriesContextInput;
  dialogueMode?: boolean;
  sourceContent?: SourceContentInput;
}): Promise<GeneratedScriptResult & { aiProviderUsed?: string; aiModelUsed?: string }> {
  const isShorts = params.aspectRatio === '9:16' && params.targetDurationSec <= 60;
  const plan = getTargetScenePlan(params.targetDurationSec, params.aspectRatio);
  const recommendedScenes = plan.sceneCount;

  const anchorTermsList =
    params.knowledge?.observation?.anchorTerms?.length
      ? params.knowledge.observation.anchorTerms
      : params.topic
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 4)
          .slice(0, 6);

  const citationBlock = params.knowledge?.references?.length
    ? `\nSUMBER REFERENSI WEB TERFILTER (${params.knowledge.observation?.researchStandard || 'Standar Gemini · ChatGPT · Claude'}):\n${params.knowledge.references
        .slice(0, 6)
        .map(
          (r, i) =>
            `[${r.citationLabel || `S${i + 1}`}] (${r.source}${r.authorityTier === 'tier1' ? ' · Tier-1' : ''}) ${r.title}${
              r.snippet ? ` — ${r.snippet.slice(0, 140)}` : ''
            }`
        )
        .join('\n')}`
    : '';

  const verifiedFactsList = params.knowledge?.observation?.verifiedFacts;
  const formattedFacts =
    verifiedFactsList && verifiedFactsList.length > 0
      ? verifiedFactsList
          .slice(0, 8)
          .map((vf, idx) => {
            const tags = vf.citationTags.length > 0 ? ` [${vf.citationTags.join(',')}]` : '';
            const levelTag = vf.consensusLevel === 'high' ? ' (Konsensus Kuat)' : '';
            return `${idx + 1}.${tags}${levelTag} ${vf.text}`;
          })
          .join('\n')
      : (params.knowledge?.keyFacts || [])
          .slice(0, 8)
          .map((f, idx) => `${idx + 1}. ${f}`)
          .join('\n');

  const knowledgeContext =
    params.knowledge?.keyFacts?.length || (verifiedFactsList && verifiedFactsList.length > 0)
      ? `\nFAKTA TERVERIFIKASI MULTI-SEARCH (WAJIB DIPAKAI & JANGAN MENGARANG DI LUAR FAKTA):\n- Kata Kunci Jangkar Topik: ${anchorTermsList.join(', ')}\n${formattedFacts}${citationBlock}`
      : '';

  const sourcePromptNote = params.sourceContent?.text?.trim()
    ? `\nSUMBER ARTIKEL / DOKUMEN UTAMA:\n- Judul: ${params.sourceContent.title || params.topic}\n- Ringkasan Isi:\n"""\n${params.sourceContent.text.slice(0, 7000)}\n"""`
    : '';

  const seriesPromptNote = params.seriesContext?.seriesName
    ? `\nVIDEO BERSERI: ${params.seriesContext.seriesName} Episode ${params.seriesContext.episodeNumber || 2}. Sebelumnya: ${params.seriesContext.previousEpisodeSummary || 'Pengantar seri'}.`
    : '';

  const dialoguePromptNote = params.dialogueMode
    ? `\nMODE DIALOG 2 HOST: Buat percakapan natural bergantian antara speakerRole "A" dan "B".`
    : '';

  const prompt = `Anda adalah kreator viral multi-platform (YouTube, TikTok, Instagram Reels, Facebook Reels), jurnalis riset fakta setara Gemini AI, ChatGPT AI, dan Claude AI, serta sutradara visual.
Buat naskah video yang 100% NYAMBUNG dengan ide topik user, tervalidasi ketat oleh fakta riset web di bawah, retensi tinggi, dan memiliki kata kunci visual bahasa Inggris yang TEPAT untuk mencari foto/video dokumenter asli tiap adegan:
- Ide / Topik User: "${params.topic}"
- Format & Rasio: ${params.aspectRatio} (${isShorts ? 'Vertical Shorts/Reels/TikTok · ritme cepat 3 detik hook' : 'Landscape YouTube · storytelling tajam'})
- Target Durasi WAJIB: ${params.targetDurationSec} detik -> pecah menjadi ${recommendedScenes} segmen dengan TOTAL ${plan.targetWords} kata narasi (~${plan.wordsPerScene} kata per segmen agar durasi bicara pas ${params.targetDurationSec} detik dan TIDAK kependekan!)
- Tone: ${params.tone}
- Bahasa Narasi: ${params.language}
${knowledgeContext}${sourcePromptNote}${seriesPromptNote}${dialoguePromptNote}

ATURAN KRUSIAL SINKRONISASI FAKTA, VISUAL & DURASI (STANDAR GEMINI · CLAUDE · CHATGPT):
1. GROUNDING FAKTA KETAT: Setiap klaim utama di segmen body WAJIB merujuk langsung pada "FAKTA TERVERIFIKASI MULTI-SEARCH" / "SUMBER ARTIKEL" / kata kunci jangkar (${anchorTermsList.join(', ') || params.topic}). DILARANG mengarang angka palsu atau membelokkan pembahasan ke topik lain.
2. WAJIB hasilkan tepat ${recommendedScenes} segmen dengan total kata mendekati ${plan.targetWords} kata sehingga video benar-benar berdurasi ${params.targetDurationSec} detik saat dibacakan voiceover!
3. Setiap segmen WAJIB memiliki "visualSearchQuery": 2-4 kata benda BAHASA INGGRIS yang menggambarkan subjek/tempat/objek NYATA dari kalimat narration segmen tersebut agar pencarian foto/video 100% sinkron dengan ucapan (misalnya segmen wahyu di Gua Hira -> "mount hira cave mecca", segmen bacaan Al-Fatihah -> "quran arabic calligraphy", segmen sholat di masjid -> "islamic mosque prayer"). DILARANG memakai kata generik seperti "open book", "notebook", "office desk", "laptop", atau "paper" kecuali narasi segmen tersebut memang secara literal membahas buku/kantor.
4. Setiap segmen WAJIB memiliki "visualPrompt": deskripsi visual detail berbahasa Inggris (20-35 kata) yang benar-benar menggambarkan narasi dan latar tempat/suasana segmen itu (tanpa objek buku/kantor generik yang tidak relevan).
5. Scene 1 (role: "hook") wajib memancing rasa penasaran dalam 3 detik pertama (maks 20 kata) tanpa sapaan basi dan langsung menyebut topik utama.
6. Scene terakhir (role: "cta") ajak penonton komentar, share, dan follow/subscribe.

Kembalikan HANYA JSON valid:
{
  "titleOptions": ["Judul Viral High-CTR 1", "Judul Viral 2", "Judul Viral 3"],
  "hookHeadline": "TEKS HOOK MAKS 5 KATA",
  "thumbnailText": "TEKS THUMBNAIL",
  "ctaText": "Komen & Follow untuk lanjutannya!",
  "scenes": [
    {
      "role": "hook",
      "speakerRole": "A",
      "title": "Hook 3 Detik",
      "narration": "Kalimat narasi natural tanpa emoji",
      "durationSec": 6,
      "visualHint": "Deskripsi singkat adegan (Indonesia)",
      "visualSearchQuery": "3 to 5 concrete English visual search keywords",
      "visualPrompt": "Detailed English visual prompt matching the narration"
    }
  ]
}`;

  try {
    const out = await callBestAi(params.config, {
      prompt,
      systemInstruction:
        'You are a strict fact-grounded video scriptwriter. You return strictly valid JSON matching the requested schema. Every scene must stay tightly anchored to the verified facts and topic keywords without inventing unrelated claims or generic filler. Honor the exact requested segment count and word budget.',
      jsonMode: true,
      useSearch: !params.sourceContent?.text,
    });

    const parsed = JSON.parse(extractJsonPayload(out.text)) as {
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
        visualPrompt?: string;
      }>;
    };

    const scenesRaw = Array.isArray(parsed.scenes) ? parsed.scenes : [];
    if (scenesRaw.length === 0) {
      throw new Error('JSON tidak berisi daftar segmen.');
    }

    // Topic & Verified-Fact Consensus Guard: reject off-topic or ungrounded AI outputs
    const combinedNarration = scenesRaw.map((s) => String(s.narration || '')).join(' ').toLowerCase();
    const anchorHits = anchorTermsList.filter((tok) => combinedNarration.includes(tok)).length;
    if (anchorTermsList.length >= 2 && anchorHits === 0) {
      throw new Error('Hasil naskah AI tidak sinkron dengan jangkar fakta topik.');
    }
    const highConsensusFacts =
      params.knowledge?.observation?.verifiedFacts?.filter((vf) => vf.consensusLevel === 'high') || [];
    if (highConsensusFacts.length >= 2) {
      const factTokens = Array.from(
        new Set(
          highConsensusFacts
            .slice(0, 4)
            .flatMap((vf) =>
              vf.text
                .toLowerCase()
                .replace(/[^a-z0-9\s]/g, ' ')
                .split(/\s+/)
                .filter((w) => w.length >= 5)
            )
        )
      ).slice(0, 14);
      const matchedFactTokens = factTokens.filter((w) => combinedNarration.includes(w)).length;
      if (factTokens.length >= 4 && matchedFactTokens < 2) {
        throw new Error('Naskah AI belum menyerap klaim konsensus terverifikasi.');
      }
    }

    const mappedScenes: SceneSegment[] = scenesRaw.map((item, idx) => {
      const narration = String(item.narration || '').trim();
      const words = narration.split(/\s+/).filter(Boolean).length;
      const estimatedDur = Math.max(4, Math.min(45, Math.round(Number(item.durationSec) || words / plan.wordsPerSec + 0.6)));
      const searchQ = String(item.visualSearchQuery || '').trim();
      return {
        id: `scene-${Date.now()}-${idx + 1}`,
        role: item.role || (idx === 0 ? 'hook' : idx === scenesRaw.length - 1 ? 'cta' : 'body'),
        speakerRole: params.dialogueMode
          ? item.speakerRole === 'B' || (item.speakerRole !== 'A' && idx % 2 === 1)
            ? 'B'
            : 'A'
          : undefined,
        title: String(item.title || `Scene ${idx + 1}`).trim(),
        narration,
        durationSec: estimatedDur,
        visualHint: String(item.visualHint || '').trim(),
        visualSearchQuery: searchQ,
        visualKeywordTags: searchQ ? searchQ.split(/\s+/).slice(0, 5) : undefined,
        visualPrompt: String(item.visualPrompt || '').trim(),
      };
    });

    const scenes = calibrateScenesToTargetDuration({
      scenes: mappedScenes,
      targetDurationSec: params.targetDurationSec,
      aspectRatio: params.aspectRatio,
      topic: params.topic,
      language: params.language,
      knowledge: params.knowledge,
      seriesContext: params.seriesContext,
      dialogueMode: params.dialogueMode,
      sourceContent: params.sourceContent,
    });

    const titleOptions =
      Array.isArray(parsed.titleOptions) && parsed.titleOptions.length > 0
        ? parsed.titleOptions.slice(0, 3).map((t) => String(t).trim()).filter(Boolean)
        : [`Fakta Mengejutkan: ${params.topic}`, `Cara Kerja ${params.topic}`, `Rahasia di Balik ${params.topic}`];

    const sourceRef: KnowledgeReference[] = params.sourceContent?.url
      ? [
          {
            title: params.sourceContent.title || params.topic,
            url: params.sourceContent.url,
            source: 'Sumber Artikel Utama',
            authorityTier: 'tier1',
            isVerifiedConsensus: true,
          },
        ]
      : [];

    const mergedRefs = [
      ...sourceRef,
      ...(out.references || []),
      ...(params.knowledge?.references || []),
    ].slice(0, 8);

    const obs: ResearchObservation | undefined = params.knowledge?.observation
      ? {
          ...params.knowledge.observation,
          aiConsensusProvider: `${out.providerUsed}:${out.modelUsed}`,
        }
      : undefined;

    return {
      titleOptions,
      hookHeadline: String(parsed.hookHeadline || 'FAKTA MENGEJUTKAN!').trim().slice(0, 48),
      thumbnailText: String(parsed.thumbnailText || 'WAJIB TAHU').trim().slice(0, 36),
      ctaText: String(parsed.ctaText || 'Komen & Follow untuk Part 2!').trim().slice(0, 60),
      knowledgeSummary: params.knowledge?.summary || params.sourceContent?.text?.slice(0, 320),
      references: mergedRefs,
      researchObservation: obs,
      scenes,
      aiProviderUsed: out.providerUsed,
      aiModelUsed: out.modelUsed,
    };
  } catch {
    const fb = buildViralTemplateFallback({
      topic: params.topic,
      aspectRatio: params.aspectRatio,
      targetDurationSec: params.targetDurationSec,
      language: params.language,
      knowledge: params.knowledge,
      seriesContext: params.seriesContext,
      dialogueMode: params.dialogueMode,
      sourceContent: params.sourceContent,
    });
    return {
      ...fb,
      aiProviderUsed: 'local-template',
      aiModelUsed: 'smart-fallback',
    };
  }
}

export async function generateVisualPromptsWithBestAi(params: {
  config: StudioConfig;
  topic: string;
  aspectRatio: AspectRatio;
  visualStyle: VisualStyle;
  scenes: SceneSegment[];
}): Promise<Array<{ id: string; visualPrompt: string; visualSearchQuery?: string }>> {
  const scenePayload = params.scenes.map((s, idx) => ({
    index: idx + 1,
    id: s.id,
    title: s.title,
    narration: s.narration,
    visualHint: s.visualHint,
    existingSearchQuery: s.visualSearchQuery || '',
  }));

  const framingNote =
    params.aspectRatio === '9:16'
      ? 'vertical portrait composition (9:16), central focal subject for TikTok/Reels/Shorts'
      : 'wide cinematic 16:9 composition, crisp rule-of-thirds documentary framing';

  const prompt = `You are an elite visual director. Create concrete English visual generation prompts AND exact English stock/wiki search queries so EVERY scene's visual matches the exact spoken narration and topic 100%.
Topic: "${params.topic}"
Visual Style: "${params.visualStyle}"
Framing: ${framingNote}

STRICT PRECISION RULES:
- Each scene's "visualSearchQuery" must be 2-4 concrete English subject nouns/places matching THAT SPECIFIC scene's narration (e.g. Mecca Kaaba, Mount Hira cave, Quran Arabic calligraphy, mosque prayer, etc.).
- NEVER output generic filler props like "book", "open book", "notebook", "library", "office desk", "laptop", or "paper" unless that scene narration is literally about books or office stationery.
- Each scene's "visualPrompt" must vividly depict the exact moment/place/subject spoken in that scene's narration.

Scenes:
${JSON.stringify(scenePayload, null, 2)}

Return ONLY valid JSON:
{
  "prompts": [
    {
      "id": "exact-scene-id",
      "visualSearchQuery": "2-4 concrete English nouns matching that exact scene narration",
      "visualPrompt": "25-40 word vivid English prompt depicting exact objects/places in the scene narration, ${params.visualStyle}, zero embedded text"
    }
  ]
}`;

  try {
    const out = await callBestAi(params.config, {
      prompt,
      jsonMode: true,
    });
    const parsed = JSON.parse(extractJsonPayload(out.text)) as {
      prompts?: Array<{ id?: string; visualPrompt?: string; visualSearchQuery?: string }>;
    };
    if (Array.isArray(parsed.prompts) && parsed.prompts.length > 0) {
      return parsed.prompts.map((p, idx) => ({
        id: String(p.id || params.scenes[idx]?.id || ''),
        visualPrompt: String(p.visualPrompt || '').trim(),
        visualSearchQuery: String(p.visualSearchQuery || '').trim() || undefined,
      }));
    }
  } catch {
    // Fall back safely below
  }

  return buildLocalVisualPromptsFallback({
    topic: params.topic,
    aspectRatio: params.aspectRatio,
    visualStyle: params.visualStyle,
    scenes: params.scenes,
  }).map((p, idx) => ({
    ...p,
    visualSearchQuery: params.scenes[idx]?.visualSearchQuery,
  }));
}

export async function generateSeoAndSocialKitsWithBestAi(params: {
  config: StudioConfig;
  topic: string;
  selectedTitle: string;
  aspectRatio: AspectRatio;
  language: string;
  hookHeadline?: string;
  scenes: SceneSegment[];
  references?: KnowledgeReference[];
}): Promise<SeoPackage> {
  const timestampsText = buildAutoTimestamps(params.scenes);
  const combinedNarration = params.scenes
    .map((s, i) => `Scene ${i + 1} (${s.title}): ${s.narration}`)
    .join('\n');
  const isShorts = params.aspectRatio === '9:16';

  const prompt = `Anda adalah ahli algoritma viral 2026 untuk YouTube, TikTok, Instagram Reels, dan Facebook Reels.
Buat paket metadata + caption siap upload & dioptimasi FYP / Trending:
- Topik: "${params.topic}"
- Judul: "${params.selectedTitle || params.topic}"
- Format: ${params.aspectRatio} (${isShorts ? 'Vertical Shorts / TikTok / IG & FB Reels' : 'YouTube Reguler'})
- Bahasa: ${params.language}
- Naskah:
${combinedNarration}

Timestamps:
${timestampsText}

Kembalikan HANYA JSON valid:
{
  "title": "Judul high-CTR max 90 karakter",
  "description": "Deskripsi YouTube + CTA + chapters timestamps",
  "tags": ["tag1", "tag2", "tag3", "tag4", "tag5", "tag6"],
  "hashtags": ["#FYP", "#Viral", "#Trending2026"${isShorts ? ', "#Shorts"' : ''}],
  "thumbnailPrompt": "English high-CTR thumbnail prompt",
  "socialKits": {
    "tiktokCaption": "Caption TikTok pemicu FYP + hook + 5 hashtag relevan",
    "instagramCaption": "Caption Instagram Reels rapi + ajakan Save & Share + 6 hashtag",
    "facebookCaption": "Caption Facebook Reels mengundang diskusi & share + 4 hashtag",
    "pinnedComment": "Komentar sematan pancing interaksi & diskusi penonton",
    "viralHookOptions": ["Alternatif Hook 1", "Alternatif Hook 2", "Alternatif Hook 3"]
  }
}`;

  try {
    const out = await callBestAi(params.config, { prompt, jsonMode: true });
    const parsed = JSON.parse(extractJsonPayload(out.text)) as Partial<SeoPackage>;
    const fbKits = buildSocialKitsFallback({
      topic: params.topic,
      title: String(parsed.title || params.selectedTitle || params.topic),
      hookHeadline: params.hookHeadline,
      narrationSample: params.scenes[0]?.narration,
      hashtags: parsed.hashtags,
      aspectRatio: params.aspectRatio,
      language: params.language,
    });

    return {
      title: String(parsed.title || params.selectedTitle || params.topic).trim().slice(0, 100),
      description: String(
        parsed.description || `${params.topic}\n\nChapters:\n${timestampsText}`
      ).trim(),
      timestampsText,
      tags: Array.isArray(parsed.tags)
        ? parsed.tags.map((t) => String(t).trim()).filter(Boolean)
        : [params.topic, 'fyp', 'viral', 'trending'],
      hashtags: Array.isArray(parsed.hashtags)
        ? parsed.hashtags.map((h) => String(h).trim()).filter(Boolean)
        : ['#FYP', '#Trending', ...(isShorts ? ['#Shorts'] : [])],
      thumbnailPrompt: String(parsed.thumbnailPrompt || '').trim(),
      socialKits: {
        tiktokCaption: String(parsed.socialKits?.tiktokCaption || fbKits.tiktokCaption).trim(),
        instagramCaption: String(parsed.socialKits?.instagramCaption || fbKits.instagramCaption).trim(),
        facebookCaption: String(parsed.socialKits?.facebookCaption || fbKits.facebookCaption).trim(),
        pinnedComment: String(parsed.socialKits?.pinnedComment || fbKits.pinnedComment).trim(),
        viralHookOptions:
          Array.isArray(parsed.socialKits?.viralHookOptions) &&
          parsed.socialKits!.viralHookOptions.length > 0
            ? parsed.socialKits!.viralHookOptions.map((h) => String(h).trim()).filter(Boolean)
            : fbKits.viralHookOptions,
      },
    };
  } catch {
    const baseSeo = buildLocalSeoFallback({
      topic: params.topic,
      selectedTitle: params.selectedTitle,
      aspectRatio: params.aspectRatio,
      language: params.language,
      scenes: params.scenes,
      references: params.references,
    });
    return {
      ...baseSeo,
      socialKits: buildSocialKitsFallback({
        topic: params.topic,
        title: baseSeo.title,
        hookHeadline: params.hookHeadline,
        narrationSample: params.scenes[0]?.narration,
        hashtags: baseSeo.hashtags,
        aspectRatio: params.aspectRatio,
        language: params.language,
      }),
    };
  }
}
