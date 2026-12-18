import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  ArrowRight,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  Mic,
  Music,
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
import {
  GEMINI_TTS_VOICES,
  tryGeminiFreeTts,
} from '../services/geminiClient';
import { OPENAI_TTS_VOICES } from '../services/multiAiClient';
import {
  defaultEdgeVoiceForLanguage,
  EDGE_TTS_VOICES,
  ELEVENLABS_MODELS,
  ELEVENLABS_VOICES,
  fetchElevenLabsAccountInfo,
  MULTILINGUAL_PREVIEW_SAMPLES,
  synthesizeFreeSpeechBlob,
  synthesizeWithEdgeTts,
  synthesizeWithElevenLabs,
  synthesizeWithOpenAiTts,
  TtsVoiceOption,
  VoiceLanguageGroup,
} from '../services/ttsClient';
import {
  analyzeAudioSampleForVoiceClone,
  createElevenLabsVoiceClone,
  deleteVoiceClone,
  loadVoiceClones,
  saveVoiceClone,
} from '../services/voiceCloneClient';
import { createVoiceMasteringChain } from '../services/videoRenderer';
import {
  ElevenLabsModelId,
  ReverbPreset,
  SceneSegment,
  ScriptProject,
  StudioConfig,
  VoiceCloneProfile,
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
  onOpenSettings?: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  onNextStage: () => void;
}

type VoiceEngineTab =
  | 'voice-clone'
  | 'openai-tts'
  | 'gemini-tts'
  | 'elevenlabs'
  | 'edge-tts'
  | 'webspeech';

const AUDIO_SOURCE_LABELS: Record<NonNullable<SceneSegment['audioSource']>, string> = {
  'edge-tts': 'Edge TTS Neural',
  'voice-clone': 'AI Voice Clone',
  'openai-tts': 'ChatGPT Smart Voice',
  elevenlabs: 'ElevenLabs AI',
  'gemini-tts': 'Gemini TTS',
  'free-tts': 'AI TTS Gratis',
  'external-tts': 'TTS Eksternal',
  recorded: 'Rekaman Mic',
  uploaded: 'Upload Audio',
};

type WebSpeechLangGroup = 'all' | 'id' | 'en' | 'ar' | 'asia' | 'other';

const EDGE_LANG_FILTERS: Array<{ id: VoiceLanguageGroup; label: string }> = [
  { id: 'all', label: 'Semua Bahasa' },
  { id: 'id', label: 'Indonesia' },
  { id: 'en', label: 'English' },
  { id: 'ar', label: 'Arab' },
  { id: 'asia', label: 'Asia (MY/JP/KR/ZH)' },
  { id: 'eu', label: 'Eropa & Global' },
];

const WEBSPEECH_LANG_FILTERS: Array<{ id: WebSpeechLangGroup; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'id', label: 'Indonesia' },
  { id: 'en', label: 'English' },
  { id: 'ar', label: 'Arab' },
  { id: 'asia', label: 'Asia' },
  { id: 'other', label: 'Lainnya' },
];

function classifyWebSpeechLang(lang: string): Exclude<WebSpeechLangGroup, 'all'> {
  const l = lang.toLowerCase();
  if (l.startsWith('id')) return 'id';
  if (l.startsWith('en')) return 'en';
  if (l.startsWith('ar')) return 'ar';
  if (
    l.startsWith('ms') ||
    l.startsWith('ja') ||
    l.startsWith('ko') ||
    l.startsWith('zh') ||
    l.startsWith('th') ||
    l.startsWith('hi') ||
    l.startsWith('vi')
  ) {
    return 'asia';
  }
  return 'other';
}

function findEdgeVoiceForSampleCode(code: string): string | undefined {
  const map: Record<string, string> = {
    id: 'id-ID-GadisNeural',
    en: 'en-US-AvaMultilingualNeural',
    ar: 'ar-SA-ZariyahNeural',
    ms: 'ms-MY-YasminNeural',
    ja: 'ja-JP-NanamiNeural',
    ko: 'ko-KR-SunHiNeural',
    zh: 'zh-CN-XiaoxiaoNeural',
    es: 'es-ES-ElviraNeural',
    fr: 'fr-FR-DeniseNeural',
    de: 'de-DE-KatjaNeural',
  };
  return map[code];
}

function sampleForEdgeVoice(voiceId: string): (typeof MULTILINGUAL_PREVIEW_SAMPLES)[number] {
  const prefix = voiceId.split('-')[0]?.toLowerCase() || 'id';
  return (
    MULTILINGUAL_PREVIEW_SAMPLES.find((s) => s.code === prefix) ||
    MULTILINGUAL_PREVIEW_SAMPLES[0]
  );
}

export const Stage2Voiceover: React.FC<Stage2VoiceoverProps> = ({
  project,
  config,
  voiceSettings,
  onUpdateVoiceSettings,
  onUpdateConfig,
  onUpdateProject,
  onOpenSettings,
  onNotify,
  onNextStage,
}) => {
  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

  const initialTab: VoiceEngineTab =
    config.ttsProvider === 'voice-clone'
      ? 'voice-clone'
      : config.ttsProvider === 'openai-tts'
      ? 'openai-tts'
      : config.ttsProvider === 'elevenlabs'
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
  const [voiceClones, setVoiceClones] = useState<VoiceCloneProfile[]>(() => loadVoiceClones());
  const [cloneNameInput, setCloneNameInput] = useState('');
  const [cloneMode, setCloneMode] = useState<'local-neural' | 'elevenlabs'>('local-neural');
  const [isRecordingCloneSample, setIsRecordingCloneSample] = useState(false);
  const [isAnalyzingClone, setIsAnalyzingClone] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [edgeLangFilter, setEdgeLangFilter] = useState<VoiceLanguageGroup>('all');
  const [webSpeechLangFilter, setWebSpeechLangFilter] = useState<WebSpeechLangGroup>('all');
  const [elevenVoices, setElevenVoices] = useState<TtsVoiceOption[]>(ELEVENLABS_VOICES);
  const [elevenQuotaInfo, setElevenQuotaInfo] = useState<string>('');
  const [isSyncingEleven, setIsSyncingEleven] = useState(false);
  const [speakingSceneId, setSpeakingSceneId] = useState<string | null>(null);
  const [isPreviewingAll, setIsPreviewingAll] = useState(false);
  const [recordingSceneId, setRecordingSceneId] = useState<string | null>(null);
  const [synthesizingSceneId, setSynthesizingSceneId] = useState<string | null>(null);
  const [previewingSceneId, setPreviewingSceneId] = useState<string | null>(null);
  const [isGeneratingAllVoice, setIsGeneratingAllVoice] = useState(false);
  const [batchProgressText, setBatchProgressText] = useState('');
  const [isPreviewingFx, setIsPreviewingFx] = useState(false);

  // Real-time multilingual audition studio state
  const [previewText, setPreviewText] = useState<string>(() => {
    const firstScene = project.scenes[0]?.narration?.trim();
    if (firstScene) return firstScene.slice(0, 180);
    return project.language === 'English'
      ? MULTILINGUAL_PREVIEW_SAMPLES[1].text
      : MULTILINGUAL_PREVIEW_SAMPLES[0].text;
  });
  const [applyFxInPreview, setApplyFxInPreview] = useState(true);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [previewStatusLabel, setPreviewStatusLabel] = useState<string>('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const cloneRecorderRef = useRef<MediaRecorder | null>(null);
  const cloneChunksRef = useRef<BlobPart[]>([]);
  const previewAllAbortRef = useRef(false);
  const fxAudioCtxRef = useRef<AudioContext | null>(null);
  const previewAudioCtxRef = useRef<AudioContext | null>(null);
  const previewSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewAbortControllerRef = useRef<AbortController | null>(null);
  const webSpeechTimerRef = useRef<number | null>(null);
  const webSpeechKeepAliveRef = useRef<number | null>(null);

  const selectedOpenAiVoice = voiceSettings.openaiVoice || config.openaiTtsVoice || 'coral';
  const activeClone =
    voiceClones.find((c) => c.id === voiceSettings.activeVoiceCloneId) || voiceClones[0] || null;
  const effectiveVoiceCloneEq =
    activeEngine === 'voice-clone' && activeClone
      ? activeClone.formantEq
      : voiceSettings.voiceCloneEq;
  const selectedGeminiVoice = voiceSettings.geminiVoice || GEMINI_TTS_VOICES[0].id;
  const selectedEdgeVoice = voiceSettings.edgeVoice || defaultEdgeVoiceForLanguage(project.language);
  const selectedElevenVoice = voiceSettings.elevenLabsVoiceId || elevenVoices[0]?.id || ELEVENLABS_VOICES[0].id;
  const hostBGeminiVoice = voiceSettings.dialogueHostB?.geminiVoice || 'Puck';
  const hostBEdgeVoice = voiceSettings.dialogueHostB?.edgeVoice || 'id-ID-ArdiNeural';
  const hostBElevenVoice = voiceSettings.dialogueHostB?.elevenLabsVoiceId || elevenVoices[1]?.id || ELEVENLABS_VOICES[0].id;
  const effectiveElevenKey = (config.elevenLabsApiKey || (config.ttsProvider === 'elevenlabs' ? config.externalTtsApiKey : '')).trim();
  const elevenStability = voiceSettings.elevenLabsStability ?? 0.45;
  const elevenSimilarity = voiceSettings.elevenLabsSimilarity ?? 0.78;
  const elevenStyle = voiceSettings.elevenLabsStyle ?? 0.32;

  const filteredEdgeVoices =
    edgeLangFilter === 'all'
      ? EDGE_TTS_VOICES
      : EDGE_TTS_VOICES.filter((v) => v.langGroup === edgeLangFilter);

  const filteredWebSpeechVoices =
    webSpeechLangFilter === 'all'
      ? voices
      : voices.filter((v) => classifyWebSpeechLang(v.lang) === webSpeechLangFilter);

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
      if (previewRafRef.current !== null) {
        cancelAnimationFrame(previewRafRef.current);
      }
      previewAbortControllerRef.current?.abort();
      if (previewAudioCtxRef.current && previewAudioCtxRef.current.state !== 'closed') {
        void previewAudioCtxRef.current.close().catch(() => undefined);
      }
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
        voiceCloneEq: effectiveVoiceCloneEq,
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

  const drawIdleSpectrum = () => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    const bars = 42;
    const gap = width / bars;
    for (let i = 0; i < bars; i++) {
      ctx.fillRect(i * gap + 1, height / 2 - 1, Math.max(2, gap - 3), 2);
    }
  };

  useEffect(() => {
    if (!isPlayingPreview) {
      drawIdleSpectrum();
    }
  }, [isPlayingPreview, activeEngine]);

  const clearWebSpeechGuards = () => {
    if (webSpeechTimerRef.current !== null) {
      window.clearTimeout(webSpeechTimerRef.current);
      webSpeechTimerRef.current = null;
    }
    if (webSpeechKeepAliveRef.current !== null) {
      window.clearInterval(webSpeechKeepAliveRef.current);
      webSpeechKeepAliveRef.current = null;
    }
  };

  const stopRealtimePreview = () => {
    clearWebSpeechGuards();
    previewAbortControllerRef.current?.abort();
    previewAbortControllerRef.current = null;
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
    try {
      previewSourceRef.current?.stop();
    } catch {
      // Ignore already stopped
    }
    previewSourceRef.current = null;
    if (previewAudioCtxRef.current && previewAudioCtxRef.current.state !== 'closed') {
      void previewAudioCtxRef.current.close().catch(() => undefined);
    }
    previewAudioCtxRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsLoadingPreview(false);
    setIsPlayingPreview(false);
    setPreviewingSceneId(null);
    setSpeakingSceneId(null);
    drawIdleSpectrum();
  };

  const playBlobWithLiveSpectrum = async (
    blob: Blob,
    statusText: string,
    preUnlockedCtx?: AudioContext | null
  ) => {
    const ctx =
      preUnlockedCtx && preUnlockedCtx.state !== 'closed'
        ? preUnlockedCtx
        : new AudioContext();
    previewAudioCtxRef.current = ctx;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const arr = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arr);

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    analyser.connect(ctx.destination);

    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    previewSourceRef.current = src;

    let chainDisconnect: (() => void) | null = null;
    if (applyFxInPreview) {
      const chain = createVoiceMasteringChain(ctx, analyser, {
        voiceEqPreset,
        reverbPreset,
        reverbMix,
        outputGain: 1.15,
        voiceCloneEq: effectiveVoiceCloneEq,
      });
      chainDisconnect = chain.disconnect;
      src.connect(chain.input);
    } else {
      src.connect(analyser);
    }

    setIsPlayingPreview(true);
    setPreviewStatusLabel(statusText);

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const renderMeter = () => {
      const canvas = previewCanvasRef.current;
      if (canvas && previewAudioCtxRef.current === ctx) {
        const c2d = canvas.getContext('2d');
        if (c2d) {
          analyser.getByteFrequencyData(freqData);
          const { width, height } = canvas;
          c2d.clearRect(0, 0, width, height);
          const bars = 42;
          const step = Math.max(1, Math.floor(freqData.length / bars));
          const gap = width / bars;
          const rootStyle = getComputedStyle(document.documentElement);
          const accentHover = rootStyle.getPropertyValue('--accent-hover').trim() || '#60a5fa';
          const accentPrimary = rootStyle.getPropertyValue('--accent-primary').trim() || '#3b82f6';
          const accentSoft = rootStyle.getPropertyValue('--accent-border').trim() || 'rgba(59, 130, 246, 0.42)';
          for (let i = 0; i < bars; i++) {
            const val = freqData[Math.min(freqData.length - 1, i * step)] / 255;
            const barH = Math.max(3, val * (height - 6));
            c2d.fillStyle = val > 0.55 ? accentHover : val > 0.2 ? accentPrimary : accentSoft;
            c2d.fillRect(i * gap + 1, (height - barH) / 2, Math.max(2, gap - 3), barH);
          }
        }
      }
      if (previewAudioCtxRef.current === ctx) {
        previewRafRef.current = requestAnimationFrame(renderMeter);
      }
    };
    previewRafRef.current = requestAnimationFrame(renderMeter);

    src.onended = () => {
      chainDisconnect?.();
      if (previewRafRef.current !== null) {
        cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
      if (previewAudioCtxRef.current === ctx) {
        previewAudioCtxRef.current = null;
        void ctx.close().catch(() => undefined);
        setIsPlayingPreview(false);
        setPreviewingSceneId(null);
        drawIdleSpectrum();
      }
    };

    src.start();
  };

  const speakWebSpeechPreview = (textToSpeak: string, labelPrefix = 'Web Speech') => {
    if (!('speechSynthesis' in window)) {
      onNotify('warning', 'Browser tidak mendukung Web Speech API.');
      setPreviewingSceneId(null);
      return;
    }
    clearWebSpeechGuards();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(textToSpeak);
    const chosen = voices.find((v) => v.voiceURI === voiceSettings.voiceURI);
    if (chosen) u.voice = chosen;
    u.rate = voiceSettings.rate;
    u.pitch = voiceSettings.pitch;
    setIsPlayingPreview(true);
    setPreviewStatusLabel(
      `${labelPrefix} · ${chosen ? `${chosen.name} (${chosen.lang})` : 'Suara Sistem'}`
    );

    let phase = 0;
    const animateWebSpeechWave = () => {
      const canvas = previewCanvasRef.current;
      if (canvas) {
        const c2d = canvas.getContext('2d');
        if (c2d) {
          const { width, height } = canvas;
          c2d.clearRect(0, 0, width, height);
          const bars = 42;
          const gap = width / bars;
          phase += 0.22;
          const waveAccent =
            getComputedStyle(document.documentElement).getPropertyValue('--accent-primary').trim() ||
            '#3b82f6';
          for (let i = 0; i < bars; i++) {
            const wave =
              Math.abs(Math.sin(phase + i * 0.42)) *
              Math.abs(Math.cos(phase * 0.5 + i * 0.15));
            const barH = Math.max(4, wave * (height - 8));
            c2d.fillStyle = waveAccent;
            c2d.fillRect(i * gap + 1, (height - barH) / 2, Math.max(2, gap - 3), barH);
          }
        }
      }
      previewRafRef.current = requestAnimationFrame(animateWebSpeechWave);
    };
    previewRafRef.current = requestAnimationFrame(animateWebSpeechWave);

    u.onend = () => stopRealtimePreview();
    u.onerror = () => stopRealtimePreview();

    // Chrome keeps pausing long WebSpeech utterances unless resumed periodically
    webSpeechKeepAliveRef.current = window.setInterval(() => {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    }, 3500);
    const maxSec = Math.max(8, Math.ceil(textToSpeak.split(/\s+/).length / 1.4) + 5);
    webSpeechTimerRef.current = window.setTimeout(() => stopRealtimePreview(), maxSec * 1000);

    window.speechSynthesis.speak(u);
  };

  const playRealtimePreview = async (
    customText?: string,
    targetSceneId?: string,
    existingAudioUrl?: string
  ) => {
    if (isPlayingPreview || isLoadingPreview) {
      stopRealtimePreview();
      if (!targetSceneId || previewingSceneId === targetSceneId) return;
    }

    const textToSpeak = (customText ?? previewText).trim();
    if (!textToSpeak && !existingAudioUrl) {
      onNotify('warning', 'Masukkan teks pratinjau suara terlebih dahulu.');
      return;
    }

    // Unlock Web Audio synchronously inside click handler so post-await audio is never muted
    let unlockedCtx: AudioContext | null = null;
    try {
      unlockedCtx = new AudioContext();
      if (unlockedCtx.state === 'suspended') {
        void unlockedCtx.resume().catch(() => undefined);
      }
    } catch {
      unlockedCtx = null;
    }

    if (targetSceneId) setPreviewingSceneId(targetSceneId);

    if (existingAudioUrl && existingAudioUrl !== 'clip-baked-audio') {
      setIsLoadingPreview(true);
      try {
        const res = await fetch(existingAudioUrl);
        const blob = await res.blob();
        setIsLoadingPreview(false);
        await playBlobWithLiveSpectrum(
          blob,
          `Audio Terpasang${applyFxInPreview ? ' · EQ & Reverb Aktif' : ' · Suara Asli'}`,
          unlockedCtx
        );
      } catch {
        if (unlockedCtx && unlockedCtx.state !== 'closed') {
          void unlockedCtx.close().catch(() => undefined);
        }
        setIsLoadingPreview(false);
        setPreviewingSceneId(null);
        onNotify('warning', 'Gagal memutar pratinjau audio adegan.');
      }
      return;
    }

    if (activeEngine === 'webspeech') {
      if (unlockedCtx && unlockedCtx.state !== 'closed') {
        void unlockedCtx.close().catch(() => undefined);
      }
      speakWebSpeechPreview(textToSpeak, 'Web Speech');
      return;
    }

    const abortController = new AbortController();
    previewAbortControllerRef.current = abortController;
    setIsLoadingPreview(true);
    try {
      let blob: Blob | null = null;
      let label = '';
      let fallbackNotice = '';

      if (activeEngine === 'voice-clone') {
        if (!activeClone) {
          fallbackNotice = 'Belum ada profil Voice Clone — merekam/unggah sampel suara di atas, sementara pakai Edge Neural.';
        } else {
          const cloned = await synthesizeFreeSpeechBlob({
            text: textToSpeak.slice(0, 260),
            language: project.language,
            ttsProvider: 'voice-clone',
            voiceCloneProfile: activeClone,
            geminiApiKey: config.geminiApiKey,
            elevenLabsApiKey: effectiveElevenKey,
            elevenLabsModel: config.elevenLabsModel,
            elevenLabsStability: elevenStability,
            elevenLabsStyle: elevenStyle,
            rate: activeClone.rateFactor,
            pitch: activeClone.pitchFactor,
          }).catch(() => null);
          if (cloned?.blob) {
            blob = cloned.blob;
            label = `Voice Clone (${activeClone.name} · ${activeClone.f0Hz} Hz)`;
          }
        }
      } else if (activeEngine === 'openai-tts') {
        try {
          const res = await synthesizeWithOpenAiTts({
            text: textToSpeak.slice(0, 260),
            voice: selectedOpenAiVoice,
            rate: voiceSettings.rate,
            apiKey: config.openaiApiKey,
          });
          blob = res.blob;
          label = `ChatGPT Smart Voice (${selectedOpenAiVoice})${applyFxInPreview ? ' · FX Studio' : ''}`;
        } catch {
          fallbackNotice = 'OpenAI Key belum diisi — pratinjau dialihkan ke Edge Neural gratis.';
        }
      } else if (activeEngine === 'gemini-tts' && config.geminiApiKey.trim()) {
        blob = await tryGeminiFreeTts({
          apiKey: config.geminiApiKey,
          text: textToSpeak.slice(0, 260),
          voiceName: selectedGeminiVoice,
        }).catch(() => null);
        if (blob) {
          label = `Gemini AI (${selectedGeminiVoice})${applyFxInPreview ? ' · FX Studio' : ''}`;
        } else {
          fallbackNotice = 'Gemini TTS sibuk — pratinjau dialihkan ke Edge Neural gratis.';
        }
      } else if (activeEngine === 'gemini-tts') {
        fallbackNotice = 'Gemini Key kosong — pratinjau otomatis memakai Edge Neural gratis.';
      } else if (activeEngine === 'elevenlabs' && effectiveElevenKey) {
        try {
          const res = await synthesizeWithElevenLabs({
            text: textToSpeak.slice(0, 260),
            voiceId: selectedElevenVoice,
            apiKey: effectiveElevenKey,
            modelId: config.elevenLabsModel,
            stability: elevenStability,
            similarityBoost: elevenSimilarity,
            style: elevenStyle,
          });
          blob = res.blob;
          const vName =
            elevenVoices.find((v) => v.id === selectedElevenVoice)?.label.split('—')[0]?.trim() ||
            'ElevenLabs';
          label = `ElevenLabs (${vName})${applyFxInPreview ? ' · FX Studio' : ''}`;
        } catch {
          fallbackNotice = 'ElevenLabs limit/sibuk — pratinjau dialihkan ke Edge Neural gratis.';
        }
      } else if (activeEngine === 'elevenlabs') {
        fallbackNotice = 'ElevenLabs Key kosong — pratinjau otomatis memakai Edge Neural gratis.';
      }

      if (!blob) {
        try {
          const res = await synthesizeWithEdgeTts({
            text: textToSpeak.slice(0, 260),
            language: project.language,
            voice: selectedEdgeVoice,
            rate: voiceSettings.rate,
            pitch: voiceSettings.pitch,
          });
          blob = res.blob;
          const vObj = EDGE_TTS_VOICES.find((v) => v.id === selectedEdgeVoice);
          const prefix = fallbackNotice ? 'Fallback Edge Neural' : vObj ? vObj.label.split('(')[0].trim() : selectedEdgeVoice;
          label = `${prefix}${applyFxInPreview ? ' · FX Studio' : ''}`;
        } catch {
          blob = null;
        }
      }

      if (abortController.signal.aborted) {
        if (unlockedCtx && unlockedCtx.state !== 'closed') {
          void unlockedCtx.close().catch(() => undefined);
        }
        return;
      }

      if (fallbackNotice && blob) {
        onNotify('info', fallbackNotice);
      }

      setIsLoadingPreview(false);
      if (blob) {
        await playBlobWithLiveSpectrum(blob, label, unlockedCtx);
      } else {
        if (unlockedCtx && unlockedCtx.state !== 'closed') {
          void unlockedCtx.close().catch(() => undefined);
        }
        onNotify('info', 'Mesin TTS online tidak terjangkau — memutar pratinjau via Web Speech Browser.');
        speakWebSpeechPreview(textToSpeak, 'Fallback Browser');
      }
    } catch (err) {
      if (unlockedCtx && unlockedCtx.state !== 'closed') {
        void unlockedCtx.close().catch(() => undefined);
      }
      setIsLoadingPreview(false);
      setPreviewingSceneId(null);
      if (!abortController.signal.aborted) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memutar pratinjau suara.');
      }
    }
  };

  const handleSelectEngineTab = (tab: VoiceEngineTab) => {
    stopRealtimePreview();
    setActiveEngine(tab);
    onUpdateConfig?.((prev) => ({
      ...prev,
      ttsProvider: tab,
    }));
  };

  const stopSpeech = () => {
    previewAllAbortRef.current = true;
    stopRealtimePreview();
    setSpeakingSceneId(null);
    setIsPreviewingAll(false);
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
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        const u = new SpeechSynthesisUtterance(scene.narration);
        const chosen = voices.find((v) => v.voiceURI === voiceSettings.voiceURI);
        if (chosen) u.voice = chosen;
        u.rate = voiceSettings.rate;
        u.pitch = voiceSettings.pitch;
        u.onstart = () => setSpeakingSceneId(scene.id);
        u.onend = finish;
        u.onerror = finish;
        const guard = window.setTimeout(
          finish,
          Math.max(8, Math.ceil(scene.narration.split(/\s+/).length / 1.4) + 5) * 1000
        );
        window.speechSynthesis.speak(u);
        const checkDone = window.setInterval(() => {
          if (done) {
            window.clearTimeout(guard);
            window.clearInterval(checkDone);
          } else if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
          }
        }, 2500);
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

  const handleUploadCustomBgm = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      onNotify('warning', 'Ukuran musik latar kustom maksimal 25 MB.');
      return;
    }
    try {
      const dataUrl = await blobToDataUrl(file);
      onUpdateProject((prev) => ({
        ...prev,
        customBgmDataUrl: dataUrl,
        customBgmName: file.name,
      }));
      onNotify('success', `BGM kustom "${file.name}" siap dicampur otomatis dengan auto-ducking.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membaca file BGM kustom.');
    }
  };

  const handleSelectVoiceClone = (profile: VoiceCloneProfile) => {
    onUpdateVoiceSettings({
      ...voiceSettings,
      activeVoiceCloneId: profile.id,
      voiceCloneEq: profile.formantEq,
      edgeVoice: profile.baseEdgeVoice,
      geminiVoice: profile.baseGeminiVoice,
      pitch: profile.pitchFactor,
      rate: profile.rateFactor,
    });
    onUpdateConfig?.((prev) => ({
      ...prev,
      ttsProvider: 'voice-clone',
    }));
    setActiveEngine('voice-clone');
  };

  const processCloneSampleBlob = async (blob: Blob) => {
    setIsAnalyzingClone(true);
    try {
      const label =
        cloneNameInput.trim() || `Suara Kloning #${voiceClones.length + 1}`;
      const profile =
        cloneMode === 'elevenlabs' && effectiveElevenKey
          ? await createElevenLabsVoiceClone({
              apiKey: effectiveElevenKey,
              name: label,
              blob,
              language: project.language,
            })
          : await analyzeAudioSampleForVoiceClone(blob, label, project.language);

      const updated = saveVoiceClone(profile);
      setVoiceClones(updated);
      setCloneNameInput('');
      handleSelectVoiceClone(profile);
      onNotify(
        'success',
        `AI Voice Clone "${profile.name}" aktif (${profile.f0Hz} Hz · ${profile.genderProfile})! Formant & nada suara otomatis diterapkan.`
      );
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Gagal menganalisis sampel suara untuk Voice Clone.'
      );
    } finally {
      setIsAnalyzingClone(false);
    }
  };

  const handleToggleCloneSampleRecord = async () => {
    if (isRecordingCloneSample) {
      cloneRecorderRef.current?.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      onNotify('error', 'Browser tidak mendukung perekaman mikrofon.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      cloneChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) cloneChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setIsRecordingCloneSample(false);
        const blob = new Blob(cloneChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        await processCloneSampleBlob(blob);
      };
      cloneRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingCloneSample(true);
    } catch {
      onNotify('error', 'Izin mikrofon ditolak atau tidak tersedia.');
    }
  };

  const handleUploadCloneSample = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processCloneSampleBlob(file);
  };

  const handleDeleteClone = (id: string) => {
    const updated = deleteVoiceClone(id);
    setVoiceClones(updated);
    if (voiceSettings.activeVoiceCloneId === id) {
      const next = updated[0];
      onUpdateVoiceSettings({
        ...voiceSettings,
        activeVoiceCloneId: next?.id,
        voiceCloneEq: next?.formantEq,
      });
    }
    onNotify('info', 'Profil kloning suara dihapus.');
  };

  const synthesizeSceneWithEngine = async (
    scene: SceneSegment,
    idx: number,
    engine: 'voice-clone' | 'openai-tts' | 'gemini-tts' | 'edge-tts' | 'elevenlabs'
  ): Promise<SceneSegment | null> => {
    if (!scene.narration.trim()) return scene;

    const isHostB = Boolean(project.dialogueMode) && scene.speakerRole === 'B';
    const activeGeminiVoice = isHostB ? hostBGeminiVoice : selectedGeminiVoice;
    const activeEdgeVoice = isHostB ? hostBEdgeVoice : selectedEdgeVoice;
    const activeElevenVoice = isHostB ? hostBElevenVoice : selectedElevenVoice;
    const activeRate = isHostB ? voiceSettings.dialogueHostB?.rate ?? voiceSettings.rate : voiceSettings.rate;
    const activePitch = isHostB ? voiceSettings.dialogueHostB?.pitch ?? voiceSettings.pitch : voiceSettings.pitch;

    if (engine === 'voice-clone') {
      const synth = await synthesizeFreeSpeechBlob({
        text: scene.narration,
        language: project.language,
        ttsProvider: 'voice-clone',
        voiceCloneProfile: activeClone,
        geminiApiKey: config.geminiApiKey,
        geminiVoice: activeGeminiVoice,
        elevenLabsApiKey: effectiveElevenKey,
        elevenLabsModel: config.elevenLabsModel,
        elevenLabsVoiceId: activeElevenVoice,
        elevenLabsStability: elevenStability,
        elevenLabsSimilarity: elevenSimilarity,
        elevenLabsStyle: elevenStyle,
        edgeVoice: activeEdgeVoice,
        rate: activeClone?.rateFactor ?? activeRate,
        pitch: activeClone?.pitchFactor ?? activePitch,
        requireBakeableAudio: true,
      });
      if (synth) {
        const dataUrl = await blobToDataUrl(synth.blob);
        const dur = await readAudioDuration(dataUrl);
        return {
          ...scene,
          audioDataUrl: dataUrl,
          audioFileName: `narasi-${idx + 1}-clone.${synth.ext}`,
          audioDurationSec: dur,
          durationSec: Math.max(2, Math.ceil(dur)),
          audioSource: 'voice-clone',
        };
      }
    }

    if (engine === 'openai-tts') {
      try {
        const res = await synthesizeWithOpenAiTts({
          text: scene.narration,
          voice: selectedOpenAiVoice,
          rate: activeRate,
          apiKey: config.openaiApiKey,
        });
        const dataUrl = await blobToDataUrl(res.blob);
        const dur = await readAudioDuration(dataUrl);
        return {
          ...scene,
          audioDataUrl: dataUrl,
          audioFileName: `narasi-${idx + 1}-chatgpt-${selectedOpenAiVoice}.mp3`,
          audioDurationSec: dur,
          durationSec: Math.max(2, Math.ceil(dur)),
          audioSource: 'openai-tts',
        };
      } catch {
        // Fallback smoothly to Edge Neural TTS below
      }
    }

    if (engine === 'gemini-tts') {
      if (config.geminiApiKey.trim()) {
        const wavBlob = await tryGeminiFreeTts({
          apiKey: config.geminiApiKey,
          text: scene.narration,
          voiceName: activeGeminiVoice,
        }).catch(() => null);
        if (wavBlob) {
          const dataUrl = await blobToDataUrl(wavBlob);
          const dur = await readAudioDuration(dataUrl);
          return {
            ...scene,
            audioDataUrl: dataUrl,
            audioFileName: `narasi-${idx + 1}-gemini-${activeGeminiVoice.toLowerCase()}.wav`,
            audioDurationSec: dur,
            durationSec: Math.max(2, Math.ceil(dur)),
            audioSource: 'gemini-tts',
          };
        }
      }
      // Seamless fallback to Edge Neural TTS so audio is always produced
    }

    if (engine === 'elevenlabs' && effectiveElevenKey) {
      try {
        const result = await synthesizeWithElevenLabs({
          text: scene.narration,
          voiceId: activeElevenVoice,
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
      } catch {
        // Fallback to Edge Neural TTS below
      }
    }

    const result = await synthesizeWithEdgeTts({
      text: scene.narration,
      language: project.language,
      voice: activeEdgeVoice,
      rate: activeRate,
      pitch: activePitch,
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

  const getEngineDisplayName = (
    engine: 'voice-clone' | 'openai-tts' | 'gemini-tts' | 'edge-tts' | 'elevenlabs'
  ): string => {
    if (engine === 'voice-clone') return 'AI Voice Clone';
    if (engine === 'openai-tts') return 'ChatGPT Smart Voice';
    if (engine === 'elevenlabs') return 'ElevenLabs AI';
    if (engine === 'gemini-tts') return 'Gemini AI TTS';
    return 'Edge TTS Neural';
  };

  const handleGenerateSingleEngineVoice = async (
    scene: SceneSegment,
    idx: number,
    engine: 'voice-clone' | 'openai-tts' | 'gemini-tts' | 'edge-tts' | 'elevenlabs'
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
      onNotify(
        'success',
        `Suara natural ${getEngineDisplayName(engine)} terpasang pada "${scene.title}".`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat audio narasi.');
    } finally {
      setSynthesizingSceneId(null);
    }
  };

  const handleGenerateAllWithEngine = async (
    engine: 'voice-clone' | 'openai-tts' | 'gemini-tts' | 'edge-tts' | 'elevenlabs'
  ) => {
    if (project.scenes.length === 0) return;
    setIsGeneratingAllVoice(true);
    let successCount = 0;
    let firstError = '';
    const engineLabel = getEngineDisplayName(engine);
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
        onNotify('warning', 'Masukkan Gemini API Key gratis di menu Layanan & Key untuk memakai Gemini TTS.');
        return;
      }
      setSynthesizingSceneId(scene.id);
      try {
        const blob = await tryGeminiFreeTts({
          apiKey: config.geminiApiKey,
          text: scene.narration,
          voiceName: selectedGeminiVoice,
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
      onNotify('warning', 'Masukkan API Key TTS Eksternal di Layanan & Key terlebih dahulu.');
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
  const activePerSceneEngine: 'voice-clone' | 'openai-tts' | 'gemini-tts' | 'edge-tts' | 'elevenlabs' =
    activeEngine === 'voice-clone'
      ? 'voice-clone'
      : activeEngine === 'openai-tts'
      ? 'openai-tts'
      : activeEngine === 'elevenlabs'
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
          <p className="text-xs font-medium text-[#9AA4B2]">
            Tahap 02 · Studio Voiceover, Voice Cloning &amp; Suara Pintar 2026
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            AI Voice Cloning, ChatGPT Smart Voice, Gemini &amp; Edge Neural
          </h1>
        </div>
        <div className="flex items-center gap-4 text-xs text-[#9AA4B2] font-mono-tabular">
          <span>Audio terpasang: {attachedCount}/{project.scenes.length}</span>
          <span aria-hidden="true">·</span>
          <span>
            Mesin aktif:{' '}
            {activeEngine === 'voice-clone'
              ? activeClone
                ? `Voice Clone (${activeClone.name})`
                : 'AI Voice Clone'
              : activeEngine === 'openai-tts'
              ? `ChatGPT Voice (${selectedOpenAiVoice})`
              : activeEngine === 'gemini-tts'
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
              onClick={() => handleSelectEngineTab('voice-clone')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeEngine === 'voice-clone'
                  ? 'bg-[#E5484D] text-white'
                  : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Voice Cloning (Gratis)
            </button>

            <button
              type="button"
              onClick={() => handleSelectEngineTab('openai-tts')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeEngine === 'openai-tts'
                  ? 'bg-[#E5484D] text-white'
                  : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
              }`}
            >
              ChatGPT Smart Voice
            </button>

            <button
              type="button"
              onClick={() => handleSelectEngineTab('gemini-tts')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeEngine === 'gemini-tts'
                  ? 'bg-[#E5484D] text-white'
                  : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
              }`}
            >
              Gemini AI TTS (Gratis)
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
              ElevenLabs AI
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
              Edge Neural {isStaticHost ? '(Server)' : '(Gratis)'}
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
              Web Speech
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
                  <AudioLines className="h-3.5 w-3.5" />
                  {activeEngine === 'voice-clone'
                    ? 'Generate Semua dengan Suara Clone'
                    : activeEngine === 'openai-tts'
                    ? 'Generate Semua ChatGPT Voice'
                    : activeEngine === 'elevenlabs'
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
        {activeEngine === 'voice-clone' && (
          <div className="space-y-4">
            <p className="text-xs text-[#9AA4B2] leading-relaxed">
              Rekam 5–15 detik suara Anda atau unggah sampel audio untuk mengekstrak frekuensi nada (<code className="font-mono-tabular">F0 Hz</code>), ritme bicara, &amp; kurva forman akustik secara <strong>100% gratis di browser</strong> — atau pakai ElevenLabs Instant Voice Cloning jika Anda memasukkan API key.
            </p>

            <div className="grid gap-4 md:grid-cols-12 items-end rounded-lg border border-white/10 bg-[#0B0E14] p-4">
              <div className="md:col-span-4">
                <label htmlFor="clone-name-input" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Nama Profil Suara Clone
                </label>
                <input
                  id="clone-name-input"
                  type="text"
                  disabled={isAnalyzingClone}
                  value={cloneNameInput}
                  onChange={(e) => setCloneNameInput(e.target.value)}
                  placeholder="Contoh: Suara Narator Saya"
                  className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                />
              </div>

              <div className="md:col-span-4">
                <label htmlFor="clone-mode-select" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Metode Kloning
                </label>
                <select
                  id="clone-mode-select"
                  disabled={isAnalyzingClone}
                  value={cloneMode}
                  onChange={(e) => setCloneMode(e.target.value as 'local-neural' | 'elevenlabs')}
                  className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  <option value="local-neural">Neural Voiceprint Gratis (100% Browser)</option>
                  <option value="elevenlabs">ElevenLabs Instant Clone (Opsional Key)</option>
                </select>
              </div>

              <div className="md:col-span-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isAnalyzingClone}
                  onClick={handleToggleCloneSampleRecord}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    isRecordingCloneSample
                      ? 'border border-red-400 bg-red-500/25 text-red-100'
                      : 'bg-[#E5484D] text-white hover:bg-[#F2555A]'
                  } disabled:opacity-50`}
                >
                  {isAnalyzingClone ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isRecordingCloneSample ? (
                    <Square className="h-3.5 w-3.5" />
                  ) : (
                    <Mic className="h-3.5 w-3.5" />
                  )}
                  {isAnalyzingClone
                    ? 'Menganalisis...'
                    : isRecordingCloneSample
                    ? 'Stop & Kloning'
                    : 'Rekam Sampel'}
                </button>

                <label className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap">
                  <Upload className="h-3.5 w-3.5 text-[#E5484D]" />
                  Upload Audio
                  <input
                    type="file"
                    accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
                    disabled={isAnalyzingClone}
                    onChange={handleUploadCloneSample}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {voiceClones.length > 0 ? (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {voiceClones.map((clone) => {
                  const selected = activeClone?.id === clone.id;
                  return (
                    <div
                      key={clone.id}
                      className={`rounded-lg border p-3.5 flex items-start justify-between gap-2 transition-colors ${
                        selected
                          ? 'border-[#E5484D] bg-[#181E2C]'
                          : 'border-white/10 bg-[#0B0E14] hover:border-white/25'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectVoiceClone(clone)}
                        className="text-left min-w-0 flex-1 space-y-1"
                      >
                        <p className="truncate text-xs font-semibold text-white">{clone.name}</p>
                        <p className="font-mono-tabular text-[11px] text-[#9AA4B2]">
                          F0 {clone.f0Hz} Hz · {clone.genderProfile} · Pace {clone.rateFactor}x
                        </p>
                        <p className="font-mono-tabular text-[10px] text-emerald-300">
                          {clone.mode === 'elevenlabs' ? 'ElevenLabs Cloud Clone' : 'Neural Formant Voiceprint'}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteClone(clone.id)}
                        aria-label={`Hapus clone ${clone.name}`}
                        className="rounded p-1 text-red-300 hover:bg-red-500/15 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[#6C7687]">
                Belum ada profil suara tersimpan. Klik "Rekam Sampel" (5 detik) atau unggah file rekaman suara Anda untuk langsung membuat suara kloning pertama Anda.
              </p>
            )}
          </div>
        )}

        {activeEngine === 'openai-tts' && (
          <div className="space-y-4">
            <p className="text-xs text-[#9AA4B2] leading-relaxed">
              <strong>ChatGPT Smart Voice</strong> (<code className="font-mono-tabular">gpt-4o-mini-tts</code>) menghadirkan intonasi natural bergaya ChatGPT Voice. Bila OpenAI Key belum diisi, studio otomatis tetap menghasilkan suara jernih via Edge Neural gratis.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="openai-voice-select" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Karakter Suara ChatGPT / OpenAI
                </label>
                <select
                  id="openai-voice-select"
                  value={selectedOpenAiVoice}
                  onChange={(e) => {
                    const nextV = e.target.value;
                    onUpdateVoiceSettings({ ...voiceSettings, openaiVoice: nextV });
                    onUpdateConfig?.((prev) => ({ ...prev, openaiTtsVoice: nextV }));
                  }}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {OPENAI_TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col justify-end">
                <span className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Status Kunci OpenAI (Opsional)
                </span>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2">
                  <span
                    className={`text-xs font-medium ${
                      config.openaiApiKey?.trim() ? 'text-emerald-400' : 'text-sky-300'
                    }`}
                  >
                    {config.openaiApiKey?.trim()
                      ? 'OpenAI API Key Aktif'
                      : 'Gratis (Otomatis Edge Neural jika kosong)'}
                  </span>
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#181E2C] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="h-3 w-3 text-[#E5484D]" />
                      Atur Key
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
        {activeEngine === 'gemini-tts' && (
          <div className="space-y-4">
            <p className="text-xs text-[#9AA4B2] leading-relaxed">
              Gemini AI TTS (<code className="font-mono-tabular">gemini-3.8-flash-lite-tts</code> &amp; <code className="font-mono-tabular">gemini-2.5-flash-preview-tts</code>) mendukung 24+ bahasa (Indonesia, Inggris, Arab, Jepang, Korea, Mandarin, Eropa) dan berjalan 100% langsung di browser maupun GitHub Pages.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="gemini-voice-select" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Karakter Suara Gemini AI ({GEMINI_TTS_VOICES.length} Persona Multi-Bahasa)
                </label>
                <select
                  id="gemini-voice-select"
                  value={selectedGeminiVoice}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, geminiVoice: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {GEMINI_TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} · {v.tone}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col justify-end">
                <span className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Status Kunci Gemini AI
                </span>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2">
                  <span className={`text-xs font-medium ${config.geminiApiKey.trim() ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {config.geminiApiKey.trim() ? 'Gemini API Key Aktif' : 'Belum diisi (Opsional)'}
                  </span>
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#181E2C] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="h-3 w-3 text-[#E5484D]" />
                      Atur di Layanan &amp; Key
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeEngine === 'edge-tts' && (
          <div className="space-y-4">
            <p className="text-xs text-[#9AA4B2]">
              Microsoft Edge Neural TTS menyediakan {EDGE_TTS_VOICES.length} suara manusia natural dalam Bahasa Indonesia, Inggris, Arab, Melayu, Jepang, Korea, Mandarin, Spanyol, Prancis, Jerman &amp; lainnya tanpa API key saat memakai server Node.js.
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

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-medium text-[#9AA4B2]">Filter Bahasa:</span>
              {EDGE_LANG_FILTERS.map((grp) => (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => {
                    setEdgeLangFilter(grp.id);
                    if (grp.id !== 'all') {
                      const matches = EDGE_TTS_VOICES.filter((v) => v.langGroup === grp.id);
                      if (matches.length > 0 && !matches.some((v) => v.id === selectedEdgeVoice)) {
                        onUpdateVoiceSettings({ ...voiceSettings, edgeVoice: matches[0].id });
                        const matchedSample = sampleForEdgeVoice(matches[0].id);
                        setPreviewText(matchedSample.text);
                      }
                    }
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    edgeLangFilter === grp.id
                      ? 'bg-[#E5484D]/20 text-white border border-[#E5484D]/50'
                      : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
                  }`}
                >
                  {grp.label}
                </button>
              ))}
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label htmlFor="edge-voice-select" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Karakter Suara Edge Neural ({filteredEdgeVoices.length} suara)
                </label>
                <select
                  id="edge-voice-select"
                  value={
                    filteredEdgeVoices.some((v) => v.id === selectedEdgeVoice)
                      ? selectedEdgeVoice
                      : filteredEdgeVoices[0]?.id || selectedEdgeVoice
                  }
                  onChange={(e) => {
                    const nextId = e.target.value;
                    onUpdateVoiceSettings({ ...voiceSettings, edgeVoice: nextId });
                    const nativeSample = sampleForEdgeVoice(nextId);
                    if (nativeSample) {
                      setPreviewText(nativeSample.text);
                    }
                  }}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {filteredEdgeVoices.map((v) => (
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
                ElevenLabs Multilingual v2 mendukung 29 bahasa dengan kualitas studio ultra-natural (Indonesia, Inggris, Arab, Jepang, Korea, Mandarin, Eropa). Key tersimpan lokal di browser.
              </p>
              <button
                type="button"
                disabled={isSyncingEleven || !effectiveElevenKey}
                onClick={handleSyncElevenLabsVoices}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isSyncingEleven ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 text-emerald-400" />
                )}
                Sinkron Suara &amp; Kuota
              </button>
            </div>

            {elevenQuotaInfo && (
              <div className="flex items-center gap-2 text-xs font-mono-tabular text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{elevenQuotaInfo}</span>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Status Kunci ElevenLabs
                </span>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2">
                  <span className={`text-xs font-medium ${effectiveElevenKey ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {effectiveElevenKey ? 'Key ElevenLabs Aktif' : 'Belum diisi'}
                  </span>
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#181E2C] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="h-3 w-3 text-[#E5484D]" />
                      Atur di Layanan &amp; Key
                    </button>
                  )}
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
                Gunakan Web Speech bawaan browser untuk pratinjau cepat multi-bahasa tanpa file audio. Untuk suara yang ikut terekam ke file unduhan &amp; YouTube, gunakan Gemini TTS, ElevenLabs, Edge Neural, atau Rekam Mic.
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

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-medium text-[#9AA4B2]">Filter Bahasa Sistem:</span>
              {WEBSPEECH_LANG_FILTERS.map((grp) => (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => {
                    setWebSpeechLangFilter(grp.id);
                    if (grp.id !== 'all') {
                      const matches = voices.filter((v) => classifyWebSpeechLang(v.lang) === grp.id);
                      if (matches.length > 0 && !matches.some((v) => v.voiceURI === voiceSettings.voiceURI)) {
                        onUpdateVoiceSettings({ ...voiceSettings, voiceURI: matches[0].voiceURI });
                      }
                    }
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    webSpeechLangFilter === grp.id
                      ? 'bg-[#E5484D]/20 text-white border border-[#E5484D]/50'
                      : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
                  }`}
                >
                  {grp.label}
                </button>
              ))}
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label htmlFor="speech-voice" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Pilih Suara Browser ({filteredWebSpeechVoices.length} tersedia)
                </label>
                <select
                  id="speech-voice"
                  value={voiceSettings.voiceURI}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ ...voiceSettings, voiceURI: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {filteredWebSpeechVoices.length === 0 && <option value="">Suara default sistem</option>}
                  {filteredWebSpeechVoices.map((v) => (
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

        {/* Unified Real-Time Multilingual Voice Audition & Spectrum Bar */}
        <div className="border-t border-white/10 pt-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Pratinjau Suara Multi-Bahasa Real-Time
              </h3>
              <p className="text-xs text-[#9AA4B2]">
                Uji pelafalan, intonasi, dan efek mastering langsung pada mesin suara aktif sebelum membuat semua adegan.
              </p>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#E6E9EF] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyFxInPreview}
                onChange={(e) => setApplyFxInPreview(e.target.checked)}
                className="h-4 w-4 accent-[#E5484D]"
              />
              <span>Terapkan EQ &amp; Reverb Studio</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-[#9AA4B2]">Contoh Bahasa:</span>
            {project.scenes[0]?.narration?.trim() && (
              <button
                type="button"
                onClick={() => setPreviewText(project.scenes[0].narration.trim().slice(0, 220))}
                className="rounded-md border border-[#E5484D]/40 bg-[#E5484D]/10 px-2.5 py-1 text-xs font-medium text-white hover:bg-[#E5484D]/20 whitespace-nowrap shrink-0"
              >
                Naskah Scene 1
              </button>
            )}
            {MULTILINGUAL_PREVIEW_SAMPLES.map((sample) => (
              <button
                key={sample.code}
                type="button"
                onClick={() => {
                  setPreviewText(sample.text);
                  if (activeEngine === 'edge-tts') {
                    const matchedVoice = findEdgeVoiceForSampleCode(sample.code);
                    if (matchedVoice) {
                      onUpdateVoiceSettings({ ...voiceSettings, edgeVoice: matchedVoice });
                      setEdgeLangFilter(sample.langGroup);
                    }
                  }
                }}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  previewText.trim() === sample.text
                    ? 'border-[#E5484D]/60 bg-[#E5484D]/20 text-white'
                    : 'border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
                }`}
              >
                {sample.label}
              </button>
            ))}
          </div>

          <div className="grid gap-3 md:grid-cols-[1fr_auto] items-stretch">
            <textarea
              aria-label="Teks Pratinjau Suara Multi-Bahasa"
              rows={2}
              value={previewText}
              onChange={(e) => setPreviewText(e.target.value)}
              placeholder="Ketik kalimat dalam bahasa apa saja untuk dicoba langsung..."
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none resize-none"
            />

            <button
              type="button"
              onClick={() => {
                if (isPlayingPreview || isLoadingPreview) {
                  stopRealtimePreview();
                } else {
                  void playRealtimePreview();
                }
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isPlayingPreview || isLoadingPreview
                  ? 'border border-red-500/40 bg-red-500/20 text-red-100 hover:bg-red-500/30'
                  : 'bg-[#E5484D] text-white hover:bg-[#F2555A]'
              }`}
            >
              {isLoadingPreview ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Menyiapkan Suara...
                </>
              ) : isPlayingPreview ? (
                <>
                  <Square className="h-4 w-4" />
                  Stop Pratinjau
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  Putar Pratinjau Real-Time
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2">
            <canvas
              ref={previewCanvasRef}
              width={420}
              height={34}
              className="h-8 flex-1 min-w-[200px]"
            />
            <span className="text-xs font-mono-tabular text-[#9AA4B2]">
              {isPlayingPreview && previewStatusLabel
                ? previewStatusLabel
                : activeEngine === 'voice-clone'
                ? `Voice Clone · ${activeClone?.name || 'Belum ada sampel'}`
                : activeEngine === 'openai-tts'
                ? `ChatGPT Voice · ${selectedOpenAiVoice}`
                : activeEngine === 'gemini-tts'
                ? `Gemini AI · ${selectedGeminiVoice}`
                : activeEngine === 'elevenlabs'
                ? `ElevenLabs · ${elevenVoices.find((v) => v.id === selectedElevenVoice)?.label.split('—')[0]?.trim() || 'Studio'}`
                : activeEngine === 'edge-tts'
                ? `Edge Neural · ${selectedEdgeVoice}`
                : 'Web Speech Browser'}
            </span>
          </div>
        </div>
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

        {/* Custom BGM Uploader & 2-Speaker Podcast Voice Host B Config */}
        <div className="grid gap-4 lg:grid-cols-2 border-t border-white/10 pt-4">
          <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Music className="h-4 w-4 text-[#E5484D] shrink-0" />
                <div>
                  <h3 className="text-xs font-semibold text-white">Musik Latar (BGM) Kustom</h3>
                  <p className="text-[11px] text-[#9AA4B2]">
                    Unggah lagu MP3/WAV/OGG sendiri atau pilih preset BGM gratis.
                  </p>
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0">
                <Upload className="h-3.5 w-3.5 text-[#E5484D]" />
                Upload BGM
                <input
                  type="file"
                  accept="audio/*,.mp3,.wav,.ogg,.m4a"
                  onChange={handleUploadCustomBgm}
                  className="hidden"
                />
              </label>
            </div>

            {project.customBgmDataUrl ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-emerald-300">
                    Aktif: {project.customBgmName || 'bgm-kustom.mp3'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        customBgmDataUrl: undefined,
                        customBgmName: undefined,
                      }))
                    }
                    className="text-red-300 hover:text-red-200 whitespace-nowrap"
                  >
                    Hapus BGM Kustom
                  </button>
                </div>
                <audio controls src={project.customBgmDataUrl} className="h-8 w-full" />
              </div>
            ) : (
              <select
                aria-label="Mood BGM Bawaan"
                value={project.musicMood}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    musicMood: e.target.value as ScriptProject['musicMood'],
                  }))
                }
                className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="ambient">Cinematic Ambient (Synth Bawaan)</option>
                <option value="lofi">Lo-Fi Focus (Synth Bawaan)</option>
                <option value="upbeat">Upbeat Tech (Synth Bawaan)</option>
                <option value="none">Tanpa Musik Latar</option>
              </select>
            )}
          </div>

          <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-4 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-center gap-2">
                <Mic className="h-4 w-4 text-[#E5484D] shrink-0" />
                <div>
                  <span className="block text-xs font-semibold text-white">
                    Mode Dialog 2 Suara (Host A &amp; Host B)
                  </span>
                  <span className="block text-[11px] text-[#9AA4B2]">
                    Gunakan suara berbeda untuk segmen Host A dan Host B.
                  </span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(project.dialogueMode)}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    dialogueMode: e.target.checked,
                    scenes: prev.scenes.map((sc, sIdx) => ({
                      ...sc,
                      speakerRole: e.target.checked
                        ? sc.speakerRole || (sIdx % 2 === 0 ? 'A' : 'B')
                        : undefined,
                    })),
                  }))
                }
                className="h-4 w-4 accent-[#E5484D] shrink-0"
              />
            </label>

            {project.dialogueMode && (
              <div className="grid gap-2 sm:grid-cols-3 pt-1">
                <div>
                  <label className="mb-1 block text-[11px] text-[#9AA4B2]">Host B (Gemini)</label>
                  <select
                    value={hostBGeminiVoice}
                    onChange={(e) =>
                      onUpdateVoiceSettings({
                        ...voiceSettings,
                        dialogueHostB: {
                          ...voiceSettings.dialogueHostB,
                          geminiVoice: e.target.value,
                        },
                      })
                    }
                    className="w-full rounded border border-white/10 bg-[#121722] px-2 py-1.5 text-xs text-white"
                  >
                    {GEMINI_TTS_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.id} ({v.tone.split('·')[0].trim()})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#9AA4B2]">Host B (Edge)</label>
                  <select
                    value={hostBEdgeVoice}
                    onChange={(e) =>
                      onUpdateVoiceSettings({
                        ...voiceSettings,
                        dialogueHostB: {
                          ...voiceSettings.dialogueHostB,
                          edgeVoice: e.target.value,
                        },
                      })
                    }
                    className="w-full rounded border border-white/10 bg-[#121722] px-2 py-1.5 text-xs text-white"
                  >
                    {EDGE_TTS_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label.split('—')[0].trim()}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#9AA4B2]">Host B (Eleven)</label>
                  <select
                    value={hostBElevenVoice}
                    onChange={(e) =>
                      onUpdateVoiceSettings({
                        ...voiceSettings,
                        dialogueHostB: {
                          ...voiceSettings.dialogueHostB,
                          elevenLabsVoiceId: e.target.value,
                        },
                      })
                    }
                    className="w-full rounded border border-white/10 bg-[#121722] px-2 py-1.5 text-xs text-white"
                  >
                    {elevenVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label.split('—')[0].trim()}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Per-scene audio list */}
      <section className="space-y-3">
        {project.scenes.map((scene, idx) => {
          const isSpeaking = speakingSceneId === scene.id || (isPlayingPreview && previewingSceneId === scene.id);
          const isLoadingScenePreview = isLoadingPreview && previewingSceneId === scene.id;
          const isRecording = recordingSceneId === scene.id;
          const isSynth = synthesizingSceneId === scene.id;

          return (
            <div key={scene.id} className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#9AA4B2] font-mono-tabular">
                  <span className="font-semibold text-white">Scene {String(idx + 1).padStart(2, '0')}</span>
                  {project.dialogueMode && (
                    <select
                      aria-label={`Pembicara Scene ${idx + 1}`}
                      value={scene.speakerRole || (idx % 2 === 0 ? 'A' : 'B')}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          scenes: prev.scenes.map((sc) =>
                            sc.id === scene.id
                              ? { ...sc, speakerRole: e.target.value as 'A' | 'B' }
                              : sc
                          ),
                        }))
                      }
                      className="rounded border border-[#E5484D]/40 bg-[#0B0E14] px-2 py-0.5 text-[11px] font-semibold text-white"
                    >
                      <option value="A">Host A</option>
                      <option value="B">Host B</option>
                    </select>
                  )}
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
                    {activePerSceneEngine === 'voice-clone'
                      ? 'Generate Voice Clone'
                      : activePerSceneEngine === 'openai-tts'
                      ? 'Generate ChatGPT Voice'
                      : activePerSceneEngine === 'elevenlabs'
                      ? 'Generate ElevenLabs'
                      : activePerSceneEngine === 'gemini-tts'
                      ? 'Generate Gemini TTS'
                      : 'Generate Edge TTS'}
                  </button>

                  <button
                    type="button"
                    disabled={isLoadingScenePreview}
                    onClick={() => {
                      if (isSpeaking) {
                        stopSpeech();
                      } else {
                        void playRealtimePreview(
                          scene.narration,
                          scene.id,
                          scene.audioDataUrl
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isLoadingScenePreview ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                    ) : isSpeaking ? (
                      <Square className="h-3.5 w-3.5 text-[#E5484D]" />
                    ) : (
                      <Play className="h-3.5 w-3.5 text-[#E5484D]" />
                    )}
                    {isSpeaking
                      ? 'Stop'
                      : scene.audioDataUrl && scene.audioDataUrl !== 'clip-baked-audio'
                      ? 'Putar + FX'
                      : 'Pratinjau AI'}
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
