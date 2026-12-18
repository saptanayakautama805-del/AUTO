import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  Download,
  ExternalLink,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Video,
  Wand2,
} from 'lucide-react';
import { convertVideoBlobToMp4Best } from '../services/browserFfmpeg';
import { optimizeProjectLocallyForFyp } from '../services/fypAnalyzer';
import { extractEnglishVisualQuery } from '../services/geminiClient';
import {
  downloadMediaItemForCanvas,
  fetchTopicRealImages,
  researchTopicKnowledge,
  searchAccurateMediaForScene,
} from '../services/knowledgeClient';
import {
  AI_PROVIDER_OPTIONS,
  generateScriptWithBestAi,
  generateSeoAndSocialKitsWithBestAi,
  generateVisualPromptsWithBestAi,
} from '../services/multiAiClient';
import { autoFixScriptPrecision } from '../services/scriptValidator';
import { EDGE_TTS_VOICES, generateVoiceoverForScene } from '../services/ttsClient';
import {
  generateHighCtrThumbnail,
  generateOfflineCanvasCard,
  renderVideoInBrowser,
} from '../services/videoRenderer';
import {
  AiProvider,
  AspectRatio,
  ColorGradePreset,
  KnowledgeReference,
  MusicMood,
  RenderResult,
  ResearchObservation,
  SceneSegment,
  ScriptProject,
  SeoPackage,
  StudioConfig,
  SubtitleStylePreset,
  VisualStyle,
  VoiceSettings,
} from '../types/studio';

interface AiCreatorViewProps {
  project: ScriptProject;
  config: StudioConfig;
  voiceSettings: VoiceSettings;
  pendingPrompt?: { prompt: string; style?: VisualStyle; subtitleStyle?: SubtitleStylePreset; colorGrade?: ColorGradePreset; musicMood?: MusicMood; aspectRatio?: AspectRatio; durationSec?: number } | null;
  onConsumePendingPrompt?: () => void;
  onUpdateConfig?: (updater: (prev: StudioConfig) => StudioConfig) => void;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onUpdateSeo: (seo: SeoPackage) => void;
  onSetRenderResult: (res: RenderResult | null) => void;
  onOpenSettings?: () => void;
  onOpenEditor: () => void;
  onCompleteToExport: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

type CreatorStepKey = 'research' | 'script' | 'voice' | 'visual' | 'render';
type CreatorStepStatus = 'idle' | 'running' | 'done';

const PROMPT_STARTERS = [
  {
    label: 'Kisah Sejarah',
    prompt: 'Kisah penuh hikmah tentang bagaimana kota Baghdad menjadi pusat ilmu pengetahuan dunia pada masa keemasan',
  },
  {
    label: 'Tips Produktivitas',
    prompt: '3 teknik manajemen waktu 15 menit yang bikin fokus kerja naik drastis tanpa kelelahan',
  },
  {
    label: 'Fakta Sains',
    prompt: 'Bagaimana teleskop luar angkasa James Webb memotret cahaya galaksi tertua di alam semesta',
  },
  {
    label: 'Peluang UMKM',
    prompt: 'Cara membangun merek produk lokal dari nol hingga menembus pasar ekspor digital tahun 2026',
  },
];

const VISUAL_STYLE_LIST: VisualStyle[] = [
  'Cinematic',
  'Documentary',
  'Realistic Photography',
  'Anime',
  '3D Stylized',
  'Minimalist Illustration',
  'Cyberpunk Neon',
];

function measureAudioDuration(dataUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.onloadedmetadata = () => {
      resolve(Number.isFinite(audio.duration) ? Math.max(1.5, Math.round(audio.duration * 10) / 10) : 5);
    };
    audio.onerror = () => resolve(5);
    audio.src = dataUrl;
  });
}

async function fetchFreeAiImage(promptText: string, aspectRatio: AspectRatio, style: VisualStyle): Promise<string | null> {
  const w = aspectRatio === '16:9' ? 1280 : 720;
  const h = aspectRatio === '16:9' ? 720 : 1280;
  const seed = Math.floor(Math.random() * 100000);
  const encoded = encodeURIComponent(`${promptText.slice(0, 200)}, ${style}, sharp focus, zero text`);
  const rawUrl = `https://image.pollinations.ai/prompt/${encoded}?width=${w}&height=${h}&seed=${seed}&nologo=true`;
  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');
  const target = isStaticHost ? rawUrl : `/api/image-proxy?url=${encodeURIComponent(rawUrl)}`;
  try {
    const res = await fetch(target, { signal: AbortSignal.timeout(7500) });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/') || blob.size < 1200) return null;
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Gagal memproses gambar.'));
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export const AiCreatorView: React.FC<AiCreatorViewProps> = ({
  project,
  config,
  voiceSettings,
  pendingPrompt,
  onConsumePendingPrompt,
  onUpdateConfig,
  onUpdateProject,
  onUpdateSeo,
  onSetRenderResult,
  onOpenSettings,
  onOpenEditor,
  onCompleteToExport,
  onNotify,
}) => {
  const [promptInput, setPromptInput] = useState(project.topic || '');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(project.aspectRatio || '9:16');
  const [durationSec, setDurationSec] = useState<number>(project.targetDurationSec || 45);
  const [language, setLanguage] = useState<ScriptProject['language']>(
    project.language || 'Bahasa Indonesia'
  );
  const [visualStyle, setVisualStyle] = useState<VisualStyle>(project.visualStyle || 'Cinematic');
  const [visualSourceMode, setVisualSourceMode] = useState<'hybrid' | 'factual-media'>('hybrid');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStylePreset>(
    project.subtitleStyle || 'hormozi-bold'
  );
  const [colorGrade, setColorGrade] = useState<ColorGradePreset>(project.colorGrade || 'natural');
  const [musicMood, setMusicMood] = useState<MusicMood>(project.musicMood || 'ambient');
  const [selectedEdgeVoice, setSelectedEdgeVoice] = useState<string>(
    voiceSettings.edgeVoice || 'id-ID-GadisNeural'
  );

  const [isRunning, setIsRunning] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [renderPercent, setRenderPercent] = useState(0);
  const [steps, setSteps] = useState<Record<CreatorStepKey, CreatorStepStatus>>({
    research: 'idle',
    script: 'idle',
    voice: 'idle',
    visual: 'idle',
    render: 'idle',
  });
  const [generatedScenes, setGeneratedScenes] = useState<SceneSegment[]>(project.scenes || []);
  const [collectedRefs, setCollectedRefs] = useState<KnowledgeReference[]>(project.references || []);
  const [collectedObservation, setCollectedObservation] = useState<ResearchObservation | undefined>(
    project.researchObservation
  );
  const [previewResult, setPreviewResult] = useState<RenderResult | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (pendingPrompt?.prompt) {
      setPromptInput(pendingPrompt.prompt);
      if (pendingPrompt.style) setVisualStyle(pendingPrompt.style);
      if (pendingPrompt.subtitleStyle) setSubtitleStyle(pendingPrompt.subtitleStyle);
      if (pendingPrompt.colorGrade) setColorGrade(pendingPrompt.colorGrade);
      if (pendingPrompt.musicMood) setMusicMood(pendingPrompt.musicMood);
      if (pendingPrompt.aspectRatio) setAspectRatio(pendingPrompt.aspectRatio);
      if (pendingPrompt.durationSec) setDurationSec(pendingPrompt.durationSec);
      onConsumePendingPrompt?.();
    }
  }, [pendingPrompt, onConsumePendingPrompt]);

  const setStepState = (key: CreatorStepKey, st: CreatorStepStatus) => {
    setSteps((prev) => ({ ...prev, [key]: st }));
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsRunning(false);
    setStatusMessage('Proses dihentikan oleh pengguna.');
  };

  const handleRunPromptToVideo = async () => {
    const cleanPrompt = promptInput.trim();
    if (!cleanPrompt) {
      onNotify('warning', 'Masukkan deskripsi prompt video yang ingin dibuat terlebih dahulu.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    setPreviewResult(null);
    setRenderPercent(0);
    setSteps({
      research: 'idle',
      script: 'idle',
      voice: 'idle',
      visual: 'idle',
      render: 'idle',
    });

    try {
      // 1. Live Multi-Search Research
      setStepState('research', 'running');
      setStatusMessage('Mengumpulkan referensi fakta & kata kunci topik...');
      const knowledge = await researchTopicKnowledge(
        cleanPrompt,
        language,
        config.geminiApiKey,
        {
          aiProvider: config.aiProvider || 'auto',
          openaiApiKey: config.openaiApiKey,
          claudeApiKey: config.claudeApiKey,
        }
      ).catch(() => undefined);
      if (controller.signal.aborted) throw new Error('Proses dibatalkan.');
      setStepState('research', 'done');

      // 2. Prompt -> Structured Script + Precision Auto-Fix + Visual Prompts
      setStepState('script', 'running');
      setStatusMessage('Menyusun naskah & memvalidasi presisi adegan...');
      const scriptRes = await generateScriptWithBestAi({
        config,
        topic: cleanPrompt,
        aspectRatio,
        targetDurationSec: durationSec,
        tone: 'Edukatif & Jelas',
        language,
        knowledge,
      });

      const promptList = await generateVisualPromptsWithBestAi({
        config,
        topic: cleanPrompt,
        aspectRatio,
        visualStyle,
        scenes: scriptRes.scenes,
      }).catch(() => []);

      const scenesWithPrompts = scriptRes.scenes.map((sc, idx) => {
        const match = promptList.find((p) => p.id === sc.id) ?? promptList[idx];
        return {
          ...sc,
          visualPrompt: match?.visualPrompt || sc.visualPrompt,
          visualSearchQuery: match?.visualSearchQuery || sc.visualSearchQuery,
        };
      });

      const draftProject: ScriptProject = {
        ...project,
        topic: cleanPrompt,
        aspectRatio,
        targetDurationSec: durationSec,
        language,
        visualStyle,
        subtitleStyle,
        colorGrade,
        musicMood,
        transitionStyle: 'auto',
        transitionDurationSec: 0.5,
        titleOptions: scriptRes.titleOptions,
        selectedTitle: scriptRes.titleOptions[0] || cleanPrompt.slice(0, 70),
        hookHeadline: scriptRes.hookHeadline,
        thumbnailText: scriptRes.thumbnailText,
        ctaText: scriptRes.ctaText,
        knowledgeSummary: scriptRes.knowledgeSummary,
        references: scriptRes.references,
        researchObservation: scriptRes.researchObservation || knowledge?.observation,
        scenes: scenesWithPrompts,
      };

      const { project: precisionProject } = autoFixScriptPrecision(draftProject);
      const { project: fypReadyProject } = optimizeProjectLocallyForFyp(precisionProject);
      setGeneratedScenes(fypReadyProject.scenes);
      setCollectedRefs(fypReadyProject.references || []);
      setCollectedObservation(fypReadyProject.researchObservation);
      onUpdateProject(() => fypReadyProject);
      if (controller.signal.aborted) throw new Error('Proses dibatalkan.');
      setStepState('script', 'done');

      // 3. Free Edge Neural Voiceover per scene (respecting active config provider)
      setStepState('voice', 'running');
      setStatusMessage('Merekam suara narator Neural gratis...');
      const voicedScenes: SceneSegment[] = [];
      for (let i = 0; i < fypReadyProject.scenes.length; i += 1) {
        if (controller.signal.aborted) throw new Error('Proses dibatalkan.');
        const sc = fypReadyProject.scenes[i];
        setStatusMessage(`Merekam narasi Segmen ${i + 1}/${fypReadyProject.scenes.length}...`);
        try {
          const voiced = await generateVoiceoverForScene({
            scene: sc,
            index: i,
            language,
            ttsProvider: config.ttsProvider || 'edge-tts',
            edgeVoice: selectedEdgeVoice,
            geminiApiKey: config.geminiApiKey,
            geminiVoice: voiceSettings.geminiVoice || 'Kore',
            openaiApiKey: config.openaiApiKey,
            openaiVoice: voiceSettings.openaiVoice || config.openaiTtsVoice || 'coral',
            elevenLabsApiKey: config.elevenLabsApiKey,
            elevenLabsModel: config.elevenLabsModel,
            elevenLabsVoiceId: voiceSettings.elevenLabsVoiceId,
            rate: voiceSettings.rate,
            pitch: voiceSettings.pitch,
            forceRegenerate: true,
          });
          const dur =
            voiced.audioDurationSec ||
            (voiced.audioDataUrl ? await measureAudioDuration(voiced.audioDataUrl) : voiced.durationSec);
          voicedScenes.push({
            ...voiced,
            audioDurationSec: dur,
            durationSec: dur,
          });
        } catch {
          voicedScenes.push(sc);
        }
      }
      setGeneratedScenes(voicedScenes);
      onUpdateProject((prev) => ({ ...prev, scenes: voicedScenes }));
      setStepState('voice', 'done');

      // 4. Accurate Visual Matching + Free AI Illustration Fallback
      setStepState('visual', 'running');
      setStatusMessage('Mencocokkan footage & ilustrasi visual presisi per adegan...');
      const topicEn = extractEnglishVisualQuery(cleanPrompt);
      const wikiBackup = topicEn ? await fetchTopicRealImages(topicEn).catch(() => []) : [];
      const usedMediaUrls = new Set<string>();
      const usedWikiUrls = new Set<string>();
      const visualizedScenes: SceneSegment[] = [...voicedScenes];

      for (let i = 0; i < visualizedScenes.length; i += 2) {
        if (controller.signal.aborted) throw new Error('Proses dibatalkan.');
        const batch = [i, i + 1].filter((idx) => idx < visualizedScenes.length);
        await Promise.all(
          batch.map(async (idx) => {
            const sc = visualizedScenes[idx];
            const query =
              sc.visualSearchQuery?.trim() ||
              extractEnglishVisualQuery(`${sc.narration} ${sc.visualHint}`, topicEn);
            const items = await searchAccurateMediaForScene(
              query,
              aspectRatio,
              true,
              cleanPrompt,
              sc.narration
            ).catch(() => []);
            const pick = items.find((m) => !usedMediaUrls.has(m.url)) || items[0];
            if (pick) {
              usedMediaUrls.add(pick.url);
              const dl = await downloadMediaItemForCanvas(pick).catch(() => null);
              if (dl?.dataUrl) {
                visualizedScenes[idx] =
                  dl.mediaType === 'video'
                    ? {
                        ...sc,
                        videoDataUrl: dl.dataUrl,
                        videoBlob: dl.blob,
                        videoFileName: `${pick.source}: ${pick.title}`,
                        imageSource: 'uploaded',
                      }
                    : {
                        ...sc,
                        imageDataUrl: dl.dataUrl,
                        imageSource: 'uploaded',
                      };
                return;
              }
            }
            const aiImg =
              visualSourceMode === 'hybrid'
                ? await fetchFreeAiImage(
                    sc.visualPrompt || `${visualStyle} scene depicting ${query}`,
                    aspectRatio,
                    visualStyle
                  )
                : null;
            if (aiImg) {
              visualizedScenes[idx] = {
                ...sc,
                imageDataUrl: aiImg,
                imageSource: 'pollinations',
              };
              return;
            }
            const backup = wikiBackup.find((u) => !usedWikiUrls.has(u));
            if (backup) {
              usedWikiUrls.add(backup);
              visualizedScenes[idx] = {
                ...sc,
                imageDataUrl: backup,
                imageSource: 'uploaded',
              };
              return;
            }
            const fallbackAi =
              visualSourceMode === 'factual-media'
                ? await fetchFreeAiImage(
                    sc.visualPrompt || `${visualStyle} scene depicting ${query}`,
                    aspectRatio,
                    visualStyle
                  )
                : null;
            if (fallbackAi) {
              visualizedScenes[idx] = {
                ...sc,
                imageDataUrl: fallbackAi,
                imageSource: 'pollinations',
              };
              return;
            }
            visualizedScenes[idx] = {
              ...sc,
              imageDataUrl: generateOfflineCanvasCard(sc, idx, aspectRatio),
              imageSource: 'canvas-card',
            };
          })
        );
      }
      setGeneratedScenes(visualizedScenes);
      const visualProject: ScriptProject = {
        ...fypReadyProject,
        scenes: visualizedScenes,
      };
      onUpdateProject(() => visualProject);
      setStepState('visual', 'done');

      // 5. Render Canvas Video + MP4 Conversion + SEO & Thumbnail
      setStepState('render', 'running');
      setStatusMessage('Merender video dengan subtitle karaoke & BGM...');
      if (!canvasRef.current) {
        throw new Error('Kanvas render belum siap.');
      }

      const rawRender = await renderVideoInBrowser({
        scenes: visualizedScenes,
        aspectRatio,
        canvasEl: canvasRef.current,
        signal: controller.signal,
        options: {
          fps: 30,
          resolution: aspectRatio === '16:9' ? '1080p' : '720p',
          enableKenBurns: true,
          enableCrossfade: true,
          transitionStyle: 'auto',
          transitionDurationSec: 0.5,
          showSubtitles: true,
          subtitlePosition: aspectRatio === '9:16' ? 'center' : 'bottom',
          subtitleFontSize: 'md',
          subtitleStyle,
          colorGrade,
          normalizeLoudness: true,
          references: visualProject.references,
          showHookBanner: true,
          showSubscribeCta: true,
          musicMood,
          hookHeadline: visualProject.hookHeadline,
          ctaText: visualProject.ctaText,
        },
        onProgress: (p) => {
          setRenderPercent(p.percent);
          setStatusMessage(
            `Merender frame Scene ${p.currentSceneIndex + 1}/${p.totalScenes} (${p.percent}%)...`
          );
        },
      });

      let finalRender = rawRender;
      setStatusMessage('Mengonversi ke 1 file MP4 kompatibel YouTube & TikTok...');
      try {
        const mp4Blob = await convertVideoBlobToMp4Best(rawRender.blob);
        if (mp4Blob && mp4Blob.type.includes('mp4')) {
          finalRender = {
            ...rawRender,
            blob: mp4Blob,
            url: URL.createObjectURL(mp4Blob),
            mimeType: 'video/mp4',
            sizeBytes: mp4Blob.size,
          };
          URL.revokeObjectURL(rawRender.url);
        }
      } catch {
        // Keep browser native recording if FFmpeg fallback unavailable
      }

      const seoPkg = await generateSeoAndSocialKitsWithBestAi({
        config,
        topic: cleanPrompt,
        selectedTitle: visualProject.selectedTitle,
        aspectRatio,
        language,
        hookHeadline: visualProject.hookHeadline,
        scenes: visualizedScenes,
        references: visualProject.references,
      }).catch(() => null);

      if (seoPkg) {
        onUpdateSeo(seoPkg);
      }

      const thumbUrl = await generateHighCtrThumbnail({
        aspectRatio,
        thumbnailText: visualProject.thumbnailText,
        title: visualProject.selectedTitle,
        backgroundImageUrl: visualProject.scenes[0]?.imageDataUrl,
      }).catch(() => undefined);
      if (thumbUrl) {
        onUpdateProject((prev) => ({ ...prev, thumbnailDataUrl: thumbUrl }));
      }

      onSetRenderResult(finalRender);
      setPreviewResult(finalRender);
      setStepState('render', 'done');
      setStatusMessage('Video selesai dibuat dan siap diunduh atau diunggah!');
      onNotify('success', 'Pembuat AI selesai! Video MP4 siap ditonton, diedit, atau dipush.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat video dari prompt.';
      setStatusMessage(msg);
      onNotify('error', msg);
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const STEP_LABELS: Array<{ key: CreatorStepKey; label: string }> = [
    { key: 'research', label: '1. Riset Fakta & Konteks Topik' },
    { key: 'script', label: '2. Naskah & Validasi Presisi' },
    { key: 'voice', label: '3. Voiceover Edge Neural (Gratis)' },
    { key: 'visual', label: '4. Footage & Ilustrasi Sinkron' },
    { key: 'render', label: '5. Render Video MP4 & Paket SEO' },
  ];

  const handleDownloadResult = () => {
    if (!previewResult) return;
    const ext = previewResult.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const slug = (promptInput || 'video-pembuat-ai')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const a = document.createElement('a');
    a.href = previewResult.url;
    a.download = `${slug || 'video-ai'}.${ext}`;
    a.click();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">
            Pembuat AI · Text Prompt to Video (100% Gratis Tanpa Watermark)
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Buat Video Otomatis dari Prompt Teks
          </h1>
        </div>
        <div className="text-xs font-mono-tabular text-[#9AA4B2]">
          {aspectRatio} · {durationSec} detik · Edge Neural + Visual Presisi
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Prompt Composer & CapCut-style Controls */}
        <section className="lg:col-span-5 rounded-xl border border-white/10 bg-[#121722] p-5 space-y-5">
          <div className="space-y-2">
            <label htmlFor="ai-creator-prompt" className="block text-sm font-semibold text-white">
              Tuliskan Prompt / Ide Video Anda
            </label>
            <textarea
              id="ai-creator-prompt"
              rows={5}
              disabled={isRunning}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Contoh: Jelaskan secara menyentuh kisah turunnya surat Al-Fatihah dan mengapa surat ini disebut Ummul Kitab dalam 45 detik..."
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-3 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none disabled:opacity-60"
            />
            <div className="flex flex-wrap gap-1.5">
              {PROMPT_STARTERS.map((st) => (
                <button
                  key={st.label}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setPromptInput(st.prompt)}
                  className="rounded border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-[11px] text-[#E6E9EF] hover:border-[#E5484D]/50 disabled:opacity-50"
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#9AA4B2]">
                Target Durasi Video (Dikunci Tepat)
              </span>
              <span className="font-mono-tabular text-[11px] text-emerald-300">
                {durationSec} detik
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
              {[
                { value: 15, label: '15 dtk', hint: 'Super singkat' },
                { value: 30, label: '30 dtk', hint: 'Shorts cepat' },
                { value: 45, label: '45 dtk', hint: 'FYP ideal' },
                { value: 60, label: '60 dtk', hint: '1 menit' },
                { value: 90, label: '90 dtk', hint: '1,5 menit' },
                { value: 180, label: '180 dtk', hint: '3 menit' },
                { value: 300, label: '300 dtk', hint: '5 menit' },
              ].map((dur) => {
                const active = durationSec === dur.value;
                return (
                  <button
                    key={dur.value}
                    type="button"
                    disabled={isRunning}
                    title={dur.hint}
                    onClick={() => setDurationSec(dur.value)}
                    className={`rounded-lg border px-1.5 py-2 text-center font-mono-tabular text-[11px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-[#E5484D] bg-[#E5484D]/15 text-white'
                        : 'border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {dur.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">Rasio Layar</span>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-1">
                {(['9:16', '16:9'] as AspectRatio[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    disabled={isRunning}
                    onClick={() => setAspectRatio(r)}
                    className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
                      aspectRatio === r ? 'bg-[#181E2C] text-white' : 'text-[#9AA4B2] hover:text-white'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="ai-creator-style" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Gaya Visual
              </label>
              <select
                id="ai-creator-style"
                disabled={isRunning}
                value={visualStyle}
                onChange={(e) => setVisualStyle(e.target.value as VisualStyle)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                {VISUAL_STYLE_LIST.map((vs) => (
                  <option key={vs} value={vs}>
                    {vs}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="ai-creator-sub" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Gaya Subtitle
              </label>
              <select
                id="ai-creator-sub"
                disabled={isRunning}
                value={subtitleStyle}
                onChange={(e) => setSubtitleStyle(e.target.value as SubtitleStylePreset)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="hormozi-bold">Hormozi Bold (FYP)</option>
                <option value="karaoke-pill">Karaoke Sorot Modern</option>
                <option value="cinema-clean">Sinema Bersih</option>
              </select>
            </div>

            <div>
              <label htmlFor="ai-creator-lang" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Bahasa
              </label>
              <select
                id="ai-creator-lang"
                disabled={isRunning}
                value={language}
                onChange={(e) => setLanguage(e.target.value as ScriptProject['language'])}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="Bahasa Indonesia">Bahasa Indonesia</option>
                <option value="English">English</option>
                <option value="Bilingual (ID + EN)">Bilingual (ID + EN)</option>
              </select>
            </div>

            <div className="col-span-2">
              <label htmlFor="ai-creator-bgm" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Musik Latar (BGM)
              </label>
              <select
                id="ai-creator-bgm"
                disabled={isRunning}
                value={musicMood}
                onChange={(e) => setMusicMood(e.target.value as MusicMood)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="ambient">Ambient Halus</option>
                <option value="lofi">Lo-Fi Santai</option>
                <option value="upbeat">Upbeat Energik</option>
                <option value="none">Tanpa Musik</option>
              </select>
            </div>
          </div>

          <div className="space-y-2.5 rounded-lg border border-white/10 bg-[#0B0E14] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#9AA4B2]">
                Otak AI Penulis &amp; Riset Fakta (Gemini · ChatGPT · Claude · Free AI)
              </span>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="text-[11px] text-[#E5484D] hover:underline whitespace-nowrap"
                >
                  Atur Model &amp; Key Opsional
                </button>
              )}
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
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
                    className={`rounded-lg border p-2 text-left transition-colors ${
                      active
                        ? 'border-[#E5484D] bg-[#181E2C] text-white'
                        : 'border-white/10 bg-[#121722] text-[#9AA4B2] hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-white truncate">{opt.label}</span>
                      <span className="rounded bg-white/10 px-1 py-0.5 text-[9px] font-medium text-[#EDF0F5] shrink-0">
                        {opt.badge}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-[#9AA4B2] line-clamp-1">{opt.description}</p>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setVisualSourceMode('hybrid')}
                className={`rounded-md border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                  visualSourceMode === 'hybrid'
                    ? 'border-[#E5484D] bg-[#181E2C] text-white font-medium'
                    : 'border-white/10 bg-[#121722] text-[#9AA4B2] hover:text-white'
                }`}
              >
                Hibrid (Media Nyata + AI Art)
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setVisualSourceMode('factual-media')}
                className={`rounded-md border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                  visualSourceMode === 'factual-media'
                    ? 'border-[#E5484D] bg-[#181E2C] text-white font-medium'
                    : 'border-white/10 bg-[#121722] text-[#9AA4B2] hover:text-white'
                }`}
              >
                100% Media Nyata (Dokumenter)
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="ai-creator-voice" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
              Suara Narator Neural Gratis (Edge TTS)
            </label>
            <select
              id="ai-creator-voice"
              disabled={isRunning}
              value={selectedEdgeVoice}
              onChange={(e) => setSelectedEdgeVoice(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
            >
              {EDGE_TTS_VOICES.slice(0, 12).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2">
            {isRunning ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-red-500/40 bg-red-500/15 px-4 py-3 text-sm font-semibold text-red-200 hover:bg-red-500/25"
              >
                <Square className="h-4 w-4" />
                Hentikan Proses
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRunPromptToVideo}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#E5484D] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A]"
              >
                <Wand2 className="h-4 w-4" />
                Buat Video dari Prompt (Gratis)
              </button>
            )}
          </div>
        </section>

        {/* Right: Pipeline Progress & Output Video Preview */}
        <section className="lg:col-span-7 space-y-5">
          <div className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="h-4 w-4 text-[#E5484D]" />
                <span>Progres Pembuat AI</span>
              </div>
              {isRunning && (
                <span className="text-xs font-mono-tabular text-[#9AA4B2]">
                  {renderPercent > 0 ? `Render ${renderPercent}%` : 'Memproses...'}
                </span>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {STEP_LABELS.map((item) => {
                const st = steps[item.key];
                return (
                  <div
                    key={item.key}
                    className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs ${
                      st === 'done'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
                        : st === 'running'
                        ? 'border-[#E5484D]/50 bg-[#E5484D]/10 text-white'
                        : 'border-white/10 bg-[#0B0E14] text-[#9AA4B2]'
                    }`}
                  >
                    {st === 'done' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : st === 'running' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#E5484D]" />
                    ) : (
                      <Circle className="h-4 w-4 shrink-0 text-[#6C7687]" />
                    )}
                    <span>{item.label}</span>
                  </div>
                );
              })}
            </div>

            {statusMessage && (
              <p className="text-xs font-mono-tabular text-[#9AA4B2]">{statusMessage}</p>
            )}

            {/* Preview stage: shows rendered video when complete, or live canvas while rendering */}
            <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0B0E14] p-3">
              {previewResult ? (
                <video
                  src={previewResult.url}
                  controls
                  playsInline
                  className={`mx-auto rounded-lg bg-black ${
                    aspectRatio === '9:16' ? 'max-h-[420px]' : 'w-full max-h-[380px]'
                  }`}
                />
              ) : (
                <div className="flex flex-col items-center justify-center py-6">
                  <canvas
                    ref={canvasRef}
                    className={`rounded-lg bg-black ${
                      isRunning && steps.render === 'running'
                        ? aspectRatio === '9:16'
                          ? 'max-h-[360px] w-auto border border-white/10'
                          : 'w-full max-h-[340px] border border-white/10'
                        : 'hidden'
                    }`}
                  />
                  {(!isRunning || steps.render !== 'running') && (
                    <div className="py-8 text-center space-y-2">
                      <Video className="mx-auto h-8 w-8 text-[#6C7687]" />
                      <p className="text-sm font-medium text-white">Pratinjau Video Pembuat AI</p>
                      <p className="text-xs text-[#9AA4B2] max-w-md mx-auto">
                        Masukkan ide di panel kiri lalu klik "Buat Video dari Prompt". Naskah, suara
                        narator, visual adegan, dan subtitle akan tersusun otomatis.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {previewResult && (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadResult}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Unduh Video ({previewResult.mimeType.includes('mp4') ? 'MP4' : 'WebM'})
                </button>
                <button
                  type="button"
                  onClick={onOpenEditor}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-4 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Edit Naskah &amp; Visual Manual
                </button>
                <button
                  type="button"
                  onClick={onCompleteToExport}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/25 whitespace-nowrap"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Simpan &amp; Push Sosial Media
                </button>
              </div>
            )}
          </div>

          {collectedRefs.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <BookOpen className="h-4 w-4 text-[#E5484D]" />
                  <span>Referensi Pengetahuan &amp; Sumber AI ({collectedRefs.length})</span>
                </div>
                {collectedObservation && (
                  <span className="font-mono-tabular text-[11px] text-[#9AA4B2]">
                    {collectedObservation.enginesResponded.length} mesin ·{' '}
                    {collectedObservation.uniqueDomains.length} domain
                  </span>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {collectedRefs.slice(0, 6).map((ref, idx) => (
                  <a
                    key={`${ref.url}-${idx}`}
                    href={ref.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs hover:border-white/25"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{ref.title}</p>
                      <p className="truncate font-mono-tabular text-[10px] text-[#6C7687]">
                        {[ref.engine || ref.source, ref.domain].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#9AA4B2]" />
                  </a>
                ))}
              </div>
            </div>
          )}

          {generatedScenes.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">
                  Ringkasan Segmen Naskah ({generatedScenes.length} Adegan)
                </h2>
                <button
                  type="button"
                  onClick={onOpenEditor}
                  className="text-xs font-medium text-sky-300 hover:text-sky-200"
                >
                  Buka Editor Lengkap →
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {generatedScenes.map((sc, idx) => (
                  <div
                    key={sc.id}
                    className="rounded-lg border border-white/10 bg-[#0B0E14] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#9AA4B2]">
                      <span>
                        Scene {String(idx + 1).padStart(2, '0')} · {sc.title}
                      </span>
                      <span>{sc.durationSec}s</span>
                    </div>
                    <p className="text-xs text-[#E6E9EF] line-clamp-2">{sc.narration}</p>
                    {sc.visualSearchQuery && (
                      <p className="text-[10px] font-mono-tabular text-sky-300 truncate">
                        Visual: {sc.visualSearchQuery}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
