import React, { useEffect, useRef, useState } from 'react';
import { Archive, ArrowRight, Captions, CheckCircle2, Download, Film, Loader2, Play, RefreshCw, SlidersHorizontal, Square, Volume2, VolumeX } from 'lucide-react';
import { convertVideoBlobToMp4Best } from '../services/browserFfmpeg';
import { generateVoiceoverForScene } from '../services/ttsClient';
import { loadVoiceClones } from '../services/voiceCloneClient';
import { generateSrtFromProject, renderVideoInBrowser } from '../services/videoRenderer';
import { downloadProjectZipBundle } from '../services/zipExporter';
import {
  ColorGradePreset,
  RenderOptions,
  RenderResult,
  SafeZonePlatform,
  SceneTransitionStyle,
  ScriptProject,
  StudioConfig,
  SubtitleStylePreset,
  VoiceCloneProfile,
  VoiceSettings,
} from '../types/studio';
import { useVideoSpeechSync } from '../utils/videoSpeechSync';
import { CapCutSyncStudio } from './CapCutSyncStudio';
import { SafeZoneGuide, SafeZoneToggleButton } from './SafeZoneOverlay';

interface Stage4AssemblyProps {
  project: ScriptProject;
  config: StudioConfig;
  voiceSettings?: VoiceSettings;
  clonedVoices?: VoiceCloneProfile[];
  renderResult: RenderResult | null;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onSetRenderResult: (res: RenderResult | null) => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  onNextStage: () => void;
}

export const Stage4Assembly: React.FC<Stage4AssemblyProps> = ({
  project,
  config,
  voiceSettings,
  clonedVoices = [],
  renderResult,
  onUpdateProject,
  onSetRenderResult,
  onNotify,
  onNextStage,
}) => {
  const [options, setOptions] = useState<RenderOptions>({
    fps: 30,
    resolution: '720p',
    enableKenBurns: true,
    enableCrossfade: (project.transitionStyle || 'auto') !== 'none',
    transitionStyle: project.transitionStyle || 'auto',
    transitionDurationSec: project.transitionDurationSec ?? 0.6,
    showSubtitles: true,
    subtitlePosition: project.aspectRatio === '9:16' ? 'center' : 'bottom',
    subtitleFontSize: project.aspectRatio === '9:16' ? 'lg' : 'md',
    subtitleStyle: project.subtitleStyle || 'karaoke-pill',
    colorGrade: project.colorGrade || 'vivid-shorts',
    channelWatermark: project.channelWatermark || '',
    showChapterIntro: true,
    showSourceCitations: true,
    normalizeLoudness: true,
    showHookBanner: true,
    showSubscribeCta: true,
    musicMood: project.musicMood || 'ambient',
    hookHeadline: project.hookHeadline || '',
    ctaText: project.ctaText || 'Subscribe & nyalakan loncengnya',
  });

  useEffect(() => {
    const style = project.transitionStyle || 'auto';
    const dur = project.transitionDurationSec ?? 0.6;
    setOptions((prev) => ({
      ...prev,
      transitionStyle: style,
      transitionDurationSec: dur,
      enableCrossfade: style !== 'none',
      subtitleStyle: project.subtitleStyle || prev.subtitleStyle || 'karaoke-pill',
      colorGrade: project.colorGrade || prev.colorGrade || 'vivid-shorts',
      channelWatermark: project.channelWatermark ?? prev.channelWatermark ?? '',
    }));
  }, [
    project.transitionStyle,
    project.transitionDurationSec,
    project.subtitleStyle,
    project.colorGrade,
    project.channelWatermark,
  ]);

  const [autoFillMissingVoice, setAutoFillMissingVoice] = useState(true);
  const [showCapCutTimeline, setShowCapCutTimeline] = useState(false);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [safeZonePlatform, setSafeZonePlatform] = useState<SafeZonePlatform>('universal');
  const [renderPhaseText, setRenderPhaseText] = useState('');
  const [isRendering, setIsRendering] = useState(false);
  const [isConvertingMp4, setIsConvertingMp4] = useState(false);
  const [mp4Progress, setMp4Progress] = useState(0);
  const [isZipping, setIsZipping] = useState(false);
  const [progress, setProgress] = useState({
    percent: 0,
    currentSceneIndex: 0,
    totalScenes: project.scenes.length,
    elapsedSec: 0,
    totalSec: 0,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const {
    hasBakedVoice,
    speechSupported,
    speakerEnabled,
    isSpeaking,
    toggleSpeaker,
    playWithSpeaker,
  } = useVideoSpeechSync({
    videoRef,
    scenes: project.scenes,
    language: project.language,
    videoUrl: renderResult?.url,
    isVideoMounted: !isRendering && Boolean(renderResult),
    speechRate: voiceSettings?.rate,
    speechPitch: voiceSettings?.pitch,
    voiceURI: voiceSettings?.voiceURI,
  });

  const estimatedTotalSec = project.scenes.reduce(
    (sum, s) => sum + (s.audioDurationSec || s.durationSec || 6),
    0
  );

  const handleStartRender = async () => {
    if (!canvasRef.current) return;
    if (project.scenes.length === 0) {
      onNotify('warning', 'Belum ada segmen adegan untuk dirender.');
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
    abortControllerRef.current = controller;
    setIsRendering(true);
    setRenderPhaseText('Menyiapkan adegan & suara narasi...');
    setProgress({
      percent: 0,
      currentSceneIndex: 0,
      totalScenes: project.scenes.length,
      elapsedSec: 0,
      totalSec: estimatedTotalSec,
    });

    try {
      const savedClones = loadVoiceClones();
      const activeClone =
        savedClones.find((c) => c.id === voiceSettings?.activeVoiceCloneId) || savedClones[0] || null;
      const effectiveVoiceCloneEq =
        config.ttsProvider === 'voice-clone' && activeClone
          ? activeClone.formantEq
          : voiceSettings?.voiceCloneEq;

      let scenesToRender = [...project.scenes];
      const missingVoiceIndices = scenesToRender
        .map((s, idx) => (!s.audioDataUrl && s.narration.trim() ? idx : -1))
        .filter((idx) => idx !== -1);

      if (autoFillMissingVoice && missingVoiceIndices.length > 0) {
        for (let i = 0; i < missingVoiceIndices.length; i++) {
          if (controller.signal.aborted) {
            throw new Error('Render dibatalkan oleh pengguna.');
          }
          const targetIdx = missingVoiceIndices[i];
          const targetScene = scenesToRender[targetIdx];
          const isHostB = Boolean(project.dialogueMode) && targetScene.speakerRole === 'B';
          const hostB = voiceSettings?.dialogueHostB;
          setRenderPhaseText(
            `Membuat suara narasi AI ${
              project.dialogueMode ? (isHostB ? 'Host B' : 'Host A') : 'gratis'
            } (${i + 1}/${missingVoiceIndices.length})...`
          );
          try {
            const loopClone =
              activeClone ||
              clonedVoices.find((c) => c.id === voiceSettings?.activeVoiceCloneId) ||
              clonedVoices[0] ||
              null;
            scenesToRender[targetIdx] = await generateVoiceoverForScene({
              scene: targetScene,
              index: targetIdx,
              language: project.language,
              geminiApiKey: config.geminiApiKey,
              geminiVoice: isHostB ? hostB?.geminiVoice || 'Puck' : voiceSettings?.geminiVoice,
              ttsProvider: config.ttsProvider,
              openaiApiKey: config.openaiApiKey,
              openaiVoice: voiceSettings?.openaiVoice || config.openaiTtsVoice || 'coral',
              voiceCloneProfile: config.ttsProvider === 'voice-clone' ? loopClone : null,
              externalTtsApiKey: config.externalTtsApiKey,
              elevenLabsApiKey: config.elevenLabsApiKey,
              elevenLabsModel: config.elevenLabsModel,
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
            });
          } catch {
            // Keep silent fallback if network unavailable
          }
        }
        onUpdateProject((prev) => ({
          ...prev,
          scenes: scenesToRender,
        }));
      }

      setRenderPhaseText('Merender video interaktif...');
      const rawResult = await renderVideoInBrowser({
        scenes: scenesToRender,
        aspectRatio: project.aspectRatio,
        options: {
          ...options,
          hookHeadline: project.hookHeadline,
          ctaText: project.ctaText,
          musicMood: project.musicMood,
          customBgmDataUrl: project.customBgmDataUrl,
          customBgmName: project.customBgmName,
          references: project.references,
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
        canvasEl: canvasRef.current,
        audioContext: unlockedAudioCtx,
        signal: controller.signal,
        onProgress: (info) => setProgress(info),
      });

      let finalResult = rawResult;
      if (!rawResult.mimeType.includes('mp4')) {
        try {
          setRenderPhaseText('Mengemas 1 file MP4 terpadu (Suara + Subtitle + Efek)...');
          const mp4Blob = await convertVideoBlobToMp4Best(rawResult.blob, (pct) => {
            setRenderPhaseText(`Mengemas file MP4 terpadu (${pct}%)...`);
          });
          const mp4Url = URL.createObjectURL(mp4Blob);
          URL.revokeObjectURL(rawResult.url);
          finalResult = {
            ...rawResult,
            blob: mp4Blob,
            url: mp4Url,
            mimeType: 'video/mp4',
            sizeBytes: mp4Blob.size,
          };
        } catch {
          // Keep original WebM cleanly if conversion is unavailable offline
        }
      }

      if (renderResult?.url) {
        URL.revokeObjectURL(renderResult.url);
      }
      onSetRenderResult(finalResult);
      if (finalResult.hasBakedVoice === false) {
        onNotify(
          'warning',
          `Render selesai (${Math.round(finalResult.durationSec)}s), tetapi file video belum berisi suara narator (hanya BGM + subtitle). Aktifkan suara di Tahap 2 atau isi Gemini/ElevenLabs Key agar file unduhan bersuara.`
        );
      } else {
        onNotify(
          'success',
          `Video ${finalResult.mimeType.includes('mp4') ? 'MP4' : 'WebM'} terpadu selesai (${Math.round(finalResult.durationSec)}s · ${(finalResult.sizeBytes / (1024 * 1024)).toFixed(2)} MB) dengan suara, subtitle & efek menyatu!`
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Proses render gagal.');
    } finally {
      setIsRendering(false);
      setRenderPhaseText('');
      abortControllerRef.current = null;
    }
  };

  const handleCancelRender = () => {
    abortControllerRef.current?.abort();
  };

  const triggerVideoDownload = (target: RenderResult) => {
    const ext = target.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const safeSlug = (project.selectedTitle || project.topic || 'free-ai-video')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const a = document.createElement('a');
    a.href = target.url;
    a.download = `${safeSlug || 'video-studio'}.${ext}`;
    a.click();
  };

  const handleDownloadVideo = async () => {
    if (!renderResult) return;
    if (renderResult.mimeType.includes('mp4')) {
      triggerVideoDownload(renderResult);
      onNotify('success', 'File MP4 terpadu (suara + subtitle + efek) mulai diunduh.');
      return;
    }
    setIsConvertingMp4(true);
    setMp4Progress(0);
    try {
      const mp4Blob = await convertVideoBlobToMp4Best(renderResult.blob, (pct) => setMp4Progress(pct));
      const oldUrl = renderResult.url;
      const nextUrl = URL.createObjectURL(mp4Blob);
      const nextResult: RenderResult = {
        ...renderResult,
        blob: mp4Blob,
        url: nextUrl,
        mimeType: 'video/mp4',
        sizeBytes: mp4Blob.size,
      };
      onSetRenderResult(nextResult);
      URL.revokeObjectURL(oldUrl);
      triggerVideoDownload(nextResult);
      onNotify('success', 'Video MP4 terpadu (suara + subtitle + efek) berhasil diunduh.');
    } catch {
      triggerVideoDownload(renderResult);
      onNotify('info', 'Video hasil render mulai diunduh.');
    } finally {
      setIsConvertingMp4(false);
      setMp4Progress(0);
    }
  };

  const handleDownloadSrt = () => {
    const srt = generateSrtFromProject(project);
    if (!srt.trim()) {
      onNotify('warning', 'Belum ada teks narasi untuk diekspor ke file .srt.');
      return;
    }
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'subtitles.srt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify('success', 'File subtitle (.srt) berhasil diunduh.');
  };

  const handleConvertToMp4 = async () => {
    if (!renderResult || renderResult.mimeType.includes('mp4')) return;
    setIsConvertingMp4(true);
    setMp4Progress(0);
    onNotify('info', 'Mengonversi hasil render ke MP4 H.264/AAC (suara + subtitle menyatu)...');
    try {
      const mp4Blob = await convertVideoBlobToMp4Best(renderResult.blob, (pct) => setMp4Progress(pct));
      const oldUrl = renderResult.url;
      const nextUrl = URL.createObjectURL(mp4Blob);
      onSetRenderResult({
        ...renderResult,
        blob: mp4Blob,
        url: nextUrl,
        mimeType: 'video/mp4',
        sizeBytes: mp4Blob.size,
      });
      URL.revokeObjectURL(oldUrl);
      onNotify(
        'success',
        `Konversi MP4 selesai (${(mp4Blob.size / (1024 * 1024)).toFixed(2)} MB). Semua elemen sudah menjadi 1 file .MP4!`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengonversi video ke MP4.');
    } finally {
      setIsConvertingMp4(false);
      setMp4Progress(0);
    }
  };

  const handleDownloadZipBundle = async () => {
    if (!renderResult) return;
    setIsZipping(true);
    try {
      const zipName = await downloadProjectZipBundle({ project, renderResult });
      onNotify('success', `Paket lengkap "${zipName}" (video + thumbnail + .srt + metadata) berhasil diunduh.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat paket .ZIP.');
    } finally {
      setIsZipping(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">Tahap 04 · Studio Assembly &amp; Render MP4 2026</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Satukan Adegan, Suara Narator, BGM &amp; Subtitle ke 1 File .MP4
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-[#9AA4B2] font-mono-tabular">
          <button
            type="button"
            disabled={isRendering}
            onClick={() => setShowCapCutTimeline((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-sans text-xs font-medium transition-colors whitespace-nowrap ${
              showCapCutTimeline
                ? 'border-[#E5484D] bg-[#E5484D]/15 text-white'
                : 'border-white/10 bg-[#121722] text-[#E6E9EF] hover:bg-white/10'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#E5484D]" />
            {showCapCutTimeline ? 'Tutup Timeline CapCut' : 'Timeline Sinkron CapCut (Text-to-Video)'}
          </button>
          <span>{project.scenes.length} segmen</span>
          <span aria-hidden="true">·</span>
          <span>Estimasi {Math.round(estimatedTotalSec)}s</span>
          <span aria-hidden="true">·</span>
          <span>100% Client-Side Canvas</span>
        </div>
      </div>

      {showCapCutTimeline && (
        <CapCutSyncStudio
          project={project}
          config={config}
          voiceSettings={voiceSettings}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Render Options */}
        <section className="lg:col-span-5 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <h2 className="text-base font-semibold text-white">Pengaturan Render</h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="render-resolution" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Resolusi Output
              </label>
              <select
                id="render-resolution"
                disabled={isRendering}
                value={options.resolution}
                onChange={(e) =>
                  setOptions({ ...options, resolution: e.target.value as RenderOptions['resolution'] })
                }
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="720p">720p HD (Cepat & Ringan)</option>
                <option value="1080p">1080p Full HD</option>
              </select>
            </div>

            <div>
              <label htmlFor="subtitle-pos" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Posisi Subtitle
              </label>
              <select
                id="subtitle-pos"
                disabled={isRendering}
                value={options.subtitlePosition}
                onChange={(e) =>
                  setOptions({
                    ...options,
                    subtitlePosition: e.target.value as RenderOptions['subtitlePosition'],
                  })
                }
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="bottom">Bawah (Standar YouTube)</option>
                <option value="center">Tengah (Gaya Shorts/Reels)</option>
              </select>
            </div>
          </div>

          <div className="space-y-3 border-t border-white/10 pt-4">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm text-[#E6E9EF]">Efek Gerak Halus (Zoom & Pan)</span>
              <input
                type="checkbox"
                checked={options.enableKenBurns}
                disabled={isRendering}
                onChange={(e) => setOptions({ ...options, enableKenBurns: e.target.checked })}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>

            <div className="space-y-3 rounded-lg border border-white/10 bg-[#0B0E14] p-3.5">
              <div>
                <label htmlFor="transition-style" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Efek Transisi Antar Adegan (Canvas)
                </label>
                <select
                  id="transition-style"
                  disabled={isRendering}
                  value={options.transitionStyle || 'auto'}
                  onChange={(e) => {
                    const nextStyle = e.target.value as SceneTransitionStyle;
                    setOptions({
                      ...options,
                      transitionStyle: nextStyle,
                      enableCrossfade: nextStyle !== 'none',
                    });
                  }}
                  className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                >
                  <option value="auto">Otomatis Dinamis (Fade + Slide + Zoom + Wipe)</option>
                  <option value="fade">Smooth Fade (Crossfade Halus)</option>
                  <option value="slide-left">Slide Horizontal (Geser Kanan ke Kiri)</option>
                  <option value="slide-up">Slide Vertikal (Gaya Shorts/Reels)</option>
                  <option value="wipe">Dynamic Wipe + Garis Glow</option>
                  <option value="zoom-blur">Zoom Punch Halus</option>
                  <option value="none">Tanpa Transisi (Cut Langsung)</option>
                </select>
              </div>

              {(options.transitionStyle || 'auto') !== 'none' && (
                <div>
                  <label htmlFor="transition-duration" className="mb-1 flex justify-between text-xs font-medium text-[#9AA4B2]">
                    <span>Kecepatan Transisi</span>
                    <span className="font-mono-tabular text-white">
                      {(options.transitionDurationSec ?? 0.45).toFixed(2)}s
                    </span>
                  </label>
                  <input
                    id="transition-duration"
                    type="range"
                    min={0.25}
                    max={1.2}
                    step={0.05}
                    disabled={isRendering}
                    value={options.transitionDurationSec ?? 0.45}
                    onChange={(e) =>
                      setOptions({
                        ...options,
                        transitionDurationSec: Number(e.target.value),
                      })
                    }
                    className="w-full accent-[#E5484D]"
                  />
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="subtitle-style" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Gaya Subtitle Sinkron
                </label>
                <select
                  id="subtitle-style"
                  disabled={isRendering}
                  value={options.subtitleStyle || 'karaoke-pill'}
                  onChange={(e) => {
                    const nextSub = e.target.value as SubtitleStylePreset;
                    setOptions({ ...options, subtitleStyle: nextSub });
                    onUpdateProject((prev) => ({ ...prev, subtitleStyle: nextSub }));
                  }}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                >
                  <option value="karaoke-pill">Karaoke Highlight (Modern Pill)</option>
                  <option value="hormozi-bold">Hormozi Bold Pop (Viral Shorts)</option>
                  <option value="cinema-clean">Cinema Clean (Dokumenter)</option>
                </select>
              </div>

              <div>
                <label htmlFor="color-grade" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                  Color Grading Visual
                </label>
                <select
                  id="color-grade"
                  disabled={isRendering}
                  value={options.colorGrade || 'vivid-shorts'}
                  onChange={(e) => {
                    const nextGrade = e.target.value as ColorGradePreset;
                    setOptions({ ...options, colorGrade: nextGrade });
                    onUpdateProject((prev) => ({ ...prev, colorGrade: nextGrade }));
                  }}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                >
                  <option value="natural">Natural Studio + Vignet</option>
                  <option value="cinema-teal">Cinema Teal &amp; Amber</option>
                  <option value="warm-film">Warm Film Editorial</option>
                  <option value="vivid-shorts">Vivid High-Contrast</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="channel-watermark" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Watermark Channel / @Handle (Opsional)
              </label>
              <input
                id="channel-watermark"
                type="text"
                disabled={isRendering}
                value={options.channelWatermark || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  setOptions({ ...options, channelWatermark: val });
                  onUpdateProject((prev) => ({ ...prev, channelWatermark: val }));
                }}
                placeholder="Contoh: @ChannelKreator"
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
              />
            </div>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm text-[#E6E9EF]">Tampilkan Subtitle Sinkron di Layar</span>
              <input
                type="checkbox"
                checked={options.showSubtitles}
                disabled={isRendering}
                onChange={(e) => setOptions({ ...options, showSubtitles: e.target.checked })}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm text-[#E6E9EF]">Judul Bab Lower-Third Otomatis</span>
              <input
                type="checkbox"
                checked={options.showChapterIntro ?? true}
                disabled={isRendering}
                onChange={(e) => setOptions({ ...options, showChapterIntro: e.target.checked })}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm text-[#E6E9EF]">Tampilkan Sitasi Sumber Terverifikasi di Layar</span>
              <input
                type="checkbox"
                checked={options.showSourceCitations ?? true}
                disabled={isRendering}
                onChange={(e) => setOptions({ ...options, showSourceCitations: e.target.checked })}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm text-[#E6E9EF]">Normalisasi Audio Broadcast (-14 LUFS + Limiter)</span>
              <input
                type="checkbox"
                checked={options.normalizeLoudness ?? true}
                disabled={isRendering}
                onChange={(e) => setOptions({ ...options, normalizeLoudness: e.target.checked })}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm text-[#E6E9EF]">Auto-isi Suara Narasi AI (Gratis) jika Kosong</span>
              <input
                type="checkbox"
                checked={autoFillMissingVoice}
                disabled={isRendering}
                onChange={(e) => setAutoFillMissingVoice(e.target.checked)}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>
          </div>

          <div className="border-t border-white/10 pt-4 text-xs text-[#9AA4B2] leading-relaxed">
            Rendering dijalankan secara real-time di tab browser Anda menggunakan <code className="font-mono-tabular">Canvas</code> + <code className="font-mono-tabular">MediaRecorder</code>. Jangan tutup atau minimize tab selama proses render berjalan agar frame rate tetap stabil.
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isRendering ? (
              <button
                type="button"
                onClick={handleCancelRender}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-red-500/40 bg-red-500/15 px-5 py-2.5 text-sm font-semibold text-red-200 hover:bg-red-500/25"
              >
                <Square className="h-4 w-4" />
                Batalkan Render
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartRender}
                disabled={project.scenes.length === 0}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                Mulai Render Video ({Math.round(estimatedTotalSec)}s)
              </button>
            )}
          </div>
        </section>

        {/* Preview & Output Viewport */}
        <section className="lg:col-span-7 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">
              {isRendering
                ? 'Live Canvas Rendering'
                : renderResult
                ? 'Hasil Video Siap Putar'
                : 'Pratinjau Studio'}
            </h2>
            <div className="flex items-center gap-2.5">
              {renderResult && !isRendering && (
                <span className="text-xs font-mono-tabular text-[#9AA4B2]">
                  {(renderResult.sizeBytes / (1024 * 1024)).toFixed(2)} MB · {Math.round(renderResult.durationSec)}s
                </span>
              )}
              <SafeZoneToggleButton
                visible={showSafeZone}
                onToggle={() => setShowSafeZone((v) => !v)}
                platform={safeZonePlatform}
                onChangePlatform={setSafeZonePlatform}
              />
            </div>
          </div>

          {/* Live Canvas (shown while rendering or before first render) */}
          <div
            className={`relative w-full overflow-hidden rounded-lg border border-white/10 bg-[#0B0E14] ${
              project.aspectRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16] max-h-[480px] mx-auto'
            }`}
          >
            <canvas
              ref={canvasRef}
              className={`h-full w-full object-contain ${!isRendering && renderResult ? 'hidden' : 'block'}`}
            />

            {!isRendering && !renderResult && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                <Film className="h-10 w-10 text-[#6C7687]" />
                <p className="mt-3 text-sm font-medium text-white">Siap Merender {project.scenes.length} Segmen</p>
                <p className="mt-1 max-w-sm text-xs text-[#9AA4B2]">
                  Klik "Mulai Render Video" untuk menggabungkan seluruh visual, audio narasi, dan subtitle menjadi file video.
                </p>
              </div>
            )}

            {!isRendering && renderResult && (
              <video
                ref={videoRef}
                key={renderResult.url}
                src={renderResult.url}
                controls
                playsInline
                className="h-full w-full object-contain bg-black"
              />
            )}

            <SafeZoneGuide
              aspectRatio={project.aspectRatio}
              visible={showSafeZone}
              platform={safeZonePlatform}
            />
          </div>

          {!isRendering && renderResult && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5">
                  <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${(renderResult.hasBakedVoice ?? hasBakedVoice) ? 'text-emerald-400' : 'text-amber-400'}`} />
                  <span className="truncate text-[#E6E9EF]">Suara Narator</span>
                </div>
                <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span className="truncate text-[#E6E9EF]">Subtitle Tertanam</span>
                </div>
                <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span className="truncate text-[#E6E9EF]">Musik BGM &amp; SFX</span>
                </div>
                <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5">
                  <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${renderResult.mimeType.includes('mp4') ? 'text-emerald-400' : 'text-sky-400'}`} />
                  <span className="truncate text-[#E6E9EF]">
                    {renderResult.mimeType.includes('mp4') ? '1 File .MP4' : 'Siap Auto-MP4'}
                  </span>
                </div>
              </div>

              {(renderResult.resolutionLabel || renderResult.normalizedLoudness) && (
                <p className="text-[11px] font-mono-tabular text-[#9AA4B2]">
                  Telemetri Render: {renderResult.resolutionLabel || project.aspectRatio} ·{' '}
                  {renderResult.fps || 30} fps ·{' '}
                  {renderResult.normalizedLoudness || '-14 LUFS Broadcast'} ·{' '}
                  {renderResult.subtitleCueCount ?? 0} cue kata ·{' '}
                  {renderResult.verifiedSourceCount ?? (project.references?.length || 0)} sumber terverifikasi
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs">
                <span className="text-[#9AA4B2]">
                  {(renderResult.hasBakedVoice ?? hasBakedVoice)
                    ? speakerEnabled
                      ? 'Audio narasi, subtitle, musik BGM & efek sudah menyatu di dalam file video.'
                      : 'Video sedang di-mute.'
                    : isSpeaking
                    ? 'Speaker browser sedang membacakan narasi...'
                    : speakerEnabled
                    ? 'Speaker narasi browser aktif saat pratinjau (file unduhan belum berisi suara orang).'
                    : 'Speaker narasi dibisukan.'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={playWithSpeaker}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#E5484D] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Putar + Speaker
                  </button>
                  {((renderResult.hasBakedVoice ?? hasBakedVoice) || speechSupported) && (
                    <button
                      type="button"
                      onClick={toggleSpeaker}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#181E2C] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
                    >
                      {speakerEnabled ? <Volume2 className="h-3.5 w-3.5 text-emerald-400" /> : <VolumeX className="h-3.5 w-3.5 text-[#9AA4B2]" />}
                      {speakerEnabled ? 'Speaker Aktif' : 'Aktifkan Speaker'}
                    </button>
                  )}
                </div>
              </div>
              {renderResult.hasBakedVoice === false && (
                <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-[11px] text-amber-200">
                  Catatan unduhan: video ini belum memiliki trek suara narator tertanam. Pastikan segmen memiliki audio AI / rekaman mic di Tahap 2 lalu render ulang agar suara berbicara ikut terunduh.
                </p>
              )}
            </div>
          )}

          {/* Render Progress Bar */}
          {isRendering && (
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#0B0E14] p-4">
              <div className="flex items-center justify-between text-xs font-mono-tabular">
                <span className="inline-flex items-center gap-2 text-white">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                  {renderPhaseText || `Merender Scene ${progress.currentSceneIndex + 1}/${progress.totalScenes}`}
                </span>
                <span className="text-[#9AA4B2]">
                  {progress.elapsedSec.toFixed(1)}s / {progress.totalSec.toFixed(1)}s ({progress.percent}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-[#E5484D] transition-[width] duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Action Buttons after render */}
          {renderResult && !isRendering && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isConvertingMp4}
                  onClick={handleDownloadVideo}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#181E2C] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isConvertingMp4 ? <Loader2 className="h-4 w-4 animate-spin text-[#E5484D]" /> : <Download className="h-4 w-4" />}
                  {isConvertingMp4
                    ? `Menyiapkan MP4 (${mp4Progress}%)`
                    : renderResult.mimeType.includes('mp4')
                    ? 'Save Video (MP4 Terpadu)'
                    : 'Save Video (.MP4 Otomatis)'}
                </button>
                {!renderResult.mimeType.includes('mp4') && (
                  <button
                    type="button"
                    disabled={isConvertingMp4}
                    onClick={handleConvertToMp4}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs font-medium text-[#E6E9EF] transition-colors hover:bg-white/5 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isConvertingMp4 ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5 text-[#E5484D]" />
                    )}
                    {isConvertingMp4 ? `Konversi MP4 (${mp4Progress}%)` : 'Konversi MP4'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDownloadSrt}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs font-medium text-[#E6E9EF] transition-colors hover:bg-white/5 whitespace-nowrap shrink-0"
                >
                  <Captions className="h-4 w-4 text-[#E5484D]" />
                  Unduh .SRT
                </button>
                <button
                  type="button"
                  disabled={isZipping}
                  onClick={handleDownloadZipBundle}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs font-medium text-[#E6E9EF] transition-colors hover:bg-white/5 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isZipping ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                  ) : (
                    <Archive className="h-4 w-4 text-emerald-400" />
                  )}
                  Unduh Paket (.ZIP)
                </button>
              </div>

              <button
                type="button"
                onClick={onNextStage}
                className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] whitespace-nowrap shrink-0"
              >
                Lanjut ke Upload YouTube
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
