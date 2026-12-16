import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import { tryGeminiFreeTts } from '../services/geminiClient';
import {
  defaultEdgeVoiceForLanguage,
  EDGE_TTS_VOICES,
  ELEVENLABS_MODELS,
  ELEVENLABS_VOICES,
  fetchElevenLabsAccountInfo,
  synthesizeWithEdgeTts,
  synthesizeWithElevenLabs,
  TtsVoiceOption,
} from '../services/ttsClient';
import { createVoiceMasteringChain } from '../services/videoRenderer';
import {
  ElevenLabsModelId,
  ReverbPreset,
  SceneSegment,
  ScriptProject,
  StudioConfig,
  VoiceEqPreset,
  VoiceSettings,
} from '../types/studio';

interface Stage2VoiceoverProps {
  project: ScriptProject;
  config: StudioConfig;
  voiceSettings: VoiceSettings;
  onUpdateVoiceSettings: (next: VoiceSettings) => void;
  onUpdateConfig?: (updater: (prev: StudioConfig) => StudioConfig) => void;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  onNextStage: () => void;
}

type VoiceEngineTab = 'gemini-tts' | 'elevenlabs' | 'edge-tts' | 'webspeech';

const AUDIO_SOURCE_LABELS: Record<NonNullable<SceneSegment['audioSource']>, string> = {
  'edge-tts': 'Edge TTS Neural',
  elevenlabs: 'ElevenLabs AI',
  'gemini-tts': 'Gemini TTS',
  'free-tts': 'AI TTS Gratis',
  'external-tts': 'TTS Eksternal',
  recorded: 'Rekaman Mic',
  uploaded: 'Upload Audio',
};

export const Stage2Voiceover: React.FC<Stage2VoiceoverProps> = ({
  project,
  config,
  voiceSettings,
  onUpdateVoiceSettings,
  onUpdateConfig,
  onUpdateProject,
  onNotify,
  onNextStage,
}) => {
  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

  const initialTab: VoiceEngineTab =
    config.ttsProvider === 'elevenlabs'
      ? 'elevenlabs'
      : config.ttsProvider === 'gemini-tts'
      ? 'gemini-tts'
      : config.ttsProvider === 'webspeech'
      ? 'webspeech'
      : isStaticHost
      ? config.elevenLabsApiKey.trim()
        ? 'elevenlabs'
        : 'gemini-tts'
      : 'edge-tts';

  const [activeEngine, setActiveEngine] = useState<VoiceEngineTab>(initialTab);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [elevenVoices, setElevenVoices] = useState<TtsVoiceOption[]>(ELEVENLABS_VOICES);
  const [elevenQuotaInfo, setElevenQuotaInfo] = useState<string>('');
  const [isSyncingEleven, setIsSyncingEleven] = useState(false);
  const [isTestingElevenSample, setIsTestingElevenSample] = useState(false);
  const [showElevenKey, setShowElevenKey] = useState(false);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [speakingSceneId, setSpeakingSceneId] = useState<string | null>(null);
  const [isPreviewingAll, setIsPreviewingAll] = useState(false);
  const [recordingSceneId, setRecordingSceneId] = useState<string | null>(null);
  const [synthesizingSceneId, setSynthesizingSceneId] = useState<string | null>(null);
  const [isGeneratingAllVoice, setIsGeneratingAllVoice] = useState(false);
  const [batchProgressText, setBatchProgressText] = useState('');
  const [isPreviewingFx, setIsPreviewingFx] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const previewAllAbortRef = useRef(false);
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null);
  const fxAudioCtxRef = useRef<AudioContext | null>(null);

  const selectedEdgeVoice = voiceSettings.edgeVoice || defaultEdgeVoiceForLanguage(project.language);
  const selectedElevenVoice = voiceSettings.elevenLabsVoiceId || elevenVoices[0]?.id || ELEVENLABS_VOICES[0].id;
  const effectiveElevenKey = (config.elevenLabsApiKey || (config.ttsProvider === 'elevenlabs' ? config.externalTtsApiKey : '')).trim();
  const elevenStability = voiceSettings.elevenLabsStability ?? 0.45;
  const elevenSimilarity = voiceSettings.elevenLabsSimilarity ?? 0.78;
  const elevenStyle = voiceSettings.elevenLabsStyle ?? 0.32;

  const reverbPreset: ReverbPreset = voiceSettings.reverbPreset || 'none';
  const reverbMix = voiceSettings.reverbMix ?? (reverbPreset === 'none' ? 0 : 0.22);
  const autoDucking = voiceSettings.autoDucking ?? true;
  const duckingDepth = voiceSettings.duckingDepth ?? 0.65;
  const voiceEqPreset: VoiceEqPreset = voiceSettings.voiceEqPreset || 'broadcast';
  const bgmVolume = voiceSettings.bgmVolume ?? 1.0;
  const transitionSfx = voiceSettings.transitionSfx ?? true;

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      const sorted = [...list].sort((a, b) => {
        const aId = a.lang.toLowerCase().startsWith('id') ? 0 : a.lang.toLowerCase().startsWith('en') ? 1 : 2;
        const bId = b.lang.toLowerCase().startsWith('id') ? 0 : b.lang.toLowerCase().startsWith('en') ? 1 : 2;
        if (aId !== bId) return aId - bId;
        return a.name.localeCompare(b.name);
      });
      setVoices(sorted);
      if (!voiceSettings.voiceURI && sorted.length > 0) {
        onUpdateVoiceSettings({ ...voiceSettings, voiceURI: sorted[0].voiceURI });
      }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
      window.speechSynthesis.cancel();
      if (fxAudioCtxRef.current && fxAudioCtxRef.current.state !== 'closed') {
        void fxAudioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, []);

  const handlePreviewAudioMastering = async () => {
    if (isPreviewingFx && fxAudioCtxRef.current) {
      try {
        await fxAudioCtxRef.current.close();
      } catch {
        // Ignore
      }
      fxAudioCtxRef.current = null;
      setIsPreviewingFx(false);
      return;
    }

    const readyScene = project.scenes.find(
      (s) => s.audioDataUrl && s.audioDataUrl !== 'clip-baked-audio'
    );
    if (!readyScene?.audioDataUrl) {
      onNotify(
        'info',
        'Buat atau unggah minimal 1 audio narasi terlebih dahulu untuk mendengar pratinjau Reverb & Mastering.'
      );
      return;
    }

    setIsPreviewingFx(true);
    try {
      const ctx = new AudioContext();
      fxAudioCtxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume();

      const resp = await fetch(readyScene.audioDataUrl);
      const arr = await resp.arrayBuffer();
      const buffer = await ctx.decodeAudioData(arr);

      const chain = createVoiceMasteringChain(ctx, ctx.destination, {
        voiceEqPreset,
        reverbPreset,
        reverbMix,
        outputGain: 1.18,
      });

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(chain.input);
      src.onended = () => {
        chain.disconnect();
        if (fxAudioCtxRef.current === ctx) {
          fxAudioCtxRef.current = null;
        }
        void ctx.close().catch(() => undefined);
        setIsPreviewingFx(false);
      };
      src.start();
    } catch {
      setIsPreviewingFx(false);
      onNotify('warning', 'Gagal memutar pratinjau audio FX.');
    }
  };

  const handleSelectEngineTab = (tab: VoiceEngineTab) => {
    setActiveEngine(tab);
    onUpdateConfig?.((prev) => ({
      ...prev,
      ttsProvider: tab,
    }));
  };

  const stopSpeech = () => {
    previewAllAbortRef.current = true;
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingSceneId(null);
    setIsPreviewingAll(false);
  };

  const speakSingleScene = (scene: SceneSegment) => {
    if (!('speechSynthesis' in window)) {
      onNotify('warning', 'Browser tidak mendukung Web Speech API. Gunakan Edge TTS, ElevenLabs, atau Rekam Mic.');
      return;
    }
    if (!scene.narration.trim()) {
      onNotify('warning', 'Narasi segmen ini masih kosong.');
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(scene.narration);
    const chosen = voices.find((v) => v.voiceURI === voiceSettings.voiceURI);
    if (chosen) utterance.voice = chosen;
    utterance.rate = voiceSettings.rate;
    utterance.pitch = voiceSettings.pitch;
    utterance.onstart = () => setSpeakingSceneId(scene.id);
    utterance.onend = () => setSpeakingSceneId(null);
    utterance.onerror = () => setSpeakingSceneId(null);
    window.speechSynthesis.speak(utterance);
  };

  const handlePreviewAll = async () => {
    if (!('speechSynthesis' in window)) {
      onNotify('warning', 'Web Speech API tidak tersedia di browser ini.');
      return;
    }
    previewAllAbortRef.current = false;
    setIsPreviewingAll(true);
    window.speechSynthesis.cancel();

    for (const scene of project.scenes) {
      if (previewAllAbortRef.current) break;
      if (!scene.narration.trim()) continue;
      await new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(scene.narration);
        const chosen = voices.find((v) => v.voiceURI === voiceSettings.voiceURI);
        if (chosen) u.voice = chosen;
        u.rate = voiceSettings.rate;
        u.pitch = voiceSettings.pitch;
        u.onstart = () => setSpeakingSceneId(scene.id);
        u.onend = () => resolve();
        u.onerror = () => resolve();
        window.speechSynthesis.speak(u);
      });
    }
    setSpeakingSceneId(null);
    setIsPreviewingAll(false);
  };

  const readAudioDuration = (dataUrl: string): Promise<number> => {
    return new Promise((resolve) => {
      const audio = new Audio();
      audio.onloadedmetadata = () => {
        const dur = Number.isFinite(audio.duration) ? Math.max(1.2, Math.round(audio.duration * 10) / 10) : 6;
        resolve(dur);
      };
      audio.onerror = () => resolve(6);
      audio.src = dataUrl;
    });
  };

  const blobToDataUrl = (blob: Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Gagal membaca file audio.'));
      reader.readAsDataURL(blob);
    });
  };

  const attachAudioBlobToScene = async (
    sceneId: string,
    blob: Blob,
    fileName: string,
    source: SceneSegment['audioSource']
  ) => {
    const dataUrl = await blobToDataUrl(blob);
    const audioDurationSec = await readAudioDuration(dataUrl);
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) =>
        s.id === sceneId
          ? {
              ...s,
              audioDataUrl: dataUrl,
              audioFileName: fileName,
              audioDurationSec,
              durationSec: Math.max(2, Math.ceil(audioDurationSec)),
              audioSource: source,
            }
          : s
      ),
    }));
  };

  const handleUploadAudio = async (sceneId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await attachAudioBlobToScene(sceneId, file, file.name, 'uploaded');
      onNotify('success', `Audio "${file.name}" terpasang pada segmen.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengunggah audio.');
    } finally {
      e.target.value = '';
    }
  };

  const toggleMicRecord = async (scene: SceneSegment) => {
    if (recordingSceneId === scene.id) {
      mediaRecorderRef.current?.stop();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      onNotify('error', 'Browser Anda tidak mendukung perekaman mikrofon.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        await attachAudioBlobToScene(scene.id, blob, `${scene.title || 'rekaman'}.webm`, 'recorded');
        setRecordingSceneId(null);
        onNotify('success', `Rekaman suara untuk "${scene.title}" tersimpan.`);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingSceneId(scene.id);
    } catch {
      onNotify('error', 'Izin mikrofon ditolak atau perangkat audio tidak tersedia.');
    }
  };

  const synthesizeSceneWithEngine = async (
    scene: SceneSegment,
    idx: number,
    engine: 'gemini-tts' | 'edge-tts' | 'elevenlabs'
  ): Promise<SceneSegment | null> => {
    if (!scene.narration.trim()) return scene;

    if (engine === 'gemini-tts') {
      if (!config.geminiApiKey.trim()) {
        throw new Error(
          'Masukkan Gemini API Key gratis (dari aistudio.google.com) terlebih dahulu untuk memakai Gemini AI TTS.'
        );
      }
      const wavBlob = await tryGeminiFreeTts({
        apiKey: config.geminiApiKey,
        text: scene.narration,
      });
      if (!wavBlob) {
        throw new Error('Gemini TTS sedang sibuk atau kuota Free Tier sementara tercapai.');
      }
      const dataUrl = await blobToDataUrl(wavBlob);
      const dur = await readAudioDuration(dataUrl);
      return {
        ...scene,
        audioDataUrl: dataUrl,
        audioFileName: `narasi-${idx + 1}-gemini.wav`,
        audioDurationSec: dur,
        durationSec: Math.max(2, Math.ceil(dur)),
        audioSource: 'gemini-tts',
      };
    }

    if (engine === 'elevenlabs') {
      const result = await synthesizeWithElevenLabs({
        text: scene.narration,
        voiceId: selectedElevenVoice,
        apiKey: effectiveElevenKey,
        modelId: config.elevenLabsModel,
        stability: elevenStability,
        similarityBoost: elevenSimilarity,
        style: elevenStyle,
      });
      const dataUrl = await blobToDataUrl(result.blob);
      const dur = await readAudioDuration(dataUrl);
      return {
        ...scene,
        audioDataUrl: dataUrl,
        audioFileName: `narasi-${idx + 1}-elevenlabs.mp3`,
        audioDurationSec: dur,
        durationSec: Math.max(2, Math.ceil(dur)),
        audioSource: 'elevenlabs',
      };
    }

    const result = await synthesizeWithEdgeTts({
      text: scene.narration,
      language: project.language,
      voice: selectedEdgeVoice,
      rate: voiceSettings.rate,
      pitch: voiceSettings.pitch,
    });
    const dataUrl = await blobToDataUrl(result.blob);
    const dur = await readAudioDuration(dataUrl);
    return {
      ...scene,
      audioDataUrl: dataUrl,
      audioFileName: `narasi-${idx + 1}-edge.mp3`,
      audioDurationSec: dur,
      durationSec: Math.max(2, Math.ceil(dur)),
      audioSource: 'edge-tts',
    };
  };

  const handleSyncElevenLabsVoices = async () => {
    if (!effectiveElevenKey) {
      onNotify('warning', 'Masukkan ElevenLabs API Key terlebih dahulu untuk memuat daftar suara & kuota.');
      return;
    }
    setIsSyncingEleven(true);
    try {
      const info = await fetchElevenLabsAccountInfo(effectiveElevenKey);
      setElevenVoices(info.voices);
      if (info.voices.length > 0 && !info.voices.some((v) => v.id === selectedElevenVoice)) {
        onUpdateVoiceSettings({ ...voiceSettings, elevenLabsVoiceId: info.voices[0].id });
      }
      const quotaStr =
        typeof info.characterCount === 'number' && typeof info.characterLimit === 'number'
          ? `Kuota tersisa: ${(info.characterLimit - info.characterCount).toLocaleString('id-ID')} / ${info.characterLimit.toLocaleString('id-ID')} karakter`
          : `${info.voices.length} suara tersinkron`;
      setElevenQuotaInfo(quotaStr);
      onNotify('success', `Akun ElevenLabs terhubung! ${info.voices.length} suara siap dipilih (${quotaStr}).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memuat suara ElevenLabs.');
    } finally {
      setIsSyncingEleven(false);
    }
  };

  const handleTestElevenSample = async () => {
    if (!effectiveElevenKey) {
      onNotify('warning', 'Masukkan ElevenLabs API Key terlebih dahulu.');
      return;
    }
    setIsTestingElevenSample(true);
    try {
      const sampleText =
        project.scenes[0]?.narration?.trim().slice(0, 140) ||
        (project.language === 'English'
          ? 'This is a live studio preview of ElevenLabs ultra-natural narration.'
          : 'Ini adalah contoh suara narasi studio ElevenLabs yang jernih dan natural.');
      const res = await synthesizeWithElevenLabs({
        text: sampleText,
        voiceId: selectedElevenVoice,
        apiKey: effectiveElevenKey,
        modelId: config.elevenLabsModel,
        stability: elevenStability,
        similarityBoost: elevenSimilarity,
        style: elevenStyle,
      });
      const url = URL.createObjectURL(res.blob);
      if (sampleAudioRef.current) {
        sampleAudioRef.current.pause();
      }
      const audio = new Audio(url);
      sampleAudioRef.current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
      onNotify('success', 'Memutar pratinjau suara ElevenLabs Studio.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengetes suara ElevenLabs.');
    } finally {
      setIsTestingElevenSample(false);
    }
  };

  const handleGenerateSingleEngineVoice = async (
    scene: SceneSegment,
    idx: number,
    engine: 'gemini-tts' | 'edge-tts' | 'elevenlabs'
  ) => {
    if (!scene.narration.trim()) {
      onNotify('warning', 'Narasi segmen masih kosong.');
      return;
    }
    setSynthesizingSceneId(scene.id);
    try {
      const updated = await synthesizeSceneWithEngine(scene, idx, engine);
      if (!updated) throw new Error('Audio kosong.');
      onUpdateProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) => (s.id === scene.id ? updated : s)),
      }));
      const engineLabel =
        engine === 'elevenlabs'
          ? 'ElevenLabs AI'
          : engine === 'gemini-tts'
          ? 'Gemini AI TTS'
          : 'Edge TTS Neural';
      onNotify(
        'success',
        `Suara natural ${engineLabel} terpasang pada "${scene.title}".`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat audio narasi.');
    } finally {
      setSynthesizingSceneId(null);
    }
  };

  const handleGenerateAllWithEngine = async (engine: 'gemini-tts' | 'edge-tts' | 'elevenlabs') => {
    if (project.scenes.length === 0) return;
    setIsGeneratingAllVoice(true);
    let successCount = 0;
    let firstError = '';
    const engineLabel =
      engine === 'elevenlabs'
        ? 'ElevenLabs AI'
        : engine === 'gemini-tts'
        ? 'Gemini AI TTS'
        : 'Edge TTS Neural';
    try {
      const updatedScenes: SceneSegment[] = [...project.scenes];
      for (let i = 0; i < updatedScenes.length; i++) {
        const sc = updatedScenes[i];
        setBatchProgressText(
          `Membuat suara ${engineLabel} (${i + 1}/${updatedScenes.length})...`
        );
        try {
          const nextSc = await synthesizeSceneWithEngine(sc, i, engine);
          if (nextSc?.audioDataUrl) {
            updatedScenes[i] = nextSc;
            successCount++;
          }
        } catch (err) {
          if (!firstError) {
            firstError = err instanceof Error ? err.message : 'Gagal sintesis suara.';
          }
        }
      }
      onUpdateProject((prev) => ({ ...prev, scenes: updatedScenes }));
      if (successCount > 0) {
        onNotify(
          'success',
          `Suara ${engineLabel} berhasil dibuat untuk ${successCount}/${project.scenes.length} segmen!`
        );
      } else {
        onNotify('error', firstError || 'Gagal menghasilkan audio TTS.');
      }
    } finally {
      setIsGeneratingAllVoice(false);
      setBatchProgressText('');
    }
  };

  const handleExternalTts = async (scene: SceneSegment) => {
    if (!scene.narration.trim()) {
      onNotify('warning', 'Narasi segmen kosong.');
      return;
    }

    if (config.ttsProvider === 'gemini-tts') {
      if (!config.geminiApiKey.trim()) {
        onNotify('warning', 'Masukkan Gemini API Key gratis di menu Settings (Free Mode) untuk memakai Gemini TTS.');
        return;
      }
      setSynthesizingSceneId(scene.id);
      try {
        const blob = await tryGeminiFreeTts({
          apiKey: config.geminiApiKey,
          text: scene.narration,
        });
        if (!blob) {
          throw new Error('Gemini TTS sedang sibuk/kuota tercapai.');
        }
        await attachAudioBlobToScene(scene.id, blob, `${scene.title || 'gemini-tts'}.wav`, 'gemini-tts');
        onNotify('success', 'Audio narasi berhasil dibuat via Gemini TTS (Gratis).');
      } catch (err) {
        onNotify(
          'error',
          `${err instanceof Error ? err.message : 'Gagal sintesis Gemini TTS.'} Gunakan Edge TTS Neural atau Rekaman Mic.`
        );
      } finally {
        setSynthesizingSceneId(null);
      }
      return;
    }

    if (!config.externalTtsApiKey.trim()) {
      onNotify('warning', 'Masukkan API Key TTS Eksternal di Settings terlebih dahulu.');
      return;
    }

    setSynthesizingSceneId(scene.id);
    try {
      if (config.ttsProvider === 'voicerss') {
        const lang = project.language === 'English' ? 'en-us' : 'id-id';
        const url = `https://api.voicerss.org/?key=${encodeURIComponent(
          config.externalTtsApiKey.trim()
        )}&hl=${lang}&c=MP3&f=44khz_16bit_stereo&src=${encodeURIComponent(scene.narration)}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`VoiceRSS HTTP ${res.status}`);
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('audio')) {
          const textErr = await res.text();
          throw new Error(textErr || 'VoiceRSS mengembalikan respons non-audio.');
        }
        const blob = await res.blob();
        await attachAudioBlobToScene(scene.id, blob, `${scene.title || 'voicerss'}.mp3`, 'external-tts');
        onNotify('success', 'Audio MP3 berhasil dibuat via VoiceRSS Free Tier.');
      } else if (config.ttsProvider === 'huggingface') {
        const hfModel = project.language === 'English' ? 'facebook/mms-tts-eng' : 'facebook/mms-tts-ind';
        const res = await fetch(
          `https://router.huggingface.co/hf-inference/models/${hfModel}`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.externalTtsApiKey.trim()}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ inputs: scene.narration }),
          }
        );
        if (!res.ok) {
          throw new Error(`Hugging Face Router TTS HTTP ${res.status} (model mungkin sedang warm-up atau limit).`);
        }
        const blob = await res.blob();
        await attachAudioBlobToScene(scene.id, blob, `${scene.title || 'hf-tts'}.flac`, 'external-tts');
        onNotify('success', 'Audio berhasil dibuat via Hugging Face Router.');
      }
    } catch (err) {
      onNotify(
        'error',
        `${err instanceof Error ? err.message : 'Gagal sintesis TTS.'} Anda tetap dapat menggunakan Edge TTS Neural atau Upload Audio.`
      );
    } finally {
      setSynthesizingSceneId(null);
    }
  };

  const removeSceneAudio = (sceneId: string) => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) =>
        s.id === sceneId
          ? {
              ...s,
              audioDataUrl: undefined,
              audioFileName: undefined,
              audioDurationSec: undefined,
              audioSource: undefined,
            }
          : s
      ),
    }));
  };

  const downloadSceneAudio = (scene: SceneSegment) => {
    if (!scene.audioDataUrl) return;
    const a = document.createElement('a');
    a.href = scene.audioDataUrl;
    a.download = scene.audioFileName || `${scene.title || scene.id}.audio`;
    a.click();
  };

  const attachedCount = project.scenes.filter((s) => Boolean(s.audioDataUrl)).length;
  const activePerSceneEngine: 'gemini-tts' | 'edge-tts' | 'elevenlabs' =
    activeEngine === 'elevenlabs'
      ? 'elevenlabs'
      : activeEngine === 'gemini-tts'
      ? 'gemini-tts'
      : isStaticHost
      ? config.geminiApiKey.trim()
        ? 'gemini-tts'
        : 'edge-tts'
      : 'edge-tts';

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">Tahap 02 · Voiceover &amp; Neural Text-to-Speech</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Suara Narasi AI Natural (Gemini TTS, ElevenLabs &amp; Edge Neural)
          </h1>
        </div>
        <div className="flex items-center gap-4 text-xs text-[#9AA4B2] font-mono-tabular">
          <span>Audio terpasang: {attachedCount}/{project.scenes.length}</span>
          <span aria-hidden="true">·</span>
          <span>
            Mesin aktif:{' '}
            {activeEngine === 'gemini-tts'
              ? 'Gemini AI TTS (Gratis)'
              : activeEngine === 'edge-tts'
              ? 'Edge Neural'
              : activeEngine === 'elevenlabs'
              ? 'ElevenLabs Studio'
              : 'Web Speech'}
          </span>
        </div>
      </div>

      {/* Voice Engine Switcher Card */}
      <section className="rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectEngineTab('gemini-tts')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeEngine === 'gemini-tts'
                  ? 'bg-[#E5484D] text-white'
                  : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
              }`}
            >
              Gemini AI TTS (Gratis · 100% Browser)
            </button>

            <button
              type="button"
              onClick={() => handleSelectEngineTab('elevenlabs')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeEngine === 'elevenlabs'
                  ? 'bg-[#E5484D] text-white'
                  : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
              }`}
            >
              ElevenLabs AI (Ultra-Natural)
            </button>

            <button
              type="button"
              onClick={() => handleSelectEngineTab('edge-tts')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeEngine === 'edge-tts'
                  ? 'bg-[#E5484D] text-white'
                  : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
              }`}
            >
              Edge TTS Neural {isStaticHost ? '(Mode Server)' : '(Gratis · Natural)'}
            </button>

            <button
              type="button"
              onClick={() => handleSelectEngineTab('webspeech')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeEngine === 'webspeech'
                  ? 'bg-[#E5484D] text-white'
                  : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
              }`}
            >
              Web Speech API (Browser)
            </button>
          </div>

          {activeEngine !== 'webspeech' && (
            <button
              type="button"
              disabled={isGeneratingAllVoice || project.scenes.length === 0}
              onClick={() => handleGenerateAllWithEngine(activeEngine)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isGeneratingAllVoice ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {batchProgressText || 'Memproses suara...'}
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  {activeEngine === 'elevenlabs'
                    ? 'Generate Semua Suara ElevenLabs'
                    : activeEngine === 'gemini-tts'
                    ? 'Generate Semua Suara Gemini AI (Gratis)'
                    : 'Generate Semua Suara Edge TTS'}
                </>
              )}
            </button>
          )}
        </div>

        {/* Engine-specific Controls */}
        {activeEngine === 'gemini-tts' && (
          <div className="space-y-4">
            <p className="text-xs text-[#9AA4B2] leading-relaxed">
              Gemini AI TTS (<code className="font-mono-tabular">gemini-2.5-flash-preview-tts</code>) berjalan 100% langsung di browser maupun GitHub Pages menggunakan Gemini API Key gratis dari Google AI Studio — menghasilkan audio WAV jernih yang langsung tertanam ke file video tanpa server backend.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="stage2-gemini-key" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Gemini API Key (Gratis dari aistudio.google.com)
                </label>
                <div className="flex gap-2">
                  <input
                    id="stage2-gemini-key"
                    type={showGeminiKey ? 'text' : 'password'}
                    value={config.geminiApiKey}
                    onChange={(e) =>
                      onUpdateConfig?.((prev) => ({
                        ...prev,
                        ttsProvider: 'gemini-tts',
                        geminiApiKey: e.target.value,
                      }))
                    }
                    placeholder="AIzaSy..."
                    autoComplete="off"
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowGeminiKey((v) => !v)}
                    aria-label={showGeminiKey ? 'Sembunyikan Gemini API Key' : 'Tampilkan Gemini API Key'}
                    className="shrink-0 rounded-lg border border-white/10 bg-[#0B0E14] px-3 text-[#9AA4B2] hover:text-white"
                  >
                    {showGeminiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div className="flex items-end">
                <div className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs text-[#9AA4B2]">
                  {config.geminiApiKey.trim() ? (
                    <span className="text-emerald-300 font-medium">
                      Siap dipakai di GitHub Pages &amp; browser: audio narasi akan otomatis tertanam ke file video.
                    </span>
                  ) : (
                    <span>
                      Belum punya key? Masukkan API key gratis dari Google AI Studio di kolom samping atau gunakan tab ElevenLabs / Rekam Mic.
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeEngine === 'edge-tts' && (
          <div className="space-y-4">
            <p className="text-xs text-[#9AA4B2]">
              Microsoft Edge Neural TTS menghasilkan intonasi manusia yang ekspresif dalam Bahasa Indonesia &amp; Inggris tanpa perlu API key saat berjalan di server Node.js lokal.
            </p>
            {isStaticHost && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
                Info GitHub Pages Statis: Edge TTS membutuhkan server Node.js. Di situs statis ini, pilih{' '}
                <button
                  type="button"
                  onClick={() => handleSelectEngineTab('gemini-tts')}
                  className="font-semibold underline hover:text-white"
                >
                  Gemini AI TTS (Gratis · 100% Browser)
                </button>
                {' '}atau{' '}
                <button
                  type="button"
                  onClick={() => handleSelectEngineTab('elevenlabs')}
                  className="font-semibold underline hover:text-white"
                >
                  ElevenLabs AI
                </button>
                , Rekam Mic, atau Upload Audio.
              </div>
            )}
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label htmlFor="edge-voice-select" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Karakter Suara Edge Neural
                </label>
                <select
                  id="edge-voice-select"
                  value={selectedEdgeVoice}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, edgeVoice: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {EDGE_TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="edge-rate" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
                  <span>Kecepatan Bicara</span>
                  <span className="font-mono-tabular text-white">{voiceSettings.rate.toFixed(2)}x</span>
                </label>
                <input
                  id="edge-rate"
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.05}
                  value={voiceSettings.rate}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, rate: Number(e.target.value) })
                  }
                  className="w-full accent-[#E5484D]"
                />
              </div>

              <div>
                <label htmlFor="edge-pitch" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
                  <span>Nada Suara (Pitch)</span>
                  <span className="font-mono-tabular text-white">{voiceSettings.pitch.toFixed(2)}</span>
                </label>
                <input
                  id="edge-pitch"
                  type="range"
                  min={0.75}
                  max={1.25}
                  step={0.05}
                  value={voiceSettings.pitch}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, pitch: Number(e.target.value) })
                  }
                  className="w-full accent-[#E5484D]"
                />
              </div>
            </div>
          </div>
        )}

        {activeEngine === 'elevenlabs' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[#9AA4B2] max-w-2xl">
                ElevenLabs Multilingual v2 menghasilkan kualitas studio ultra-natural untuk Bahasa Indonesia &amp; Inggris. Key Anda tersimpan lokal di browser dan terpisah dari provider lain.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSyncingEleven || !effectiveElevenKey}
                  onClick={handleSyncElevenLabsVoices}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
                >
                  {isSyncingEleven ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  Sinkron Suara &amp; Kuota
                </button>
                <button
                  type="button"
                  disabled={isTestingElevenSample || !effectiveElevenKey}
                  onClick={handleTestElevenSample}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5484D]/40 bg-[#E5484D]/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-[#E5484D]/25 disabled:opacity-50 whitespace-nowrap"
                >
                  {isTestingElevenSample ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5 text-[#E5484D]" />
                  )}
                  Tes Suara Studio
                </button>
              </div>
            </div>

            {elevenQuotaInfo && (
              <div className="flex items-center gap-2 text-xs font-mono-tabular text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{elevenQuotaInfo}</span>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label htmlFor="eleven-api-key" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  ElevenLabs API Key
                </label>
                <div className="flex gap-2">
                  <input
                    id="eleven-api-key"
                    type={showElevenKey ? 'text' : 'password'}
                    value={effectiveElevenKey}
                    onChange={(e) =>
                      onUpdateConfig?.((prev) => ({
                        ...prev,
                        ttsProvider: 'elevenlabs',
                        elevenLabsApiKey: e.target.value,
                      }))
                    }
                    placeholder="sk_..."
                    autoComplete="off"
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowElevenKey((v) => !v)}
                    aria-label={showElevenKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'}
                    className="shrink-0 rounded-lg border border-white/10 bg-[#0B0E14] px-3 text-[#9AA4B2] hover:text-white"
                  >
                    {showElevenKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="eleven-voice-select" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Suara Studio ({elevenVoices.length} tersedia)
                </label>
                <select
                  id="eleven-voice-select"
                  value={selectedElevenVoice}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, elevenLabsVoiceId: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {elevenVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="eleven-model-select" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Model ElevenLabs
                </label>
                <select
                  id="eleven-model-select"
                  value={config.elevenLabsModel || 'eleven_multilingual_v2'}
                  onChange={(e) =>
                    onUpdateConfig?.((prev) => ({
                      ...prev,
                      elevenLabsModel: e.target.value as ElevenLabsModelId,
                    }))
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {ELEVENLABS_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3 pt-1">
              <div>
                <label htmlFor="eleven-stability" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
                  <span>Stability (Konsistensi)</span>
                  <span className="font-mono-tabular text-white">{elevenStability.toFixed(2)}</span>
                </label>
                <input
                  id="eleven-stability"
                  type="range"
                  min={0.1}
                  max={0.95}
                  step={0.05}
                  value={elevenStability}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, elevenLabsStability: Number(e.target.value) })
                  }
                  className="w-full accent-[#E5484D]"
                />
              </div>

              <div>
                <label htmlFor="eleven-similarity" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
                  <span>Similarity Boost (Kejelasan)</span>
                  <span className="font-mono-tabular text-white">{elevenSimilarity.toFixed(2)}</span>
                </label>
                <input
                  id="eleven-similarity"
                  type="range"
                  min={0.2}
                  max={1.0}
                  step={0.05}
                  value={elevenSimilarity}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, elevenLabsSimilarity: Number(e.target.value) })
                  }
                  className="w-full accent-[#E5484D]"
                />
              </div>

              <div>
                <label htmlFor="eleven-style" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
                  <span>Style Exaggeration (Ekspresi)</span>
                  <span className="font-mono-tabular text-white">{elevenStyle.toFixed(2)}</span>
                </label>
                <input
                  id="eleven-style"
                  type="range"
                  min={0}
                  max={0.85}
                  step={0.05}
                  value={elevenStyle}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, elevenLabsStyle: Number(e.target.value) })
                  }
                  className="w-full accent-[#E5484D]"
                />
              </div>
            </div>
          </div>
        )}

        {activeEngine === 'webspeech' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-xs text-[#9AA4B2] max-w-2xl">
                Gunakan Web Speech bawaan browser untuk preview cepat tanpa file audio. Untuk hasil suara yang ikut terekam ke file unduhan &amp; YouTube, gunakan Edge TTS Neural, ElevenLabs, Rekaman Mic, atau Upload Audio.
              </p>
              {isPreviewingAll || speakingSceneId ? (
                <button
                  type="button"
                  onClick={stopSpeech}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-medium text-red-200 hover:bg-red-500/20 whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5" />
                  Hentikan Preview
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePreviewAll}
                  disabled={project.scenes.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#181E2C] border border-white/10 px-4 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Volume2 className="h-4 w-4 text-[#E5484D]" />
                  Preview Semua Segmen
                </button>
              )}
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label htmlFor="speech-voice" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Pilih Suara Browser ({voices.length} tersedia)
                </label>
                <select
                  id="speech-voice"
                  value={voiceSettings.voiceURI}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, voiceURI: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {voices.length === 0 && <option value="">Suara default sistem</option>}
                  {voices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="speech-rate" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
                  <span>Kecepatan Bicara</span>
                  <span className="font-mono-tabular text-white">{voiceSettings.rate.toFixed(2)}x</span>
                </label>
                <input
                  id="speech-rate"
                  type="range"
                  min={0.6}
                  max={1.5}
                  step={0.05}
                  value={voiceSettings.rate}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, rate: Number(e.target.value) })
                  }
                  className="w-full accent-[#E5484D]"
                />
              </div>

              <div>
                <label htmlFor="speech-pitch" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
                  <span>Nada Suara (Pitch)</span>
                  <span className="font-mono-tabular text-white">{voiceSettings.pitch.toFixed(2)}</span>
                </label>
                <input
                  id="speech-pitch"
                  type="range"
                  min={0.7}
                  max={1.3}
                  step={0.05}
                  value={voiceSettings.pitch}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, pitch: Number(e.target.value) })
                  }
                  className="w-full accent-[#E5484D]"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Studio Audio FX & Mastering Panel (Reverb, Auto-Ducking BGM, Voice EQ) */}
      <section className="rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex items-start gap-3">
            <Sliders className="h-5 w-5 text-[#E5484D] mt-0.5 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-white">
                Efek Suara &amp; Mastering Audio Studio (Reverb &amp; Auto-Ducking)
              </h2>
              <p className="mt-0.5 text-xs text-[#9AA4B2]">
                Diterapkan otomatis saat render di Autopilot maupun Tahap 4 agar vokal jernih, bertenaga, dan musik latar otomatis mengecil saat narator berbicara.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handlePreviewAudioMastering}
            className="inline-flex items-center gap-2 rounded-lg border border-[#E5484D]/45 bg-[#E5484D]/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#E5484D]/25 whitespace-nowrap shrink-0"
          >
            {isPreviewingFx ? (
              <>
                <Square className="h-3.5 w-3.5 text-[#E5484D]" />
                Hentikan Tes FX
              </>
            ) : (
              <>
                <AudioLines className="h-3.5 w-3.5 text-[#E5484D]" />
                Tes Mastering + Reverb
              </>
            )}
          </button>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <label htmlFor="fx-reverb-preset" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
              Efek Reverb Ruangan
            </label>
            <select
              id="fx-reverb-preset"
              value={reverbPreset}
              onChange={(e) => {
                const nextPreset = e.target.value as ReverbPreset;
                onUpdateVoiceSettings({
                  ...voiceSettings,
                  reverbPreset: nextPreset,
                  reverbMix:
                    nextPreset === 'none'
                      ? 0
                      : voiceSettings.reverbMix && voiceSettings.reverbMix > 0
                      ? voiceSettings.reverbMix
                      : 0.22,
                });
              }}
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
            >
              <option value="none">Tanpa Reverb (Dry / Studio Rapat)</option>
              <option value="studio">Studio Booth (Gema Halus &amp; Jernih)</option>
              <option value="room">Warm Room (Ruang Hangat Natural)</option>
              <option value="cinema">Cinema Hall (Megah &amp; Epik)</option>
            </select>
          </div>

          <div>
            <label htmlFor="fx-reverb-mix" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
              <span>Kedalaman Reverb (Mix)</span>
              <span className="font-mono-tabular text-white">{Math.round(reverbMix * 100)}%</span>
            </label>
            <input
              id="fx-reverb-mix"
              type="range"
              min={0}
              max={0.6}
              step={0.02}
              disabled={reverbPreset === 'none'}
              value={reverbPreset === 'none' ? 0 : reverbMix}
              onChange={(e) =>
                onUpdateVoiceSettings({ ...voiceSettings, reverbMix: Number(e.target.value) })
              }
              className="mt-2 w-full accent-[#E5484D] disabled:opacity-40"
            />
          </div>

          <div>
            <label htmlFor="fx-voice-eq" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
              Karakter EQ &amp; Kompresor Vokal
            </label>
            <select
              id="fx-voice-eq"
              value={voiceEqPreset}
              onChange={(e) =>
                onUpdateVoiceSettings({
                  ...voiceSettings,
                  voiceEqPreset: e.target.value as VoiceEqPreset,
                })
              }
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
            >
              <option value="broadcast">Broadcast Pro (Tajam &amp; Stabil)</option>
              <option value="podcast">Podcast Warmth (Berat &amp; Dekat)</option>
              <option value="natural">Natural Asli (Minim Proses)</option>
            </select>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3 border-t border-white/10 pt-4 items-center">
          <label className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 cursor-pointer">
            <div>
              <span className="block text-xs font-semibold text-white">Auto-Ducking BGM Otomatis</span>
              <span className="block text-[11px] text-[#9AA4B2]">
                Musik latar mengecil otomatis saat suara masuk
              </span>
            </div>
            <input
              type="checkbox"
              checked={autoDucking}
              onChange={(e) =>
                onUpdateVoiceSettings({ ...voiceSettings, autoDucking: e.target.checked })
              }
              className="h-4 w-4 accent-[#E5484D] shrink-0"
            />
          </label>

          <div>
            <label htmlFor="fx-ducking-depth" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
              <span>Kekuatan Ducking Musik</span>
              <span className="font-mono-tabular text-white">{Math.round(duckingDepth * 100)}%</span>
            </label>
            <input
              id="fx-ducking-depth"
              type="range"
              min={0.25}
              max={0.9}
              step={0.05}
              disabled={!autoDucking}
              value={duckingDepth}
              onChange={(e) =>
                onUpdateVoiceSettings({ ...voiceSettings, duckingDepth: Number(e.target.value) })
              }
              className="w-full accent-[#E5484D] disabled:opacity-40"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fx-bgm-vol" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
                <span>Level BGM</span>
                <span className="font-mono-tabular text-white">{Math.round(bgmVolume * 100)}%</span>
              </label>
              <input
                id="fx-bgm-vol"
                type="range"
                min={0.2}
                max={1.3}
                step={0.05}
                value={bgmVolume}
                onChange={(e) =>
                  onUpdateVoiceSettings({ ...voiceSettings, bgmVolume: Number(e.target.value) })
                }
                className="w-full accent-[#E5484D]"
              />
            </div>

            <label className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 cursor-pointer">
              <span className="text-xs font-medium text-[#E6E9EF]">SFX Whoosh</span>
              <input
                type="checkbox"
                checked={transitionSfx}
                onChange={(e) =>
                  onUpdateVoiceSettings({ ...voiceSettings, transitionSfx: e.target.checked })
                }
                className="h-4 w-4 accent-[#E5484D] shrink-0"
              />
            </label>
          </div>
        </div>
      </section>

      {/* Per-scene audio list */}
      <section className="space-y-3">
        {project.scenes.map((scene, idx) => {
          const isSpeaking = speakingSceneId === scene.id;
          const isRecording = recordingSceneId === scene.id;
          const isSynth = synthesizingSceneId === scene.id;

          return (
            <div key={scene.id} className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-[#9AA4B2] font-mono-tabular">
                  <span className="font-semibold text-white">Scene {String(idx + 1).padStart(2, '0')}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E6E9EF]">{scene.title}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {scene.audioDurationSec
                      ? `Audio ${scene.audioDurationSec}s`
                      : `Target ${scene.durationSec}s`}
                  </span>
                  {scene.audioSource && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-400">
                        {AUDIO_SOURCE_LABELS[scene.audioSource] || scene.audioSource}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isSynth || isGeneratingAllVoice}
                    onClick={() => handleGenerateSingleEngineVoice(scene, idx, activePerSceneEngine)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5484D]/50 bg-[#E5484D]/15 px-3 py-2 text-xs font-semibold text-white hover:bg-[#E5484D]/30 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isSynth ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 text-[#E5484D]" />}
                    {activePerSceneEngine === 'elevenlabs'
                      ? 'Generate ElevenLabs'
                      : activePerSceneEngine === 'gemini-tts'
                      ? 'Generate Gemini TTS'
                      : 'Generate Edge TTS'}
                  </button>

                  <button
                    type="button"
                    onClick={() => (isSpeaking ? stopSpeech() : speakSingleScene(scene))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    {isSpeaking ? <Square className="h-3.5 w-3.5 text-[#E5484D]" /> : <Play className="h-3.5 w-3.5 text-[#E5484D]" />}
                    {isSpeaking ? 'Stop' : 'Preview Web Speech'}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleMicRecord(scene)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
                      isRecording
                        ? 'border-red-500 bg-red-500/20 text-red-200'
                        : 'border-white/10 bg-[#181E2C] text-white hover:bg-white/10'
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    {isRecording ? 'Selesai Rekam' : 'Rekam Mic'}
                  </button>

                  {(config.ttsProvider === 'gemini-tts' ||
                    config.ttsProvider === 'voicerss' ||
                    config.ttsProvider === 'huggingface') && (
                    <button
                      type="button"
                      disabled={isSynth}
                      onClick={() => handleExternalTts(scene)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {isSynth ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                      Generate {config.ttsProvider}
                    </button>
                  )}

                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0">
                    <Upload className="h-3.5 w-3.5" />
                    Upload Audio
                    <input
                      type="file"
                      accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
                      onChange={(e) => handleUploadAudio(scene.id, e)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <p className="text-sm leading-relaxed text-[#E6E9EF]">{scene.narration || '(Narasi kosong)'}</p>

              {scene.audioDataUrl && scene.audioDataUrl !== 'clip-baked-audio' && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] p-3">
                  <audio controls src={scene.audioDataUrl} className="h-9 max-w-full flex-1 min-w-[220px]" />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadSceneAudio(scene)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Unduh Audio
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSceneAudio(scene.id)}
                      aria-label={`Hapus audio ${scene.title}`}
                      className="rounded-md border border-red-500/25 bg-red-500/10 p-1.5 text-red-300 hover:bg-red-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {scene.audioDataUrl === 'clip-baked-audio' && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-100">
                  <span>Audio asli sudah tertanam langsung di dalam video klip hasil Auto-Clipper.</span>
                </div>
              )}
            </div>
          );
        })}
      </section>

      <div className="flex justify-end border-t border-white/10 pt-5">
        <button
          type="button"
          onClick={onNextStage}
          disabled={project.scenes.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          Lanjut ke Tahap 3: Visual &amp; Adegan
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
