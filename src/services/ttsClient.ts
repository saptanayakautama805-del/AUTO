import { tryGeminiFreeTts } from './geminiClient';
import { SceneSegment, ScriptProject, StudioConfig } from '../types/studio';

export interface TtsVoiceOption {
  id: string;
  label: string;
  lang: string;
}

export const EDGE_TTS_VOICES: TtsVoiceOption[] = [
  { id: 'id-ID-GadisNeural', label: 'Gadis — Indonesia (Wanita Natural)', lang: 'id-ID' },
  { id: 'id-ID-ArdiNeural', label: 'Ardi — Indonesia (Pria Berwibawa)', lang: 'id-ID' },
  { id: 'en-US-AndrewNeural', label: 'Andrew — English US (Pria Ekspresif)', lang: 'en-US' },
  { id: 'en-US-AvaNeural', label: 'Ava — English US (Wanita Natural)', lang: 'en-US' },
  { id: 'en-US-BrianNeural', label: 'Brian — English US (Storytelling)', lang: 'en-US' },
  { id: 'en-US-EmmaNeural', label: 'Emma — English US (Percakapan Jelas)', lang: 'en-US' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia — English UK (Jernih)', lang: 'en-GB' },
];

export const ELEVENLABS_VOICES: TtsVoiceOption[] = [
  { id: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel — Hangat & Storytelling (Multilingual)', lang: 'multi' },
  { id: 'pNInz6obpgDQGcFmaJgB', label: 'Adam — Narator Dalam & Viral (Multilingual)', lang: 'multi' },
  { id: 'EXAVITQu4vr4xnSDxMaL', label: 'Bella — Ekspresif & Energik (Multilingual)', lang: 'multi' },
  { id: 'ErXwobaYiN019PkySvjV', label: 'Antoni — Jelas & Seimbang (Multilingual)', lang: 'multi' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', label: 'Liam — Dinamis Shorts/FYP (Multilingual)', lang: 'multi' },
];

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

async function synthesizeElevenLabsDirect(params: {
  text: string;
  voiceId: string;
  apiKey: string;
}): Promise<{ blob: Blob; source: 'elevenlabs'; ext: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 22000);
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
          model_id: 'eleven_multilingual_v2',
          voice_settings: {
            stability: 0.45,
            similarity_boost: 0.78,
            style: 0.35,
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
}): Promise<{ blob: Blob; source: 'elevenlabs'; ext: string }> {
  const cleanText = params.text.trim();
  if (!cleanText) throw new Error('Teks narasi kosong.');

  const chosenVoiceId = params.voiceId || ELEVENLABS_VOICES[0].id;
  const cleanKey = params.apiKey?.trim() || '';

  // Direct client-side call on static hosts (GitHub Pages) when API key is provided
  if (cachedBackendTtsAvailable === false) {
    if (!cleanKey) {
      throw new Error(
        'Masukkan ElevenLabs API Key terlebih dahulu untuk menghasilkan suara studio pada situs statis GitHub Pages.'
      );
    }
    return await synthesizeElevenLabsDirect({
      text: cleanText,
      voiceId: chosenVoiceId,
      apiKey: cleanKey,
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 22000);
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
        });
      }
      throw new Error(
        'Masukkan ElevenLabs API Key di bawah untuk memproses suara langsung dari browser pada GitHub Pages.'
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

export async function synthesizeFreeSpeechBlob(params: {
  text: string;
  language: ScriptProject['language'];
  geminiApiKey?: string;
  ttsProvider?: StudioConfig['ttsProvider'];
  externalTtsApiKey?: string;
  edgeVoice?: string;
  elevenLabsVoiceId?: string;
  rate?: number;
  pitch?: number;
}): Promise<{ blob: Blob; source: SceneSegment['audioSource']; ext: string } | null> {
  const cleanText = params.text.trim();
  if (!cleanText) return null;

  // 1. Honor explicit ElevenLabs selection if chosen
  if (params.ttsProvider === 'elevenlabs') {
    try {
      return await synthesizeWithElevenLabs({
        text: cleanText,
        voiceId: params.elevenLabsVoiceId,
        apiKey: params.externalTtsApiKey,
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
      });
      if (gemBlob && gemBlob.size > 400) {
        return { blob: gemBlob, source: 'gemini-tts', ext: 'wav' };
      }
    } catch {
      // Fall through to Edge Neural TTS
    }
  }

  // 3. Natural Neural Edge TTS (when Express server is available)
  if (cachedBackendTtsAvailable !== false && params.ttsProvider !== 'webspeech') {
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
  if (cachedBackendTtsAvailable !== false && params.ttsProvider !== 'webspeech') {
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

  // 5. On static hosts (e.g. GitHub Pages without Node backend), auto-use Gemini Free TTS if Gemini key is set
  if (params.geminiApiKey?.trim() && params.ttsProvider !== 'webspeech') {
    try {
      const gemBlob = await tryGeminiFreeTts({
        apiKey: params.geminiApiKey,
        text: cleanText,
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
  ttsProvider?: StudioConfig['ttsProvider'];
  externalTtsApiKey?: string;
  edgeVoice?: string;
  elevenLabsVoiceId?: string;
  rate?: number;
  pitch?: number;
  forceRegenerate?: boolean;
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
    ttsProvider: params.ttsProvider,
    externalTtsApiKey: params.externalTtsApiKey,
    edgeVoice: params.edgeVoice,
    elevenLabsVoiceId: params.elevenLabsVoiceId,
    rate: params.rate,
    pitch: params.pitch,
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
