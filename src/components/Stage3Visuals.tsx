import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  Clapperboard,
  Copy,
  Film,
  Grid2x2,
  Image as ImageIcon,
  Layers,
  Loader2,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { extractEnglishVisualQuery } from '../services/geminiClient';
import { generateVisualPromptsWithBestAi } from '../services/multiAiClient';
import {
  AccurateMediaItem,
  downloadMediaItemForCanvas,
  fetchTopicRealImages,
  searchAccurateMediaForScene,
} from '../services/knowledgeClient';
import { generateOfflineCanvasCard } from '../services/videoRenderer';
import {
  SceneSegment,
  SceneTransitionStyle,
  ScriptProject,
  StudioConfig,
  VisualStyle,
} from '../types/studio';

interface Stage3VisualsProps {
  project: ScriptProject;
  config: StudioConfig;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onOpenSettings: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  onNextStage: () => void;
}

const VISUAL_STYLES: VisualStyle[] = [
  'Cinematic',
  'Realistic Photography',
  'Anime',
  '3D Stylized',
  'Documentary',
  'Minimalist Illustration',
  'Retro Film',
  'Cyberpunk Neon',
];

export const Stage3Visuals: React.FC<Stage3VisualsProps> = ({
  project,
  config,
  onUpdateProject,
  onOpenSettings: _onOpenSettings,
  onNotify,
  onNextStage,
}) => {
  const [isGeneratingPrompts, setIsGeneratingPrompts] = useState(false);
  const [isGeneratingAllVisuals, setIsGeneratingAllVisuals] = useState(false);
  const [isMatchingAllMedia, setIsMatchingAllMedia] = useState(false);
  const [generatingImageId, setGeneratingImageId] = useState<string | null>(null);
  const [matchingSceneId, setMatchingSceneId] = useState<string | null>(null);
  const [matchedCandidates, setMatchedCandidates] = useState<Record<string, AccurateMediaItem[]>>({});

  // Manual Visual Picker Modal state
  const [pickerSceneId, setPickerSceneId] = useState<string | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerFilter, setPickerFilter] = useState<'all' | 'video' | 'image' | 'ai'>('all');
  const [pickerStockItems, setPickerStockItems] = useState<AccurateMediaItem[]>([]);
  const [pickerAiItems, setPickerAiItems] = useState<
    Array<{ id: string; label: string; dataUrl: string; prompt: string }>
  >([]);
  const [isPickerSearching, setIsPickerSearching] = useState(false);
  const [isPickerGeneratingAi, setIsPickerGeneratingAi] = useState(false);
  const [applyingPickerId, setApplyingPickerId] = useState<string | null>(null);

  const handleGeneratePrompts = async () => {
    if (project.scenes.length === 0) return;

    setIsGeneratingPrompts(true);
    try {
      const results = await generateVisualPromptsWithBestAi({
        config,
        topic: project.topic || project.selectedTitle || 'Video Edukasi',
        aspectRatio: project.aspectRatio,
        visualStyle: project.visualStyle,
        scenes: project.scenes,
      });

      onUpdateProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((scene, idx) => {
          const match = results.find((r) => r.id === scene.id) ?? results[idx];
          return {
            ...scene,
            visualPrompt: match?.visualPrompt || scene.visualPrompt,
            visualSearchQuery: match?.visualSearchQuery || scene.visualSearchQuery,
          };
        }),
      }));
      onNotify(
        'success',
        'Prompt visual & kata kunci pencarian media (English) berhasil disusun Multi-AI agar 100% nyambung dengan topik.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat prompt gambar.');
    } finally {
      setIsGeneratingPrompts(false);
    }
  };

  const resolveSceneQuery = (scene: SceneSegment): string => {
    const topicEn = extractEnglishVisualQuery(project.topic || project.selectedTitle || '');
    return (
      scene.visualSearchQuery ||
      extractEnglishVisualQuery(`${scene.narration} ${scene.visualHint}`, topicEn) ||
      topicEn ||
      project.topic ||
      scene.title ||
      ''
    ).trim();
  };

  const fetchCustomPollinationsImage = async (
    promptText: string,
    seedOffset = 0
  ): Promise<string | null> => {
    const w = project.aspectRatio === '16:9' ? 1280 : 720;
    const h = project.aspectRatio === '16:9' ? 720 : 1280;
    const seed = Math.floor(Math.random() * 100000) + seedOffset * 137;
    const encodedPrompt = encodeURIComponent(
      `${promptText.slice(0, 220)}, ${project.visualStyle}, high detail, zero text`
    );
    const rawUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${w}&height=${h}&seed=${seed}&nologo=true`;
    const isStaticHost =
      typeof window !== 'undefined' &&
      (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');
    const target = isStaticHost
      ? rawUrl
      : `/api/image-proxy?url=${encodeURIComponent(rawUrl)}`;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 9000);
      const res = await fetch(target, { signal: controller.signal });
      clearTimeout(timeoutId);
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
  };

  const fetchOpenImageDataUrl = async (scene: SceneSegment): Promise<string | null> => {
    const topicEn = extractEnglishVisualQuery(project.topic || project.selectedTitle || '');
    const sceneQueryEn = resolveSceneQuery(scene);
    const promptText =
      scene.visualPrompt.trim() ||
      `${project.visualStyle} scene clearly depicting ${sceneQueryEn}${topicEn && !sceneQueryEn.includes(topicEn) ? ` (${topicEn})` : ''}`;
    return fetchCustomPollinationsImage(promptText, 0);
  };

  const handleGenerateOpenImage = async (scene: SceneSegment) => {
    const query = resolveSceneQuery(scene);
    const promptText =
      scene.visualPrompt.trim() ||
      `${project.visualStyle} scene clearly depicting ${query}`;
    const sceneIdx = Math.max(
      0,
      project.scenes.findIndex((s) => s.id === scene.id)
    );

    setGeneratingImageId(scene.id);
    try {
      let dataUrl: string | null = null;
      let source: SceneSegment['imageSource'] = 'uploaded';

      const matched = await searchAccurateMediaForScene(
        query,
        project.aspectRatio,
        false,
        project.topic || project.selectedTitle,
        scene.narration
      ).catch(() => [] as AccurateMediaItem[]);
      if (matched.length > 0) {
        const downloaded = await downloadMediaItemForCanvas(matched[0]).catch(() => null);
        if (downloaded?.dataUrl) {
          dataUrl = downloaded.dataUrl;
          source = 'uploaded';
        }
      }

      if (!dataUrl) {
        dataUrl = await fetchOpenImageDataUrl(scene);
        if (dataUrl) source = 'pollinations';
      }

      if (!dataUrl && query) {
        const wikiImages = await fetchTopicRealImages(query).catch(() => [] as string[]);
        if (wikiImages.length > 0) {
          dataUrl = wikiImages[sceneIdx % wikiImages.length];
        }
      }

      if (!dataUrl) {
        dataUrl = generateOfflineCanvasCard(scene, sceneIdx, project.aspectRatio);
        source = 'canvas-card';
      }

      onUpdateProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) =>
          s.id === scene.id
            ? {
                ...s,
                visualSearchQuery: s.visualSearchQuery || query,
                visualPrompt: s.visualPrompt || promptText,
                imageDataUrl: dataUrl || s.imageDataUrl,
                imageSource: source,
              }
            : s
        ),
      }));
      onNotify(
        source === 'canvas-card' ? 'info' : 'success',
        source === 'canvas-card'
          ? `Slide ilustrasi studio otomatis dipasang untuk "${scene.title}".`
          : `Gambar visual akurat untuk "${scene.title}" berhasil dipasang.`
      );
    } catch (err) {
      onNotify(
        'warning',
        err instanceof Error ? err.message : 'Gagal menyiapkan visual untuk adegan ini.'
      );
    } finally {
      setGeneratingImageId(null);
    }
  };

  const handleGenerateAllVisuals = async () => {
    if (project.scenes.length === 0) return;
    setIsGeneratingAllVisuals(true);
    const usedUrls = new Set<string>();
    const usedWikiUrls = new Set<string>();
    try {
      const topicSeedEn = extractEnglishVisualQuery(project.topic || project.selectedTitle || '');
      const wikiImages = topicSeedEn
        ? await fetchTopicRealImages(topicSeedEn).catch(() => [] as string[])
        : ([] as string[]);

      const nextScenes = [...project.scenes];
      for (let i = 0; i < nextScenes.length; i += 2) {
        const batch = [i, i + 1].filter((idx) => idx < nextScenes.length);
        await Promise.all(
          batch.map(async (idx) => {
            const sc = nextScenes[idx];
            if (sc.videoDataUrl || (sc.imageDataUrl && sc.imageSource !== 'canvas-card')) return;
            const query = resolveSceneQuery(sc);
            const items = await searchAccurateMediaForScene(
              query,
              project.aspectRatio,
              true,
              project.topic || project.selectedTitle,
              sc.narration
            ).catch(() => [] as AccurateMediaItem[]);
            const pick = items.find((m) => !usedUrls.has(m.url));
            if (pick) {
              usedUrls.add(pick.url);
              const dl = await downloadMediaItemForCanvas(pick).catch(() => null);
              if (dl?.dataUrl) {
                nextScenes[idx] =
                  dl.mediaType === 'video'
                    ? {
                        ...sc,
                        visualSearchQuery: sc.visualSearchQuery || query,
                        videoDataUrl: dl.dataUrl,
                        videoBlob: dl.blob,
                        videoFileName: `${pick.source}: ${pick.title}`,
                        imageSource: 'uploaded',
                      }
                    : {
                        ...sc,
                        visualSearchQuery: sc.visualSearchQuery || query,
                        imageDataUrl: dl.dataUrl,
                        imageSource: 'uploaded',
                      };
                return;
              }
            }
            const openUrl = await fetchOpenImageDataUrl(sc);
            if (openUrl) {
              nextScenes[idx] = {
                ...sc,
                visualSearchQuery: sc.visualSearchQuery || query,
                imageDataUrl: openUrl,
                imageSource: 'pollinations',
              };
              return;
            }
            if (items[0]) {
              const dl = await downloadMediaItemForCanvas(items[0]).catch(() => null);
              if (dl?.dataUrl) {
                nextScenes[idx] =
                  dl.mediaType === 'video'
                    ? {
                        ...sc,
                        visualSearchQuery: sc.visualSearchQuery || query,
                        videoDataUrl: dl.dataUrl,
                        videoBlob: dl.blob,
                        videoFileName: `${items[0].source}: ${items[0].title}`,
                        imageSource: 'uploaded',
                      }
                    : {
                        ...sc,
                        visualSearchQuery: sc.visualSearchQuery || query,
                        imageDataUrl: dl.dataUrl,
                        imageSource: 'uploaded',
                      };
                return;
              }
            }
            const unusedWiki = wikiImages.find((u) => !usedWikiUrls.has(u));
            if (unusedWiki) {
              usedWikiUrls.add(unusedWiki);
              nextScenes[idx] = {
                ...sc,
                visualSearchQuery: sc.visualSearchQuery || query,
                imageDataUrl: unusedWiki,
                imageSource: 'pollinations',
              };
            } else {
              nextScenes[idx] = {
                ...sc,
                visualSearchQuery: sc.visualSearchQuery || query,
                imageDataUrl: generateOfflineCanvasCard(sc, idx, project.aspectRatio),
                imageSource: 'canvas-card',
              };
            }
          })
        );
      }
      onUpdateProject((prev) => ({ ...prev, scenes: nextScenes }));
      onNotify('success', `Seluruh ${nextScenes.length} adegan kini memiliki visual penuh siap render.`);
    } finally {
      setIsGeneratingAllVisuals(false);
    }
  };

  const applyAccurateMediaToScene = async (sceneId: string, item: AccurateMediaItem) => {
    const downloaded = await downloadMediaItemForCanvas(item);
    if (!downloaded?.dataUrl) {
      throw new Error(`Media "${item.title}" tidak dapat diunduh untuk kanvas render.`);
    }
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => {
        if (s.id !== sceneId) return s;
        if (s.videoDataUrl?.startsWith('blob:')) URL.revokeObjectURL(s.videoDataUrl);
        if (downloaded.mediaType === 'video') {
          return {
            ...s,
            videoDataUrl: downloaded.dataUrl,
            videoBlob: downloaded.blob,
            videoFileName: `${item.source}: ${item.title}`,
            imageSource: 'uploaded',
            visualHint: `${s.visualHint ? `${s.visualHint} · ` : ''}Sumber: ${item.source} (${item.score}%)`,
          };
        }
        return {
          ...s,
          imageDataUrl: downloaded.dataUrl,
          imageSource: 'uploaded',
          videoDataUrl: undefined,
          videoBlob: undefined,
          videoFileName: undefined,
          visualHint: `${s.visualHint ? `${s.visualHint} · ` : ''}Sumber: ${item.source} (${item.score}%)`,
        };
      }),
    }));
  };

  const handleMatchAccurateMediaForScene = async (scene: SceneSegment) => {
    const query = resolveSceneQuery(scene);
    if (!query) return;
    setMatchingSceneId(scene.id);
    try {
      const items = await searchAccurateMediaForScene(
        query,
        project.aspectRatio,
        true,
        project.topic || project.selectedTitle,
        scene.narration
      );
      setMatchedCandidates((prev) => ({ ...prev, [scene.id]: items }));
      if (items.length === 0) {
        onNotify('info', `Belum ada foto/footage yang benar-benar relevan untuk "${query}".`);
        return;
      }
      const best = items[0];
      await applyAccurateMediaToScene(scene.id, best);
      onNotify(
        'success',
        `${best.mediaType === 'video' ? 'Klip video nyata' : 'Foto referensi'} dari ${best.source} terpasang (skor relevansi ${best.score}%).`
      );
    } catch (err) {
      onNotify('warning', err instanceof Error ? err.message : 'Gagal mencocokkan media akurat.');
    } finally {
      setMatchingSceneId(null);
    }
  };

  const handleMatchAllAccurateMedia = async () => {
    if (project.scenes.length === 0) return;
    setIsMatchingAllMedia(true);
    let appliedCount = 0;
    const usedUrls = new Set<string>();
    try {
      for (let i = 0; i < project.scenes.length; i++) {
        const sc = project.scenes[i];
        const query = resolveSceneQuery(sc);
        const items = await searchAccurateMediaForScene(
          query,
          project.aspectRatio,
          true,
          project.topic || project.selectedTitle,
          sc.narration
        );
        if (items.length > 0) {
          setMatchedCandidates((prev) => ({ ...prev, [sc.id]: items }));
          const pick = items.find((m) => !usedUrls.has(m.url)) || items[0];
          usedUrls.add(pick.url);
          try {
            await applyAccurateMediaToScene(sc.id, pick);
            appliedCount += 1;
          } catch {
            // Skip unreadable item
          }
        }
      }
      onNotify(
        appliedCount > 0 ? 'success' : 'info',
        appliedCount > 0
          ? `${appliedCount}/${project.scenes.length} adegan berhasil dicocokkan dengan media unik & akurat per adegan.`
          : 'Tidak ada media stok eksternal yang lolos filter akurasi — gunakan tombol Generate Semua Visual Adegan.'
      );
    } finally {
      setIsMatchingAllMedia(false);
    }
  };

  const runPickerSearch = async (scene: SceneSegment, customQuery: string) => {
    const query = customQuery.trim() || resolveSceneQuery(scene);
    if (!query) return;
    setIsPickerSearching(true);
    try {
      const items = await searchAccurateMediaForScene(
        query,
        project.aspectRatio,
        true,
        project.topic || project.selectedTitle,
        scene.narration
      );
      setPickerStockItems(items);
      setMatchedCandidates((prev) => ({ ...prev, [scene.id]: items }));
    } catch (err) {
      onNotify('warning', err instanceof Error ? err.message : 'Gagal mencari stok visual.');
    } finally {
      setIsPickerSearching(false);
    }
  };

  const openManualPicker = (scene: SceneSegment) => {
    const initialQ = resolveSceneQuery(scene);
    setPickerSceneId(scene.id);
    setPickerQuery(initialQ);
    setPickerFilter('all');
    setPickerAiItems([]);
    const cached = matchedCandidates[scene.id];
    if (cached && cached.length > 0) {
      setPickerStockItems(cached);
    } else {
      setPickerStockItems([]);
      void runPickerSearch(scene, initialQ);
    }
  };

  const handleGeneratePickerAiVariations = async (scene: SceneSegment) => {
    const baseQuery = pickerQuery.trim() || resolveSceneQuery(scene);
    const basePrompt =
      scene.visualPrompt.trim() || `${project.visualStyle} scene clearly depicting ${baseQuery}`;
    setIsPickerGeneratingAi(true);
    setPickerFilter('ai');
    try {
      const framings = [
        { label: 'Wide Atmospheric', mod: 'wide establishing shot, atmospheric lighting' },
        { label: 'Close-Up Detail', mod: 'dramatic close-up detail, shallow depth of field' },
        { label: 'Documentary Realism', mod: 'authentic editorial documentary angle, natural light' },
        { label: 'Golden Hour Cinematic', mod: 'golden hour volumetric lighting, vivid composition' },
      ];
      const settled = await Promise.all(
        framings.map(async (f, idx) => {
          const promptFull = `${basePrompt}, ${f.mod}`;
          const url = await fetchCustomPollinationsImage(promptFull, idx + 1);
          return url
            ? {
                id: `ai-var-${Date.now()}-${idx}`,
                label: f.label,
                dataUrl: url,
                prompt: promptFull,
              }
            : null;
        })
      );
      const valid = settled.filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (valid.length === 0) {
        onNotify('warning', 'Layanan ilustrasi AI sedang padat. Coba klik lagi atau gunakan hasil stok foto/video.');
        return;
      }
      setPickerAiItems(valid);
      onNotify('success', `${valid.length} variasi ilustrasi AI gratis siap dipilih.`);
    } finally {
      setIsPickerGeneratingAi(false);
    }
  };

  const applyAiVariationToScene = (
    sceneId: string,
    variation: { dataUrl: string; prompt: string; label: string }
  ) => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => {
        if (s.id !== sceneId) return s;
        if (s.videoDataUrl?.startsWith('blob:')) URL.revokeObjectURL(s.videoDataUrl);
        return {
          ...s,
          imageDataUrl: variation.dataUrl,
          imageSource: 'pollinations',
          visualSearchQuery: pickerQuery.trim() || s.visualSearchQuery,
          visualPrompt: variation.prompt,
          videoDataUrl: undefined,
          videoBlob: undefined,
          videoFileName: undefined,
        };
      }),
    }));
    setPickerSceneId(null);
    onNotify('success', `Ilustrasi AI (${variation.label}) dipasang ke adegan.`);
  };

  const handleGenerateOfflineCard = (scene: SceneSegment, index: number) => {
    const dataUrl = generateOfflineCanvasCard(scene, index, project.aspectRatio);
    if (!dataUrl) return;
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) =>
        s.id === scene.id
          ? { ...s, imageDataUrl: dataUrl, imageSource: 'canvas-card' }
          : s
      ),
    }));
    onNotify('info', `Slide grafis berilustrasi dibuat untuk "${scene.title}".`);
  };

  const handleUploadImage = async (sceneId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
        reader.readAsDataURL(file);
      });

      onUpdateProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) => {
          if (s.id !== sceneId) return s;
          if (s.videoDataUrl?.startsWith('blob:')) URL.revokeObjectURL(s.videoDataUrl);
          return {
            ...s,
            imageDataUrl: dataUrl,
            imageSource: 'uploaded',
            videoDataUrl: undefined,
            videoBlob: undefined,
            videoFileName: undefined,
          };
        }),
      }));
      onNotify('success', `Gambar "${file.name}" berhasil dipasang.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal unggah gambar.');
    } finally {
      e.target.value = '';
    }
  };

  const handleUploadSceneVideo = (sceneId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => {
        if (s.id !== sceneId) return s;
        if (s.videoDataUrl?.startsWith('blob:')) URL.revokeObjectURL(s.videoDataUrl);
        return { ...s, videoDataUrl: objUrl, videoBlob: file, videoFileName: file.name };
      }),
    }));
    onNotify('success', `Klip video "${file.name}" dipasang ke adegan dan disimpan ke brankas lokal.`);
    e.target.value = '';
  };

  const handleCopyPrompt = async (prompt: string) => {
    if (!prompt.trim()) return;
    await navigator.clipboard.writeText(prompt);
    onNotify('info', 'Prompt gambar disalin ke clipboard.');
  };

  const updatePrompt = (sceneId: string, visualPrompt: string) => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => (s.id === sceneId ? { ...s, visualPrompt } : s)),
    }));
  };

  const updateSearchQuery = (sceneId: string, visualSearchQuery: string) => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => (s.id === sceneId ? { ...s, visualSearchQuery } : s)),
    }));
  };

  const clearImage = (sceneId: string) => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => {
        if (s.id !== sceneId) return s;
        if (s.videoDataUrl?.startsWith('blob:')) URL.revokeObjectURL(s.videoDataUrl);
        return {
          ...s,
          imageDataUrl: undefined,
          imageSource: undefined,
          videoDataUrl: undefined,
          videoBlob: undefined,
          videoFileName: undefined,
        };
      }),
    }));
  };

  const updateSceneTransition = (sceneId: string, transitionIn: SceneTransitionStyle | '') => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) =>
        s.id === sceneId
          ? { ...s, transitionIn: transitionIn ? (transitionIn as SceneTransitionStyle) : undefined }
          : s
      ),
    }));
  };

  const applyFadeToAllScenes = () => {
    onUpdateProject((prev) => ({
      ...prev,
      transitionStyle: 'fade',
      transitionDurationSec: prev.transitionDurationSec ?? 0.45,
      scenes: prev.scenes.map((s, i) => ({
        ...s,
        transitionIn: i === 0 ? undefined : 'fade',
      })),
    }));
    onNotify('success', 'Transisi Smooth Fade otomatis diterapkan antar seluruh scene.');
  };

  const readyImages = project.scenes.filter((s) => Boolean(s.imageDataUrl || s.videoDataUrl)).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">Tahap 03 · Visual & Scene Generator</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Storyboard & Aset Visual ({project.aspectRatio})
          </h1>
        </div>
        <div className="flex items-center gap-4 text-xs text-[#9AA4B2] font-mono-tabular">
          <span>Visual siap: {readyImages}/{project.scenes.length}</span>
          <span aria-hidden="true">·</span>
          <span>Rasio {project.aspectRatio}</span>
        </div>
      </div>

      {/* Style, Auto-Transition & Gemini Prompt Bar */}
      <section className="rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid flex-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 min-w-[260px]">
            <div>
              <label htmlFor="visual-style" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                Gaya Visual Utama
              </label>
              <select
                id="visual-style"
                value={project.visualStyle}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    visualStyle: e.target.value as VisualStyle,
                  }))
                }
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              >
                {VISUAL_STYLES.map((style) => (
                  <option key={style} value={style}>
                    {style}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="stage3-transition-style" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                Transisi Antar Scene (Otomatis)
              </label>
              <select
                id="stage3-transition-style"
                value={project.transitionStyle || 'auto'}
                onChange={(e) => {
                  const nextStyle = e.target.value as SceneTransitionStyle;
                  onUpdateProject((prev) => ({
                    ...prev,
                    transitionStyle: nextStyle,
                  }));
                }}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="auto">Dinamis (Fade + Slide + Zoom + Wipe)</option>
                <option value="fade">Smooth Fade (Otomatis Semua Scene)</option>
                <option value="slide-left">Slide Horizontal (Geser Kanan → Kiri)</option>
                <option value="slide-up">Slide Vertikal (Gaya Shorts)</option>
                <option value="wipe">Dynamic Wipe + Garis Glow</option>
                <option value="zoom-blur">Zoom Punch Halus</option>
                <option value="none">Tanpa Transisi (Cut Langsung)</option>
              </select>
            </div>

            <div>
              <label htmlFor="stage3-transition-dur" className="mb-1.5 flex justify-between text-xs font-medium text-[#E6E9EF]">
                <span>Durasi Transisi Fade/Slide</span>
                <span className="font-mono-tabular text-[#9AA4B2]">
                  {(project.transitionDurationSec ?? 0.6).toFixed(2)}s
                </span>
              </label>
              <input
                id="stage3-transition-dur"
                type="range"
                min={0.25}
                max={1.2}
                step={0.05}
                disabled={(project.transitionStyle || 'auto') === 'none'}
                value={project.transitionDurationSec ?? 0.6}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    transitionDurationSec: Number(e.target.value),
                  }))
                }
                className="mt-2 w-full accent-[#E5484D] disabled:opacity-40"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={project.scenes.length < 2}
              onClick={applyFadeToAllScenes}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              Terapkan Fade Otomatis
            </button>

            <button
              type="button"
              disabled={isGeneratingAllVisuals || project.scenes.length === 0}
              onClick={handleGenerateAllVisuals}
              className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isGeneratingAllVisuals ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Menyiapkan Visual...
                </>
              ) : (
                <>
                  <Clapperboard className="h-4 w-4" />
                  Generate Semua Visual Adegan
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isMatchingAllMedia || project.scenes.length === 0}
              onClick={handleMatchAllAccurateMedia}
              className="inline-flex items-center gap-2 rounded-lg border border-sky-400/35 bg-sky-500/10 px-4 py-2.5 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isMatchingAllMedia ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Mencocokkan Footage...
                </>
              ) : (
                <>
                  <Search className="h-3.5 w-3.5 text-sky-300" />
                  Cocokkan Footage &amp; Foto Akurat
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isGeneratingPrompts || project.scenes.length === 0}
              onClick={handleGeneratePrompts}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#181E2C] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isGeneratingPrompts ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Menyusun Prompt...
                </>
              ) : (
                <>
                  <Wand2 className="h-3.5 w-3.5 text-[#E5484D]" />
                  Prompt Visual AI
                </>
              )}
            </button>
          </div>
        </div>

        <p className="text-xs text-[#9AA4B2]">
          Transisi yang dipilih di atas (default <strong>Smooth Fade</strong>) otomatis diterapkan ke seluruh perpindahan antar scene saat render video di Tahap 4. Anda juga bisa mengatur transisi khusus per scene pada masing-masing kartu di bawah.
        </p>
      </section>

      {/* Storyboard Grid */}
      <section className={`grid gap-6 ${project.aspectRatio === '9:16' ? 'md:grid-cols-2 lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
        {project.scenes.map((scene, index) => {
          const isGenImg = generatingImageId === scene.id;

          return (
            <article key={scene.id} className="rounded-xl border border-white/10 bg-[#121722] p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2 text-xs font-mono-tabular text-[#9AA4B2]">
                <span>
                  Scene {String(index + 1).padStart(2, '0')} · {scene.title}
                </span>
                {(scene.imageDataUrl || scene.videoDataUrl) && (
                  <button
                    type="button"
                    onClick={() => clearImage(scene.id)}
                    aria-label={`Hapus visual Scene ${index + 1}`}
                    className="rounded p-1 text-red-300 hover:bg-red-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Aspect-ratio matched preview frame */}
              <div
                className={`relative w-full overflow-hidden rounded-lg border border-white/10 bg-[#0B0E14] ${
                  project.aspectRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16] max-h-[420px] mx-auto'
                }`}
              >
                {scene.videoDataUrl ? (
                  <video
                    src={scene.videoDataUrl}
                    controls
                    muted
                    playsInline
                    className="h-full w-full object-cover"
                  />
                ) : scene.imageDataUrl ? (
                  <img
                    src={scene.imageDataUrl}
                    alt={`Visual untuk ${scene.title}`}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
                    <ImageIcon className="h-8 w-8 text-[#6C7687]" />
                    <p className="mt-2 text-xs font-medium text-[#E6E9EF]">
                      Belum ada visual adegan
                    </p>
                    <p className="mt-1 text-xs text-[#6C7687]">
                      Unggah gambar/klip video atau generate otomatis di bawah.
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                  Kata Kunci Media Akurat (English)
                </label>
                <input
                  type="text"
                  value={scene.visualSearchQuery || ''}
                  onChange={(e) => updateSearchQuery(scene.id, e.target.value)}
                  placeholder="Contoh: sleeping domestic cat, quantum chip..."
                  className="mb-3 w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-1.5 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                />

                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium text-[#9AA4B2]">Prompt Gambar (English)</label>
                  {scene.visualPrompt && (
                    <button
                      type="button"
                      onClick={() => handleCopyPrompt(scene.visualPrompt)}
                      className="inline-flex items-center gap-1 text-xs text-[#9AA4B2] hover:text-white"
                    >
                      <Copy className="h-3 w-3" />
                      Copy
                    </button>
                  )}
                </div>
                <textarea
                  rows={3}
                  value={scene.visualPrompt}
                  onChange={(e) => updatePrompt(scene.id, e.target.value)}
                  placeholder="Tulis atau generate prompt bahasa Inggris untuk adegan ini..."
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                />
              </div>

              {index > 0 && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#9AA4B2]">
                    Transisi Masuk Scene Ini
                  </label>
                  <select
                    value={scene.transitionIn || ''}
                    onChange={(e) =>
                      updateSceneTransition(scene.id, e.target.value as SceneTransitionStyle | '')
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                  >
                  <option value="">Ikuti Pengaturan Utama ({project.transitionStyle || 'auto'})</option>
                    <option value="fade">Smooth Fade</option>
                    <option value="slide-left">Slide Horizontal</option>
                    <option value="slide-up">Slide Vertikal</option>
                    <option value="wipe">Dynamic Wipe + Glow</option>
                    <option value="zoom-blur">Zoom Punch</option>
                    <option value="none">Tanpa Transisi (Cut)</option>
                  </select>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={matchingSceneId === scene.id}
                  onClick={() => handleMatchAccurateMediaForScene(scene)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-100 hover:bg-sky-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {matchingSceneId === scene.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5 text-sky-300" />
                  )}
                  Cari Footage/Foto Akurat
                </button>

                <button
                  type="button"
                  onClick={() => openManualPicker(scene)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-100 hover:bg-amber-500/25 whitespace-nowrap shrink-0"
                >
                  <Grid2x2 className="h-3.5 w-3.5 text-amber-300" />
                  Pilih Visual Manual
                </button>

                <button
                  type="button"
                  disabled={isGenImg}
                  onClick={() => handleGenerateOpenImage(scene)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isGenImg ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImageIcon className="h-3.5 w-3.5 text-[#E5484D]" />}
                  Generate Gambar Gratis
                </button>

                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0">
                  <Upload className="h-3.5 w-3.5" />
                  Upload Gambar
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleUploadImage(scene.id, e)}
                    className="hidden"
                  />
                </label>

                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0">
                  <Film className="h-3.5 w-3.5 text-[#E5484D]" />
                  Upload Klip Video
                  <input
                    type="file"
                    accept="video/*"
                    onChange={(e) => handleUploadSceneVideo(scene.id, e)}
                    className="hidden"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => handleGenerateOfflineCard(scene, index)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs font-medium text-[#9AA4B2] hover:text-white whitespace-nowrap shrink-0"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Ilustrasi Cepat
                </button>
              </div>

              {matchedCandidates[scene.id] && matchedCandidates[scene.id].length > 1 && (
                <div className="border-t border-white/10 pt-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-mono-tabular text-[#9AA4B2]">
                      Kandidat Media ({matchedCandidates[scene.id].length}) — klik thumbnail untuk ganti:
                    </p>
                    <button
                      type="button"
                      onClick={() => openManualPicker(scene)}
                      className="text-[11px] font-medium text-sky-300 hover:text-sky-200"
                    >
                      Lihat semua →
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {matchedCandidates[scene.id].slice(0, 4).map((item, mIdx) => (
                      <button
                        key={`${item.url}-${mIdx}`}
                        type="button"
                        onClick={() => {
                          setMatchingSceneId(scene.id);
                          void applyAccurateMediaToScene(scene.id, item)
                            .then(() =>
                              onNotify(
                                'success',
                                `Media ${item.source} "${item.title.slice(0, 32)}" terpasang (${item.score}%).`
                              )
                            )
                            .catch((e) =>
                              onNotify('warning', e instanceof Error ? e.message : 'Gagal memuat kandidat.')
                            )
                            .finally(() => setMatchingSceneId(null));
                        }}
                        className="group overflow-hidden rounded-lg border border-white/10 bg-[#0B0E14] text-left hover:border-sky-400/60"
                        title={item.title}
                      >
                        <div className="aspect-video w-full overflow-hidden bg-[#121722]">
                          {item.previewUrl && /\.(mp4|webm|mov)(\?|$)/i.test(item.previewUrl) ? (
                            <video
                              src={item.previewUrl}
                              muted
                              playsInline
                              preload="metadata"
                              className="h-full w-full object-cover"
                            />
                          ) : item.previewUrl ? (
                            <img
                              src={item.previewUrl}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover transition-transform group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center text-[10px] text-[#6C7687]">
                              {item.mediaType === 'video' ? 'MP4' : 'IMG'}
                            </div>
                          )}
                        </div>
                        <div className="px-1.5 py-1 text-[10px] font-mono-tabular text-[#9AA4B2] truncate">
                          {item.mediaType === 'video' ? 'VID' : 'IMG'} · {item.score}%
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </section>

      {/* Manual Scene Visual & Illustration Picker Modal */}
      {(() => {
        const activeScene = pickerSceneId
          ? project.scenes.find((s) => s.id === pickerSceneId)
          : undefined;
        if (!activeScene) return null;

        const activeIndex = project.scenes.findIndex((s) => s.id === activeScene.id);
        const topicEn = extractEnglishVisualQuery(project.topic || project.selectedTitle || '');
        const narrationDerivedQ = extractEnglishVisualQuery(activeScene.narration || '');
        const suggestedChips = Array.from(
          new Set(
            [
              activeScene.visualSearchQuery?.trim(),
              narrationDerivedQ,
              topicEn,
              `${narrationDerivedQ} ${topicEn}`.trim(),
            ].filter((x): x is string => Boolean(x && x.length >= 3))
          )
        ).slice(0, 4);

        const filteredStock = pickerStockItems.filter((item) => {
          if (pickerFilter === 'ai') return false;
          if (pickerFilter === 'video') return item.mediaType === 'video';
          if (pickerFilter === 'image') return item.mediaType !== 'video';
          return true;
        });

        const showAi = pickerFilter === 'all' || pickerFilter === 'ai';

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pilih Visual Manual untuk Adegan"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#121722] shadow-2xl">
              <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4">
                <div className="space-y-1">
                  <div className="text-xs font-mono-tabular text-[#9AA4B2]">
                    Scene {String(activeIndex + 1).padStart(2, '0')} · {activeScene.title}
                  </div>
                  <h2 className="text-base font-semibold text-white">
                    Pencocokan Visual &amp; Ilustrasi Manual (100% Gratis)
                  </h2>
                  <p className="text-xs text-[#E6E9EF] bg-[#0B0E14] rounded-md border border-white/10 px-3 py-1.5">
                    “{activeScene.narration || 'Belum ada teks narasi pada adegan ini.'}”
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPickerSceneId(null)}
                  aria-label="Tutup pemilih visual"
                  className="rounded-lg border border-white/10 p-1.5 text-[#9AA4B2] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="border-b border-white/10 px-5 py-3.5 space-y-3 bg-[#0B0E14]">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runPickerSearch(activeScene, pickerQuery);
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    type="text"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    placeholder="Kata kunci visual (English), misal: mount hira cave mecca..."
                    className="flex-1 min-w-[220px] rounded-lg border border-white/15 bg-[#121722] px-3.5 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isPickerSearching}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-60 whitespace-nowrap"
                  >
                    {isPickerSearching ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Search className="h-3.5 w-3.5" />
                    )}
                    Cari Media
                  </button>
                  <button
                    type="button"
                    disabled={isPickerGeneratingAi}
                    onClick={() => handleGeneratePickerAiVariations(activeScene)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-100 hover:bg-sky-500/25 disabled:opacity-60 whitespace-nowrap"
                  >
                    {isPickerGeneratingAi ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-sky-300" />
                    )}
                    Buat 4 Ilustrasi AI Gratis
                  </button>
                </form>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#6C7687]">Saran kata kunci:</span>
                    {suggestedChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => {
                          setPickerQuery(chip);
                          void runPickerSearch(activeScene, chip);
                        }}
                        className="rounded border border-white/10 bg-[#121722] px-2 py-0.5 text-[11px] text-[#E6E9EF] hover:border-sky-400/50"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#121722] p-0.5">
                    {(
                      [
                        { id: 'all', label: 'Semua' },
                        { id: 'video', label: 'Video Stok' },
                        { id: 'image', label: 'Foto Referensi' },
                        { id: 'ai', label: 'Ilustrasi AI' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setPickerFilter(tab.id)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          pickerFilter === tab.id
                            ? 'bg-[#181E2C] text-white'
                            : 'text-[#9AA4B2] hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {showAi && pickerAiItems.length > 0 && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold text-sky-200">
                      4 Variasi Ilustrasi AI Gratis ({project.visualStyle})
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
                      {pickerAiItems.map((aiItem) => (
                        <div
                          key={aiItem.id}
                          className="overflow-hidden rounded-xl border border-white/10 bg-[#0B0E14] flex flex-col"
                        >
                          <div className="aspect-video w-full bg-[#121722] overflow-hidden">
                            <img
                              src={aiItem.dataUrl}
                              alt={aiItem.label}
                              className="h-full w-full object-cover"
                            />
                          </div>
                          <div className="p-2.5 flex flex-col gap-2 flex-1 justify-between">
                            <div>
                              <p className="text-xs font-medium text-white">{aiItem.label}</p>
                              <p className="text-[11px] text-[#9AA4B2]">Pollinations AI · Gratis</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => applyAiVariationToScene(activeScene.id, aiItem)}
                              className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-[#E5484D] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#F2555A]"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Pilih &amp; Pasang
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {pickerFilter !== 'ai' && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold text-white">
                      Hasil Stok Footage &amp; Foto Terverifikasi ({filteredStock.length})
                    </p>
                    {isPickerSearching ? (
                      <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#9AA4B2]">
                        <Loader2 className="h-4 w-4 animate-spin text-[#E5484D]" />
                        Mencari foto &amp; video yang paling cocok dengan narasi...
                      </div>
                    ) : filteredStock.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-white/15 bg-[#0B0E14] p-8 text-center space-y-2">
                        <p className="text-xs font-medium text-white">
                          Tidak ditemukan media stok yang cocok untuk kata kunci "{pickerQuery}".
                        </p>
                        <p className="text-[11px] text-[#9AA4B2]">
                          Coba ubah kata kunci bahasa Inggris menjadi lebih spesifik atau klik "Buat 4 Ilustrasi AI Gratis" di atas.
                        </p>
                      </div>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
                        {filteredStock.map((item, idx) => {
                          const isBusy = applyingPickerId === item.url;
                          return (
                            <div
                              key={`${item.url}-${idx}`}
                              className="overflow-hidden rounded-xl border border-white/10 bg-[#0B0E14] flex flex-col"
                            >
                              <div className="relative aspect-video w-full bg-[#121722] overflow-hidden">
                                {item.previewUrl && /\.(mp4|webm|mov)(\?|$)/i.test(item.previewUrl) ? (
                                  <video
                                    src={item.previewUrl}
                                    controls
                                    muted
                                    playsInline
                                    preload="metadata"
                                    className="h-full w-full object-cover"
                                  />
                                ) : item.previewUrl ? (
                                  <img
                                    src={item.previewUrl}
                                    alt={item.title}
                                    referrerPolicy="no-referrer"
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-full items-center justify-center text-xs text-[#6C7687]">
                                    {item.mediaType === 'video' ? 'Klip Video' : 'Pratinjau'}
                                  </div>
                                )}
                              </div>
                              <div className="p-3 flex flex-col gap-2 flex-1 justify-between">
                                <div className="space-y-0.5">
                                  <p className="text-xs font-medium text-white line-clamp-1">
                                    {item.title}
                                  </p>
                                  <p className="text-[11px] font-mono-tabular text-[#9AA4B2]">
                                    {item.source} · {item.mediaType === 'video' ? 'Video' : 'Foto'} · Skor{' '}
                                    {item.score}%
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setApplyingPickerId(item.url);
                                    void applyAccurateMediaToScene(activeScene.id, item)
                                      .then(() => {
                                        onUpdateProject((prev) => ({
                                          ...prev,
                                          scenes: prev.scenes.map((s) =>
                                            s.id === activeScene.id
                                              ? {
                                                  ...s,
                                                  visualSearchQuery: pickerQuery.trim() || s.visualSearchQuery,
                                                }
                                              : s
                                          ),
                                        }));
                                        setPickerSceneId(null);
                                        onNotify(
                                          'success',
                                          `${item.mediaType === 'video' ? 'Video' : 'Foto'} dari ${item.source} terpasang di Scene ${activeIndex + 1}.`
                                        );
                                      })
                                      .catch((e) =>
                                        onNotify(
                                          'warning',
                                          e instanceof Error ? e.message : 'Media gagal diunduh ke kanvas.'
                                        )
                                      )
                                      .finally(() => setApplyingPickerId(null));
                                  }}
                                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#E5484D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-60"
                                >
                                  {isBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Check className="h-3.5 w-3.5" />
                                  )}
                                  Pilih &amp; Pasang
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      <div className="flex justify-end border-t border-white/10 pt-5">
        <button
          type="button"
          onClick={onNextStage}
          disabled={project.scenes.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          Lanjut ke Tahap 4: Render Video
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
