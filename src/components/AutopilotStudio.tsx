import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Download,
  Globe,
  ListChecks,
  Loader2,
  Mic,
  Music,
  Play,
  Scissors,
  SlidersHorizontal,
  Square,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { convertVideoBlobToMp4Best } from '../services/browserFfmpeg';
import {
  buildLocalVisualPromptsFallback,
  buildViralTemplateFallback,
} from '../services/geminiClient';
import {
  AI_PROVIDER_OPTIONS,
  generateScriptWithBestAi,
  generateSeoAndSocialKitsWithBestAi,
  generateVisualPromptsWithBestAi,
} from '../services/multiAiClient';
import { loadVoiceClones } from '../services/voiceCloneClient';
import { optimizeProjectLocallyForFyp } from '../services/fypAnalyzer';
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

const QUICK_FORMATS: Array<{
  id: string;
  title: string;
  subtitle: string;
  ratio: AspectRatio;
  durationSec: number;
}> = [
  {
    id: 'shorts-45',
    title: 'Shorts / Reels FYP',
    subtitle: '9:16 · 45 detik',
    ratio: '9:16',
    durationSec: 45,
  },
  {
    id: 'youtube-90',
    title: 'YouTube Edukasi',
    subtitle: '16:9 · 90 detik',
    ratio: '16:9',
    durationSec: 90,
  },
  {
    id: 'shorts-30',
    title: 'Shorts Cepat',
    subtitle: '9:16 · 30 detik',
    ratio: '9:16',
    durationSec: 30,
  },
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

async function fetchFreeOpenImage(prompt: string, aspectRatio: AspectRatio, style: VisualStyle): Promise<string | null> {
  const w = aspectRatio === '16:9' ? 1280 : 720;
  const h = aspectRatio === '16:9' ? 720 : 1280;
  const cleanPrompt = prompt.trim().slice(0, 200);
  const encodedPrompt = encodeURIComponent(
    `${cleanPrompt}, ${style}, cinematic lighting, high detail, no text`
  );

  for (let attempt = 0; attempt < 2; attempt++) {
    const seed = Math.floor(Math.random() * 999999) + attempt * 77;
    const rawUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${w}&height=${h}&seed=${seed}&nologo=true`;
    const targets =
      cachedImageProxyAvailable === false
        ? [rawUrl]
        : [`/api/image-proxy?url=${encodeURIComponent(rawUrl)}`, rawUrl];
    for (const target of targets) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 16000);
        const res = await fetch(target, { signal: controller.signal });
        clearTimeout(timer);
        if (target.startsWith('/api/image-proxy')) {
          if (res.status === 404 || res.status === 405) {
            cachedImageProxyAvailable = false;
          } else if (res.ok) {
            cachedImageProxyAvailable = true;
          }
        }
        if (!res.ok) continue;
        const blob = await res.blob();
        if (!blob.type.startsWith('image/') || blob.size < 1500) continue;
        return await blobToDataUrl(blob);
      } catch {
        // Try fallback
      }
    }
  }
  return null;
}

export const AutopilotStudio: React.FC<AutopilotStudioProps> = ({
  project,
  config,
  voiceSettings,
  recentProjects = [],
  onUpdateConfig,
  onUpdateVoiceSettings: _onUpdateVoiceSettings,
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

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const handleCancel = () => {
    abortRef.current?.abort();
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
    const fypTight = optimizeProjectLocallyForFyp(workingProject);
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
    const fallbackWikiImagesPromise = fetchTopicRealImages(
      visualScenes[0]?.visualSearchQuery || cleanTopic
    ).catch(() => [] as string[]);

    for (let i = 0; i < visualScenes.length; i++) {
      if (controller.signal.aborted) throw new Error('Proses dibatalkan.');
      const sc = visualScenes[i];
      if (sc.videoDataUrl || (sc.imageDataUrl && sc.imageSource !== 'canvas-card')) {
        continue;
      }

      const sceneSearchQuery = (
        sc.visualSearchQuery ||
        sc.visualHint ||
        sc.title ||
        cleanTopic
      ).trim();
      const promptText =
        sc.visualPrompt ||
        `${workingProject.visualStyle} scene clearly depicting ${sceneSearchQuery} about ${cleanTopic}`;

      const preferRealMedia =
        visualSourceMode === 'factual-media' || i % 2 === 1;

      if (preferRealMedia) {
        const sceneMatches = await searchAccurateMediaForScene(
          sceneSearchQuery,
          workingProject.aspectRatio,
          true,
          cleanTopic
        ).catch(() => []);
        const freshCandidate =
          sceneMatches.find((m) => !usedMediaUrls.has(m.url)) || sceneMatches[0];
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
      }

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

      // Secondary factual media try if AI image server timed out
      if (!preferRealMedia) {
        const fallbackMatches = await searchAccurateMediaForScene(
          sceneSearchQuery,
          workingProject.aspectRatio,
          false,
          cleanTopic
        ).catch(() => []);
        const freshFallback =
          fallbackMatches.find((m) => !usedMediaUrls.has(m.url)) || fallbackMatches[0];
        if (freshFallback) {
          usedMediaUrls.add(freshFallback.url);
          const downloaded = await downloadMediaItemForCanvas(freshFallback).catch(() => null);
          if (downloaded?.dataUrl) {
            visualScenes[i] = {
              ...sc,
              visualPrompt: promptText,
              visualSearchQuery: sceneSearchQuery,
              imageDataUrl: downloaded.dataUrl,
              imageSource: 'uploaded',
            };
            continue;
          }
        }
      }

      const wikiImages = await fallbackWikiImagesPromise;
      if (wikiImages.length > 0) {
        const wikiPhoto = wikiImages[i % wikiImages.length];
        visualScenes[i] = {
          ...sc,
          visualPrompt: promptText,
          visualSearchQuery: sceneSearchQuery,
          imageDataUrl: wikiPhoto,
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
    { key: 'research', title: '00. Riset Global & Konsensus Multi-AI', subtitle: 'Wikidata, arXiv, Wikipedia, Google & Referensi AI' },
    { key: 'script', title: '01. Naskah Cerdas & Hook 3 Detik', subtitle: 'Gemini, ChatGPT, Claude & Free AI (0 API Key)' },
    { key: 'voice', title: '02. Voice Clone & Suara Pintar AI', subtitle: 'AI Voice Clone, ChatGPT Voice, Gemini & Edge Neural' },
    { key: 'visual', title: '03. Pencocokan Visual 1-per-1 Akurat', subtitle: 'Keyword English per adegan + Foto/Footage & AI' },
    { key: 'render', title: '04. Render .MP4 + Paket FYP Sosmed', subtitle: 'Siap upload YouTube, TikTok, IG Reels & FB Reels' },
  ];

  const activeCloneProfile =
    loadVoiceClones().find((c) => c.id === voiceSettings?.activeVoiceCloneId) ||
    loadVoiceClones()[0] ||
    null;

  return (
    <div className="space-y-8">
      {/* Studio Hero Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#9AA4B2]">
            Multi-AI Video Suite 2026 · Gemini · ChatGPT · Claude · AI Voice Clone · Auto-MP4
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-white sm:text-3xl text-balance">
            Produksi Video Viral FYP 1 Klik — Siap Upload YouTube, TikTok, IG &amp; FB
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#9AA4B2]">
            Riset fakta setara AI terdepan, naskah &amp; suara pintar lintas model (Gemini, ChatGPT, Claude, Free AI, Voice Cloning), pencocokan visual adegan yang 100% nyambung dengan topik, lalu terkemas jadi 1 file .MP4 + caption FYP siap upload.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {onOpenClipper && (
            <button
              type="button"
              onClick={onOpenClipper}
              disabled={isRunning}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E5484D]/50 bg-[#E5484D]/15 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#E5484D]/25 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Scissors className="h-4 w-4 text-[#E5484D]" />
              Auto-Clipper Video (5 Klip Viral)
            </button>
          )}
          {onStartNewProject && (
            <button
              type="button"
              onClick={onStartNewProject}
              disabled={isRunning}
              className="rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2.5 text-xs font-medium text-[#E6E9EF] transition-colors hover:bg-[#181E2C] disabled:opacity-50 whitespace-nowrap"
            >
              + Proyek Baru
            </button>
          )}
          <button
            type="button"
            onClick={onOpenEditor}
            disabled={isRunning}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#121722] px-4 py-2.5 text-xs font-medium text-[#E6E9EF] transition-colors hover:bg-[#181E2C] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="h-4 w-4 text-[#9AA4B2]" />
            Mode Edit Detail Per Tahap
          </button>
        </div>
      </div>

      {/* Prominent Auto-Clipper Feature Banner */}
      {onOpenClipper && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-[#121722] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5484D]/40 bg-[#E5484D]/15">
              <Scissors className="h-4 w-4 text-[#E5484D]" />
            </div>
            <div>
              <p className="text-sm font-semibold text-white">
                Punya Video Panjang? Potong Jadi 5 Klip Viral Otomatis
              </p>
              <p className="mt-0.5 text-xs text-[#9AA4B2]">
                Upload video berdurasi panjang untuk dideteksi 5 momen paling potensial FYP oleh AI dan langsung dipotong menjadi 5 video siap upload.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={onOpenClipper}
            className="inline-flex items-center gap-2 rounded-lg bg-[#181E2C] border border-[#E5484D]/50 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#E5484D] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Scissors className="h-3.5 w-3.5" />
            Buka AI Auto-Clipper
          </button>
        </div>
      )}

      {/* Quick Recent Projects Strip per Email */}
      {recentProjects.length > 0 && onResumeProject && onOpenHistory && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#121722] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="font-medium text-[#9AA4B2]">Lanjutkan proyek tersimpan:</span>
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
                  className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-1.5 text-left text-xs text-[#E6E9EF] hover:border-[#E5484D]/60 hover:text-white transition-colors max-w-[260px] truncate"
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
            className="text-xs font-semibold text-[#E5484D] hover:text-[#F2555A] whitespace-nowrap"
          >
            Lihat Semua Riwayat &amp; Seri →
          </button>
        </div>
      )}

      {/* Main Two-Column Studio Workspace */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left: 2-Step Express Studio */}
        <section className="lg:col-span-7 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-6">
          {project.seriesName && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5484D]/35 bg-[#0B0E14] px-4 py-3 text-xs">
              <div>
                <p className="font-semibold text-white">
                  Mode Video Berseri · {project.seriesName} · Episode {project.episodeNumber || 1}
                </p>
                {project.previousEpisodeSummary && (
                  <p className="mt-0.5 text-[#9AA4B2]">
                    Melanjutkan dari: {project.previousEpisodeSummary}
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
                className="text-[#9AA4B2] underline underline-offset-2 hover:text-white whitespace-nowrap"
              >
                Lepas Seri
              </button>
            </div>
          )}

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label htmlFor="autopilot-topic" className="text-sm font-semibold text-white">
                1. Masukkan Ide atau Topik Video
              </label>
              <span className="text-xs text-[#9AA4B2]">Gratis tanpa wajib API Key</span>
            </div>
            <textarea
              id="autopilot-topic"
              rows={3}
              disabled={isRunning}
              value={project.topic}
              onChange={(e) => onUpdateProject((prev) => ({ ...prev, topic: e.target.value }))}
              placeholder="Contoh: 3 kebiasaan pagi 5 menit yang bikin fokus kerja meningkat drastis..."
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-4 py-3 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
            />
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#6C7687]">Pakai contoh instan:</span>
              {STARTER_TOPICS.map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  disabled={isRunning}
                  onClick={() => onUpdateProject((prev) => ({ ...prev, topic: sample.topic }))}
                  className="rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-xs text-[#E6E9EF] hover:border-[#E5484D]/60 hover:text-white transition-colors"
                >
                  {sample.label}
                </button>
              ))}
            </div>

            {/* 1-Click Link Artikel / Blog & PDF to Video */}
            <div className="mt-4 rounded-lg border border-white/10 bg-[#0B0E14] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Globe className="h-3.5 w-3.5 text-[#E5484D]" />
                  Atau Konversi Link Artikel / Blog / PDF ke Video (1-Klik)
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
                    className="inline-flex items-center gap-1 text-[11px] text-[#9AA4B2] hover:text-white whitespace-nowrap"
                  >
                    <X className="h-3 w-3" />
                    Reset Sumber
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
                  placeholder="Tempel link artikel/blog (https://...)"
                  className="flex-1 min-w-[200px] rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={isRunning || isExtractingSource}
                  onClick={handleExtractUrl}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5484D]/50 bg-[#E5484D]/15 px-3 py-2 text-xs font-semibold text-white hover:bg-[#E5484D]/30 disabled:opacity-50 whitespace-nowrap shrink-0"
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
                <p className="text-[11px] font-mono-tabular text-emerald-300">
                  Dokumen aktif: {project.sourceTextContext.split(/\s+/).filter(Boolean).length} kata siap dirangkum otomatis ke video.
                </p>
              )}
            </div>

            {/* 2-Speaker Dialogue Mode Toggle */}
            <label className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <Mic className="h-4 w-4 text-[#E5484D] shrink-0" />
                <div>
                  <span className="block text-xs font-semibold text-white">
                    Mode Dialog 2 Suara (Podcast Host A &amp; Host B)
                  </span>
                  <span className="block text-[11px] text-[#9AA4B2]">
                    Naskah &amp; voiceover dibuat bergantian antar 2 narator berbeda secara otomatis.
                  </span>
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
                className="h-4 w-4 accent-[#E5484D] shrink-0"
              />
            </label>
          </div>

          <div>
            <span className="mb-2.5 block text-sm font-semibold text-white">
              2. Pilih Format Video (1 Klik)
            </span>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {QUICK_FORMATS.map((fmt) => {
                const active =
                  project.aspectRatio === fmt.ratio && project.targetDurationSec === fmt.durationSec;
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    disabled={isRunning}
                    onClick={() =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        aspectRatio: fmt.ratio,
                        targetDurationSec: fmt.durationSec,
                      }))
                    }
                    className={`rounded-lg border p-3 text-left transition-colors ${
                      active
                        ? 'border-[#E5484D] bg-[#181E2C] text-white'
                        : 'border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <p className="text-xs font-semibold text-white">{fmt.title}</p>
                    <p className="mt-0.5 font-mono-tabular text-[11px] text-[#9AA4B2]">{fmt.subtitle}</p>
                  </button>
                );
              })}
            </div>
            <div className="mt-4">
              <span className="mb-2 block text-xs font-medium text-[#9AA4B2]">
                Strategi Pemilihan Visual &amp; Footage Otomatis
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setVisualSourceMode('hybrid')}
                  className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                    visualSourceMode === 'hybrid'
                      ? 'border-[#E5484D] bg-[#181E2C] text-white'
                      : 'border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
                  }`}
                >
                  <span className="block font-semibold text-white">Hibrid Cerdas (AI + Media Nyata)</span>
                  <span className="block text-[11px] text-[#9AA4B2]">
                    Gabungan visual AI &amp; foto/video NASA/Wikimedia terverifikasi.
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setVisualSourceMode('factual-media')}
                  className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                    visualSourceMode === 'factual-media'
                      ? 'border-[#E5484D] bg-[#181E2C] text-white'
                      : 'border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
                  }`}
                >
                  <span className="block font-semibold text-white">Prioritas Footage &amp; Foto Nyata</span>
                  <span className="block text-[11px] text-[#9AA4B2]">
                    Mengutamakan klip video MP4 &amp; arsip foto faktual berbasis kata kunci.
                  </span>
                </button>
              </div>
            </div>

            {/* Express Multi-AI Brain & Voice Cloning Selector */}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3">
                <label htmlFor="autopilot-ai-provider" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Otak AI Penulis &amp; Riset (100% Gratis)
                </label>
                <select
                  id="autopilot-ai-provider"
                  disabled={isRunning}
                  value={config.aiProvider || 'auto'}
                  onChange={(e) =>
                    onUpdateConfig?.((prev) => ({
                      ...prev,
                      aiProvider: e.target.value as AiProvider,
                    }))
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs font-medium text-white focus:border-[#E5484D] focus:outline-none"
                >
                  {AI_PROVIDER_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label} ({opt.badge})
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3">
                <label htmlFor="autopilot-tts-provider" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Mesin Suara &amp; AI Voice Cloning
                </label>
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
                  <option value="edge-tts">Edge Neural TTS (Gratis · Natural)</option>
                  <option value="voice-clone">
                    {activeCloneProfile
                      ? `AI Voice Clone: ${activeCloneProfile.name}`
                      : 'AI Voice Clone (Atur Sampel di Tahap 2)'}
                  </option>
                  <option value="openai-tts">ChatGPT Smart Voice (OpenAI / Gratis Fallback)</option>
                  <option value="gemini-tts">Gemini 3.8 TTS (Multi-Bahasa Gratis)</option>
                  <option value="elevenlabs">ElevenLabs AI Studio</option>
                </select>
              </div>
            </div>
          </div>

          <div className="border-t border-white/10 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9AA4B2] hover:text-white"
              >
                {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                {showAdvanced ? 'Sembunyikan Pengaturan Lanjutan' : 'Pengaturan Lanjutan (Gaya Visual, Musik, Bahasa)'}
              </button>

              <button
                type="button"
                onClick={() => setShowBatchQueue((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 hover:text-sky-200"
              >
                <ListChecks className="h-4 w-4" />
                {showBatchQueue ? 'Tutup Antrean Batch' : 'Antrean Otomatisasi Batch (Multi-Topik Pro)'}
              </button>
            </div>

            {showAdvanced && (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="autopilot-series-name" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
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
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="autopilot-episode-num" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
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
                  <label htmlFor="autopilot-duration" className="mb-2 block text-xs font-medium text-[#9AA4B2]">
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
                    <option value={180}>180 detik (YouTube Edukasi)</option>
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
            <div className="text-xs text-[#9AA4B2]">
              <span>
                Mode Multi-AI aktif:{' '}
                <strong className="text-white">
                  {AI_PROVIDER_OPTIONS.find((p) => p.id === (config.aiProvider || 'auto'))?.label ||
                    'Auto AI Gratis'}
                </strong>{' '}
                · Suara:{' '}
                <strong className="text-white">
                  {config.ttsProvider === 'voice-clone'
                    ? activeCloneProfile
                      ? `Clone (${activeCloneProfile.name})`
                      : 'AI Voice Clone'
                    : config.ttsProvider === 'openai-tts'
                    ? 'ChatGPT Smart Voice'
                    : config.ttsProvider}
                </strong>{' '}
                ·{' '}
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="text-white underline underline-offset-2 hover:text-[#E5484D]"
                >
                  Atur Key &amp; Suara
                </button>
              </span>
            </div>

            {isRunning ? (
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/15 px-5 py-3 text-sm font-semibold text-red-200 hover:bg-red-500/25 whitespace-nowrap shrink-0"
              >
                <Square className="h-4 w-4" />
                Batalkan Proses
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRunAutopilot}
                className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] whitespace-nowrap shrink-0"
              >
                <Wand2 className="h-4 w-4" />
                Buat Video Sekarang (Otomatis)
              </button>
            )}
          </div>
        </section>

        {/* Right: Live Pipeline Progress + Render Viewport */}
        <section className="lg:col-span-5 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Proses Produksi Otomatis</h2>
            <span className="font-mono-tabular text-xs text-[#9AA4B2]">
              {isRunning ? `${renderPercent}%` : 'Siap'}
            </span>
          </div>

          <div className="divide-y divide-white/10 border-y border-white/10">
            {pipelineSteps.map((step) => {
              const status = stepStatus[step.key];
              return (
                <div key={step.key} className="flex items-center justify-between gap-3 py-3">
                  <div>
                    <p
                      className={`text-sm font-medium ${
                        status === 'done'
                          ? 'text-emerald-300'
                          : status === 'running'
                          ? 'text-white'
                          : 'text-[#9AA4B2]'
                      }`}
                    >
                      {step.title}
                    </p>
                    <p className="text-xs text-[#6C7687]">{step.subtitle}</p>
                  </div>
                  <div className="shrink-0">
                    {status === 'running' && (
                      <Loader2 className="h-4 w-4 animate-spin text-[#E5484D]" />
                    )}
                    {status === 'done' && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
                    {status === 'idle' && <Circle className="h-4 w-4 text-[#343D4F]" />}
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
                <Play className="h-8 w-8 text-[#6C7687]" />
                <p className="mt-2.5 text-xs font-medium text-[#E6E9EF]">
                  Pratinjau Live Render
                </p>
                <p className="mt-1 text-xs text-[#6C7687]">
                  Setelah klik Buat Semua Otomatis, video Anda akan dirakit langsung di sini lalu membuka pilihan Simpan atau Push YouTube.
                </p>
              </div>
            )}
          </div>

          {activeLog && (
            <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs text-[#E6E9EF]">
              {activeLog}
            </div>
          )}
        </section>
      </div>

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
