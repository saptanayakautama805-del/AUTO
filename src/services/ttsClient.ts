import { tryGeminiFreeTts } from './geminiClient';
import {
  ElevenLabsModelId,
  SceneSegment,
  ScriptProject,
  StudioConfig,
  VoiceCloneProfile,
} from '../types/studio';

export type VoiceLanguageGroup = 'all' | 'id' | 'en' | 'ar' | 'asia' | 'eu';

export interface TtsVoiceOption {
  id: string;
  label: string;
  lang: string;
  langGroup?: Exclude<VoiceLanguageGroup, 'all'>;
  category?: string;
}

export const MULTILINGUAL_PREVIEW_SAMPLES: Array<{
  code: string;
  label: string;
  langGroup: Exclude<VoiceLanguageGroup, 'all'>;
  text: string;
}> = [
  {
    code: 'id',
    label: 'Indonesia',
    langGroup: 'id',
    text: 'Selamat datang di studio produksi video AI. Suara narasi ini diproses secara real-time agar jernih dan siap tayang.',
  },
  {
    code: 'en',
    label: 'English',
    langGroup: 'en',
    text: 'Welcome to the AI video studio. This real-time voice preview lets you audition clarity, pacing, and studio warmth.',
  },
  {
    code: 'ar',
    label: 'Arab',
    langGroup: 'ar',
    text: 'مرحباً بكم في استوديو الفيديو الذكي. هذه معاينة مباشرة للصوت بجودة واضحة واحترافية.',
  },
  {
    code: 'ms',
    label: 'Melayu',
    langGroup: 'asia',
    text: 'Selamat datang ke studio video pintar. Pratonton suara masa nyata ini memastikan sebutan yang jelas dan semula jadi.',
  },
  {
    code: 'ja',
    label: 'Jepang',
    langGroup: 'asia',
    text: 'AIビデオスタジオへようこそ。このリアルタイム音声プレビューで、自然な発音と声質を確認できます。',
  },
  {
    code: 'ko',
    label: 'Korea',
    langGroup: 'asia',
    text: 'AI 비디오 스튜디오에 오신 것을 환영합니다. 실시간 음성 미리듣기로 자연스러운 톤을 바로 확인해 보세요.',
  },
  {
    code: 'zh',
    label: 'Mandarin',
    langGroup: 'asia',
    text: '欢迎来到智能视频工作室。通过实时语音试听，您可以立即确认清晰自然的旁白效果。',
  },
  {
    code: 'es',
    label: 'Spanyol',
    langGroup: 'eu',
    text: 'Bienvenido al estudio de video con IA. Esta vista previa en tiempo real te permite escuchar la claridad de la voz.',
  },
  {
    code: 'fr',
    label: 'Prancis',
    langGroup: 'eu',
    text: 'Bienvenue dans le studio vidéo IA. Cet aperçu en temps réel vous permet de tester une narration naturelle et claire.',
  },
  {
    code: 'de',
    label: 'Jerman',
    langGroup: 'eu',
    text: 'Willkommen im KI-Videostudio. Mit dieser Echtzeit-Vorschau hören Sie sofort die Klangqualität der Erzählstimme.',
  },
];

export const ELEVENLABS_MODELS: Array<{ id: ElevenLabsModelId; label: string }> = [
  { id: 'eleven_multilingual_v2', label: 'Multilingual v2 — Ultra-Natural Indonesia & Global' },
  { id: 'eleven_flash_v2_5', label: 'Flash v2.5 — Super Cepat (75ms Latency)' },
  { id: 'eleven_turbo_v2_5', label: 'Turbo v2.5 — Seimbang & Ekspresif' },
];

export const EDGE_TTS_VOICES: TtsVoiceOption[] = [
  // Bahasa Indonesia
  { id: 'id-ID-GadisNeural', label: 'Gadis — Indonesia (Wanita Natural)', lang: 'id-ID', langGroup: 'id' },
  { id: 'id-ID-ArdiNeural', label: 'Ardi — Indonesia (Pria Berwibawa)', lang: 'id-ID', langGroup: 'id' },

  // English (US / UK / AU)
  { id: 'en-US-AndrewMultilingualNeural', label: 'Andrew Multilingual — English US (Pria Ekspresif)', lang: 'en-US', langGroup: 'en' },
  { id: 'en-US-AvaMultilingualNeural', label: 'Ava Multilingual — English US (Wanita Natural)', lang: 'en-US', langGroup: 'en' },
  { id: 'en-US-BrianMultilingualNeural', label: 'Brian Multilingual — English US (Storytelling)', lang: 'en-US', langGroup: 'en' },
  { id: 'en-US-EmmaMultilingualNeural', label: 'Emma Multilingual — English US (Percakapan Jelas)', lang: 'en-US', langGroup: 'en' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia — English UK (Wanita Jernih)', lang: 'en-GB', langGroup: 'en' },
  { id: 'en-GB-RyanNeural', label: 'Ryan — English UK (Pria Dokumenter)', lang: 'en-GB', langGroup: 'en' },
  { id: 'en-AU-NatashaNeural', label: 'Natasha — English AU (Wanita Hangat)', lang: 'en-AU', langGroup: 'en' },

  // Arab (Saudi & Mesir)
  { id: 'ar-SA-ZariyahNeural', label: 'Zariyah — Arab Saudi (Wanita Fasih)', lang: 'ar-SA', langGroup: 'ar' },
  { id: 'ar-SA-HamedNeural', label: 'Hamed — Arab Saudi (Pria Tegas)', lang: 'ar-SA', langGroup: 'ar' },
  { id: 'ar-EG-SalmaNeural', label: 'Salma — Arab Mesir (Wanita Ekspresif)', lang: 'ar-EG', langGroup: 'ar' },

  // Asia (Melayu, Jepang, Korea, Mandarin, Thailand, Hindi)
  { id: 'ms-MY-YasminNeural', label: 'Yasmin — Bahasa Melayu (Wanita Natural)', lang: 'ms-MY', langGroup: 'asia' },
  { id: 'ms-MY-OsmanNeural', label: 'Osman — Bahasa Melayu (Pria Narator)', lang: 'ms-MY', langGroup: 'asia' },
  { id: 'ja-JP-NanamiNeural', label: 'Nanami — Jepang (Wanita Anime/Vlog)', lang: 'ja-JP', langGroup: 'asia' },
  { id: 'ja-JP-KeitaNeural', label: 'Keita — Jepang (Pria Jernih)', lang: 'ja-JP', langGroup: 'asia' },
  { id: 'ko-KR-SunHiNeural', label: 'SunHi — Korea (Wanita Natural)', lang: 'ko-KR', langGroup: 'asia' },
  { id: 'ko-KR-InJoonNeural', label: 'InJoon — Korea (Pria Storytelling)', lang: 'ko-KR', langGroup: 'asia' },
  { id: 'zh-CN-XiaoxiaoNeural', label: 'Xiaoxiao — Mandarin (Wanita Populer)', lang: 'zh-CN', langGroup: 'asia' },
  { id: 'zh-CN-YunxiNeural', label: 'Yunxi — Mandarin (Pria Muda)', lang: 'zh-CN', langGroup: 'asia' },
  { id: 'th-TH-PremwadeeNeural', label: 'Premwadee — Thailand (Wanita Jernih)', lang: 'th-TH', langGroup: 'asia' },
  { id: 'hi-IN-SwaraNeural', label: 'Swara — Hindi India (Wanita Natural)', lang: 'hi-IN', langGroup: 'asia' },

  // Eropa & Global (Spanyol, Prancis, Jerman, Portugis, Turki)
  { id: 'es-ES-ElviraNeural', label: 'Elvira — Spanyol (Wanita Jelas)', lang: 'es-ES', langGroup: 'eu' },
  { id: 'es-MX-JorgeNeural', label: 'Jorge — Spanyol Meksiko (Pria Dinamis)', lang: 'es-MX', langGroup: 'eu' },
  { id: 'fr-FR-DeniseNeural', label: 'Denise — Prancis (Wanita Elegan)', lang: 'fr-FR', langGroup: 'eu' },
  { id: 'fr-FR-HenriNeural', label: 'Henri — Prancis (Pria Narator)', lang: 'fr-FR', langGroup: 'eu' },
  { id: 'de-DE-KatjaNeural', label: 'Katja — Jerman (Wanita Tegas)', lang: 'de-DE', langGroup: 'eu' },
  { id: 'de-DE-ConradNeural', label: 'Conrad — Jerman (Pria Berwibawa)', lang: 'de-DE', langGroup: 'eu' },
  { id: 'pt-BR-FranciscaNeural', label: 'Francisca — Portugis Brasil (Wanita Ramah)', lang: 'pt-BR', langGroup: 'eu' },
  { id: 'tr-TR-EmelNeural', label: 'Emel — Turki (Wanita Jernih)', lang: 'tr-TR', langGroup: 'eu' },
];

export const ELEVENLABS_VOICES: TtsVoiceOption[] = [
  { id: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel — Hangat & Storytelling (Multilingual)', lang: 'multi' },
  { id: 'pNInz6obpgDQGcFmaJgB', label: 'Adam — Narator Dalam & Viral (Multilingual)', lang: 'multi' },
  { id: 'EXAVITQu4vr4xnSDxMaL', label: 'Bella — Ekspresif & Energik (Multilingual)', lang: 'multi' },
  { id: 'ErXwobaYiN019PkySvjV', label: 'Antoni — Jelas & Seimbang (Multilingual)', lang: 'multi' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', label: 'Liam — Dinamis Shorts/FYP (Multilingual)', lang: 'multi' },
  { id: 'VR6AewLTigWG4xSOukaG', label: 'Arnold — Tegas & Dokumenter (Multilingual)', lang: 'multi' },
  { id: 'MF3mGyEYCl7XYWbV9V6O', label: 'Elli — Cerah & Edukatif (Multilingual)', lang: 'multi' },
  { id: 'TxGEqnHWrfWFTfGW9XjX', label: 'Josh — Deep Podcast Narator (Multilingual)', lang: 'multi' },
];

export interface ElevenLabsAccountInfo {
  voices: TtsVoiceOption[];
  characterCount?: number;
  characterLimit?: number;
  tier?: string;
}

export function defaultEdgeVoiceForLanguage(language: ScriptProject['language']): string {
  return language === 'English' ? 'en-US-AndrewNeural' : 'id-ID-GadisNeural';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Gagal membaca file audio ke memori.'));
    reader.readAsDataURL(blob);
  });
}

function measureAudioDuration(dataUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.onloadedmetadata = () => {
      const dur = Number.isFinite(audio.duration) ? Math.max(1.2, Math.round(audio.duration * 10) / 10) : 5;
      resolve(dur);
    };
    audio.onerror = () => resolve(5);
    audio.src = dataUrl;
  });
}

let cachedBackendTtsAvailable: boolean | null =
  typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io') ? false : null;

export async function fetchElevenLabsAccountInfo(apiKey: string): Promise<ElevenLabsAccountInfo> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Masukkan ElevenLabs API Key terlebih dahulu.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const headers = { 'xi-api-key': cleanKey };
    const [voicesRes, subRes] = await Promise.all([
      fetch('https://api.elevenlabs.io/v1/voices', { headers, signal: controller.signal }),
      fetch('https://api.elevenlabs.io/v1/user/subscription', { headers, signal: controller.signal }).catch(
        () => null
      ),
    ]);

    if (!voicesRes.ok) {
      if (voicesRes.status === 401) {
        throw new Error('API Key ElevenLabs tidak valid atau akses ditolak (HTTP 401).');
      }
      throw new Error(`Gagal memeriksa akun ElevenLabs (HTTP ${voicesRes.status}).`);
    }

    const voicesJson = (await voicesRes.json()) as {
      voices?: Array<{ voice_id?: string; name?: string; category?: string }>;
    };

    const accountVoices: TtsVoiceOption[] = Array.isArray(voicesJson.voices)
      ? voicesJson.voices
          .filter((v) => v?.voice_id && v?.name)
          .map((v) => ({
            id: String(v.voice_id),
            label: `${String(v.name)}${v.category && v.category !== 'premade' ? ` (${v.category})` : ''}`,
            lang: 'multi',
            category: v.category,
          }))
      : [];

    // Merge user account voices first (preserving any custom cloned voices) + curated presets without duplicates
    const seen = new Set<string>();
    const merged: TtsVoiceOption[] = [];
    for (const v of [...accountVoices, ...ELEVENLABS_VOICES]) {
      if (!seen.has(v.id)) {
        seen.add(v.id);
        merged.push(v);
      }
    }

    let characterCount: number | undefined;
    let characterLimit: number | undefined;
    let tier: string | undefined;
    if (subRes && subRes.ok) {
      const subJson = (await subRes.json()) as {
        character_count?: number;
        character_limit?: number;
        tier?: string;
      };
      if (typeof subJson.character_count === 'number') characterCount = subJson.character_count;
      if (typeof subJson.character_limit === 'number') characterLimit = subJson.character_limit;
      if (typeof subJson.tier === 'string') tier = subJson.tier;
    }

    return { voices: merged, characterCount, characterLimit, tier };
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeElevenLabsDirect(params: {
  text: string;
  voiceId: string;
  apiKey: string;
  modelId?: ElevenLabsModelId;
  stability?: number;
  similarityBoost?: number;
  style?: number;
}): Promise<{ blob: Blob; source: 'elevenlabs'; ext: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 24000);
  try {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(params.voiceId)}`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': params.apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text: params.text,
          model_id: params.modelId || 'eleven_multilingual_v2',
          voice_settings: {
            stability: params.stability ?? 0.45,
            similarity_boost: params.similarityBoost ?? 0.78,
            style: params.style ?? 0.32,
            use_speaker_boost: true,
          },
        }),
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      let msg = `ElevenLabs HTTP ${res.status}`;
      try {
        const err = (await res.json()) as { detail?: { message?: string } | string };
        if (typeof err?.detail === 'string') msg = err.detail;
        else if (err?.detail?.message) msg = err.detail.message;
      } catch {
        // Ignore
      }
      throw new Error(msg);
    }

    const blob = await res.blob();
    if (blob.size < 300) {
      throw new Error('File audio ElevenLabs kosong.');
    }
    return { blob, source: 'elevenlabs', ext: 'mp3' };
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeWithEdgeTts(params: {
  text: string;
  language: ScriptProject['language'];
  voice?: string;
  rate?: number;
  pitch?: number;
}): Promise<{ blob: Blob; source: 'edge-tts'; ext: string }> {
  const cleanText = params.text.trim();
  if (!cleanText) throw new Error('Teks narasi kosong.');

  if (cachedBackendTtsAvailable === false) {
    throw new Error(
      'Edge TTS Neural memerlukan server Node.js. Pada GitHub Pages statis, gunakan ElevenLabs (API Key), Gemini TTS (Settings), Rekam Mic, atau Web Speech.'
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16000);
  try {
    const res = await fetch('/api/tts/edge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: cleanText,
        language: params.language,
        voice: params.voice || defaultEdgeVoiceForLanguage(params.language),
        rate: params.rate ?? 1.04,
        pitch: params.pitch ?? 1.0,
      }),
      signal: controller.signal,
    });

    if (res.status === 404 || res.status === 405) {
      cachedBackendTtsAvailable = false;
      throw new Error(
        'Edge TTS Neural memerlukan server Node.js. Pada GitHub Pages statis, gunakan ElevenLabs (API Key), Gemini TTS (Settings), Rekam Mic, atau Web Speech.'
      );
    }

    if (!res.ok) {
      let msg = `Edge TTS HTTP ${res.status}`;
      try {
        const json = (await res.json()) as { error?: string };
        if (json?.error) msg = json.error;
      } catch {
        // Ignore parse failure
      }
      throw new Error(msg);
    }

    const blob = await res.blob();
    if (blob.size < 300) {
      throw new Error('File audio Edge TTS kosong.');
    }
    cachedBackendTtsAvailable = true;
    return { blob, source: 'edge-tts', ext: 'mp3' };
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeWithElevenLabs(params: {
  text: string;
  voiceId?: string;
  apiKey?: string;
  modelId?: ElevenLabsModelId;
  stability?: number;
  similarityBoost?: number;
  style?: number;
}): Promise<{ blob: Blob; source: 'elevenlabs'; ext: string }> {
  const cleanText = params.text.trim();
  if (!cleanText) throw new Error('Teks narasi kosong.');

  const chosenVoiceId = params.voiceId?.trim() || ELEVENLABS_VOICES[0].id;
  const cleanKey = params.apiKey?.trim() || '';

  // Direct client-side call on static hosts (GitHub Pages) when API key is provided
  if (cachedBackendTtsAvailable === false) {
    if (!cleanKey) {
      throw new Error(
        'Masukkan ElevenLabs API Key di Settings atau panel ElevenLabs terlebih dahulu untuk menghasilkan suara studio.'
      );
    }
    return await synthesizeElevenLabsDirect({
      text: cleanText,
      voiceId: chosenVoiceId,
      apiKey: cleanKey,
      modelId: params.modelId,
      stability: params.stability,
      similarityBoost: params.similarityBoost,
      style: params.style,
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 24000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cleanKey) {
      headers['x-elevenlabs-api-key'] = cleanKey;
    }

    const res = await fetch('/api/tts/elevenlabs', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        text: cleanText,
        voiceId: chosenVoiceId,
        modelId: params.modelId || 'eleven_multilingual_v2',
        stability: params.stability ?? 0.45,
        similarityBoost: params.similarityBoost ?? 0.78,
        style: params.style ?? 0.32,
      }),
      signal: controller.signal,
    });

    if (res.status === 404 || res.status === 405) {
      cachedBackendTtsAvailable = false;
      if (cleanKey) {
        return await synthesizeElevenLabsDirect({
          text: cleanText,
          voiceId: chosenVoiceId,
          apiKey: cleanKey,
          modelId: params.modelId,
          stability: params.stability,
          similarityBoost: params.similarityBoost,
          style: params.style,
        });
      }
      throw new Error(
        'Masukkan ElevenLabs API Key untuk memproses suara ultra-natural langsung dari browser.'
      );
    }

    if (!res.ok) {
      let msg = `ElevenLabs HTTP ${res.status}`;
      try {
        const json = (await res.json()) as { error?: string };
        if (json?.error) msg = json.error;
      } catch {
        // Ignore parse failure
      }
      throw new Error(msg);
    }

    const blob = await res.blob();
    if (blob.size < 300) {
      throw new Error('File audio ElevenLabs kosong.');
    }
    cachedBackendTtsAvailable = true;
    return { blob, source: 'elevenlabs', ext: 'mp3' };
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeWithOpenAiTts(params: {
  text: string;
  voice?: string;
  rate?: number;
  apiKey?: string;
}): Promise<{ blob: Blob; source: 'openai-tts'; ext: string }> {
  const cleanText = params.text.trim();
  if (!cleanText) throw new Error('Teks narasi kosong.');
  const cleanKey = (params.apiKey || '').trim();
  const chosenVoice = (params.voice || 'coral').trim().toLowerCase();
  const speed = Math.max(0.5, Math.min(2.0, params.rate ?? 1.0));

  if (cachedBackendTtsAvailable === false) {
    if (!cleanKey) {
      throw new Error('Masukkan OpenAI API Key untuk ChatGPT Voice di mode statis.');
    }
    const resp = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini-tts',
        voice: chosenVoice,
        input: cleanText.slice(0, 2400),
        speed,
        response_format: 'mp3',
      }),
    });
    if (!resp.ok) throw new Error(`OpenAI TTS HTTP ${resp.status}`);
    const blob = await resp.blob();
    if (blob.size < 300) throw new Error('Audio OpenAI TTS kosong.');
    return { blob, source: 'openai-tts', ext: 'mp3' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 24000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cleanKey) headers['x-openai-api-key'] = cleanKey;
    const res = await fetch('/api/tts/openai', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({ text: cleanText, voice: chosenVoice, rate: speed }),
    });
    if (res.status === 404 || res.status === 405) {
      cachedBackendTtsAvailable = false;
      throw new Error('Endpoint OpenAI TTS tidak tersedia di host statis.');
    }
    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(json.error || `OpenAI TTS HTTP ${res.status}`);
    }
    const blob = await res.blob();
    if (blob.size < 300) throw new Error('Audio OpenAI TTS kosong.');
    return { blob, source: 'openai-tts', ext: 'mp3' };
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeFreeSpeechBlob(params: {
  text: string;
  language: ScriptProject['language'];
  geminiApiKey?: string;
  geminiVoice?: string;
  ttsProvider?: StudioConfig['ttsProvider'];
  openaiApiKey?: string;
  openaiVoice?: string;
  voiceCloneProfile?: VoiceCloneProfile | null;
  elevenLabsApiKey?: string;
  elevenLabsModel?: ElevenLabsModelId;
  externalTtsApiKey?: string;
  edgeVoice?: string;
  elevenLabsVoiceId?: string;
  elevenLabsStability?: number;
  elevenLabsSimilarity?: number;
  elevenLabsStyle?: number;
  rate?: number;
  pitch?: number;
  requireBakeableAudio?: boolean;
}): Promise<{ blob: Blob; source: SceneSegment['audioSource']; ext: string } | null> {
  const cleanText = params.text.trim();
  if (!cleanText) return null;

  const allowBakeableFallback = params.ttsProvider !== 'webspeech' || params.requireBakeableAudio === true;
  const resolvedElevenKey = (params.elevenLabsApiKey || params.externalTtsApiKey || '').trim();

  // 0. AI Voice Cloning (ElevenLabs Instant Clone OR 100% Free Neural Acoustic Voiceprint)
  if (params.ttsProvider === 'voice-clone' && params.voiceCloneProfile) {
    const clone = params.voiceCloneProfile;
    if (clone.mode === 'elevenlabs' && clone.elevenLabsVoiceId && resolvedElevenKey) {
      try {
        const res = await synthesizeWithElevenLabs({
          text: cleanText,
          voiceId: clone.elevenLabsVoiceId,
          apiKey: resolvedElevenKey,
          modelId: params.elevenLabsModel,
          stability: params.elevenLabsStability,
          similarityBoost: 0.85,
          style: params.elevenLabsStyle,
        });
        return { ...res, source: 'voice-clone' };
      } catch {
        // Fall through to free local neural voiceprint synthesis
      }
    }

    if (cachedBackendTtsAvailable !== false && allowBakeableFallback) {
      try {
        const edgeRes = await synthesizeWithEdgeTts({
          text: cleanText,
          language: params.language,
          voice: clone.baseEdgeVoice,
          rate: clone.rateFactor || params.rate,
          pitch: clone.pitchFactor || params.pitch,
        });
        return { ...edgeRes, source: 'voice-clone' };
      } catch {
        // Fall through
      }
    }

    if (params.geminiApiKey?.trim() && allowBakeableFallback) {
      try {
        const gemBlob = await tryGeminiFreeTts({
          apiKey: params.geminiApiKey,
          text: cleanText,
          voiceName: clone.baseGeminiVoice,
        });
        if (gemBlob && gemBlob.size > 400) {
          return { blob: gemBlob, source: 'voice-clone', ext: 'wav' };
        }
      } catch {
        // Fall through
      }
    }
  }

  // 0b. OpenAI ChatGPT Smart Voice TTS (falls back to free Edge Neural if OpenAI key is missing)
  if (params.ttsProvider === 'openai-tts') {
    try {
      return await synthesizeWithOpenAiTts({
        text: cleanText,
        voice: params.openaiVoice,
        rate: params.rate,
        apiKey: params.openaiApiKey,
      });
    } catch {
      // Fall through seamlessly to free Edge Neural TTS so generation never breaks
    }
  }

  // 1. Honor explicit ElevenLabs selection (or fallback when provider is elevenlabs)
  if (params.ttsProvider === 'elevenlabs') {
    try {
      return await synthesizeWithElevenLabs({
        text: cleanText,
        voiceId: params.elevenLabsVoiceId,
        apiKey: resolvedElevenKey,
        modelId: params.elevenLabsModel,
        stability: params.elevenLabsStability,
        similarityBoost: params.elevenLabsSimilarity,
        style: params.elevenLabsStyle,
      });
    } catch {
      // Fall through so Autopilot still finds a working voice engine
    }
  }

  // 1b. Honor explicit VoiceRSS / HuggingFace direct client-side TTS if key is provided
  if (params.ttsProvider === 'voicerss' && params.externalTtsApiKey?.trim()) {
    try {
      const lang = params.language === 'English' ? 'en-us' : 'id-id';
      const res = await fetch(
        `https://api.voicerss.org/?key=${encodeURIComponent(
          params.externalTtsApiKey.trim()
        )}&hl=${lang}&c=MP3&f=44khz_16bit_stereo&src=${encodeURIComponent(cleanText)}`
      );
      if (res.ok && (res.headers.get('content-type') || '').includes('audio')) {
        const blob = await res.blob();
        if (blob.size > 300) return { blob, source: 'external-tts', ext: 'mp3' };
      }
    } catch {
      // Fall through
    }
  }

  if (params.ttsProvider === 'huggingface' && params.externalTtsApiKey?.trim()) {
    try {
      const hfModel = params.language === 'English' ? 'facebook/mms-tts-eng' : 'facebook/mms-tts-ind';
      const res = await fetch(`https://router.huggingface.co/hf-inference/models/${hfModel}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.externalTtsApiKey.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ inputs: cleanText }),
      });
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 300) return { blob, source: 'external-tts', ext: 'flac' };
      }
    } catch {
      // Fall through
    }
  }

  // 2. Try Gemini TTS immediately if explicitly chosen
  if (params.ttsProvider === 'gemini-tts' && params.geminiApiKey?.trim()) {
    try {
      const gemBlob = await tryGeminiFreeTts({
        apiKey: params.geminiApiKey,
        text: cleanText,
        voiceName: params.geminiVoice,
      });
      if (gemBlob && gemBlob.size > 400) {
        return { blob: gemBlob, source: 'gemini-tts', ext: 'wav' };
      }
    } catch {
      // Fall through to Edge Neural TTS
    }
  }

  // 3. Natural Neural Edge TTS (when Express server is available)
  if (cachedBackendTtsAvailable !== false && allowBakeableFallback) {
    try {
      return await synthesizeWithEdgeTts({
        text: cleanText,
        language: params.language,
        voice: params.edgeVoice,
        rate: params.rate,
        pitch: params.pitch,
      });
    } catch {
      // Fall through
    }
  }

  // 4. Unified server-side TTS synthesis (/api/tts)
  if (cachedBackendTtsAvailable !== false && allowBakeableFallback) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: cleanText,
          language: params.language,
          voice: params.edgeVoice,
          rate: params.rate,
          pitch: params.pitch,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.status === 404 || res.status === 405) {
        cachedBackendTtsAvailable = false;
      } else if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('audio')) {
          const blob = await res.blob();
          if (blob.size > 200) {
            const prov = res.headers.get('x-tts-provider');
            cachedBackendTtsAvailable = true;
            return {
              blob,
              source: prov === 'edge-tts' ? 'edge-tts' : 'free-tts',
              ext: 'mp3',
            };
          }
        }
      }
    } catch {
      // Static hosting fallback
    }
  }

  // 5. On static hosts (e.g. GitHub Pages without Node backend), auto-use ElevenLabs (if key exists) or Gemini Free TTS
  if (allowBakeableFallback && resolvedElevenKey && resolvedElevenKey.startsWith('sk_')) {
    try {
      return await synthesizeWithElevenLabs({
        text: cleanText,
        voiceId: params.elevenLabsVoiceId,
        apiKey: resolvedElevenKey,
        modelId: params.elevenLabsModel,
        stability: params.elevenLabsStability,
        similarityBoost: params.elevenLabsSimilarity,
        style: params.elevenLabsStyle,
      });
    } catch {
      // Fall through to Gemini TTS
    }
  }

  if (params.geminiApiKey?.trim() && allowBakeableFallback) {
    try {
      const gemBlob = await tryGeminiFreeTts({
        apiKey: params.geminiApiKey,
        text: cleanText,
        voiceName: params.geminiVoice,
      });
      if (gemBlob && gemBlob.size > 400) {
        return { blob: gemBlob, source: 'gemini-tts', ext: 'wav' };
      }
    } catch {
      // Fall through to Web Speech speaker sync
    }
  }

  return null;
}

export async function generateVoiceoverForScene(params: {
  scene: SceneSegment;
  index: number;
  language: ScriptProject['language'];
  geminiApiKey?: string;
  geminiVoice?: string;
  ttsProvider?: StudioConfig['ttsProvider'];
  openaiApiKey?: string;
  openaiVoice?: string;
  voiceCloneProfile?: VoiceCloneProfile | null;
  elevenLabsApiKey?: string;
  elevenLabsModel?: ElevenLabsModelId;
  externalTtsApiKey?: string;
  edgeVoice?: string;
  elevenLabsVoiceId?: string;
  elevenLabsStability?: number;
  elevenLabsSimilarity?: number;
  elevenLabsStyle?: number;
  rate?: number;
  pitch?: number;
  forceRegenerate?: boolean;
  requireBakeableAudio?: boolean;
}): Promise<SceneSegment> {
  if (!params.scene.narration.trim()) {
    return params.scene;
  }
  if (params.scene.audioDataUrl && !params.forceRegenerate) {
    return params.scene;
  }

  const synth = await synthesizeFreeSpeechBlob({
    text: params.scene.narration,
    language: params.language,
    geminiApiKey: params.geminiApiKey,
    geminiVoice: params.geminiVoice,
    ttsProvider: params.ttsProvider,
    openaiApiKey: params.openaiApiKey,
    openaiVoice: params.openaiVoice,
    voiceCloneProfile: params.voiceCloneProfile,
    elevenLabsApiKey: params.elevenLabsApiKey,
    elevenLabsModel: params.elevenLabsModel,
    externalTtsApiKey: params.externalTtsApiKey,
    edgeVoice: params.edgeVoice,
    elevenLabsVoiceId: params.elevenLabsVoiceId,
    elevenLabsStability: params.elevenLabsStability,
    elevenLabsSimilarity: params.elevenLabsSimilarity,
    elevenLabsStyle: params.elevenLabsStyle,
    rate: params.rate,
    pitch: params.pitch,
    requireBakeableAudio: params.requireBakeableAudio ?? true,
  });

  if (!synth) {
    return params.scene;
  }

  const dataUrl = await blobToDataUrl(synth.blob);
  const measuredDur = await measureAudioDuration(dataUrl);
  const tightDur = Math.max(1.5, Math.round(measuredDur * 10) / 10);

  return {
    ...params.scene,
    audioDataUrl: dataUrl,
    audioFileName: `narasi-${params.index + 1}-${synth.source || 'tts'}.${synth.ext}`,
    audioDurationSec: tightDur,
    durationSec: Math.max(2, Math.ceil(tightDur)),
    audioSource: synth.source,
  };
}
