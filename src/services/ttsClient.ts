import { tryGeminiFreeTts } from './geminiClient';
import { SceneSegment, ScriptProject } from '../types/studio';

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

export async function synthesizeFreeSpeechBlob(params: {
  text: string;
  language: ScriptProject['language'];
  geminiApiKey?: string;
}): Promise<{ blob: Blob; source: 'gemini-tts' | 'free-tts'; ext: string } | null> {
  const cleanText = params.text.trim();
  if (!cleanText) return null;

  // 1. Try Gemini TTS if API key is provided
  if (params.geminiApiKey?.trim()) {
    try {
      const gemBlob = await tryGeminiFreeTts({
        apiKey: params.geminiApiKey,
        text: cleanText,
      });
      if (gemBlob && gemBlob.size > 400) {
        return { blob: gemBlob, source: 'gemini-tts', ext: 'wav' };
      }
    } catch {
      // Fall through to free server TTS
    }
  }

  // 2. Reliable 0-quota server-side TTS synthesis (/api/tts)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: cleanText,
        language: params.language,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('audio')) {
        const blob = await res.blob();
        if (blob.size > 200) {
          return { blob, source: 'free-tts', ext: 'mp3' };
        }
      }
    }
  } catch {
    // Static hosting fallback: return null so Web Speech sync handles speaker playback
  }

  return null;
}

export async function generateVoiceoverForScene(params: {
  scene: SceneSegment;
  index: number;
  language: ScriptProject['language'];
  geminiApiKey?: string;
}): Promise<SceneSegment> {
  if (!params.scene.narration.trim() || params.scene.audioDataUrl) {
    return params.scene;
  }

  const synth = await synthesizeFreeSpeechBlob({
    text: params.scene.narration,
    language: params.language,
    geminiApiKey: params.geminiApiKey,
  });

  if (!synth) {
    return params.scene;
  }

  const dataUrl = await blobToDataUrl(synth.blob);
  const measuredDur = await measureAudioDuration(dataUrl);
  // Trim estimated 0.15s edge slack for crisp zero-pause pacing
  const tightDur = Math.max(1.5, Math.round(measuredDur * 10) / 10);

  return {
    ...params.scene,
    audioDataUrl: dataUrl,
    audioFileName: `narasi-${params.index + 1}.${synth.ext}`,
    audioDurationSec: tightDur,
    durationSec: Math.max(2, Math.ceil(tightDur)),
    audioSource: synth.source,
  };
}
