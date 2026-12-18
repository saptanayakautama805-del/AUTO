import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clapperboard,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import { extractEnglishVisualQuery } from '../services/geminiClient';
import {
  AccurateMediaItem,
  downloadMediaItemForCanvas,
  searchAccurateMediaForScene,
} from '../services/knowledgeClient';
import { generateVoiceoverForScene } from '../services/ttsClient';
import { computeWordTimingsFromAudio, generateOfflineCanvasCard } from '../services/videoRenderer';
import { loadVoiceClones } from '../services/voiceCloneClient';
import {
  SceneSegment,
  ScriptProject,
  StudioConfig,
  VoiceSettings,
} from '../types/studio';

interface CapCutSyncStudioProps {
  project: ScriptProject;
  config: StudioConfig;
  voiceSettings?: VoiceSettings;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

function splitScriptIntoSyncBeats(rawText: string, topicHint: string): Array<{
  title: string;
  narration: string;
  durationSec: number;
  visualSearchQuery: string;
}> {
  const cleaned = rawText.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  // Split by line breaks first; if a line is long (> 34 words), split by sentence boundaries
  const rawLines = cleaned
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const line of rawLines) {
    const words = line.split(/\s+/).filter(Boolean);
    if (words.length <= 32) {
      chunks.push(line);
      continue;
    }
    const sentences = line
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    let buf = '';
    for (const s of sentences) {
      const next = buf ? `${buf} ${s}` : s;
      if (next.split(/\s+/).length <= 32) {
        buf = next;
      } else {
        if (buf) chunks.push(buf);
        buf = s;
      }
    }
    if (buf) chunks.push(buf);
  }

  const baseEn = extractEnglishVisualQuery(topicHint || cleaned.slice(0, 100));
  return chunks.map((text, idx) => {
    const words = text.split(/\s+/).filter(Boolean).length;
    const dur = Math.max(3, Math.round((words / 2.5 + 0.5) * 10) / 10);
    const beatEn = extractEnglishVisualQuery(text, baseEn);
    const visualQ = beatEn || baseEn;
    const labelPreview = text.split(/\s+/).slice(0, 4).join(' ');
    return {
      title: `Beat ${idx + 1}: ${labelPreview}${words > 4 ? '...' : ''}`,
      narration: text,
      durationSec: dur,
      visualSearchQuery: visualQ,
    };
  });
}

async function fetchBeatOpenImageDataUrl(
  prompt: string,
  aspectRatio: ScriptProject['aspectRatio'],
  visualStyle: ScriptProject['visualStyle']
): Promise<string | null> {
  const w = aspectRatio === '16:9' ? 1280 : 720;
  const h = aspectRatio === '16:9' ? 720 : 1280;
  const seed = Math.floor(Math.random() * 100000);
  const encodedPrompt = encodeURIComponent(
    `${prompt.trim().slice(0, 200)}, ${visualStyle}, high quality, no text`
  );
  const rawUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${w}&height=${h}&seed=${seed}&nologo=true`;
  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');
  const target = isStaticHost ? rawUrl : `/api/image-proxy?url=${encodeURIComponent(rawUrl)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    const res = await fetch(target, { signal: controller.signal });
    clearTimeout(timer);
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

function formatClock(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const CapCutSyncStudio: React.FC<CapCutSyncStudioProps> = ({
  project,
  config,
  voiceSettings,
  onUpdateProject,
  onNotify,
}) => {
  const [scriptDraft, setScriptDraft] = useState<string>(() =>
    project.scenes.map((s) => s.narration).filter(Boolean).join('\n')
  );
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    () => project.scenes[0]?.id || null
  );
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [syncProgressText, setSyncProgressText] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [isRefreshingBeatVoice, setIsRefreshingBeatVoice] = useState(false);
  const [isSearchingBeatMedia, setIsSearchingBeatMedia] = useState(false);
  const [beatMediaHits, setBeatMediaHits] = useState<AccurateMediaItem[]>([]);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioSceneIdRef = useRef<string | null>(null);
  const lastTickRef = useRef<number>(0);

  // Keep script draft synced if user generated new scenes externally while draft wasn't manually diverged
  useEffect(() => {
    const joined = project.scenes.map((s) => s.narration).filter(Boolean).join('\n');
    if (joined && !scriptDraft.trim()) {
      setScriptDraft(joined);
    }
    if (!selectedSceneId && project.scenes[0]?.id) {
      setSelectedSceneId(project.scenes[0].id);
    } else if (selectedSceneId && !project.scenes.some((s) => s.id === selectedSceneId)) {
      setSelectedSceneId(project.scenes[0]?.id || null);
    }
  }, [project.scenes, selectedSceneId, scriptDraft]);

  const timelineSpans = useMemo(() => {
    let cursor = 0;
    return project.scenes.map((sc, idx) => {
      const words = (sc.narration || '').split(/\s+/).filter(Boolean).length;
      const wordEst = Math.max(2.5, Math.round((words / 2.55 + 0.45) * 10) / 10);
      const dur = Math.max(2.0, sc.audioDurationSec || sc.durationSec || wordEst);
      const start = cursor;
      const end = cursor + dur;
      cursor = end;
      return { scene: sc, index: idx, start, end, dur };
    });
  }, [project.scenes]);

  const totalDurationSec = timelineSpans.length > 0 ? timelineSpans[timelineSpans.length - 1].end : 0;

  const activeSpan = useMemo(() => {
    if (timelineSpans.length === 0) return null;
    return (
      timelineSpans.find((sp) => playheadSec >= sp.start && playheadSec < sp.end) ||
      timelineSpans[timelineSpans.length - 1]
    );
  }, [timelineSpans, playheadSec]);

  const selectedScene = useMemo(
    () =>
      project.scenes.find((s) => s.id === selectedSceneId) ||
      activeSpan?.scene ||
      project.scenes[0] ||
      null,
    [project.scenes, selectedSceneId, activeSpan]
  );

  const activeWordTimings = useMemo(() => {
    if (!activeSpan?.scene.narration) return [];
    return computeWordTimingsFromAudio(activeSpan.scene.narration, activeSpan.dur, null);
  }, [activeSpan]);

  const activeWordIndex = useMemo(() => {
    if (!activeSpan || activeWordTimings.length === 0) return -1;
    const localTime = Math.max(0, playheadSec - activeSpan.start);
    const idx = activeWordTimings.findIndex(
      (w) => localTime >= w.startSec && localTime <= w.endSec
    );
    if (idx !== -1) return idx;
    const passed = activeWordTimings.filter((w) => w.startSec <= localTime).length;
    return Math.max(0, passed - 1);
  }, [activeSpan, activeWordTimings, playheadSec]);

  const stopAudio = () => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.removeAttribute('src');
    }
    activeAudioSceneIdRef.current = null;
  };

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, []);

  // Synchronized Timeline Playback Loop (Audio + Visual + Karaoke Words)
  useEffect(() => {
    if (!isPlaying || timelineSpans.length === 0) {
      stopAudio();
      return;
    }

    lastTickRef.current = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.12, Math.max(0, (now - lastTickRef.current) / 1000));
      lastTickRef.current = now;

      setPlayheadSec((prev) => {
        const next = prev + dt;
        if (next >= totalDurationSec) {
          setIsPlaying(false);
          return 0;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, timelineSpans.length, totalDurationSec]);

  // Trigger real baked voiceover audio when entering a new beat during playback
  useEffect(() => {
    if (!isPlaying || !activeSpan) return;
    const sc = activeSpan.scene;
    if (activeAudioSceneIdRef.current === sc.id) return;

    activeAudioSceneIdRef.current = sc.id;
    const hasAudio = Boolean(sc.audioDataUrl && sc.audioDataUrl.startsWith('data:audio'));
    if (!hasAudio) {
      if (audioElRef.current) {
        audioElRef.current.pause();
      }
      return;
    }

    if (!audioElRef.current) {
      audioElRef.current = new Audio();
    }
    const audio = audioElRef.current;
    audio.src = sc.audioDataUrl!;
    const offset = Math.max(0, playheadSec - activeSpan.start);
    audio.currentTime = Math.min(offset, Math.max(0, activeSpan.dur - 0.15));
    void audio.play().catch(() => undefined);
  }, [isPlaying, activeSpan, playheadSec]);

  const handleLoadFromProjectScenes = () => {
    const text = project.scenes.map((s) => s.narration).filter(Boolean).join('\n');
    setScriptDraft(text);
    onNotify('info', `Teks dimuat dari ${project.scenes.length} segmen naskah aktif.`);
  };

  const handleConvertTextToSyncedBeats = () => {
    if (!scriptDraft.trim()) {
      onNotify('warning', 'Tempel atau ketik naskah Anda terlebih dahulu untuk disinkronkan.');
      return;
    }
    const beats = splitScriptIntoSyncBeats(scriptDraft, project.topic || project.selectedTitle || '');
    if (beats.length === 0) return;

    const prevScenes = project.scenes;
    const nextScenes: SceneSegment[] = beats.map((b, idx) => {
      const prev = prevScenes[idx];
      const sameNarration = prev && prev.narration.trim() === b.narration.trim();
      return {
        id: prev?.id || `scene-cc-${Date.now()}-${idx + 1}`,
        role: idx === 0 ? 'hook' : idx === beats.length - 1 ? 'cta' : 'body',
        speakerRole: project.dialogueMode ? (idx % 2 === 0 ? 'A' : 'B') : undefined,
        title: b.title,
        narration: b.narration,
        durationSec: b.durationSec,
        visualHint: sameNarration ? prev?.visualHint || b.title : b.title,
        visualSearchQuery: b.visualSearchQuery,
        visualKeywordTags: b.visualSearchQuery.split(/\s+/).slice(0, 5),
        visualPrompt:
          (sameNarration ? prev?.visualPrompt : '') ||
          `${project.visualStyle} scene clearly depicting ${b.visualSearchQuery}, crisp lighting, zero text`,
        imageDataUrl: sameNarration ? prev?.imageDataUrl : undefined,
        imageSource: sameNarration ? prev?.imageSource : undefined,
        videoDataUrl: sameNarration ? prev?.videoDataUrl : undefined,
        videoBlob: sameNarration ? prev?.videoBlob : undefined,
        videoFileName: sameNarration ? prev?.videoFileName : undefined,
        audioDataUrl: sameNarration ? prev.audioDataUrl : undefined,
        audioDurationSec: sameNarration ? prev.audioDurationSec : undefined,
        audioSource: sameNarration ? prev.audioSource : undefined,
      };
    });

    onUpdateProject((prev) => ({
      ...prev,
      topic: prev.topic.trim() || beats[0].title.replace(/^Beat 1:\s*/i, ''),
      scenes: nextScenes,
    }));
    setSelectedSceneId(nextScenes[0]?.id || null);
    setPlayheadSec(0);
    onNotify(
      'success',
      `Teks berhasil dipecah & disinkronkan menjadi ${nextScenes.length} beat timeline! Klik "Sinkronkan Audio & Visual" untuk mengunci suara dan gambar otomatis.`
    );
  };

  const handleSyncAllVoiceAndMedia = async () => {
    if (project.scenes.length === 0) {
      onNotify('warning', 'Klik "Sinkronkan Teks -> Beat Video" terlebih dahulu.');
      return;
    }

    setIsSyncingAll(true);
    setIsPlaying(false);
    const savedClones = loadVoiceClones();
    const activeClone =
      savedClones.find((c) => c.id === voiceSettings?.activeVoiceCloneId) || savedClones[0] || null;

    const working = [...project.scenes];
    const usedUrls = new Set<string>();
    const topicSeed = project.topic || project.selectedTitle || working[0]?.title || '';

    try {
      for (let i = 0; i < working.length; i++) {
        let sc = working[i];
        setSyncProgressText(`Menyelaraskan Beat ${i + 1}/${working.length}: suara & visual...`);

        if (!sc.audioDataUrl && sc.narration.trim()) {
          const isHostB = Boolean(project.dialogueMode) && sc.speakerRole === 'B';
          const hostB = voiceSettings?.dialogueHostB;
          sc = await generateVoiceoverForScene({
            scene: sc,
            index: i,
            language: project.language,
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
            elevenLabsVoiceId: isHostB
              ? hostB?.elevenLabsVoiceId || voiceSettings?.elevenLabsVoiceId
              : voiceSettings?.elevenLabsVoiceId,
            elevenLabsStability: voiceSettings?.elevenLabsStability,
            elevenLabsSimilarity: voiceSettings?.elevenLabsSimilarity,
            elevenLabsStyle: voiceSettings?.elevenLabsStyle,
            rate: isHostB ? hostB?.rate ?? voiceSettings?.rate : voiceSettings?.rate,
            pitch: isHostB ? hostB?.pitch ?? voiceSettings?.pitch : voiceSettings?.pitch,
            requireBakeableAudio: true,
          }).catch(() => sc);
        }

        if (!sc.videoDataUrl && (!sc.imageDataUrl || sc.imageSource === 'canvas-card')) {
          const topicEn = extractEnglishVisualQuery(topicSeed);
          const q = (sc.visualSearchQuery || extractEnglishVisualQuery(sc.narration, topicEn)).trim();
          const items = await searchAccurateMediaForScene(
            q,
            project.aspectRatio,
            true,
            topicSeed,
            sc.narration
          ).catch(() => [] as AccurateMediaItem[]);
          const pick = items.find((m) => !usedUrls.has(m.url));
          let applied = false;
          if (pick) {
            usedUrls.add(pick.url);
            const dl = await downloadMediaItemForCanvas(pick).catch(() => null);
            if (dl?.dataUrl) {
              applied = true;
              sc =
                dl.mediaType === 'video'
                  ? {
                      ...sc,
                      visualSearchQuery: q,
                      videoDataUrl: dl.dataUrl,
                      videoBlob: dl.blob,
                      videoFileName: `${pick.source}: ${pick.title}`,
                      imageSource: 'uploaded',
                    }
                  : {
                      ...sc,
                      visualSearchQuery: q,
                      imageDataUrl: dl.dataUrl,
                      imageSource: 'uploaded',
                    };
            }
          }
          if (!applied) {
            const promptText =
              sc.visualPrompt?.trim() ||
              `${project.visualStyle} scene clearly depicting ${q}${topicEn && !q.includes(topicEn) ? ` for ${topicEn}` : ''}`;
            const openImg = await fetchBeatOpenImageDataUrl(
              promptText,
              project.aspectRatio,
              project.visualStyle
            );
            if (openImg) {
              applied = true;
              sc = {
                ...sc,
                visualSearchQuery: q,
                visualPrompt: promptText,
                imageDataUrl: openImg,
                imageSource: 'pollinations',
              };
            }
          }
          if (!applied && items[0]) {
            const dl = await downloadMediaItemForCanvas(items[0]).catch(() => null);
            if (dl?.dataUrl) {
              applied = true;
              sc =
                dl.mediaType === 'video'
                  ? {
                      ...sc,
                      visualSearchQuery: q,
                      videoDataUrl: dl.dataUrl,
                      videoBlob: dl.blob,
                      videoFileName: `${items[0].source}: ${items[0].title}`,
                      imageSource: 'uploaded',
                    }
                  : {
                      ...sc,
                      visualSearchQuery: q,
                      imageDataUrl: dl.dataUrl,
                      imageSource: 'uploaded',
                    };
            }
          }
          if (!applied && !sc.imageDataUrl) {
            sc = {
              ...sc,
              visualSearchQuery: q,
              imageDataUrl: generateOfflineCanvasCard(sc, i, project.aspectRatio),
              imageSource: 'canvas-card',
            };
          }
        }

        working[i] = sc;
      }

      onUpdateProject((prev) => ({
        ...prev,
        scenes: working,
      }));
      setScriptDraft(working.map((s) => s.narration).filter(Boolean).join('\n'));
      onNotify(
        'success',
        `CapCut Sync selesai! Seluruh ${working.length} beat kini terkunci presisi antara teks, voiceover, subtitle karaoke & visual.`
      );
    } finally {
      setIsSyncingAll(false);
      setSyncProgressText('');
    }
  };

  const handleRegenerateSelectedVoice = async () => {
    if (!selectedScene || !selectedScene.narration.trim()) return;
    setIsRefreshingBeatVoice(true);
    try {
      const idx = Math.max(0, project.scenes.findIndex((s) => s.id === selectedScene.id));
      const savedClones = loadVoiceClones();
      const activeClone =
        savedClones.find((c) => c.id === voiceSettings?.activeVoiceCloneId) || savedClones[0] || null;
      const isHostB = Boolean(project.dialogueMode) && selectedScene.speakerRole === 'B';
      const hostB = voiceSettings?.dialogueHostB;

      const updated = await generateVoiceoverForScene({
        scene: selectedScene,
        index: idx,
        language: project.language,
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
        elevenLabsVoiceId: isHostB
          ? hostB?.elevenLabsVoiceId || voiceSettings?.elevenLabsVoiceId
          : voiceSettings?.elevenLabsVoiceId,
        rate: isHostB ? hostB?.rate ?? voiceSettings?.rate : voiceSettings?.rate,
        pitch: isHostB ? hostB?.pitch ?? voiceSettings?.pitch : voiceSettings?.pitch,
        requireBakeableAudio: true,
      });

      onUpdateProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) => (s.id === selectedScene.id ? updated : s)),
      }));
      onNotify(
        'success',
        `Suara & durasi (${updated.audioDurationSec || updated.durationSec}s) beat ini diperbarui dan dikunci ke timeline.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menyinkronkan suara beat ini.');
    } finally {
      setIsRefreshingBeatVoice(false);
    }
  };

  const handleSearchBeatMedia = async () => {
    if (!selectedScene) return;
    const topicEn = extractEnglishVisualQuery(project.topic || project.selectedTitle || '');
    const q = (
      selectedScene.visualSearchQuery ||
      extractEnglishVisualQuery(selectedScene.narration, topicEn)
    ).trim();
    if (!q) return;
    setIsSearchingBeatMedia(true);
    try {
      const items = await searchAccurateMediaForScene(
        q,
        project.aspectRatio,
        true,
        project.topic || project.selectedTitle,
        selectedScene.narration
      );
      setBeatMediaHits(items.slice(0, 6));
      if (items.length === 0) {
        onNotify('info', `Belum ditemukan media yang akurat untuk "${q}". Coba kata kunci bahasa Inggris lebih spesifik.`);
      }
    } finally {
      setIsSearchingBeatMedia(false);
    }
  };

  const handleApplyBeatMedia = async (item: AccurateMediaItem) => {
    if (!selectedScene) return;
    try {
      const dl = await downloadMediaItemForCanvas(item);
      onUpdateProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) => {
          if (s.id !== selectedScene.id) return s;
          if (dl.mediaType === 'video') {
            return {
              ...s,
              videoDataUrl: dl.dataUrl,
              videoBlob: dl.blob,
              videoFileName: `${item.source}: ${item.title}`,
              imageSource: 'uploaded',
            };
          }
          return {
            ...s,
            imageDataUrl: dl.dataUrl,
            imageSource: 'uploaded',
            videoDataUrl: undefined,
            videoBlob: undefined,
            videoFileName: undefined,
          };
        }),
      }));
      onNotify('success', `Visual "${item.title}" dipasang pada beat aktif.`);
    } catch {
      onNotify('warning', 'Gagal mengunduh media terpilih — silakan pilih kandidat lain.');
    }
  };

  const handleUploadBeatMedia = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedScene) return;
    if (file.type.startsWith('video/')) {
      const url = URL.createObjectURL(file);
      onUpdateProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) =>
          s.id === selectedScene.id
            ? {
                ...s,
                videoDataUrl: url,
                videoBlob: file,
                videoFileName: file.name,
                imageSource: 'uploaded',
              }
            : s
        ),
      }));
      onNotify('success', `Klip "${file.name}" dipasang ke beat aktif.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      onUpdateProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) =>
          s.id === selectedScene.id
            ? {
                ...s,
                imageDataUrl: String(reader.result),
                imageSource: 'uploaded',
                videoDataUrl: undefined,
                videoBlob: undefined,
              }
            : s
        ),
      }));
      onNotify('success', `Gambar "${file.name}" dipasang ke beat aktif.`);
    };
    reader.readAsDataURL(file);
  };

  const bakedAudioCount = project.scenes.filter((s) => s.audioDataUrl?.startsWith('data:audio')).length;
  const visualReadyCount = project.scenes.filter((s) => s.videoDataUrl || s.imageDataUrl).length;

  return (
    <div className="rounded-xl border border-white/10 bg-[#121722] p-5 sm:p-6 space-y-6">
      {/* Studio Title & Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Clapperboard className="h-4 w-4 text-[#E5484D]" />
            <h2 className="text-base font-semibold text-white">
              CapCut Mode: Text-to-Video &amp; Timeline Sinkron Real-Time
            </h2>
          </div>
          <p className="mt-1 text-xs text-[#94A0B2]">
            Tempel atau ubah naskah bebas -&gt; pecah otomatis menjadi beat video -&gt; kunci durasi suara, subtitle karaoke kata-per-kata &amp; footage visual 1:1.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular">
          <span className="rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-[#EDF0F5]">
            {project.scenes.length} Beat · {formatClock(totalDurationSec)}
          </span>
          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
            Audio {bakedAudioCount}/{project.scenes.length}
          </span>
          <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-sky-300">
            Visual {visualReadyCount}/{project.scenes.length}
          </span>
        </div>
      </div>

      {/* Top Grid: Left Text-to-Video Editor | Right Synchronized Live Player */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left: Text-to-Video Script Splitter */}
        <div className="lg:col-span-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="capcut-script-draft" className="text-xs font-semibold text-white">
              Naskah Text-to-Video (1 Baris / Kalimat = 1 Beat Adegan)
            </label>
            {project.scenes.length > 0 && (
              <button
                type="button"
                onClick={handleLoadFromProjectScenes}
                className="text-[11px] font-medium text-[#94A0B2] hover:text-white underline underline-offset-2 whitespace-nowrap"
              >
                Muat Ulang dari Proyek
              </button>
            )}
          </div>

          <textarea
            id="capcut-script-draft"
            rows={7}
            disabled={isSyncingAll}
            value={scriptDraft}
            onChange={(e) => setScriptDraft(e.target.value)}
            placeholder={`Contoh:\nTahukah kamu hampir 80% orang langsung mengecek HP dalam 5 menit pertama bangun tidur?\nKebiasaan kecil ini memaksa otak masuk ke mode reaktif sejak detik awal.\nGanti dengan minum air putih dan paparan cahaya pagi 3 menit agar fokus kerja naik drastis.\nSimpan video ini dan subscribe untuk tips produktivitas lainnya!`}
            className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-3 text-xs leading-relaxed text-white placeholder-[#667285] focus:border-[#E5484D] focus:outline-none"
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isSyncingAll}
              onClick={handleConvertTextToSyncedBeats}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#E5484D]" />
              Sinkronkan Teks -&gt; Beat Video
            </button>

            <button
              type="button"
              disabled={isSyncingAll || project.scenes.length === 0}
              onClick={handleSyncAllVoiceAndMedia}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap"
            >
              {isSyncingAll ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              {isSyncingAll ? 'Menyelaraskan...' : 'Sinkronkan Audio & Visual Semua Beat'}
            </button>
          </div>

          {syncProgressText && (
            <p className="text-xs font-mono-tabular text-sky-300">{syncProgressText}</p>
          )}
        </div>

        {/* Right: Real-Time CapCut Preview Player */}
        <div className="lg:col-span-6 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white">Pratinjau Live Sinkron (Audio + Visual + Karaoke)</span>
            <span className="font-mono-tabular text-[#94A0B2]">
              {formatClock(playheadSec)} / {formatClock(totalDurationSec)}
            </span>
          </div>

          <div
            className={`relative mx-auto overflow-hidden rounded-xl border border-white/15 bg-[#090B10] ${
              project.aspectRatio === '16:9' ? 'w-full aspect-video' : 'w-full max-w-[260px] aspect-[9/16]'
            }`}
          >
            {activeSpan?.scene.videoDataUrl ? (
              <video
                key={activeSpan.scene.id}
                src={activeSpan.scene.videoDataUrl}
                muted
                autoPlay={isPlaying}
                loop
                playsInline
                className="h-full w-full object-cover"
              />
            ) : activeSpan?.scene.imageDataUrl ? (
              <img
                src={activeSpan.scene.imageDataUrl}
                alt={activeSpan.scene.title}
                className={`h-full w-full object-cover transition-transform duration-1000 ${
                  isPlaying ? 'scale-105' : 'scale-100'
                }`}
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center p-4 text-center text-xs text-[#667285]">
                <Film className="h-7 w-7 mb-2 opacity-60" />
                <span>Belum ada visual di beat aktif</span>
              </div>
            )}

            {/* Subtle Hook Overlay on Beat 1 */}
            {activeSpan && activeSpan.index === 0 && project.hookHeadline && (
              <div className="pointer-events-none absolute inset-x-3 top-3 rounded-md bg-black/75 px-2.5 py-1 text-center text-[11px] font-bold uppercase tracking-wide text-amber-300 border border-amber-400/35">
                {project.hookHeadline}
              </div>
            )}

            {/* Live Word-by-Word Karaoke Captions */}
            {activeSpan && activeWordTimings.length > 0 && (
              <div className="pointer-events-none absolute inset-x-3 bottom-4 flex justify-center">
                <div className="rounded-lg bg-black/75 px-3 py-1.5 text-center backdrop-blur-sm border border-white/10 max-w-full">
                  <p className="text-xs font-semibold leading-snug text-white">
                    {activeWordTimings
                      .slice(
                        Math.max(0, activeWordIndex - 3),
                        Math.max(6, activeWordIndex + 4)
                      )
                      .map((wt, offsetIdx) => {
                        const realIdx = Math.max(0, activeWordIndex - 3) + offsetIdx;
                        const active = realIdx === activeWordIndex;
                        return (
                          <span
                            key={`${wt.word}-${realIdx}`}
                            className={`inline-block mx-0.5 rounded px-1 transition-colors ${
                              active
                                ? 'bg-[#E5484D] text-white font-bold'
                                : realIdx < activeWordIndex
                                  ? 'text-white/95'
                                  : 'text-white/60'
                            }`}
                          >
                            {wt.word}
                          </span>
                        );
                      })}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Player Controls & Scrubber */}
          <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-2.5 space-y-2">
            <input
              type="range"
              aria-label="Scrub timeline CapCut"
              min={0}
              max={Math.max(1, totalDurationSec)}
              step={0.1}
              value={Math.min(playheadSec, totalDurationSec)}
              onChange={(e) => {
                const targetSec = Number(e.target.value);
                activeAudioSceneIdRef.current = null;
                setPlayheadSec(targetSec);
              }}
              className="w-full accent-[#E5484D]"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={timelineSpans.length === 0}
                  onClick={() => setIsPlaying((p) => !p)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#E5484D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-40 whitespace-nowrap"
                >
                  {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {isPlaying ? 'Jeda Preview' : 'Putar Sinkron'}
                </button>
                <button
                  type="button"
                  disabled={timelineSpans.length === 0}
                  onClick={() => {
                    activeAudioSceneIdRef.current = null;
                    setPlayheadSec(0);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#121722] px-2.5 py-1.5 text-xs text-[#94A0B2] hover:text-white"
                  title="Ulangi dari 00:00"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Awal
                </button>
              </div>
              {activeSpan && (
                <span className="text-[11px] font-mono-tabular text-[#94A0B2] truncate">
                  Beat {activeSpan.index + 1}/{timelineSpans.length}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Multi-Track CapCut Timeline Strip */}
      {timelineSpans.length > 0 && (
        <div className="space-y-2 rounded-xl border border-white/10 bg-[#0B0E14] p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-[#E5484D]" />
              Timeline Multi-Track (Visual · Subtitle Karaoke · Voiceover Terkunci)
            </span>
            <span className="text-[11px] text-[#94A0B2]">
              Klik blok mana saja untuk mengedit teks, visual, atau suara beat
            </span>
          </div>

          <div className="overflow-x-auto pb-2 space-y-1.5">
            {/* Track 1: Visual Footage */}
            <div className="flex items-center gap-1.5 min-w-max">
              <span className="w-20 shrink-0 text-[10px] font-mono-tabular uppercase text-[#94A0B2] flex items-center gap-1">
                <ImageIcon className="h-3 w-3" /> Visual
              </span>
              {timelineSpans.map((sp) => {
                const isSelected = selectedScene?.id === sp.scene.id;
                const isCurrentPlay = activeSpan?.scene.id === sp.scene.id && isPlaying;
                const widthPx = Math.max(96, Math.round(sp.dur * 16));
                return (
                  <button
                    key={`vis-${sp.scene.id}`}
                    type="button"
                    style={{ width: `${widthPx}px` }}
                    onClick={() => {
                      setSelectedSceneId(sp.scene.id);
                      activeAudioSceneIdRef.current = null;
                      setPlayheadSec(sp.start);
                    }}
                    className={`relative h-12 shrink-0 overflow-hidden rounded-md border text-left transition-all ${
                      isSelected
                        ? 'border-[#E5484D] ring-1 ring-[#E5484D]'
                        : isCurrentPlay
                          ? 'border-sky-400'
                          : 'border-white/10 hover:border-white/30'
                    } bg-[#121722]`}
                  >
                    {sp.scene.imageDataUrl && (
                      <img
                        src={sp.scene.imageDataUrl}
                        alt=""
                        className="absolute inset-0 h-full w-full object-cover opacity-40"
                      />
                    )}
                    <div className="relative z-10 flex h-full flex-col justify-between p-1.5">
                      <span className="truncate text-[10px] font-semibold text-white">
                        #{sp.index + 1} {sp.scene.videoDataUrl ? 'Video' : sp.scene.imageDataUrl ? 'Foto' : 'Kosong'}
                      </span>
                      <span className="font-mono-tabular text-[9px] text-white/80">
                        {sp.dur.toFixed(1)}s
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Track 2: Subtitles / Text */}
            <div className="flex items-center gap-1.5 min-w-max">
              <span className="w-20 shrink-0 text-[10px] font-mono-tabular uppercase text-[#94A0B2]">
                Teks
              </span>
              {timelineSpans.map((sp) => {
                const isSelected = selectedScene?.id === sp.scene.id;
                const widthPx = Math.max(96, Math.round(sp.dur * 16));
                return (
                  <button
                    key={`txt-${sp.scene.id}`}
                    type="button"
                    style={{ width: `${widthPx}px` }}
                    onClick={() => {
                      setSelectedSceneId(sp.scene.id);
                      activeAudioSceneIdRef.current = null;
                      setPlayheadSec(sp.start);
                    }}
                    className={`h-8 shrink-0 rounded-md border px-2 text-left text-[10px] truncate transition-colors ${
                      isSelected
                        ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                        : 'border-white/10 bg-[#171C28] text-[#EDF0F5] hover:border-white/25'
                    }`}
                  >
                    {sp.scene.narration || '(kosong)'}
                  </button>
                );
              })}
            </div>

            {/* Track 3: Voiceover Audio Lock */}
            <div className="flex items-center gap-1.5 min-w-max">
              <span className="w-20 shrink-0 text-[10px] font-mono-tabular uppercase text-[#94A0B2] flex items-center gap-1">
                <Volume2 className="h-3 w-3" /> Audio
              </span>
              {timelineSpans.map((sp) => {
                const hasVoice = Boolean(sp.scene.audioDataUrl?.startsWith('data:audio'));
                const widthPx = Math.max(96, Math.round(sp.dur * 16));
                return (
                  <button
                    key={`aud-${sp.scene.id}`}
                    type="button"
                    style={{ width: `${widthPx}px` }}
                    onClick={() => {
                      setSelectedSceneId(sp.scene.id);
                      activeAudioSceneIdRef.current = null;
                      setPlayheadSec(sp.start);
                    }}
                    className={`flex h-7 shrink-0 items-center justify-between gap-1 rounded-md border px-2 text-[10px] font-mono-tabular ${
                      hasVoice
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/10 bg-[#121722] text-[#667285]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1 truncate">
                      {hasVoice ? <Lock className="h-2.5 w-2.5 shrink-0" /> : <Mic className="h-2.5 w-2.5 shrink-0" />}
                      {hasVoice ? 'Sync Lock' : 'Belum Audio'}
                    </span>
                    <span>{sp.dur.toFixed(1)}s</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Selected Beat Quick Inspector */}
      {selectedScene && (
        <div className="rounded-xl border border-white/10 bg-[#0B0E14] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">
              Edit Beat Terpilih: {selectedScene.title}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isRefreshingBeatVoice}
                onClick={handleRegenerateSelectedVoice}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
              >
                {isRefreshingBeatVoice ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 text-emerald-400" />
                )}
                Re-Sync Suara Beat
              </button>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap">
                <Upload className="h-3.5 w-3.5 text-[#E5484D]" />
                Ganti Foto/Klip Lokal
                <input
                  type="file"
                  accept="image/*,video/*"
                  onChange={handleUploadBeatMedia}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-12">
            <div className="md:col-span-7 space-y-1.5">
              <label htmlFor="beat-narration-edit" className="block text-[11px] font-medium text-[#94A0B2]">
                Teks Narasi &amp; Subtitle Karaoke Beat Ini
              </label>
              <textarea
                id="beat-narration-edit"
                rows={3}
                value={selectedScene.narration}
                onChange={(e) => {
                  const val = e.target.value;
                  const words = val.split(/\s+/).filter(Boolean).length;
                  const nextDur = Math.max(2.5, Math.round((words / 2.55 + 0.45) * 10) / 10);
                  onUpdateProject((prev) => ({
                    ...prev,
                    scenes: prev.scenes.map((s) =>
                      s.id === selectedScene.id
                        ? { ...s, narration: val, durationSec: nextDur }
                        : s
                    ),
                  }));
                }}
                className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>

            <div className="md:col-span-5 space-y-2">
              <label htmlFor="beat-visual-query" className="block text-[11px] font-medium text-[#94A0B2]">
                Kata Kunci Visual (Bahasa Inggris untuk Akurasi Foto/Video)
              </label>
              <div className="flex gap-2">
                <input
                  id="beat-visual-query"
                  type="text"
                  value={selectedScene.visualSearchQuery || ''}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      scenes: prev.scenes.map((s) =>
                        s.id === selectedScene.id
                          ? { ...s, visualSearchQuery: e.target.value }
                          : s
                      ),
                    }))
                  }
                  placeholder="e.g. morning coffee workspace"
                  className="flex-1 rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={isSearchingBeatMedia}
                  onClick={handleSearchBeatMedia}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#E5484D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap"
                >
                  {isSearchingBeatMedia ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                  Cari Visual
                </button>
              </div>

              {beatMediaHits.length > 0 && (
                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  {beatMediaHits.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => handleApplyBeatMedia(hit)}
                      title={`${hit.title} (${hit.source})`}
                      className="group relative aspect-video overflow-hidden rounded border border-white/15 bg-[#121722] hover:border-[#E5484D]"
                    >
                      {hit.mediaType === 'image' ? (
                        <img
                          src={hit.previewUrl}
                          alt={hit.title}
                          className="h-full w-full object-cover group-hover:scale-105 transition-transform"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[10px] text-sky-300">
                          Video {hit.score}%
                        </div>
                      )}
                      <span className="absolute bottom-0 inset-x-0 bg-black/75 px-1 py-0.5 text-[9px] text-white truncate">
                        {hit.score}% · {hit.source.split(' ')[0]}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-white/10 pt-3 text-[11px] text-[#94A0B2]">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              Sumber audio:{' '}
              <strong className="text-white">{selectedScene.audioSource || 'Belum direkam/di-TTS'}</strong>
            </span>
            <span className="font-mono-tabular">
              Durasi terkunci: {(selectedScene.audioDurationSec || selectedScene.durationSec).toFixed(1)}s
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
