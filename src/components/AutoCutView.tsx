import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  Music,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  AUTOCUT_TEMPLATES,
  AutoCutTemplateId,
  extractFullClipWavAudio,
  extractSpeechSlicesFromMedia,
  measureVideoFileDuration,
} from '../services/autoCutEngine';
import { convertVideoBlobToMp4Best } from '../services/browserFfmpeg';
import { renderVideoInBrowser } from '../services/videoRenderer';
import {
  AspectRatio,
  ColorGradePreset,
  MusicMood,
  RenderResult,
  SceneSegment,
  SceneTransitionStyle,
  ScriptProject,
  SeoPackage,
  StudioConfig,
} from '../types/studio';

interface AutoCutClipItem {
  id: string;
  file: File;
  name: string;
  mediaType: 'video' | 'image';
  previewUrl: string;
  durationSec: number;
  customCutDurationSec?: number;
}

interface AutoCutViewProps {
  project: ScriptProject;
  config: StudioConfig;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onUpdateSeo: (seo: SeoPackage) => void;
  onSetRenderResult: (res: RenderResult | null) => void;
  onCompleteToExport: () => void;
  onOpenClipper: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Gagal membaca file media.'));
    reader.readAsDataURL(file);
  });
}

export const AutoCutView: React.FC<AutoCutViewProps> = ({
  project,
  onUpdateProject,
  onUpdateSeo,
  onSetRenderResult,
  onCompleteToExport,
  onOpenClipper,
  onNotify,
}) => {
  const [clips, setClips] = useState<AutoCutClipItem[]>([]);
  const [templateId, setTemplateId] = useState<AutoCutTemplateId>('jedag-jedug');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(project.aspectRatio || '9:16');
  const [hookTitle, setHookTitle] = useState('');
  const [keepOriginalVideoAudio, setKeepOriginalVideoAudio] = useState(true);
  const [trimSilenceEnabled, setTrimSilenceEnabled] = useState(false);
  const [musicMood, setMusicMood] = useState<MusicMood>('upbeat');
  const [customBgmDataUrl, setCustomBgmDataUrl] = useState<string | undefined>(undefined);
  const [customBgmName, setCustomBgmName] = useState<string | undefined>(undefined);
  const [colorGrade, setColorGrade] = useState<ColorGradePreset>('vivid-shorts');
  const [transitionStyle, setTransitionStyle] = useState<SceneTransitionStyle>('zoom-blur');

  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [renderPercent, setRenderPercent] = useState(0);
  const [silenceStats, setSilenceStats] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<RenderResult | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeTemplate = AUTOCUT_TEMPLATES.find((t) => t.id === templateId) || AUTOCUT_TEMPLATES[0];

  const handleSelectTemplate = (id: AutoCutTemplateId) => {
    const tpl = AUTOCUT_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return;
    setTemplateId(id);
    setTransitionStyle(tpl.transitionStyle);
    setColorGrade(tpl.colorGrade);
    setMusicMood(tpl.musicMood);
    setTrimSilenceEnabled(tpl.trimSilence);
    if (id === 'auto-trim-hening') {
      setKeepOriginalVideoAudio(true);
    }
  };

  const handleAddFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const incoming: AutoCutClipItem[] = [];
    for (const file of Array.from(fileList)) {
      const isVideo = file.type.startsWith('video/');
      const isImage = file.type.startsWith('image/');
      if (!isVideo && !isImage) continue;
      if (isVideo) {
        const previewUrl = URL.createObjectURL(file);
        const dur = await measureVideoFileDuration(previewUrl);
        incoming.push({
          id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          file,
          name: file.name,
          mediaType: 'video',
          previewUrl,
          durationSec: dur,
        });
      } else {
        const dataUrl = await readFileAsDataUrl(file);
        incoming.push({
          id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          file,
          name: file.name,
          mediaType: 'image',
          previewUrl: dataUrl,
          durationSec: activeTemplate.defaultClipDurationSec,
        });
      }
    }
    if (incoming.length === 0) {
      onNotify('warning', 'Pilih file video (MP4/WebM/MOV) atau gambar (JPG/PNG/WebP).');
      return;
    }
    setClips((prev) => [...prev, ...incoming]);
    onNotify('success', `${incoming.length} file media ditambahkan ke timeline AutoCut.`);
  };

  const handleUploadCustomBgm = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    setCustomBgmDataUrl(dataUrl);
    setCustomBgmName(file.name);
    onNotify('success', `Musik latar "${file.name}" dipasang untuk AutoCut.`);
  };

  const moveClip = (idx: number, dir: -1 | 1) => {
    setClips((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeClip = (id: string) => {
    setClips((prev) => {
      const hit = prev.find((c) => c.id === id);
      if (hit?.mediaType === 'video' && hit.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(hit.previewUrl);
      }
      return prev.filter((c) => c.id !== id);
    });
  };

  const handleRunAutoCut = async () => {
    if (clips.length === 0) {
      onNotify('warning', 'Unggah minimal 1 video atau beberapa foto terlebih dahulu.');
      return;
    }
    if (!canvasRef.current) {
      onNotify('error', 'Kanvas render belum siap.');
      return;
    }

    setIsProcessing(true);
    setPreviewResult(null);
    setSilenceStats(null);
    setRenderPercent(0);

    try {
      const assembledScenes: SceneSegment[] = [];
      let totalTrimmedSilence = 0;

      for (let i = 0; i < clips.length; i += 1) {
        const clip = clips[i];
        setStatusText(`Menganalisis klip ${i + 1}/${clips.length}: ${clip.name}...`);

        if (clip.mediaType === 'image') {
          const cutDur = Math.max(1.2, clip.customCutDurationSec || activeTemplate.defaultClipDurationSec);
          assembledScenes.push({
            id: `autocut-img-${i}-${Date.now()}`,
            title: `Foto ${i + 1}`,
            narration: '',
            durationSec: cutDur,
            visualPrompt: '',
            visualHint: clip.name,
            imageDataUrl: clip.previewUrl,
            imageSource: 'uploaded',
            transitionIn: i === 0 ? undefined : transitionStyle,
          });
          continue;
        }

        // Video clip handling
        if (trimSilenceEnabled || activeTemplate.trimSilence) {
          setStatusText(`Mendeteksi & memotong jeda hening pada "${clip.name}"...`);
          const vad = await extractSpeechSlicesFromMedia(clip.file, {
            minSilenceSec: 0.5,
            silenceRmsThreshold: 0.014,
          });
          totalTrimmedSilence += vad.removedSilenceSec;

          if (vad.slices.length > 0) {
            vad.slices.forEach((sl, slIdx) => {
              assembledScenes.push({
                id: `autocut-trim-${i}-${slIdx}-${Date.now()}`,
                title: `${clip.name} #${slIdx + 1}`,
                narration: '',
                durationSec: sl.durationSec,
                audioDurationSec: sl.durationSec,
                audioDataUrl: sl.audioDataUrl,
                audioSource: 'uploaded',
                videoDataUrl: clip.previewUrl,
                videoBlob: clip.file,
                videoFileName: clip.name,
                videoStartSec: sl.startSec,
                visualPrompt: '',
                visualHint: `Speech cut ${sl.startSec}s-${sl.endSec}s`,
                transitionIn: assembledScenes.length === 0 ? undefined : transitionStyle,
              });
            });
            continue;
          }
        }

        // Normal beat-cut / montage clip mode
        const targetClipDur =
          clip.customCutDurationSec ||
          (clips.length > 1
            ? Math.min(clip.durationSec, Math.max(1.5, activeTemplate.defaultClipDurationSec))
            : Math.min(clip.durationSec, 30));

        const extractedAudio = keepOriginalVideoAudio
          ? await extractFullClipWavAudio(clip.file, targetClipDur)
          : undefined;

        assembledScenes.push({
          id: `autocut-vid-${i}-${Date.now()}`,
          title: `Klip ${i + 1}`,
          narration: '',
          durationSec: targetClipDur,
          audioDurationSec: extractedAudio ? targetClipDur : undefined,
          audioDataUrl: extractedAudio,
          audioSource: extractedAudio ? 'uploaded' : undefined,
          videoDataUrl: clip.previewUrl,
          videoBlob: clip.file,
          videoFileName: clip.name,
          videoStartSec: 0,
          visualPrompt: '',
          visualHint: clip.name,
          transitionIn: i === 0 ? undefined : transitionStyle,
        });
      }

      if (totalTrimmedSilence > 0) {
        setSilenceStats(
          `Auto-Trim Hening memangkas ${totalTrimmedSilence.toFixed(1)} detik jeda kosong menjadi ${assembledScenes.length} potongan padat.`
        );
      }

      const cleanTitle = hookTitle.trim() || `AutoCut ${activeTemplate.name}`;
      const nextProject: ScriptProject = {
        ...project,
        topic: cleanTitle,
        selectedTitle: cleanTitle,
        hookHeadline: hookTitle.trim() ? hookTitle.trim().toUpperCase() : '',
        aspectRatio,
        musicMood,
        customBgmDataUrl,
        customBgmName,
        colorGrade,
        transitionStyle,
        transitionDurationSec: activeTemplate.transitionDurationSec,
        scenes: assembledScenes,
      };
      onUpdateProject(() => nextProject);

      setStatusText(`Merender ${assembledScenes.length} segmen AutoCut ke video...`);
      const raw = await renderVideoInBrowser({
        scenes: assembledScenes,
        aspectRatio,
        canvasEl: canvasRef.current,
        options: {
          fps: 30,
          resolution: aspectRatio === '16:9' ? '1080p' : '720p',
          enableKenBurns: activeTemplate.enableKenBurns,
          enableCrossfade: transitionStyle !== 'none',
          transitionStyle,
          transitionDurationSec: activeTemplate.transitionDurationSec,
          showSubtitles: false,
          subtitlePosition: 'bottom',
          subtitleFontSize: 'md',
          colorGrade,
          normalizeLoudness: true,
          showHookBanner: Boolean(hookTitle.trim()),
          showSubscribeCta: false,
          musicMood,
          customBgmDataUrl,
          customBgmName,
          hookHeadline: hookTitle.trim().toUpperCase(),
          ctaText: '',
        },
        onProgress: (p) => {
          setRenderPercent(p.percent);
          setStatusText(
            `Merender potongan ${p.currentSceneIndex + 1}/${p.totalScenes} (${p.percent}%)...`
          );
        },
      });

      let finalRender = raw;
      setStatusText('Mengonversi ke format MP4 terpadu...');
      try {
        const mp4Blob = await convertVideoBlobToMp4Best(raw.blob);
        if (mp4Blob && mp4Blob.type.includes('mp4')) {
          finalRender = {
            ...raw,
            blob: mp4Blob,
            url: URL.createObjectURL(mp4Blob),
            mimeType: 'video/mp4',
            sizeBytes: mp4Blob.size,
          };
          URL.revokeObjectURL(raw.url);
        }
      } catch {
        // Fallback smoothly if FFmpeg WASM blocked
      }

      onSetRenderResult(finalRender);
      setPreviewResult(finalRender);
      onUpdateSeo({
        title: cleanTitle,
        description: `${cleanTitle} — Diedit instan dengan AutoCut Gratis (${assembledScenes.length} segmen).`,
        timestampsText: '00:00 AutoCut Highlight',
        tags: ['autocut', 'reels', 'fyp', 'video pendek'],
        hashtags: ['#AutoCut', '#FYP', aspectRatio === '9:16' ? '#Shorts' : '#Video'],
        thumbnailPrompt: `Dynamic montage frame for ${cleanTitle}`,
      });
      setStatusText('AutoCut selesai! Video MP4 siap diunduh atau dibagikan.');
      onNotify('success', `AutoCut selesai (${assembledScenes.length} segmen dirangkai jadi 1 video)!`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menjalankan AutoCut.';
      setStatusText(msg);
      onNotify('error', msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!previewResult) return;
    const ext = previewResult.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const a = document.createElement('a');
    a.href = previewResult.url;
    a.download = `autocut-${templateId}.${ext}`;
    a.click();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">
            AutoCut · Montage Beat Otomatis &amp; Hapus Jeda Hening (100% Gratis)
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            CapCut-Style AutoCut &amp; Auto-Trim Hening
          </h1>
        </div>
        <button
          type="button"
          onClick={onOpenClipper}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
        >
          <Scissors className="h-3.5 w-3.5 text-[#E5484D]" />
          Buka Auto-Clipper Video Panjang →
        </button>
      </div>

      {/* Template Selector */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {AUTOCUT_TEMPLATES.map((tpl) => {
          const active = tpl.id === templateId;
          return (
            <button
              key={tpl.id}
              type="button"
              disabled={isProcessing}
              onClick={() => handleSelectTemplate(tpl.id)}
              className={`rounded-xl border p-3.5 text-left transition-colors ${
                active
                  ? 'border-[#E5484D] bg-[#E5484D]/12 text-white'
                  : 'border-white/10 bg-[#121722] text-[#9AA4B2] hover:border-white/20 hover:text-white'
              }`}
            >
              <div className="text-xs font-semibold text-white">{tpl.name}</div>
              <div className="mt-1 text-[11px] leading-snug">{tpl.subtitle}</div>
            </button>
          );
        })}
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Multi-clip & Photo Dropzone + Options */}
        <section className="lg:col-span-6 rounded-xl border border-white/10 bg-[#121722] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">
                1. Pilih Klip Video &amp; Foto ({clips.length} media)
              </h2>
              <p className="text-xs text-[#9AA4B2]">
                Unggah 1 video panjang untuk Auto-Trim Hening, atau banyak foto/klip untuk montage cepat.
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#E5484D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap">
              <Upload className="h-3.5 w-3.5" />
              Tambah Klip / Foto
              <input
                type="file"
                multiple
                accept="video/*,image/*"
                disabled={isProcessing}
                onChange={(e) => {
                  void handleAddFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          </div>

          {clips.length === 0 ? (
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-[#0B0E14] p-10 text-center hover:border-[#E5484D]/50">
              <Film className="h-8 w-8 text-[#6C7687]" />
              <p className="mt-2 text-sm font-medium text-white">
                Klik untuk memilih banyak foto atau klip video sekaligus
              </p>
              <p className="mt-1 text-xs text-[#9AA4B2]">
                Mendukung MP4, WebM, MOV, JPG, PNG · Semua diproses lokal di browser tanpa batas
              </p>
              <input
                type="file"
                multiple
                accept="video/*,image/*"
                disabled={isProcessing}
                onChange={(e) => {
                  void handleAddFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          ) : (
            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
              {clips.map((clip, idx) => (
                <div
                  key={clip.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] p-2.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-12 w-16 shrink-0 overflow-hidden rounded bg-[#121722] flex items-center justify-center">
                      {clip.mediaType === 'image' ? (
                        <img src={clip.previewUrl} alt={clip.name} className="h-full w-full object-cover" />
                      ) : (
                        <Film className="h-5 w-5 text-[#E5484D]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">{clip.name}</p>
                      <p className="text-[11px] font-mono-tabular text-[#9AA4B2]">
                        {clip.mediaType === 'video' ? 'Video' : 'Foto'} ·{' '}
                        {trimSilenceEnabled ? 'Auto-Trim Aktif' : `${clip.customCutDurationSec || activeTemplate.defaultClipDurationSec}d`}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0 || isProcessing}
                      onClick={() => moveClip(idx, -1)}
                      aria-label="Naikkan urutan"
                      className="rounded border border-white/10 p-1 text-[#9AA4B2] hover:text-white disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === clips.length - 1 || isProcessing}
                      onClick={() => moveClip(idx, 1)}
                      aria-label="Turunkan urutan"
                      className="rounded border border-white/10 p-1 text-[#9AA4B2] hover:text-white disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => removeClip(clip.id)}
                      aria-label="Hapus klip"
                      className="rounded border border-red-500/30 bg-red-500/10 p-1 text-red-300 hover:bg-red-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* AutoCut Controls */}
          <div className="grid gap-3 sm:grid-cols-2 border-t border-white/10 pt-4">
            <div>
              <label htmlFor="autocut-ratio" className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                Rasio Video
              </label>
              <select
                id="autocut-ratio"
                disabled={isProcessing}
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white"
              >
                <option value="9:16">9:16 Vertikal (TikTok / Reels / Shorts)</option>
                <option value="16:9">16:9 Landscape (YouTube)</option>
              </select>
            </div>

            <div>
              <label htmlFor="autocut-hook" className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                Teks Judul Pembuka (Opsional)
              </label>
              <input
                id="autocut-hook"
                type="text"
                disabled={isProcessing}
                value={hookTitle}
                onChange={(e) => setHookTitle(e.target.value)}
                placeholder="Contoh: LIBURAN HEMAT DI BALI!"
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white placeholder-[#6C7687]"
              />
            </div>

            <div>
              <label htmlFor="autocut-bgm" className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                Musik Beat Latar
              </label>
              <select
                id="autocut-bgm"
                disabled={isProcessing}
                value={musicMood}
                onChange={(e) => setMusicMood(e.target.value as MusicMood)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white"
              >
                <option value="upbeat">Upbeat / Jedag-Jedug</option>
                <option value="lofi">Lo-Fi Estetik</option>
                <option value="ambient">Ambient Halus</option>
                <option value="none">Tanpa BGM</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                Upload MP3/Musik Sendiri (Opsional)
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-[#E6E9EF] hover:border-white/25">
                <span className="truncate">{customBgmName || 'Pilih file audio MP3/WAV...'}</span>
                <Music className="h-3.5 w-3.5 shrink-0 text-[#E5484D]" />
                <input
                  type="file"
                  accept="audio/*"
                  disabled={isProcessing}
                  onChange={handleUploadCustomBgm}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="space-y-2 border-t border-white/10 pt-3">
            <label className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs cursor-pointer">
              <div>
                <span className="block font-semibold text-white">
                  Auto-Trim Hening (Hapus Otomatis Jeda Diam di Klip Video)
                </span>
                <span className="block text-[11px] text-[#9AA4B2]">
                  Mendeteksi jeda hening dengan Web Audio RMS dan langsung menyambung bagian bicara aktif.
                </span>
              </div>
              <input
                type="checkbox"
                checked={trimSilenceEnabled}
                disabled={isProcessing}
                onChange={(e) => setTrimSilenceEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#E5484D] shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2 text-xs cursor-pointer">
              <span className="font-medium text-[#E6E9EF]">Pertahankan suara asli dari klip video</span>
              <input
                type="checkbox"
                checked={keepOriginalVideoAudio}
                disabled={isProcessing}
                onChange={(e) => setKeepOriginalVideoAudio(e.target.checked)}
                className="h-4 w-4 accent-[#E5484D] shrink-0"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={isProcessing || clips.length === 0}
            onClick={handleRunAutoCut}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#E5484D] px-5 py-3 text-sm font-semibold text-white hover:bg-[#F2555A] disabled:opacity-50"
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Memproses AutoCut ({renderPercent}%)...
              </>
            ) : (
              <>
                <Wand2 className="h-4 w-4" />
                Jalankan AutoCut &amp; Render MP4 (Gratis)
              </>
            )}
          </button>
        </section>

        {/* Right: AutoCut Preview & Export */}
        <section className="lg:col-span-6 rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Sparkles className="h-4 w-4 text-[#E5484D]" />
              <span>Hasil Video AutoCut</span>
            </div>
            {previewResult && (
              <span className="text-xs font-mono-tabular text-emerald-300">
                {previewResult.durationSec.toFixed(1)}s · {(previewResult.sizeBytes / (1024 * 1024)).toFixed(1)} MB
              </span>
            )}
          </div>

          {silenceStats && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
              {silenceStats}
            </div>
          )}

          {statusText && (
            <p className="text-xs font-mono-tabular text-[#9AA4B2]">{statusText}</p>
          )}

          <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0B0E14] p-3">
            {previewResult ? (
              <video
                src={previewResult.url}
                controls
                playsInline
                className={`mx-auto rounded-lg bg-black ${
                  aspectRatio === '9:16' ? 'max-h-[430px]' : 'w-full max-h-[380px]'
                }`}
              />
            ) : (
              <div className="flex flex-col items-center justify-center py-8">
                <canvas
                  ref={canvasRef}
                  className={`rounded-lg bg-black ${
                    isProcessing && renderPercent > 0
                      ? aspectRatio === '9:16'
                        ? 'max-h-[360px] w-auto border border-white/10'
                        : 'w-full max-h-[340px] border border-white/10'
                      : 'hidden'
                  }`}
                />
                {(!isProcessing || renderPercent === 0) && (
                  <div className="py-10 text-center space-y-2">
                    <ImageIcon className="mx-auto h-8 w-8 text-[#6C7687]" />
                    <p className="text-sm font-medium text-white">Siap Merangkai Klip &amp; Foto</p>
                    <p className="text-xs text-[#9AA4B2] max-w-sm mx-auto">
                      Pilih template AutoCut di atas, unggah video/foto Anda di kiri, lalu klik
                      Jalankan AutoCut untuk menghasilkan 1 video MP4 siap upload.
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
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Unduh Video AutoCut
              </button>
              <button
                type="button"
                onClick={onCompleteToExport}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/25 whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Kirim ke Simpan &amp; Push
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
