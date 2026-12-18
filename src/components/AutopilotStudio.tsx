import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clapperboard,
  Download,
  ExternalLink,
  Globe,
  ListChecks,
  Loader2,
  Mic,
  Music,
  Play,
  Scissors,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { convertVideoBlobToMp4Best } from '../services/browserFfmpeg';
import {
  buildLocalVisualPromptsFallback,
  buildViralTemplateFallback,
  extractEnglishVisualQuery,
} from '../services/geminiClient';
import {
  AI_PROVIDER_OPTIONS,
  generateScriptWithBestAi,
  generateSeoAndSocialKitsWithBestAi,
  generateVisualPromptsWithBestAi,
  OPENAI_TTS_VOICES,
} from '../services/multiAiClient';
import {
  analyzeAudioSampleForVoiceClone,
  deleteVoiceClone,
  loadVoiceClones,
  saveVoiceClone,
} from '../services/voiceCloneClient';
import { CapCutSyncStudio } from './CapCutSyncStudio';
import { optimizeProjectLocallyForFyp } from '../services/fypAnalyzer';
import { autoFixScriptPrecision } from '../services/scriptValidator';
import {
  downloadMediaItemForCanvas,
  fetchTopicRealImages,
  KnowledgeBrief,
  researchTopicKnowledge,
  searchAccurateMediaForScene,
} from '../services/knowledgeClient';
import { extractTextFromDocumentFile, extractTextFromUrl } from '../services/sourceExtractor';
import { generateVoiceoverForScene } from '../services/ttsClient';
import {
  generateHighCtrThumbnail,
  generateOfflineCanvasCard,
  renderVideoInBrowser,
} from '../services/videoRenderer';
import {
  AiProvider,
  AspectRatio,
  ColorGradePreset,
  MusicMood,
  RenderResult,
  SavedProjectRecord,
  SceneSegment,
  SceneTransitionStyle,
  ScriptProject,
  SeoPackage,
  StudioConfig,
  SubtitleStylePreset,
  VisualStyle,
  VoiceSettings,
} from '../types/studio';

interface AutopilotStudioProps {
  project: ScriptProject;
  config: StudioConfig;
  voiceSettings?: VoiceSettings;
  recentProjects?: SavedProjectRecord[];
  onUpdateConfig?: (updater: (prev: StudioConfig) => StudioConfig) => void;
  onUpdateVoiceSettings?: (next: VoiceSettings) => void;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onSetRenderResult: (res: RenderResult | null) => void;
  onUpdateSeo: (seo: SeoPackage) => void;
  onCompleteToExport: () => void;
  onOpenSettings: () => void;
  onOpenEditor: () => void;
  onOpenClipper?: () => void;
  onOpenHistory?: () => void;
  onResumeProject?: (record: SavedProjectRecord) => void;
  onStartNewProject?: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

type PipelineStepKey = 'research' | 'script' | 'voice' | 'visual' | 'render';
type StepStatus = 'idle' | 'running' | 'done';

const STARTER_TOPICS = [
  {
    label: 'Komputasi Kuantum',
    topic: 'Bagaimana komputer kuantum bekerja dan kenapa bisa memecahkan enkripsi modern',
  },
  {
    label: 'CRISPR Edit DNA',
    topic: 'Cara kerja teknologi CRISPR Cas9 dalam menyunting DNA manusia',
  },
  {
    label: '3 Kebiasaan Pagi',
    topic: '3 kesalahan kecil yang diam-diam bikin fokus kerja hancur di pagi hari',
  },
];

const DURATION_PRESETS: Array<{ value: number; label: string; hint: string }> = [
  { value: 30, label: '30 dtk', hint: 'Shorts cepat' },
  { value: 45, label: '45 dtk', hint: 'Shorts ideal' },
  { value: 60, label: '60 dtk', hint: '1 menit' },
  { value: 90, label: '90 dtk', hint: '1,5 menit' },
  { value: 180, label: '180 dtk', hint: '3 menit' },
  { value: 300, label: '300 dtk', hint: '5 menit' },
];

const VISUAL_STYLES: VisualStyle[] = [
  'Cinematic',
  'Realistic Photography',
  'Anime',
  '3D Stylized',
  'Documentary',
  'Minimalist Illustration',
  'Cyberpunk Neon',
];

type VisualSourceMode = 'hybrid' | 'factual-media';
type BatchPresetId = 'shorts-fyp' | 'youtube-edu' | 'doc-research' | 'podcast-duo';

interface BatchQueueItem {
  id: string;
  input: string;
  status: 'pending' | 'running' | 'done' | 'error';
  title?: string;
  downloadUrl?: string;
  fileName?: string;
  error?: string;
  sourcesCount?: number;
}

const BATCH_PRESETS: Record<
  BatchPresetId,
  {
    label: string;
    aspectRatio: AspectRatio;
    durationSec: number;
    tone: string;
    visualStyle: VisualStyle;
    dialogueMode: boolean;
  }
> = {
  'shorts-fyp': {
    label: 'Shorts FYP Pro (9:16 · 45s)',
    aspectRatio: '9:16',
    durationSec: 45,
    tone: 'Edukatif & Jelas',
    visualStyle: 'Cinematic',
    dialogueMode: false,
  },
  'youtube-edu': {
    label: 'YouTube Edukasi Akurat (16:9 · 90s)',
    aspectRatio: '16:9',
    durationSec: 90,
    tone: 'Edukatif & Jelas',
    visualStyle: 'Documentary',
    dialogueMode: false,
  },
  'doc-research': {
    label: 'Dokumenter Multi-Search (16:9 · 120s)',
    aspectRatio: '16:9',
    durationSec: 120,
    tone: 'Dokumenter Profesional',
    visualStyle: 'Realistic Photography',
    dialogueMode: false,
  },
  'podcast-duo': {
    label: 'Podcast 2 Host (9:16 · 60s)',
    aspectRatio: '9:16',
    durationSec: 60,
    tone: 'Santai & Komunikatif',
    visualStyle: 'Cinematic',
    dialogueMode: true,
  },
};

function measureAudioDuration(dataUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.onloadedmetadata = () => {
      resolve(Number.isFinite(audio.duration) ? Math.max(1.5, Math.round(audio.duration * 10) / 10) : 6);
    };
    audio.onerror = () => resolve(6);
    audio.src = dataUrl;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Gagal membaca berkas ke memori.'));
    reader.readAsDataURL(blob);
  });
}

let cachedImageProxyAvailable: boolean | null =
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:')
    ? false
    : null;
let pollinationsTimedOutCount = 0;

const QUICK_FORMAT_PRESETS: Array<{
  id: string;
  label: string;
  sub: string;
  aspectRatio: AspectRatio;
  durationSec: number;
  visualStyle: VisualStyle;
  dialogueMode?: boolean;
}> = [
  {
    id: 'shorts-fyp',
    label: 'Shorts Viral FYP',
    sub: '9:16 · 45 detik',
    aspectRatio: '9:16',
    durationSec: 45,
    visualStyle: 'Cinematic',
    dialogueMode: false,
  },
  {
    id: 'tiktok-reels',
    label: 'TikTok & IG Reels',
    sub: '9:16 · 60 detik',
    aspectRatio: '9:16',
    durationSec: 60,
    visualStyle: 'Cinematic',
    dialogueMode: false,
  },
  {
    id: 'yt-edu',
    label: 'YouTube Edukasi',
    sub: '16:9 · 90 detik',
    aspectRatio: '16:9',
    durationSec: 90,
    visualStyle: 'Documentary',
    dialogueMode: false,
  },
  {
    id: 'yt-deep-180',
    label: 'Bedah Tuntas 3 Menit',
    sub: '16:9 · 180 detik',
    aspectRatio: '16:9',
    durationSec: 180,
    visualStyle: 'Documentary',
    dialogueMode: false,
  },
  {
    id: 'yt-doc-300',
    label: 'Dokumenter 5 Menit',
    sub: '16:9 · 300 detik',
    aspectRatio: '16:9',
    durationSec: 300,
    visualStyle: 'Realistic Photography',
    dialogueMode: false,
  },
  {
    id: 'podcast-duo',
    label: 'Podcast 2 Suara',
    sub: '9:16 · 60 detik',
    aspectRatio: '9:16',
    durationSec: 60,
    visualStyle: 'Cinematic',
    dialogueMode: true,
  },
];

async function fetchFreeOpenImage(prompt: string, aspectRatio: AspectRatio, style: VisualStyle): Promise<string | null> {
  if (pollinationsTimedOutCount >= 2) return null;
  const w = aspectRatio === '16:9' ? 1280 : 720;
  const h = aspectRatio === '16:9' ? 720 : 1280;
  const cleanPrompt = prompt.trim().slice(0, 200);
  const encodedPrompt = encodeURIComponent(
    `${cleanPrompt}, ${style}, cinematic lighting, high detail, no text`
  );

  const seed = Math.floor(Math.random() * 999999);
  const rawUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${w}&height=${h}&seed=${seed}&nologo=true`;
  const target =
    cachedImageProxyAvailable === false
      ? rawUrl
      : `/api/image-proxy?url=${encodeURIComponent(rawUrl)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    const res = await fetch(target, { signal: controller.signal });
    clearTimeout(timer);
    if (target.startsWith('/api/image-proxy')) {
      if (res.status === 404 || res.status === 405) {
        cachedImageProxyAvailable = false;
      } else if (res.ok) {
        cachedImageProxyAvailable = true;
      }
    }
    if (!res.ok) {
      pollinationsTimedOutCount += 1;
      return null;
    }
    const blob = await res.blob();
    if (!blob.type.startsWith('image/') || blob.size < 8500) {
      pollinationsTimedOutCount += 1;
      return null;
    }
    pollinationsTimedOutCount = 0;
    return await blobToDataUrl(blob);
  } catch {
    pollinationsTimedOutCount += 1;
    return null;
  }
}

export const AutopilotStudio: React.FC<AutopilotStudioProps> = ({
  project,
  config,
  voiceSettings,
  recentProjects = [],
  onUpdateConfig,
  onUpdateVoiceSettings,
  onUpdateProject,
  onSetRenderResult,
  onUpdateSeo,
  onCompleteToExport,
  onOpenSettings,
  onOpenEditor,
  onOpenClipper,
  onOpenHistory,
  onResumeProject,
  onStartNewProject,
  onNotify,
}) => {
  const [isRunning, setIsRunning] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showBatchQueue, setShowBatchQueue] = useState(false);
  const [showCapCutStudio, setShowCapCutStudio] = useState(false);
  const [showSourceImporter, setShowSourceImporter] = useState(true);
  const [visualSourceMode, setVisualSourceMode] = useState<VisualSourceMode>('hybrid');
  const [batchTextInput, setBatchTextInput] = useState('');
  const [batchPreset, setBatchPreset] = useState<BatchPresetId>('shorts-fyp');
  const [batchAutoDownload, setBatchAutoDownload] = useState(false);
  const [batchItems, setBatchItems] = useState<BatchQueueItem[]>([]);
  const [stepStatus, setStepStatus] = useState<Record<PipelineStepKey, StepStatus>>({
    research: 'idle',
    script: 'idle',
    voice: 'idle',
    visual: 'idle',
    render: 'idle',
  });
  const [activeLog, setActiveLog] = useState('');
  const [renderPercent, setRenderPercent] = useState(0);
  const [articleUrlInput, setArticleUrlInput] = useState(project.sourceUrl || '');
  const [isExtractingSource, setIsExtractingSource] = useState(false);
  const [isCheckingFacts, setIsCheckingFacts] = useState(false);
  const [voiceClones, setVoiceClones] = useState(() => loadVoiceClones());
  const [cloneNameQuick, setCloneNameQuick] = useState('');
  const [isRecordingQuickClone, setIsRecordingQuickClone] = useState(false);
  const [isAnalyzingQuickClone, setIsAnalyzingQuickClone] = useState(false);
  const cloneRecorderRef = useRef<MediaRecorder | null>(null);
  const cloneChunksRef = useRef<Blob[]>([]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleQuickFactCheck = async () => {
    const cleanTopic = project.topic.trim();
    if (!cleanTopic || cleanTopic.length < 2) {
      onNotify('warning', 'Masukkan topik terlebih dahulu untuk dicek faktanya lintas search engine.');
      return;
    }
    setIsCheckingFacts(true);
    setStepStatus((prev) => ({ ...prev, research: 'running' }));
    setActiveLog('Menyelaraskan fakta lintas search engine (Standar Gemini · ChatGPT · Claude)...');
    try {
      const knowledge = await researchTopicKnowledge(cleanTopic, project.language, config.geminiApiKey, {
        aiProvider: config.aiProvider || 'auto',
        openaiApiKey: config.openaiApiKey,
        claudeApiKey: config.claudeApiKey,
      });
      onUpdateProject((prev) => ({
        ...prev,
        knowledgeSummary: knowledge.summary || prev.knowledgeSummary,
        references: knowledge.references.length > 0 ? knowledge.references : prev.references,
        researchObservation: knowledge.observation || prev.researchObservation,
      }));
      setStepStatus((prev) => ({ ...prev, research: 'done' }));
      const syncPct = knowledge.observation?.strictSyncScore ?? 0;
      const tier1 = knowledge.observation?.tier1Count ?? 0;
      setActiveLog(
        `Fakta sinkron (${syncPct}%): ${knowledge.keyFacts.length} fakta terverifikasi dari ${knowledge.references.length} referensi (${tier1} Tier-1).`
      );
      onNotify(
        'success',
        `Riset ketat selesai: Skor Sinkron ${syncPct}% · ${knowledge.references.length} referensi terverifikasi.`
      );
    } catch {
      setStepStatus((prev) => ({ ...prev, research: 'idle' }));
      onNotify('error', 'Gagal memverifikasi fakta topik. Coba ulangi beberapa saat lagi.');
    } finally {
      setIsCheckingFacts(false);
    }
  };

  const applySavedQuickClone = (profile: ReturnType<typeof loadVoiceClones>[number]) => {
    const updated = saveVoiceClone(profile);
    setVoiceClones(updated);
    onUpdateConfig?.((prev) => ({ ...prev, ttsProvider: 'voice-clone' }));
    if (voiceSettings && onUpdateVoiceSettings) {
      onUpdateVoiceSettings({
        ...voiceSettings,
        activeVoiceCloneId: profile.id,
        voiceCloneEq: profile.formantEq,
        edgeVoice: profile.baseEdgeVoice,
        geminiVoice: profile.baseGeminiVoice,
        rate: profile.rateFactor,
        pitch: profile.pitchFactor,
      });
    }
    onNotify(
      'success',
      `AI Voice Clone "${profile.name}" (F0 ${profile.f0Hz} Hz) aktif! Semua video autopilot kini memakai karakter suara Anda.`
    );
  };

  const handleQuickCloneUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsAnalyzingQuickClone(true);
    try {
      const profile = await analyzeAudioSampleForVoiceClone(
        file,
        cloneNameQuick.trim() || file.name.replace(/\.[^.]+$/, ''),
        project.language
      );
      applySavedQuickClone(profile);
      setCloneNameQuick('');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menganalisis sampel suara.');
    } finally {
      setIsAnalyzingQuickClone(false);
    }
  };

  const handleToggleQuickCloneRecord = async () => {
    if (isRecordingQuickClone) {
      cloneRecorderRef.current?.stop();
      setIsRecordingQuickClone(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      onNotify('error', 'Browser ini tidak mendukung perekaman mikrofon.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      cloneChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) cloneChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(cloneChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        setIsAnalyzingQuickClone(true);
        try {
          const profile = await analyzeAudioSampleForVoiceClone(
            blob,
            cloneNameQuick.trim() || `Suara Kloning ${voiceClones.length + 1}`,
            project.language
          );
          applySavedQuickClone(profile);
          setCloneNameQuick('');
        } catch (err) {
          onNotify('error', err instanceof Error ? err.message : 'Gagal memproses rekaman kloning suara.');
        } finally {
          setIsAnalyzingQuickClone(false);
        }
      };
      cloneRecorderRef.current = rec;
      rec.start();
      setIsRecordingQuickClone(true);
      onNotify('info', 'Bicara normal 5–10 detik ke mikrofon, lalu klik "Stop & Simpan Clone".');
    } catch {
      onNotify('error', 'Izin mikrofon ditolak atau perangkat mic tidak ditemukan.');
    }
  };

  const handleExtractUrl = async () => {
    if (!articleUrlInput.trim()) {
      onNotify('warning', 'Tempel tautan artikel atau blog yang ingin dijadikan video.');
      return;
    }
    setIsExtractingSource(true);
    try {
      const doc = await extractTextFromUrl(articleUrlInput);
      onUpdateProject((prev) => ({
        ...prev,
        topic: doc.title || prev.topic,
        sourceUrl: doc.sourceUrl || articleUrlInput.trim(),
        sourceTextContext: doc.text,
      }));
      onNotify(
        'success',
        `Artikel "${doc.title}" (${doc.wordCount} kata) siap dijadikan video otomatis!`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengekstrak link artikel.');
    } finally {
      setIsExtractingSource(false);
    }
  };

  const handleUploadSourceDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsExtractingSource(true);
    try {
      const doc = await extractTextFromDocumentFile(file);
      onUpdateProject((prev) => ({
        ...prev,
        topic: doc.title || prev.topic,
        sourceUrl: undefined,
        sourceTextContext: doc.text,
      }));
      onNotify(
        'success',
        `Dokumen "${file.name}" (${doc.wordCount} kata) siap dijadikan video otomatis!`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membaca dokumen PDF/TXT.');
    } finally {
      setIsExtractingSource(false);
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
      onNotify('success', `BGM kustom "${file.name}" terpasang untuk proyek ini.`);
    } catch {
      onNotify('error', 'Gagal membaca file musik latar kustom.');
    }
  };

  const executeSingleAutopilotRun = async (params: {
    baseProject: ScriptProject;
    controller: AbortController;
    unlockedAudioCtx?: AudioContext;
  }): Promise<{ project: ScriptProject; render: RenderResult; seo: SeoPackage }> => {
    const { baseProject, controller, unlockedAudioCtx } = params;
    pollinationsTimedOutCount = 0;
    let workingProject: ScriptProject = { ...baseProject };
    let cleanTopic = workingProject.topic.trim();

    if (/^https?:\/\//i.test(cleanTopic) && !workingProject.sourceTextContext?.trim()) {
      setActiveLog('Mengekstrak artikel dari URL secara otomatis...');
      try {
        const doc = await extractTextFromUrl(cleanTopic);
        cleanTopic = doc.title || cleanTopic;
        workingProject = {
          ...workingProject,
          topic: cleanTopic,
          sourceUrl: doc.sourceUrl || cleanTopic,
          sourceTextContext: doc.text,
        };
      } catch {
        // Proceed with topic search if URL fetch fails
      }
    }

    if (!cleanTopic) {
      cleanTopic = workingProject.sourceTextContext ? 'Ringkasan Artikel & Dokumen' : 'Video Edukasi';
    }

    setStepStatus({ research: 'running', script: 'idle', voice: 'idle', visual: 'idle', render: 'idle' });
    setActiveLog('Mengobservasi fakta & konsensus Multi-AI (Google, Wikidata, arXiv, Wikimedia & AI Global)...');
    let knowledge: KnowledgeBrief | undefined;
    try {
      knowledge = workingProject.sourceTextContext?.trim()
        ? undefined
        : await researchTopicKnowledge(cleanTopic, workingProject.language, config.geminiApiKey, {
            aiProvider: config.aiProvider || 'auto',
            openaiApiKey: config.openaiApiKey,
            claudeApiKey: config.claudeApiKey,
          });
      if (knowledge) {
        onUpdateProject((prev) => ({
          ...prev,
          knowledgeSummary: knowledge?.summary || prev.knowledgeSummary,
          references: knowledge?.references.length ? knowledge.references : prev.references,
          researchObservation: knowledge?.observation || prev.researchObservation,
        }));
      }
    } catch {
      knowledge = undefined;
    }
    if (controller.signal.aborted) throw new Error('Proses dibatalkan.');

    setStepStatus({ research: 'done', script: 'running', voice: 'idle', visual: 'idle', render: 'idle' });
    const aiLabel =
      AI_PROVIDER_OPTIONS.find((p) => p.id === (config.aiProvider || 'auto'))?.label || 'Multi-AI';
    setActiveLog(`Menyusun naskah fakta (${aiLabel}) + hook 3 detik, keyword visual tiap adegan, & CTA viral...`);

    const seriesContext = workingProject.seriesName?.trim()
      ? {
          seriesName: workingProject.seriesName.trim(),
          episodeNumber: workingProject.episodeNumber || 1,
          previousEpisodeSummary: workingProject.previousEpisodeSummary,
        }
      : undefined;

    const sourceContent = workingProject.sourceTextContext?.trim()
      ? {
          title: cleanTopic,
          text: workingProject.sourceTextContext,
          url: workingProject.sourceUrl,
        }
      : undefined;

    try {
      const generated = await generateScriptWithBestAi({
        config,
        topic: cleanTopic,
        aspectRatio: workingProject.aspectRatio,
        targetDurationSec: workingProject.targetDurationSec,
        tone: workingProject.tone,
        language: workingProject.language,
        knowledge,
        seriesContext,
        dialogueMode: Boolean(workingProject.dialogueMode),
        sourceContent,
      });
      workingProject = {
        ...workingProject,
        titleOptions: generated.titleOptions,
        selectedTitle: generated.titleOptions[0] || cleanTopic,
        hookHeadline: generated.hookHeadline,
        thumbnailText: generated.thumbnailText,
        ctaText: generated.ctaText,
        knowledgeSummary: generated.knowledgeSummary,
        references: generated.references,
        researchObservation: generated.researchObservation || knowledge?.observation,
        scenes: generated.scenes,
      };
    } catch {
      const fallback = buildViralTemplateFallback({
        topic: cleanTopic,
        aspectRatio: workingProject.aspectRatio,
        targetDurationSec: workingProject.targetDurationSec,
        language: workingProject.language,
        knowledge,
        seriesContext,
        dialogueMode: Boolean(workingProject.dialogueMode),
        sourceContent,
      });
      workingProject = {
        ...workingProject,
        titleOptions: fallback.titleOptions,
        selectedTitle: fallback.titleOptions[0] || cleanTopic,
        hookHeadline: fallback.hookHeadline,
        thumbnailText: fallback.thumbnailText,
        ctaText: fallback.ctaText,
        knowledgeSummary: fallback.knowledgeSummary,
        references: fallback.references,
        researchObservation: fallback.researchObservation || knowledge?.observation,
        scenes: fallback.scenes,
      };
    }

    if (controller.signal.aborted) throw new Error('Proses dibatalkan.');
    const precisionFixed = autoFixScriptPrecision(workingProject);
    const fypTight = optimizeProjectLocallyForFyp(precisionFixed.project);
    workingProject = fypTight.project;
    onUpdateProject(() => workingProject);
    setStepStatus({ research: 'done', script: 'done', voice: 'running', visual: 'idle', render: 'idle' });

    // STEP 2: AI VOICEOVER & VOICE CLONING
    const savedClones = loadVoiceClones();
    const activeClone =
      savedClones.find((c) => c.id === voiceSettings?.activeVoiceCloneId) || savedClones[0] || null;
    const effectiveVoiceCloneEq =
      config.ttsProvider === 'voice-clone' && activeClone
        ? activeClone.formantEq
        : voiceSettings?.voiceCloneEq;

    setActiveLog(
      config.ttsProvider === 'voice-clone' && activeClone
        ? `Menghasilkan suara kloning "${activeClone.name}" (${activeClone.f0Hz} Hz) & memangkas jeda...`
        : config.ttsProvider === 'openai-tts'
        ? `Menghasilkan ChatGPT Smart Voice (${voiceSettings?.openaiVoice || config.openaiTtsVoice || 'coral'})...`
        : 'Menghasilkan suara narator AI gratis & memangkas jeda kosong...'
    );
    const voicedScenes: SceneSegment[] = [];
    for (let i = 0; i < workingProject.scenes.length; i++) {
      if (controller.signal.aborted) throw new Error('Proses dibatalkan.');
      const sc = workingProject.scenes[i];
      const isHostB = Boolean(workingProject.dialogueMode) && sc.speakerRole === 'B';
      const hostB = voiceSettings?.dialogueHostB;
      setActiveLog(
        `Menghasilkan suara ${
          workingProject.dialogueMode ? (isHostB ? 'Host B' : 'Host A') : 'narasi'
        } segmen ${i + 1}/${workingProject.scenes.length}...`
      );
      const nextScene = await generateVoiceoverForScene({
        scene: sc,
        index: i,
        language: workingProject.language,
        geminiApiKey: config.geminiApiKey,
        geminiVoice: isHostB ? hostB?.geminiVoice || 'Puck' : voiceSettings?.geminiVoice,
        ttsProvider: config.ttsProvider,
        openaiApiKey: config.openaiApiKey,
        openaiVoice: voiceSettings?.openaiVoice || config.openaiTtsVoice || 'coral',
        voiceCloneProfile: config.ttsProvider === 'voice-clone' ? activeClone : null,
        elevenLabsApiKey: config.elevenLabsApiKey,
        elevenLabsModel: config.elevenLabsModel,
        externalTtsApiKey: config.externalTtsApiKey,
        edgeVoice: isHostB ? hostB?.edgeVoice || 'id-ID-ArdiNeural' : voiceSettings?.edgeVoice,
        elevenLabsVoiceId: isHostB ? hostB?.elevenLabsVoiceId || voiceSettings?.elevenLabsVoiceId : voiceSettings?.elevenLabsVoiceId,
        elevenLabsStability: voiceSettings?.elevenLabsStability,
        elevenLabsSimilarity: voiceSettings?.elevenLabsSimilarity,
        elevenLabsStyle: voiceSettings?.elevenLabsStyle,
        rate: isHostB ? hostB?.rate ?? voiceSettings?.rate : voiceSettings?.rate,
        pitch: isHostB ? hostB?.pitch ?? voiceSettings?.pitch : voiceSettings?.pitch,
        requireBakeableAudio: true,
      });
      voicedScenes.push(nextScene);
    }

    workingProject = { ...workingProject, scenes: voicedScenes };
    onUpdateProject(() => workingProject);
    setStepStatus({ research: 'done', script: 'done', voice: 'done', visual: 'running', render: 'idle' });

    // STEP 3: PER-SCENE TOPIC-ACCURATE VISUAL PROMPTS, MEDIA MATCHING & HIGH-CTR THUMBNAIL
    setActiveLog('Menyusun kata kunci visual bahasa Inggris & mencocokkan adegan 1-per-1 agar 100% nyambung...');
    try {
      const prompts = await generateVisualPromptsWithBestAi({
        config,
        topic: cleanTopic,
        aspectRatio: workingProject.aspectRatio,
        visualStyle: workingProject.visualStyle,
        scenes: workingProject.scenes,
      });
      workingProject = {
        ...workingProject,
        scenes: workingProject.scenes.map((s, idx) => {
          const hit = prompts.find((p) => p.id === s.id) ?? prompts[idx];
          return {
            ...s,
            visualPrompt: hit?.visualPrompt || s.visualPrompt,
            visualSearchQuery: hit?.visualSearchQuery || s.visualSearchQuery,
          };
        }),
      };
    } catch {
      // Fallback below
    }
    if (workingProject.scenes.some((s) => !s.visualPrompt?.trim())) {
      const localPrompts = buildLocalVisualPromptsFallback({
        topic: cleanTopic,
        aspectRatio: workingProject.aspectRatio,
        visualStyle: workingProject.visualStyle,
        scenes: workingProject.scenes,
      });
      workingProject = {
        ...workingProject,
        scenes: workingProject.scenes.map((s, idx) => {
          if (s.visualPrompt?.trim()) return s;
          const hit = localPrompts.find((p) => p.id === s.id) ?? localPrompts[idx];
          return hit?.visualPrompt ? { ...s, visualPrompt: hit.visualPrompt } : s;
        }),
      };
    }

    setActiveLog(`Mencari footage & gambar spesifik untuk ${workingProject.scenes.length} adegan...`);
    const visualScenes: SceneSegment[] = [...workingProject.scenes];
    const usedMediaUrls = new Set<string>();
    const usedWikiUrls = new Set<string>();
    const topicEnglish = extractEnglishVisualQuery(cleanTopic);
    const wikiQuery = (
      knowledge?.englishQuery ||
      visualScenes[0]?.visualSearchQuery ||
      topicEnglish ||
      cleanTopic
    ).trim();
    const fallbackWikiImagesPromise = fetchTopicRealImages(wikiQuery).catch(() => [] as string[]);

    for (let i = 0; i < visualScenes.length; i++) {
      if (controller.signal.aborted) throw new Error('Proses dibatalkan.');
      const sc = visualScenes[i];
      if (sc.videoDataUrl || (sc.imageDataUrl && sc.imageSource !== 'canvas-card')) {
        continue;
      }

      const sceneSearchQuery = (
        sc.visualSearchQuery ||
        extractEnglishVisualQuery(`${sc.narration} ${sc.visualHint}`, topicEnglish) ||
        wikiQuery
      ).trim();
      const promptText =
        sc.visualPrompt?.trim() ||
        `${workingProject.visualStyle} scene clearly depicting ${sceneSearchQuery}`;

      const preferAiArtThisScene = visualSourceMode === 'hybrid' && i % 3 === 1 && pollinationsTimedOutCount < 2;

      if (preferAiArtThisScene) {
        const openImg = await fetchFreeOpenImage(
          promptText,
          workingProject.aspectRatio,
          workingProject.visualStyle
        );
        if (openImg) {
          visualScenes[i] = {
            ...sc,
            visualPrompt: promptText,
            visualSearchQuery: sceneSearchQuery,
            imageDataUrl: openImg,
            imageSource: 'pollinations',
          };
          continue;
        }
      }

      // Primary fast factual media matching (Openverse CC + Wikimedia Commons + Wikipedia + NASA + Internet Archive)
      const sceneMatches = await searchAccurateMediaForScene(
        sceneSearchQuery,
        workingProject.aspectRatio,
        true,
        cleanTopic,
        sc.narration
      ).catch(() => []);
      const freshCandidate = sceneMatches.find((m) => !usedMediaUrls.has(m.url));
      if (freshCandidate) {
        usedMediaUrls.add(freshCandidate.url);
        const downloaded = await downloadMediaItemForCanvas(freshCandidate).catch(() => null);
        if (downloaded?.dataUrl) {
          if (downloaded.mediaType === 'video') {
            visualScenes[i] = {
              ...sc,
              visualPrompt: promptText,
              visualSearchQuery: sceneSearchQuery,
              videoDataUrl: downloaded.dataUrl,
              videoBlob: downloaded.blob,
              videoFileName: `${freshCandidate.source}: ${freshCandidate.title}`,
              imageSource: 'uploaded',
            };
          } else {
            visualScenes[i] = {
              ...sc,
              visualPrompt: promptText,
              visualSearchQuery: sceneSearchQuery,
              imageDataUrl: downloaded.dataUrl,
              imageSource: 'uploaded',
            };
          }
          continue;
        }
      }

      if (!preferAiArtThisScene && pollinationsTimedOutCount < 2) {
        const openImg = await fetchFreeOpenImage(
          promptText,
          workingProject.aspectRatio,
          workingProject.visualStyle
        );
        if (openImg) {
          visualScenes[i] = {
            ...sc,
            visualPrompt: promptText,
            visualSearchQuery: sceneSearchQuery,
            imageDataUrl: openImg,
            imageSource: 'pollinations',
          };
          continue;
        }
      }

      const repeatCandidate = sceneMatches[0];
      if (repeatCandidate) {
        const downloaded = await downloadMediaItemForCanvas(repeatCandidate).catch(() => null);
        if (downloaded?.dataUrl) {
          if (downloaded.mediaType === 'video') {
            visualScenes[i] = {
              ...sc,
              visualPrompt: promptText,
              visualSearchQuery: sceneSearchQuery,
              videoDataUrl: downloaded.dataUrl,
              videoBlob: downloaded.blob,
              videoFileName: `${repeatCandidate.source}: ${repeatCandidate.title}`,
              imageSource: 'uploaded',
            };
          } else {
            visualScenes[i] = {
              ...sc,
              visualPrompt: promptText,
              visualSearchQuery: sceneSearchQuery,
              imageDataUrl: downloaded.dataUrl,
              imageSource: 'uploaded',
            };
          }
          continue;
        }
      }

      const wikiImages = await fallbackWikiImagesPromise;
      const unusedWiki = wikiImages.find((u) => !usedWikiUrls.has(u));
      if (unusedWiki) {
        usedWikiUrls.add(unusedWiki);
        visualScenes[i] = {
          ...sc,
          visualPrompt: promptText,
          visualSearchQuery: sceneSearchQuery,
          imageDataUrl: unusedWiki,
          imageSource: 'pollinations',
        };
        continue;
      }

      const offlineCard = generateOfflineCanvasCard(sc, i, workingProject.aspectRatio);
      visualScenes[i] = {
        ...sc,
        visualPrompt: promptText,
        visualSearchQuery: sceneSearchQuery,
        imageDataUrl: offlineCard,
        imageSource: 'canvas-card',
      };
    }

    setActiveLog('Merancang Thumbnail high-CTR & Kit Viral (YouTube, TikTok, IG Reels, FB)...');
    const thumbUrl = await generateHighCtrThumbnail({
      aspectRatio: workingProject.aspectRatio,
      thumbnailText: workingProject.thumbnailText,
      title: workingProject.selectedTitle,
      backgroundImageUrl: visualScenes[0]?.imageDataUrl,
    });

    workingProject = {
      ...workingProject,
      scenes: visualScenes,
      thumbnailDataUrl: thumbUrl,
    };
    onUpdateProject(() => workingProject);

    const seoPkg = await generateSeoAndSocialKitsWithBestAi({
      config,
      topic: cleanTopic,
      selectedTitle: workingProject.selectedTitle,
      aspectRatio: workingProject.aspectRatio,
      language: workingProject.language,
      hookHeadline: workingProject.hookHeadline,
      scenes: workingProject.scenes,
      references: workingProject.references,
    });
    onUpdateSeo(seoPkg);

    setStepStatus({ research: 'done', script: 'done', voice: 'done', visual: 'done', render: 'running' });

    if (!canvasRef.current) throw new Error('Canvas render tidak siap.');
    setActiveLog('Merender video lengkap (Audio -14 LUFS · Subtitle · Sitasi Sumber · CTA)...');
    const rendered = await renderVideoInBrowser({
      scenes: workingProject.scenes,
      aspectRatio: workingProject.aspectRatio,
      canvasEl: canvasRef.current,
      audioContext: unlockedAudioCtx,
      signal: controller.signal,
      options: {
        fps: 30,
        resolution: '720p',
        enableKenBurns: true,
        enableCrossfade: workingProject.transitionStyle !== 'none',
        transitionStyle: workingProject.transitionStyle || 'auto',
        transitionDurationSec: workingProject.transitionDurationSec || 0.6,
        showSubtitles: true,
        subtitlePosition: workingProject.aspectRatio === '9:16' ? 'center' : 'bottom',
        subtitleFontSize: workingProject.aspectRatio === '9:16' ? 'lg' : 'md',
        subtitleStyle: workingProject.subtitleStyle || 'karaoke-pill',
        colorGrade: workingProject.colorGrade || 'vivid-shorts',
        channelWatermark: workingProject.channelWatermark || '',
        showChapterIntro: true,
        showSourceCitations: true,
        normalizeLoudness: true,
        references: workingProject.references,
        showHookBanner: true,
        showSubscribeCta: true,
        musicMood: workingProject.musicMood,
        customBgmDataUrl: workingProject.customBgmDataUrl,
        customBgmName: workingProject.customBgmName,
        hookHeadline: workingProject.hookHeadline,
        ctaText: workingProject.ctaText,
        audioFx: voiceSettings || effectiveVoiceCloneEq
          ? {
              reverbPreset: voiceSettings?.reverbPreset,
              reverbMix: voiceSettings?.reverbMix,
              autoDucking: voiceSettings?.autoDucking,
              duckingDepth: voiceSettings?.duckingDepth,
              voiceEqPreset: voiceSettings?.voiceEqPreset,
              bgmVolume: voiceSettings?.bgmVolume,
              transitionSfx: voiceSettings?.transitionSfx,
              voiceCloneEq: effectiveVoiceCloneEq,
            }
          : undefined,
      },
      onProgress: (info) => {
        setRenderPercent(info.percent);
        setActiveLog(
          `Merender adegan ${info.currentSceneIndex + 1}/${info.totalScenes} (${info.elapsedSec.toFixed(1)}s / ${info.totalSec.toFixed(1)}s)`
        );
      },
    });

    let finalRendered = rendered;
    if (!rendered.mimeType.includes('mp4')) {
      try {
        setActiveLog('Mengemas 1 file MP4 terpadu (Suara Narator + Subtitle + BGM + SFX)...');
        const mp4Blob = await convertVideoBlobToMp4Best(rendered.blob, (pct) => {
          setActiveLog(`Mengemas 1 file MP4 terpadu (${pct}%)...`);
        });
        const mp4Url = URL.createObjectURL(mp4Blob);
        URL.revokeObjectURL(rendered.url);
        finalRendered = {
          ...rendered,
          blob: mp4Blob,
          url: mp4Url,
          mimeType: 'video/mp4',
          sizeBytes: mp4Blob.size,
        };
      } catch {
        // Keep WebM cleanly if server/wasm transcoding unavailable
      }
    }

    onSetRenderResult(finalRendered);
    setStepStatus({ research: 'done', script: 'done', voice: 'done', visual: 'done', render: 'done' });
    return { project: workingProject, render: finalRendered, seo: seoPkg };
  };

  const handleRunAutopilot = async () => {
    const cleanTopic = project.topic.trim() || (project.sourceTextContext ? 'Ringkasan Artikel & Dokumen' : '');
    if (!cleanTopic) {
      onNotify('warning', 'Masukkan topik, tempel link artikel, atau unggah PDF sebelum menjalankan AI Autopilot.');
      return;
    }

    let unlockedAudioCtx: AudioContext | undefined;
    try {
      unlockedAudioCtx = new AudioContext();
      if (unlockedAudioCtx.state === 'suspended') {
        void unlockedAudioCtx.resume();
      }
    } catch {
      unlockedAudioCtx = undefined;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    setRenderPercent(0);

    try {
      const { render: finalRendered } = await executeSingleAutopilotRun({
        baseProject: { ...project, topic: cleanTopic },
        controller,
        unlockedAudioCtx,
      });

      if (finalRendered.hasBakedVoice === false) {
        onNotify(
          'warning',
          'Video selesai dirender dengan musik latar & subtitle, tetapi suara narasi belum tertanam karena engine TTS tidak aktif di host ini. Isi Gemini/ElevenLabs Key di Layanan & Key atau rekam/unggah suara di Tahap 2 agar file unduhan bersuara.'
        );
      } else {
        onNotify(
          'success',
          `Semua tahap selesai! 1 file ${finalRendered.mimeType.includes('mp4') ? '.MP4' : '.WebM'} terpadu siap disimpan (${finalRendered.verifiedSourceCount || 0} sumber terverifikasi)!`
        );
      }
      onCompleteToExport();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Terjadi kendala saat menjalankan AI Autopilot.';
      onNotify('error', msg);
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const handleRunBatchQueue = async () => {
    const lines = batchTextInput
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 3)
      .slice(0, 10);

    if (lines.length === 0) {
      onNotify('warning', 'Masukkan minimal 1 topik atau URL artikel per baris pada Antrean Batch.');
      return;
    }

    const preset = BATCH_PRESETS[batchPreset];
    const initialQueue: BatchQueueItem[] = lines.map((line, i) => ({
      id: `batch-${Date.now()}-${i}`,
      input: line,
      status: 'pending',
    }));
    setBatchItems(initialQueue);

    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    setRenderPercent(0);

    let doneCount = 0;
    try {
      for (let i = 0; i < initialQueue.length; i++) {
        if (controller.signal.aborted) break;
        const item = initialQueue[i];
        setBatchItems((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'running', error: undefined } : q))
        );

        let unlockedAudioCtx: AudioContext | undefined;
        try {
          unlockedAudioCtx = new AudioContext();
          if (unlockedAudioCtx.state === 'suspended') void unlockedAudioCtx.resume();
        } catch {
          unlockedAudioCtx = undefined;
        }

        const batchProject: ScriptProject = {
          ...project,
          id: `batch-${Date.now()}-${i}`,
          topic: item.input,
          sourceUrl: /^https?:\/\//i.test(item.input) ? item.input : undefined,
          sourceTextContext: undefined,
          aspectRatio: preset.aspectRatio,
          targetDurationSec: preset.durationSec,
          tone: preset.tone,
          visualStyle: preset.visualStyle,
          dialogueMode: preset.dialogueMode,
          scenes: [],
          titleOptions: [],
          selectedTitle: '',
          references: [],
          researchObservation: undefined,
          thumbnailDataUrl: undefined,
        };

        try {
          const result = await executeSingleAutopilotRun({
            baseProject: batchProject,
            controller,
            unlockedAudioCtx,
          });
          doneCount += 1;
          const ext = result.render.mimeType.includes('mp4') ? 'mp4' : 'webm';
          const safeSlug = (result.project.selectedTitle || item.input)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .slice(0, 42);
          const fileName = `${safeSlug || `batch-video-${i + 1}`}.${ext}`;

          if (batchAutoDownload) {
            const a = document.createElement('a');
            a.href = result.render.url;
            a.download = fileName;
            a.click();
          }

          setBatchItems((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'done',
                    title: result.project.selectedTitle || item.input,
                    downloadUrl: result.render.url,
                    fileName,
                    sourcesCount: result.render.verifiedSourceCount || 0,
                  }
                : q
            )
          );
        } catch (err) {
          if (controller.signal.aborted) break;
          setBatchItems((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'error',
                    error: err instanceof Error ? err.message : 'Gagal memproduksi video.',
                  }
                : q
            )
          );
        }
      }

      if (doneCount > 0) {
        onNotify(
          'success',
          `Antrean Otomatisasi selesai: ${doneCount}/${initialQueue.length} video terpadu berhasil dibuat dan tersimpan ke Riwayat!`
        );
      }
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const pipelineSteps: Array<{ key: PipelineStepKey; title: string; subtitle: string }> = [
    { key: 'research', title: '01. Riset & Fakta Topik', subtitle: 'Mengumpulkan data & konteks relevan' },
    { key: 'script', title: '02. Naskah Sesuai Durasi', subtitle: 'Hook, struktur inti & penutup terukur' },
    { key: 'voice', title: '03. Narasi Suara AI', subtitle: 'Voiceover otomatis & penyelarasan tempo' },
    { key: 'visual', title: '04. Visual & Media Adegan', subtitle: 'Pencocokan gambar & klip per segmen' },
    { key: 'render', title: '05. Render MP4 Siap Upload', subtitle: 'Video terpadu, subtitle & metadata' },
  ];

  const activeCloneProfile =
    voiceClones.find((c) => c.id === voiceSettings?.activeVoiceCloneId) ||
    voiceClones[0] ||
    null;

  return (
    <div className="space-y-6">
      {/* Studio Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-[26px]">
            Studio Produksi Video Otomatis (100% Gratis &amp; Layak FYP)
          </h1>
          <p className="mt-1.5 text-sm text-[#94A0B2]">
            Tulis ide, link artikel, atau PDF Anda — lalu Multi-AI (Gemini, ChatGPT, Claude) meriset fakta, membuat Voice Clone/Narasi, mencocokkan visual akurat, dan mengekspor 1 file MP4 siap upload ke YouTube, TikTok, IG &amp; FB.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onStartNewProject && (
            <button
              type="button"
              onClick={onStartNewProject}
              disabled={isRunning}
              className="rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs font-medium text-[#EDF0F5] transition-colors hover:bg-[#181E2C] disabled:opacity-50 whitespace-nowrap"
            >
              + Proyek Baru
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCapCutStudio((v) => !v)}
            disabled={isRunning}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showCapCutStudio
                ? 'border-[#E5484D] bg-[#E5484D]/15 text-white'
                : 'border-white/10 bg-[#121722] text-[#EDF0F5] hover:bg-[#181E2C]'
            }`}
          >
            <Clapperboard className="h-3.5 w-3.5 text-[#E5484D]" />
            CapCut Text-to-Video
          </button>
          {onOpenClipper && (
            <button
              type="button"
              onClick={onOpenClipper}
              disabled={isRunning}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs font-medium text-[#EDF0F5] transition-colors hover:bg-[#181E2C] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Scissors className="h-3.5 w-3.5 text-[#E5484D]" />
              Auto-Clipper AI
            </button>
          )}
          <button
            type="button"
            onClick={onOpenEditor}
            disabled={isRunning}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs font-medium text-[#EDF0F5] transition-colors hover:bg-[#181E2C] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#94A0B2]" />
            Editor Tahap
          </button>
        </div>
      </div>

      {/* Compact Recent Projects Strip */}
      {recentProjects.length > 0 && onResumeProject && onOpenHistory && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#121722] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#94A0B2]">Terakhir dibuka:</span>
            {recentProjects.slice(0, 3).map((rec) => {
              const label = rec.project.selectedTitle || rec.project.topic || 'Proyek Tanpa Judul';
              const sLabel = rec.seriesName || rec.project.seriesName;
              const epLabel = rec.episodeNumber || rec.project.episodeNumber;
              return (
                <button
                  key={rec.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => onResumeProject(rec)}
                  className="rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-left text-xs text-[#EDF0F5] hover:border-white/25 hover:text-white transition-colors max-w-[230px] truncate"
                >
                  {sLabel ? `[${sLabel} Ep ${epLabel || 1}] ` : ''}
                  {label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onOpenHistory}
            className="text-xs font-medium text-[#E5484D] hover:underline whitespace-nowrap"
          >
            Lihat Semua →
          </button>
        </div>
      )}

      {/* Main Two-Column Studio Workspace */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left: Clean Express Studio */}
        <section className="lg:col-span-7 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-6">
          {project.seriesName && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5484D]/35 bg-[#0B0E14] px-4 py-2.5 text-xs">
              <div>
                <p className="font-medium text-white">
                  Seri Aktif: {project.seriesName} · Episode {project.episodeNumber || 1}
                </p>
                {project.previousEpisodeSummary && (
                  <p className="mt-0.5 text-[#94A0B2]">
                    Kelanjutan dari: {project.previousEpisodeSummary}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    seriesName: undefined,
                    episodeNumber: undefined,
                    previousEpisodeSummary: undefined,
                  }))
                }
                className="text-[#94A0B2] underline underline-offset-2 hover:text-white whitespace-nowrap"
              >
                Lepas Seri
              </button>
            </div>
          )}

          {/* Section 1: Topic */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="autopilot-topic" className="text-sm font-medium text-white">
                1. Ide atau Topik Video
              </label>
              <button
                type="button"
                onClick={() => setShowSourceImporter((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A0B2] hover:text-white whitespace-nowrap"
              >
                <Globe className="h-3.5 w-3.5 text-[#E5484D]" />
                {showSourceImporter ? 'Tutup Impor Sumber' : 'Impor Link / PDF'}
              </button>
            </div>

            <textarea
              id="autopilot-topic"
              rows={3}
              disabled={isRunning}
              value={project.topic}
              onChange={(e) => onUpdateProject((prev) => ({ ...prev, topic: e.target.value }))}
              placeholder="Contoh: 3 kebiasaan pagi 5 menit yang bikin fokus kerja meningkat drastis..."
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-4 py-3 text-sm text-white placeholder-[#667285] focus:border-[#E5484D] focus:outline-none transition-colors"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-[#667285] mr-1">Contoh:</span>
                {STARTER_TOPICS.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    disabled={isRunning || isCheckingFacts}
                    onClick={() => onUpdateProject((prev) => ({ ...prev, topic: sample.topic }))}
                    className="rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-xs text-[#94A0B2] hover:border-white/25 hover:text-white transition-colors"
                  >
                    {sample.label}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={isRunning || isCheckingFacts || !project.topic.trim()}
                  onClick={handleQuickFactCheck}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors"
                >
                  {isCheckingFacts ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3 w-3" />
                  )}
                  Cek Fakta &amp; Riset
                </button>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-[#94A0B2] cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={Boolean(project.dialogueMode)}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      dialogueMode: e.target.checked,
                    }))
                  }
                  className="h-3.5 w-3.5 rounded accent-[#E5484D]"
                />
                <Mic className="h-3.5 w-3.5 text-[#94A0B2]" />
                <span>Dialog 2 Suara (Podcast)</span>
              </label>
            </div>

            {/* Collapsible Link / PDF Importer */}
            {(showSourceImporter || Boolean(project.sourceTextContext)) && (
              <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#EDF0F5]">
                    Konversi Link Artikel atau Dokumen PDF/TXT
                  </span>
                  {project.sourceTextContext && (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          sourceUrl: undefined,
                          sourceTextContext: undefined,
                        }))
                      }
                      className="inline-flex items-center gap-1 text-[11px] text-[#94A0B2] hover:text-white whitespace-nowrap"
                    >
                      <X className="h-3 w-3" />
                      Hapus Sumber
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <input
                    type="url"
                    aria-label="Tautan Artikel atau Blog"
                    disabled={isRunning || isExtractingSource}
                    value={articleUrlInput}
                    onChange={(e) => setArticleUrlInput(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 min-w-[180px] rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white placeholder-[#667285] focus:border-[#E5484D] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isRunning || isExtractingSource}
                    onClick={handleExtractUrl}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isExtractingSource ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Globe className="h-3.5 w-3.5 text-[#E5484D]" />
                    )}
                    Ambil Artikel
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0">
                    <Upload className="h-3.5 w-3.5 text-[#E5484D]" />
                    Upload PDF/TXT
                    <input
                      type="file"
                      accept=".pdf,.txt,.md,application/pdf,text/plain"
                      disabled={isRunning || isExtractingSource}
                      onChange={handleUploadSourceDoc}
                      className="hidden"
                    />
                  </label>
                </div>

                {project.sourceTextContext && (
                  <p className="text-[11px] font-mono-tabular text-emerald-400">
                    Dokumen siap: {project.sourceTextContext.split(/\s+/).filter(Boolean).length} kata akan dirangkum ke video.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Section 2: Quick Format Presets, Aspect Ratio, Duration, Visual & Multi-AI + Voice Clone */}
          <div className="space-y-5 border-t border-white/10 pt-5">
            {/* Quick 1-Click Format Presets */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-white">
                  2. Pilih Format Video (1 Klik) &amp; Durasi Target
                </span>
                <span className="font-mono-tabular text-xs text-[#EDF0F5]">
                  {project.aspectRatio} · {project.targetDurationSec} detik
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {QUICK_FORMAT_PRESETS.map((preset) => {
                  const active =
                    project.aspectRatio === preset.aspectRatio &&
                    project.targetDurationSec === preset.durationSec &&
                    Boolean(project.dialogueMode) === Boolean(preset.dialogueMode);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          aspectRatio: preset.aspectRatio,
                          targetDurationSec: preset.durationSec,
                          visualStyle: preset.visualStyle,
                          dialogueMode: Boolean(preset.dialogueMode),
                        }))
                      }
                      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                        active
                          ? 'border-[#E5484D] bg-[#E5484D]/15 text-white'
                          : 'border-white/10 bg-[#0B0E14] text-[#94A0B2] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <p className="text-xs font-semibold text-white truncate">{preset.label}</p>
                      <p className="mt-0.5 font-mono-tabular text-[11px] text-[#94A0B2]">{preset.sub}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-12">
              {/* Ratio */}
              <div className="sm:col-span-5">
                <span className="mb-2 block text-xs font-medium text-[#94A0B2]">
                  Rasio Layar
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { ratio: '9:16', title: '9:16 Vertical', sub: 'Shorts / TikTok / Reels' },
                      { ratio: '16:9', title: '16:9 Wide', sub: 'YouTube Reguler' },
                    ] as const
                  ).map((item) => {
                    const active = project.aspectRatio === item.ratio;
                    return (
                      <button
                        key={item.ratio}
                        type="button"
                        disabled={isRunning}
                        onClick={() =>
                          onUpdateProject((prev) => ({
                            ...prev,
                            aspectRatio: item.ratio,
                          }))
                        }
                        className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                          active
                            ? 'border-[#E5484D] bg-[#181E2C] text-white'
                            : 'border-white/10 bg-[#0B0E14] text-[#94A0B2] hover:border-white/25 hover:text-white'
                        }`}
                      >
                        <p className="text-xs font-medium text-white whitespace-nowrap">{item.title}</p>
                        <p className="text-[11px] text-[#94A0B2] truncate">{item.sub}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Duration Presets (Independent & Exact!) */}
              <div className="sm:col-span-7">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-[#94A0B2]">
                    Durasi Video Target (Dikunci Tepat)
                  </span>
                  <span className="font-mono-tabular text-[11px] text-emerald-300">
                    {project.targetDurationSec} detik
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                  {DURATION_PRESETS.map((dur) => {
                    const active = project.targetDurationSec === dur.value;
                    return (
                      <button
                        key={dur.value}
                        type="button"
                        disabled={isRunning}
                        title={dur.hint}
                        onClick={() =>
                          onUpdateProject((prev) => ({
                            ...prev,
                            targetDurationSec: dur.value,
                          }))
                        }
                        className={`rounded-lg border px-2 py-2.5 text-center font-mono-tabular text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-[#E5484D] bg-[#E5484D]/15 text-white'
                            : 'border-white/10 bg-[#0B0E14] text-[#94A0B2] hover:border-white/25 hover:text-white'
                        }`}
                      >
                        {dur.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Dialogue 2 Suara Card */}
            <label className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] p-3.5 cursor-pointer hover:border-white/25 transition-colors">
              <div className="flex items-start gap-2.5">
                <Mic className="h-4 w-4 text-[#E5484D] mt-0.5 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-white">
                    Mode Dialog 2 Suara (Podcast Host A &amp; Host B Bergantian)
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#94A0B2]">
                    Naskah otomatis dibuat sebagai obrolan dinamis dua pembawa acara (suara pria &amp; wanita berbeda) agar retensi penonton meningkat.
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                disabled={isRunning}
                checked={Boolean(project.dialogueMode)}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    dialogueMode: e.target.checked,
                  }))
                }
                className="h-4 w-4 shrink-0 accent-[#E5484D]"
              />
            </label>

            {/* Visual Strategy Selector Cards */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#94A0B2]">
                Strategi Pemilihan Visual &amp; Footage Otomatis
              </span>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {(
                  [
                    {
                      id: 'hybrid',
                      title: 'Hibrid Cerdas (Media Nyata + AI Art)',
                      desc: 'Kombinasi foto Openverse CC, Wikimedia, klip NASA/Archive & ilustrasi AI sesuai narasi tiap beat.',
                    },
                    {
                      id: 'factual-media',
                      title: 'Prioritas 100% Media Nyata (Dokumenter)',
                      desc: 'Memprioritaskan foto & video asli terverifikasi untuk setiap segmen tanpa gambar sintetis.',
                    },
                  ] as const
                ).map((mode) => {
                  const active = visualSourceMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() => setVisualSourceMode(mode.id)}
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        active
                          ? 'border-[#E5484D] bg-[#181E2C] text-white'
                          : 'border-white/10 bg-[#0B0E14] text-[#94A0B2] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <p className="text-xs font-semibold text-white">{mode.title}</p>
                      <p className="mt-1 text-[11px] text-[#94A0B2] leading-snug">{mode.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Otak AI Penulis & Riset Cards (Gemini + ChatGPT + Claude + Free AI) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#94A0B2]">
                  Otak AI Penulis &amp; Riset Fakta (Gemini · ChatGPT · Claude · Free AI)
                </span>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="text-[11px] text-[#E5484D] hover:underline whitespace-nowrap"
                >
                  Atur Model &amp; Key Opsional
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {AI_PROVIDER_OPTIONS.map((opt) => {
                  const active = (config.aiProvider || 'auto') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() =>
                        onUpdateConfig?.((prev) => ({
                          ...prev,
                          aiProvider: opt.id as AiProvider,
                        }))
                      }
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        active
                          ? 'border-[#E5484D] bg-[#181E2C] text-white'
                          : 'border-white/10 bg-[#0B0E14] text-[#94A0B2] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-white truncate">{opt.label}</span>
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-[#EDF0F5] shrink-0">
                          {opt.badge}
                        </span>
                      </div>
                      <p className="mt-1 text-[10px] text-[#94A0B2] line-clamp-2">{opt.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mesin Suara & AI Voice Cloning */}
            <div className="space-y-3 rounded-lg border border-white/10 bg-[#0B0E14] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="autopilot-tts-provider" className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#E5484D]" />
                  Mesin Suara Narator &amp; AI Voice Cloning
                </label>
                {activeCloneProfile && (
                  <span className="font-mono-tabular text-[11px] text-emerald-300">
                    Profil Clone Aktif: {activeCloneProfile.name} ({activeCloneProfile.f0Hz} Hz)
                  </span>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <select
                  id="autopilot-tts-provider"
                  disabled={isRunning}
                  value={config.ttsProvider}
                  onChange={(e) =>
                    onUpdateConfig?.((prev) => ({
                      ...prev,
                      ttsProvider: e.target.value as StudioConfig['ttsProvider'],
                    }))
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs font-medium text-white focus:border-[#E5484D] focus:outline-none"
                >
                  <option value="edge-tts">Edge Neural Studio (100% Gratis &amp; Jernih)</option>
                  <option value="voice-clone">
                    {activeCloneProfile
                      ? `AI Voice Clone: ${activeCloneProfile.name} (Gratis)`
                      : 'AI Voice Cloning (Rekam/Upload Suara Anda)'}
                  </option>
                  <option value="openai-tts">ChatGPT Smart Voice (OpenAI / Gratis Fallback)</option>
                  <option value="gemini-tts">Gemini 3.8 Native TTS (Gratis Key AI Studio)</option>
                  <option value="elevenlabs">ElevenLabs Studio (Opsional Key)</option>
                </select>

                {config.ttsProvider === 'openai-tts' && (
                  <select
                    aria-label="Pilih Suara ChatGPT"
                    disabled={isRunning}
                    value={voiceSettings?.openaiVoice || config.openaiTtsVoice || 'coral'}
                    onChange={(e) => {
                      const nextV = e.target.value;
                      onUpdateConfig?.((prev) => ({ ...prev, openaiTtsVoice: nextV }));
                      if (voiceSettings && onUpdateVoiceSettings) {
                        onUpdateVoiceSettings({ ...voiceSettings, openaiVoice: nextV });
                      }
                    }}
                    className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs font-medium text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    {OPENAI_TTS_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                )}

                {config.ttsProvider !== 'openai-tts' && (
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() =>
                      onUpdateConfig?.((prev) => ({ ...prev, ttsProvider: 'voice-clone' }))
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5484D]/40 bg-[#E5484D]/10 px-3 py-2 text-xs font-semibold text-white hover:bg-[#E5484D]/20 whitespace-nowrap"
                  >
                    <Mic className="h-3.5 w-3.5 text-[#E5484D]" />
                    {activeCloneProfile ? `Pakai Clone "${activeCloneProfile.name}"` : 'Aktifkan AI Voice Cloning'}
                  </button>
                )}
              </div>

              {/* Inline 1-Click Voice Clone Studio when voice-clone selected */}
              {config.ttsProvider === 'voice-clone' && (
                <div className="rounded-lg border border-white/10 bg-[#121722] p-3 space-y-2.5">
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      aria-label="Nama profil AI Voice Clone"
                      disabled={isRunning || isAnalyzingQuickClone}
                      value={cloneNameQuick}
                      onChange={(e) => setCloneNameQuick(e.target.value)}
                      placeholder="Nama profil kloning (mis. Suara Saya)"
                      className="flex-1 min-w-[160px] rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-1.5 text-xs text-white placeholder-[#667285] focus:border-[#E5484D] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={isRunning || isAnalyzingQuickClone}
                      onClick={handleToggleQuickCloneRecord}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                        isRecordingQuickClone
                          ? 'bg-red-500 text-white'
                          : 'bg-[#E5484D] text-white hover:bg-[#F2555A]'
                      } disabled:opacity-50`}
                    >
                      {isAnalyzingQuickClone ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isRecordingQuickClone ? (
                        <Square className="h-3.5 w-3.5" />
                      ) : (
                        <Mic className="h-3.5 w-3.5" />
                      )}
                      {isAnalyzingQuickClone
                        ? 'Menganalisis...'
                        : isRecordingQuickClone
                          ? 'Stop & Simpan Clone'
                          : 'Rekam 5s Sampel'}
                    </button>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap">
                      <Upload className="h-3.5 w-3.5 text-[#E5484D]" />
                      Upload Audio
                      <input
                        type="file"
                        accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
                        disabled={isRunning || isAnalyzingQuickClone}
                        onChange={handleQuickCloneUpload}
                        className="hidden"
                      />
                    </label>
                  </div>

                  {voiceClones.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {voiceClones.map((vc) => {
                        const isSel = activeCloneProfile?.id === vc.id;
                        return (
                          <div
                            key={vc.id}
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] ${
                              isSel
                                ? 'border-[#E5484D] bg-[#E5484D]/15 text-white'
                                : 'border-white/10 bg-[#0B0E14] text-[#94A0B2]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => applySavedQuickClone(vc)}
                              className="hover:text-white font-medium"
                            >
                              {vc.name} ({vc.f0Hz}Hz)
                            </button>
                            <button
                              type="button"
                              aria-label={`Hapus clone ${vc.name}`}
                              onClick={() => setVoiceClones(deleteVoiceClone(vc.id))}
                              className="text-red-300 hover:text-red-100"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-white/10 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A0B2] hover:text-white"
              >
                {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                {showAdvanced ? 'Sembunyikan Opsi Lanjutan' : 'Opsi Lanjutan (Gaya, Musik, Subtitle, Seri)'}
              </button>

              <button
                type="button"
                onClick={() => setShowBatchQueue((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A0B2] hover:text-white"
              >
                <ListChecks className="h-4 w-4 text-[#E5484D]" />
                {showBatchQueue ? 'Tutup Antrean Batch' : 'Antrean Batch Multi-Topik'}
              </button>
            </div>

            {showAdvanced && (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="autopilot-series-name" className="mb-2 block text-xs font-medium text-[#94A0B2]">
                    Nama Seri Video (Opsional)
                  </label>
                  <input
                    id="autopilot-series-name"
                    type="text"
                    disabled={isRunning}
                    value={project.seriesName || ''}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        seriesName: e.target.value,
                        episodeNumber: e.target.value ? prev.episodeNumber || 1 : undefined,
                      }))
                    }
                    placeholder="Contoh: Belajar Kuantum"
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder-[#667285] focus:border-[#E5484D] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="autopilot-episode-num" className="mb-2 block text-xs font-medium text-[#94A0B2]">
                    Nomor Episode
                  </label>
                  <input
                    id="autopilot-episode-num"
                    type="number"
                    min={1}
                    disabled={isRunning || !project.seriesName}
                    value={project.episodeNumber || 1}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        episodeNumber: Math.max(1, Number(e.target.value) || 1),
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white disabled:opacity-50 focus:border-[#E5484D] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="autopilot-duration" className="mb-2 block text-xs font-medium text-[#94A0B2]">
                    Durasi Kustom
                  </label>
                  <select
                    id="autopilot-duration"
                    disabled={isRunning}
                    value={project.targetDurationSec}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({ ...prev, targetDurationSec: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    <option value={30}>30 detik (Shorts Cepat)</option>
                    <option value={45}>45 detik (Shorts Optimal FYP)</option>
                    <option value={60}>60 detik (Shorts Maksimal)</option>
                    <option value={90}>90 detik (YouTube Ringkas)</option>
                    <option value={180}>180 detik (3 Menit Mendalam)</option>
                    <option value={300}>300 detik (5 Menit Dokumenter)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="autopilot-style" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
                    Gaya Visual Adegan
                  </label>
                  <select
                    id="autopilot-style"
                    disabled={isRunning}
                    value={project.visualStyle}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        visualStyle: e.target.value as VisualStyle,
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    {VISUAL_STYLES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="autopilot-music" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
                    Musik Latar Bebas Copyright
                  </label>
                  <select
                    id="autopilot-music"
                    disabled={isRunning}
                    value={project.musicMood}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        musicMood: e.target.value as MusicMood,
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    <option value="ambient">Cinematic Ambient (Gratis)</option>
                    <option value="lofi">Lo-Fi Focus (Gratis)</option>
                    <option value="upbeat">Upbeat Tech (Gratis)</option>
                    <option value="none">Tanpa Musik Latar</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="autopilot-tone" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
                    Gaya Penyampaian
                  </label>
                  <select
                    id="autopilot-tone"
                    disabled={isRunning}
                    value={project.tone}
                    onChange={(e) => onUpdateProject((prev) => ({ ...prev, tone: e.target.value }))}
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    <option value="Edukatif & Jelas">Edukatif &amp; Jelas</option>
                    <option value="Storytelling Emosional">Storytelling Emosional</option>
                    <option value="Berita & Fakta Cepat">Berita &amp; Fakta Cepat</option>
                    <option value="Santai & Komunikatif">Santai &amp; Komunikatif</option>
                    <option value="Inspiratif & Motivasi">Inspiratif &amp; Motivasi</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="autopilot-lang" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
                    Bahasa Video
                  </label>
                  <select
                    id="autopilot-lang"
                    disabled={isRunning}
                    value={project.language}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        language: e.target.value as ScriptProject['language'],
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    <option value="Bahasa Indonesia">Bahasa Indonesia</option>
                    <option value="English">English</option>
                    <option value="Bilingual (ID + EN)">Bilingual (ID + EN)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="autopilot-sub-style" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
                    Gaya Subtitle Sinkron
                  </label>
                  <select
                    id="autopilot-sub-style"
                    disabled={isRunning}
                    value={project.subtitleStyle || 'karaoke-pill'}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        subtitleStyle: e.target.value as SubtitleStylePreset,
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    <option value="karaoke-pill">Karaoke Highlight (Modern Pill)</option>
                    <option value="hormozi-bold">Hormozi Bold Pop (Shorts Viral)</option>
                    <option value="cinema-clean">Cinema Clean (Dokumenter Halus)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="autopilot-color-grade" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
                    Color Grading Visual
                  </label>
                  <select
                    id="autopilot-color-grade"
                    disabled={isRunning}
                    value={project.colorGrade || 'vivid-shorts'}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        colorGrade: e.target.value as ColorGradePreset,
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    <option value="natural">Natural Studio (Asli + Vignet)</option>
                    <option value="cinema-teal">Cinema Teal &amp; Amber</option>
                    <option value="warm-film">Warm Film Editorial</option>
                    <option value="vivid-shorts">Vivid High-Contrast Shorts</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="autopilot-transition" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
                    Transisi Antar Adegan
                  </label>
                  <select
                    id="autopilot-transition"
                    disabled={isRunning}
                    value={project.transitionStyle || 'auto'}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        transitionStyle: e.target.value as SceneTransitionStyle,
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    <option value="auto">Otomatis Dinamis (Fade, Slide, Zoom, Wipe)</option>
                    <option value="fade">Smooth Cross-Dissolve</option>
                    <option value="slide-left">Silky Slide Horizontal</option>
                    <option value="slide-up">Silky Slide Vertikal</option>
                    <option value="wipe">Feathered Wipe Halus</option>
                    <option value="zoom-blur">Optical Zoom Dissolve</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="autopilot-watermark" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
                    Watermark Channel / @Handle (Opsional)
                  </label>
                  <input
                    id="autopilot-watermark"
                    type="text"
                    disabled={isRunning}
                    value={project.channelWatermark || ''}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        channelWatermark: e.target.value,
                      }))
                    }
                    placeholder="Contoh: @StudioKreator"
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2 rounded-lg border border-white/10 bg-[#0B0E14] p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs">
                    <Music className="h-4 w-4 text-[#E5484D] shrink-0" />
                    <div>
                      <p className="font-medium text-white">
                        {project.customBgmName ? `BGM Kustom: ${project.customBgmName}` : 'Upload BGM Kustom (MP3/WAV/OGG)'}
                      </p>
                      <p className="text-[11px] text-[#9AA4B2]">
                        Opsional — otomatis menggantikan musik sintetis &amp; ikut di-ducking saat narator berbicara.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0">
                      <Upload className="h-3.5 w-3.5 text-[#E5484D]" />
                      Pilih MP3/WAV
                      <input
                        type="file"
                        accept="audio/*,.mp3,.wav,.ogg,.m4a"
                        disabled={isRunning}
                        onChange={handleUploadCustomBgm}
                        className="hidden"
                      />
                    </label>
                    {project.customBgmDataUrl && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() =>
                          onUpdateProject((prev) => ({
                            ...prev,
                            customBgmDataUrl: undefined,
                            customBgmName: undefined,
                          }))
                        }
                        className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-200 hover:bg-red-500/20 whitespace-nowrap"
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-white/10 pt-5 flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs text-[#94A0B2]">
              <span>
                {project.aspectRatio} · {project.targetDurationSec}s ·{' '}
                <strong className="text-[#EDF0F5]">
                  {AI_PROVIDER_OPTIONS.find((p) => p.id === (config.aiProvider || 'auto'))?.label ||
                    'Auto AI'}
                </strong>{' '}
                ·{' '}
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="text-[#EDF0F5] underline underline-offset-2 hover:text-[#E5484D]"
                >
                  Atur Key &amp; Suara
                </button>
              </span>
            </div>

            {isRunning ? (
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/15 px-5 py-2.5 text-sm font-medium text-red-200 hover:bg-red-500/25 whitespace-nowrap shrink-0"
              >
                <Square className="h-4 w-4" />
                Batalkan Proses
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5">
                {project.scenes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowCapCutStudio((v) => !v)}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#181E2C] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    <Play className="h-4 w-4 text-[#E5484D]" />
                    {showCapCutStudio ? 'Tutup Sync CapCut' : 'Preview & Sync CapCut'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleRunAutopilot}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] whitespace-nowrap shrink-0"
                >
                  <Wand2 className="h-4 w-4" />
                  Buat Video Sekarang
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right: Live Pipeline Progress + Render Viewport */}
        <section className="lg:col-span-5 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Progress Produksi</h2>
            <span className="font-mono-tabular text-xs text-[#94A0B2]">
              {isRunning ? `${renderPercent}%` : 'Siap'}
            </span>
          </div>

          <div className="divide-y divide-white/10 border-y border-white/10">
            {pipelineSteps.map((step) => {
              const status = stepStatus[step.key];
              return (
                <div key={step.key} className="flex items-center justify-between gap-3 py-2.5">
                  <div>
                    <p
                      className={`text-xs font-medium ${
                        status === 'done'
                          ? 'text-emerald-400'
                          : status === 'running'
                          ? 'text-white'
                          : 'text-[#94A0B2]'
                      }`}
                    >
                      {step.title}
                    </p>
                    <p className="text-[11px] text-[#667285]">{step.subtitle}</p>
                  </div>
                  <div className="shrink-0">
                    {status === 'running' && (
                      <Loader2 className="h-4 w-4 animate-spin text-[#E5484D]" />
                    )}
                    {status === 'done' && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
                    {status === 'idle' && <Circle className="h-4 w-4 text-[#2C3444]" />}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live Render Canvas Viewport */}
          <div
            className={`relative w-full overflow-hidden rounded-lg border border-white/10 bg-[#0B0E14] ${
              project.aspectRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16] max-h-[340px] mx-auto'
            }`}
          >
            <canvas ref={canvasRef} className="h-full w-full object-contain" />
            {!isRunning && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                <Play className="h-7 w-7 text-[#667285]" />
                <p className="mt-2.5 text-xs font-medium text-[#EDF0F5]">
                  Pratinjau Live Render
                </p>
                <p className="mt-1 text-xs text-[#667285]">
                  Klik &ldquo;Buat Video Sekarang&rdquo; untuk merakit video otomatis dan langsung membawanya ke halaman ekspor.
                </p>
              </div>
            )}
          </div>

          {activeLog && (
            <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs text-[#EDF0F5]">
              {activeLog}
            </div>
          )}

          {(project.researchObservation || (project.references && project.references.length > 0)) && (
            <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                  <h3 className="text-xs font-semibold text-white">
                    Sinkronisasi Fakta (Standar Gemini · ChatGPT · Claude)
                  </h3>
                </div>
                {typeof project.researchObservation?.strictSyncScore === 'number' && (
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono-tabular text-[11px] font-semibold ${
                      project.researchObservation.strictSyncScore >= 75
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : project.researchObservation.strictSyncScore >= 50
                          ? 'bg-amber-500/20 text-amber-200'
                          : 'bg-red-500/20 text-red-200'
                    }`}
                  >
                    Sinkron {project.researchObservation.strictSyncScore}%
                  </span>
                )}
              </div>

              {project.researchObservation && (
                <div className="space-y-1">
                  <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono-tabular text-[11px] text-[#94A0B2]">
                    <span>{project.researchObservation.enginesResponded.length} mesin aktif</span>
                    {typeof project.researchObservation.corroboratedFactCount === 'number' && (
                      <span>{project.researchObservation.corroboratedFactCount} klaim konsensus</span>
                    )}
                    {typeof project.researchObservation.tier1Count === 'number' && (
                      <span className="text-emerald-300">
                        {project.researchObservation.tier1Count} sumber Tier-1
                      </span>
                    )}
                    {typeof project.researchObservation.rejectedOffTopicCount === 'number' &&
                      project.researchObservation.rejectedOffTopicCount > 0 && (
                        <span>{project.researchObservation.rejectedOffTopicCount} noise ditolak</span>
                      )}
                  </div>
                  {project.researchObservation.consensusStandardsPassed &&
                    project.researchObservation.consensusStandardsPassed.length > 0 && (
                      <p className="text-[10px] text-emerald-300/90">
                        {project.researchObservation.consensusStandardsPassed.join(' · ')}
                      </p>
                    )}
                </div>
              )}

              {((project.researchObservation?.verifiedFacts &&
                project.researchObservation.verifiedFacts.length > 0) ||
                (project.researchObservation?.keyFacts &&
                  project.researchObservation.keyFacts.length > 0)) && (
                <ul className="space-y-1.5 text-[11px] leading-relaxed text-[#E6E9EF]">
                  {(project.researchObservation?.verifiedFacts &&
                  project.researchObservation.verifiedFacts.length > 0
                    ? project.researchObservation.verifiedFacts.slice(0, 3)
                    : (project.researchObservation?.keyFacts || []).slice(0, 3).map((fact) => ({
                        text: fact,
                        citationTags: [],
                        corroboratedBy: [],
                      }))
                  ).map((item, idx) => (
                    <li key={`${item.text.slice(0, 20)}-${idx}`} className="flex items-start gap-1.5">
                      <span className="mt-1 h-1.5 w-1.5 rounded-full bg-[#E5484D] shrink-0" />
                      <span className="line-clamp-2">
                        {item.text}
                        {item.citationTags.length > 0 ? (
                          <span className="ml-1 font-mono-tabular text-[10px] text-emerald-300">
                            [{item.citationTags.join(', ')}]
                          </span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {project.references && project.references.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <p className="text-[11px] font-medium text-[#94A0B2]">
                    Sitasi Terverifikasi ({project.references.length}):
                  </p>
                  <div className="space-y-1">
                    {project.references.slice(0, 3).map((ref, idx) => (
                      <a
                        key={`${ref.url}-${idx}`}
                        href={ref.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between gap-2 rounded border border-white/10 bg-[#121722] px-2.5 py-1.5 text-[11px] text-[#EDF0F5] hover:border-white/25"
                      >
                        <span className="truncate">
                          [{ref.citationLabel || `S${idx + 1}`}] {ref.authorityTier === 'tier1' ? '★ ' : ''}
                          {ref.title}
                        </span>
                        <ExternalLink className="h-3 w-3 shrink-0 text-[#94A0B2]" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* CapCut Text-to-Video & Real-Time Multi-Track Sync Studio */}
      {showCapCutStudio && (
        <CapCutSyncStudio
          project={project}
          config={config}
          voiceSettings={voiceSettings}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
        />
      )}

      {/* Multi-Topic Batch Automation Queue */}
      {showBatchQueue && (
        <section className="rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div>
              <h2 className="text-base font-semibold text-white">
                Antrean Otomatisasi Batch (Produksi Multi-Video Beruntun)
              </h2>
              <p className="mt-0.5 text-xs text-[#9AA4B2]">
                Masukkan beberapa topik atau tautan artikel (1 baris = 1 video). Setiap video otomatis diriset lintas search engine, dirender dengan audio -14 LUFS &amp; sitasi sumber, lalu masuk ke Riwayat.
              </p>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            <div className="lg:col-span-7 space-y-3">
              <label htmlFor="batch-topics-input" className="block text-xs font-medium text-[#E6E9EF]">
                Daftar Topik / URL Artikel (maksimal 10 baris per sesi)
              </label>
              <textarea
                id="batch-topics-input"
                rows={5}
                disabled={isRunning}
                value={batchTextInput}
                onChange={(e) => setBatchTextInput(e.target.value)}
                placeholder={`Bagaimana teknologi baterai solid-state mengubah mobil listrik\nFakta teleskop James Webb tentang galaksi awal alam semesta\nhttps://id.wikipedia.org/wiki/Kecerdasan_buatan`}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-4 py-3 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
              />
            </div>

            <div className="lg:col-span-5 space-y-4">
              <div>
                <label htmlFor="batch-preset" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                  Preset Otomatisasi Pro
                </label>
                <select
                  id="batch-preset"
                  disabled={isRunning}
                  value={batchPreset}
                  onChange={(e) => setBatchPreset(e.target.value as BatchPresetId)}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {(Object.keys(BATCH_PRESETS) as BatchPresetId[]).map((pid) => (
                    <option key={pid} value={pid}>
                      {BATCH_PRESETS[pid].label}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 cursor-pointer">
                <span className="text-xs text-[#E6E9EF]">
                  Unduh otomatis setiap file .MP4 setelah selesai render
                </span>
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={batchAutoDownload}
                  onChange={(e) => setBatchAutoDownload(e.target.checked)}
                  className="h-4 w-4 accent-[#E5484D]"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/15 px-4 py-2.5 text-xs font-semibold text-red-200 hover:bg-red-500/25 whitespace-nowrap"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Hentikan Antrean
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleRunBatchQueue}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap"
                  >
                    <ListChecks className="h-4 w-4" />
                    Jalankan Antrean Batch
                  </button>
                )}
              </div>
            </div>
          </div>

          {batchItems.length > 0 && (
            <div className="border-t border-white/10 pt-4 space-y-2">
              <p className="text-xs font-semibold text-white">Progress Antrean Batch ({batchItems.length} video)</p>
              <div className="divide-y divide-white/10 rounded-lg border border-white/10 bg-[#0B0E14]">
                {batchItems.map((item, idx) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-white truncate">
                        #{idx + 1} · {item.title || item.input}
                      </p>
                      <p className="mt-0.5 font-mono-tabular text-[11px] text-[#9AA4B2]">
                        {item.status === 'done'
                          ? `Selesai · ${item.sourcesCount || 0} sumber terverifikasi`
                          : item.status === 'running'
                          ? 'Sedang riset, voiceover, visual & render...'
                          : item.status === 'error'
                          ? `Gagal: ${item.error || 'Terjadi kendala'}`
                          : 'Menunggu giliran'}
                      </p>
                    </div>
                    {item.downloadUrl && item.fileName && (
                      <a
                        href={item.downloadUrl}
                        download={item.fileName}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3.5 w-3.5 text-[#E5484D]" />
                        Unduh MP4
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
