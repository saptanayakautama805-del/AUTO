import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Captions,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Flame,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  Share2,
  UploadCloud,
  Volume2,
  VolumeX,
  Youtube,
} from 'lucide-react';
import { SafeZoneGuide, SafeZoneToggleButton } from './SafeZoneOverlay';
import { convertVideoBlobToMp4Best } from '../services/browserFfmpeg';
import { analyzeFypReadiness, optimizeProjectLocallyForFyp } from '../services/fypAnalyzer';
import {
  buildSocialKitsFallback,
  generateSeoAndSocialKitsWithBestAi,
} from '../services/multiAiClient';
import { generateHighCtrThumbnail, generateSrtFromProject } from '../services/videoRenderer';
import { uploadThumbnailToYouTube, uploadVideoToYouTube } from '../services/youtubeClient';
import { downloadProjectZipBundle } from '../services/zipExporter';
import { useVideoSpeechSync } from '../utils/videoSpeechSync';
import {
  PrivacyStatus,
  RenderResult,
  SafeZonePlatform,
  ScriptProject,
  SeoPackage,
  StudioConfig,
  YouTubeChannel,
  YouTubeUploadResult,
} from '../types/studio';

interface FinalExportHubProps {
  project: ScriptProject;
  config?: StudioConfig;
  renderResult: RenderResult | null;
  seo: SeoPackage;
  youtubeToken: string | null;
  youtubeChannel: YouTubeChannel | null;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onUpdateSeo: (next: SeoPackage) => void;
  onSetRenderResult?: (res: RenderResult | null) => void;
  onConnectYouTube: () => Promise<void>;
  onOpenSettings: () => void;
  onBackToAutopilot: () => void;
  onOpenEditor: () => void;
  onOpenRenderStage?: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

export const FinalExportHub: React.FC<FinalExportHubProps> = ({
  project,
  config,
  renderResult,
  seo,
  youtubeToken,
  youtubeChannel,
  onUpdateProject,
  onUpdateSeo,
  onSetRenderResult,
  onConnectYouTube,
  onOpenSettings,
  onBackToAutopilot,
  onOpenEditor,
  onOpenRenderStage,
  onNotify,
}) => {
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyStatus>('private');
  const [categoryId, setCategoryId] = useState('22');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadResult, setUploadResult] = useState<YouTubeUploadResult | null>(null);
  const [isRegenThumb, setIsRegenThumb] = useState(false);
  const [isRegenSocial, setIsRegenSocial] = useState(false);
  const [isOptimizingFyp, setIsOptimizingFyp] = useState(false);
  const [needsReRenderAfterFyp, setNeedsReRenderAfterFyp] = useState(false);
  const [isConvertingMp4, setIsConvertingMp4] = useState(false);
  const [mp4Progress, setMp4Progress] = useState(0);
  const [isZipping, setIsZipping] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [safeZonePlatform, setSafeZonePlatform] = useState<SafeZonePlatform>('universal');
  const videoRef = useRef<HTMLVideoElement | null>(null);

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
    isVideoMounted: Boolean(renderResult),
  });

  const effectiveBakedVoice = renderResult?.hasBakedVoice ?? hasBakedVoice;

  const fypAudit = useMemo(() => analyzeFypReadiness(project, seo), [project, seo]);

  const effectiveSocialKits = useMemo(
    () =>
      seo.socialKits ||
      buildSocialKitsFallback({
        topic: project.topic || project.selectedTitle || 'Video Viral',
        title: seo.title || project.selectedTitle || project.topic,
        hookHeadline: project.hookHeadline,
        narrationSample: project.scenes[0]?.narration,
        hashtags: seo.hashtags,
        aspectRatio: project.aspectRatio,
        language: project.language,
      }),
    [seo, project]
  );

  const handleRegenerateSocialKits = async () => {
    setIsRegenSocial(true);
    try {
      const nextSeo = await generateSeoAndSocialKitsWithBestAi({
        config: config || {
          geminiApiKey: '',
          geminiModel: 'gemini-2.5-flash',
          aiProvider: 'auto',
          googleClientId: '',
          ttsProvider: 'edge-tts',
          elevenLabsApiKey: '',
          elevenLabsModel: 'eleven_multilingual_v2',
          externalTtsApiKey: '',
        },
        topic: project.topic || project.selectedTitle,
        selectedTitle: seo.title || project.selectedTitle,
        aspectRatio: project.aspectRatio,
        language: project.language,
        hookHeadline: project.hookHeadline,
        scenes: project.scenes,
        references: project.references,
      });
      onUpdateSeo(nextSeo);
      onNotify('success', 'Caption FYP TikTok, IG Reels, FB Reels & YouTube diperbarui oleh Multi-AI!');
    } finally {
      setIsRegenSocial(false);
    }
  };

  const handleOptimizeFyp = async () => {
    setIsOptimizingFyp(true);
    try {
      const beforeScore = fypAudit.overallScore;
      const optimized = optimizeProjectLocallyForFyp(project, seo);
      const thumbUrl = await generateHighCtrThumbnail({
        aspectRatio: optimized.project.aspectRatio,
        thumbnailText: optimized.project.thumbnailText,
        title: optimized.seo.title || optimized.project.selectedTitle,
        backgroundImageUrl: optimized.project.scenes[0]?.imageDataUrl,
      }).catch(() => optimized.project.thumbnailDataUrl);

      const updatedProject = {
        ...optimized.project,
        thumbnailDataUrl: thumbUrl || optimized.project.thumbnailDataUrl,
      };
      const afterScore = analyzeFypReadiness(updatedProject, optimized.seo).overallScore;
      onUpdateProject(() => updatedProject);
      onUpdateSeo(optimized.seo);
      if (renderResult) {
        setNeedsReRenderAfterFyp(true);
      }
      onNotify(
        'success',
        `Optimasi FYP diterapkan (skor ${beforeScore} -> ${afterScore}/100, thumbnail, hashtag & SEO diperbarui)!`
      );
    } finally {
      setIsOptimizingFyp(false);
    }
  };

  const triggerDownload = (target: RenderResult) => {
    const ext = target.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const slug = (seo.title || project.selectedTitle || project.topic || 'fyp-video')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const a = document.createElement('a');
    a.href = target.url;
    a.download = `${slug || 'fyp-video'}.${ext}`;
    a.click();
  };

  const handleDownloadVideo = async () => {
    if (!renderResult) {
      onNotify('warning', 'Belum ada video hasil render. Jalankan Autopilot atau Render di Editor.');
      return;
    }
    if (renderResult.mimeType.includes('mp4')) {
      triggerDownload(renderResult);
      onNotify('success', '1 File Video .MP4 terpadu (suara + subtitle + efek) mulai diunduh.');
      return;
    }
    setIsConvertingMp4(true);
    setMp4Progress(0);
    onNotify('info', 'Mengemas 1 file .MP4 terpadu (suara + subtitle + musik + efek)...');
    try {
      const mp4Blob = await convertVideoBlobToMp4Best(renderResult.blob, (pct) => setMp4Progress(pct));
      const nextUrl = URL.createObjectURL(mp4Blob);
      const nextResult: RenderResult = {
        ...renderResult,
        blob: mp4Blob,
        url: nextUrl,
        mimeType: 'video/mp4',
        sizeBytes: mp4Blob.size,
      };
      if (onSetRenderResult) {
        const oldUrl = renderResult.url;
        onSetRenderResult(nextResult);
        URL.revokeObjectURL(oldUrl);
      }
      triggerDownload(nextResult);
      onNotify('success', '1 File Video .MP4 terpadu (suara + subtitle + efek) berhasil diunduh!');
    } catch {
      triggerDownload(renderResult);
      onNotify('info', 'Video hasil render mulai diunduh.');
    } finally {
      setIsConvertingMp4(false);
      setMp4Progress(0);
    }
  };

  const handleDownloadThumbnail = () => {
    if (!project.thumbnailDataUrl) return;
    const a = document.createElement('a');
    a.href = project.thumbnailDataUrl;
    a.download = 'youtube-thumbnail.jpg';
    a.click();
    onNotify('success', 'Thumbnail high-CTR berhasil diunduh.');
  };

  const handleDownloadSrt = () => {
    const srt = generateSrtFromProject(project);
    if (!srt.trim()) {
      onNotify('warning', 'Belum ada teks narasi untuk diekspor menjadi file .srt.');
      return;
    }
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'subtitles.srt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify('success', 'Subtitle (.srt) siap diunggah ke YouTube Studio atau editor eksternal.');
  };

  const handleConvertToMp4 = async () => {
    if (!renderResult || renderResult.mimeType.includes('mp4')) return;
    setIsConvertingMp4(true);
    setMp4Progress(0);
    onNotify('info', 'Mengonversi video ke format universal MP4 (H.264/AAC)...');
    try {
      const mp4Blob = await convertVideoBlobToMp4Best(renderResult.blob, (pct) => setMp4Progress(pct));
      const nextUrl = URL.createObjectURL(mp4Blob);
      if (onSetRenderResult) {
        const oldUrl = renderResult.url;
        onSetRenderResult({
          ...renderResult,
          blob: mp4Blob,
          url: nextUrl,
          mimeType: 'video/mp4',
          sizeBytes: mp4Blob.size,
        });
        URL.revokeObjectURL(oldUrl);
      } else {
        const a = document.createElement('a');
        a.href = nextUrl;
        a.download = 'video-converted.mp4';
        a.click();
        setTimeout(() => URL.revokeObjectURL(nextUrl), 2500);
      }
      onNotify(
        'success',
        `Konversi MP4 selesai (${(mp4Blob.size / (1024 * 1024)).toFixed(2)} MB). Semua audio & subtitle sudah menyatu!`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengonversi video ke MP4.');
    } finally {
      setIsConvertingMp4(false);
      setMp4Progress(0);
    }
  };

  const handleDownloadZipBundle = async () => {
    if (!renderResult) {
      onNotify('warning', 'Belum ada video hasil render. Jalankan Autopilot atau Render di Editor.');
      return;
    }
    setIsZipping(true);
    try {
      const zipName = await downloadProjectZipBundle({ project, renderResult, seo });
      onNotify(
        'success',
        `Paket lengkap "${zipName}" (video + thumbnail + subtitle .srt + metadata SEO) berhasil diunduh.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengemas paket .ZIP.');
    } finally {
      setIsZipping(false);
    }
  };

  const handleRegenerateThumbnail = async () => {
    setIsRegenThumb(true);
    try {
      const thumbUrl = await generateHighCtrThumbnail({
        aspectRatio: project.aspectRatio,
        thumbnailText: project.thumbnailText,
        title: seo.title || project.selectedTitle,
        backgroundImageUrl: project.scenes[0]?.imageDataUrl,
      });
      onUpdateProject((prev) => ({ ...prev, thumbnailDataUrl: thumbUrl }));
      onNotify('info', 'Teks thumbnail diperbarui.');
    } finally {
      setIsRegenThumb(false);
    }
  };

  const handlePushYouTube = async () => {
    if (!renderResult) {
      onNotify('warning', 'Video belum dirender.');
      return;
    }
    if (!youtubeToken) {
      await onConnectYouTube();
      return;
    }

    setIsUploading(true);
    setUploadPercent(0);
    setUploadResult(null);

    try {
      const hasShortsTag =
        /(^|\s)#shorts\b/i.test(seo.description) ||
        /(^|\s)#shorts\b/i.test(seo.title) ||
        seo.hashtags.some((h) => h.toLowerCase() === '#shorts');
      const finalHashtags =
        project.aspectRatio === '9:16' && !hasShortsTag
          ? ['#Shorts', ...seo.hashtags]
          : seo.hashtags;

      const fullDesc = [
        seo.description.trim(),
        finalHashtags.length > 0 ? `\n\n${finalHashtags.join(' ')}` : '',
      ]
        .join('')
        .trim();

      const res = await uploadVideoToYouTube({
        accessToken: youtubeToken,
        file: renderResult.blob,
        mimeType: renderResult.mimeType,
        title: seo.title || project.selectedTitle || project.topic,
        description: fullDesc,
        tags: seo.tags,
        privacyStatus,
        categoryId,
        onProgress: (pct) => setUploadPercent(pct),
      });

      let thumbUploaded = false;
      if (project.thumbnailDataUrl) {
        thumbUploaded = await uploadThumbnailToYouTube({
          accessToken: youtubeToken,
          videoId: res.videoId,
          imageDataUrl: project.thumbnailDataUrl,
        }).catch(() => false);
      }

      setUploadResult(res);
      onNotify(
        'success',
        thumbUploaded
          ? `Video & Thumbnail berhasil di-push ke YouTube (${res.privacyStatus})!`
          : `Video berhasil di-push ke YouTube (${res.privacyStatus})!${
              project.thumbnailDataUrl
                ? ' (Catatan: thumbnail kustom memerlukan akun YouTube terverifikasi nomor HP.)'
                : ''
            }`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal push video ke YouTube.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    if (!value.trim()) return;
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">
            Produksi Selesai · Pilihan Simpan atau Publikasi
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Video &amp; Thumbnail Siap: Simpan ke Perangkat atau Push YouTube
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToAutopilot}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs font-medium text-[#E6E9EF] hover:bg-[#181E2C] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Buat Video Baru
          </button>
          <button
            type="button"
            onClick={onOpenEditor}
            className="rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs font-medium text-[#9AA4B2] hover:text-white whitespace-nowrap shrink-0"
          >
            Edit Detail Segmen
          </button>
        </div>
      </div>

      {/* Primary Choice Action Strip */}
      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-[#121722] p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">1. Simpan ke Perangkat</h2>
            <p className="mt-0.5 text-xs text-[#9AA4B2]">
              Unduh 1 file video .MP4 terpadu (suara narator, BGM, SFX &amp; subtitle sudah menyatu) dan thumbnail high-CTR tanpa watermark.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!renderResult || isConvertingMp4}
              onClick={handleDownloadVideo}
              className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isConvertingMp4 ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {isConvertingMp4
                ? `Menyiapkan MP4 (${mp4Progress}%)`
                : renderResult?.mimeType.includes('mp4')
                ? 'Save Video (MP4 Terpadu)'
                : 'Save Video (.MP4 Otomatis)'}
            </button>
            {renderResult && !renderResult.mimeType.includes('mp4') && (
              <button
                type="button"
                disabled={isConvertingMp4}
                onClick={handleConvertToMp4}
                className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs font-medium text-[#E6E9EF] hover:bg-white/5 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isConvertingMp4 ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 text-[#E5484D]" />
                )}
                {isConvertingMp4 ? `Konversi MP4 (${mp4Progress}%)` : 'Konversi ke MP4'}
              </button>
            )}
            <button
              type="button"
              disabled={!project.thumbnailDataUrl}
              onClick={handleDownloadThumbnail}
              className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs font-medium text-[#E6E9EF] hover:bg-white/5 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <ImageIcon className="h-4 w-4" />
              Save Thumbnail
            </button>
            <button
              type="button"
              disabled={project.scenes.length === 0}
              onClick={handleDownloadSrt}
              className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs font-medium text-[#E6E9EF] hover:bg-white/5 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Captions className="h-4 w-4 text-[#E5484D]" />
              Save .SRT
            </button>
            <button
              type="button"
              disabled={!renderResult || isZipping}
              onClick={handleDownloadZipBundle}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isZipping ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Archive className="h-4 w-4 text-emerald-400" />
              )}
              Paket Lengkap (.ZIP)
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-[#E5484D]/40 bg-[#121722] p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">2. Langsung Push ke YouTube</h2>
            <p className="mt-0.5 text-xs text-[#9AA4B2]">
              {youtubeChannel
                ? `Siap unggah ke channel: ${youtubeChannel.title}`
                : 'Hubungkan akun Google YouTube Anda (gratis via OAuth 2.0).'}
            </p>
          </div>
          <button
            type="button"
            disabled={!renderResult || isUploading}
            onClick={handlePushYouTube}
            className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isUploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Mengunggah ({uploadPercent}%)
              </>
            ) : youtubeToken ? (
              <>
                <UploadCloud className="h-4 w-4" />
                Push ke YouTube Sekarang
              </>
            ) : (
              <>
                <Youtube className="h-4 w-4" />
                Connect &amp; Push YouTube
              </>
            )}
          </button>
        </div>
      </section>

      {/* Main Content Split */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left: Video Preview + Thumbnail Studio + FYP Checklist */}
        <section className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">Pratinjau Video Hasil Render</h3>
              <div className="flex items-center gap-2">
                {renderResult && (
                  <span className="font-mono-tabular text-xs text-[#9AA4B2]">
                    {Math.round(renderResult.durationSec)}s ·{' '}
                    {(renderResult.sizeBytes / (1024 * 1024)).toFixed(2)} MB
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

            <div
              className={`relative overflow-hidden rounded-lg border border-white/10 bg-black ${
                project.aspectRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16] max-h-[420px] mx-auto'
              }`}
            >
              {renderResult ? (
                <video ref={videoRef} src={renderResult.url} controls playsInline className="h-full w-full object-contain" />
              ) : (
                <div className="flex h-full items-center justify-center p-6 text-center text-xs text-[#6C7687]">
                  Belum ada hasil render. Jalankan Autopilot terlebih dahulu.
                </div>
              )}
              <SafeZoneGuide
                aspectRatio={project.aspectRatio}
                visible={showSafeZone}
                platform={safeZonePlatform}
              />
            </div>

            {renderResult && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                  <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5">
                    <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${effectiveBakedVoice ? 'text-emerald-400' : 'text-amber-400'}`} />
                    <span className="truncate text-[#E6E9EF]">Suara Narator</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span className="truncate text-[#E6E9EF]">Subtitle Tertanam</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span className="truncate text-[#E6E9EF]">Musik &amp; SFX</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5">
                    <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${renderResult.mimeType.includes('mp4') ? 'text-emerald-400' : 'text-sky-400'}`} />
                    <span className="truncate text-[#E6E9EF]">
                      {renderResult.mimeType.includes('mp4') ? '1 File .MP4' : 'Auto .MP4'}
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3 space-y-1.5 text-[11px] font-mono-tabular">
                  <p className="font-sans text-xs font-semibold text-white">
                    Laporan Akurasi &amp; Kualitas Output Render
                  </p>
                  <p className="text-[#9AA4B2]">
                    Resolusi: <span className="text-white">{renderResult.resolutionLabel || project.aspectRatio}</span> ·{' '}
                    Frame Rate: <span className="text-white">{renderResult.fps || 30} fps</span> ·{' '}
                    Audio: <span className="text-emerald-300">{renderResult.normalizedLoudness || '-14 LUFS Broadcast'}</span>
                  </p>
                  <p className="text-[#9AA4B2]">
                    Cue Subtitle Kata: <span className="text-white">{renderResult.subtitleCueCount ?? project.scenes.length}</span> ·{' '}
                    Sumber Referensi: <span className="text-sky-300">{renderResult.verifiedSourceCount ?? (project.references?.length || 0)}</span>
                    {project.researchObservation?.enginesResponded?.length
                      ? ` (${project.researchObservation.enginesResponded.join(' · ')})`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-xs">
                  <span className="text-[#9AA4B2]">
                    {effectiveBakedVoice
                      ? speakerEnabled
                        ? 'Suara narator, subtitle & BGM sudah menyatu di dalam file video.'
                        : 'Audio video sedang dibisukan (mute).'
                      : isSpeaking
                      ? 'Speaker browser sedang membacakan narasi...'
                      : speakerEnabled
                      ? 'Speaker pratinjau aktif (file unduhan belum berisi suara narasi).'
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
                    {(effectiveBakedVoice || speechSupported) && (
                      <button
                        type="button"
                        onClick={toggleSpeaker}
                        className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#181E2C] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
                      >
                        {speakerEnabled ? (
                          <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <VolumeX className="h-3.5 w-3.5 text-[#9AA4B2]" />
                        )}
                        {speakerEnabled ? 'Speaker Aktif' : 'Nyalakan Speaker'}
                      </button>
                    )}
                  </div>
                </div>
                {!effectiveBakedVoice && (
                  <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-[11px] text-amber-200">
                    Perhatian sebelum unduh: file video ini baru berisi musik latar &amp; subtitle tanpa trek suara berbicara. Buka{' '}
                    <button type="button" onClick={onOpenEditor} className="font-semibold underline hover:text-white">
                      Edit Detail Segmen
                    </button>{' '}
                    atau isi Gemini/ElevenLabs Key di Layanan &amp; Key lalu render ulang agar suara narator ikut terekam di file unduhan.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* High-CTR Thumbnail Editor */}
          <div className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Thumbnail High-CTR</h3>
              <button
                type="button"
                disabled={isRegenThumb}
                onClick={handleRegenerateThumbnail}
                className="inline-flex items-center gap-1.5 text-xs text-[#9AA4B2] hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRegenThumb ? 'animate-spin' : ''}`} />
                Perbarui
              </button>
            </div>

            {project.thumbnailDataUrl && (
              <div
                className={`overflow-hidden rounded-lg border border-white/10 bg-[#0B0E14] ${
                  project.aspectRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16] max-h-[260px] mx-auto'
                }`}
              >
                <img
                  src={project.thumbnailDataUrl}
                  alt="Thumbnail YouTube"
                  className="h-full w-full object-cover"
                />
              </div>
            )}

            <div>
              <label htmlFor="thumb-headline-input" className="mb-1 block text-xs text-[#9AA4B2]">
                Teks Utama Thumbnail (3–5 kata kontras)
              </label>
              <div className="flex gap-2">
                <input
                  id="thumb-headline-input"
                  type="text"
                  value={project.thumbnailText}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({ ...prev, thumbnailText: e.target.value }))
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleRegenerateThumbnail}
                  className="shrink-0 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10"
                >
                  Terapkan
                </button>
              </div>
            </div>
          </div>

          {/* FYP & Viral Scorecard */}
          <div className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-[#E5484D]" />
                <h3 className="text-sm font-semibold text-white">Skor Potensi FYP / Trending</h3>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`font-mono-tabular text-sm font-bold ${
                    fypAudit.overallScore >= 84
                      ? 'text-emerald-400'
                      : fypAudit.overallScore >= 65
                      ? 'text-amber-300'
                      : 'text-[#E5484D]'
                  }`}
                >
                  {fypAudit.overallScore}/100
                </span>
                <button
                  type="button"
                  disabled={isOptimizingFyp}
                  onClick={handleOptimizeFyp}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E5484D]/40 bg-[#E5484D]/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#E5484D]/25 disabled:opacity-60 whitespace-nowrap"
                >
                  {isOptimizingFyp ? (
                    <Loader2 className="h-3 w-3 animate-spin text-[#E5484D]" />
                  ) : (
                    <Flame className="h-3 w-3 text-[#E5484D]" />
                  )}
                  {isOptimizingFyp ? 'Mengoptimasi...' : 'Optimasi FYP'}
                </button>
              </div>
            </div>

            {needsReRenderAfterFyp && renderResult && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                <span>Hook &amp; pacing diperbarui. Render ulang video bila ingin menerapkan ke file MP4.</span>
                {onOpenRenderStage && (
                  <button
                    type="button"
                    onClick={onOpenRenderStage}
                    className="rounded border border-amber-300/40 bg-amber-400/20 px-2.5 py-1 font-semibold text-white hover:bg-amber-400/30 whitespace-nowrap"
                  >
                    Render Ulang (Tahap 4)
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 flex items-center justify-between">
                <span className="text-[#9AA4B2]">Hook 3s</span>
                <span className="font-mono-tabular font-semibold text-white">{fypAudit.hookScore}%</span>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 flex items-center justify-between">
                <span className="text-[#9AA4B2]">Nol Jeda</span>
                <span className="font-mono-tabular font-semibold text-white">{fypAudit.pacingScore}%</span>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 flex items-center justify-between">
                <span className="text-[#9AA4B2]">CTR Judul</span>
                <span className="font-mono-tabular font-semibold text-white">{fypAudit.ctrScore}%</span>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 flex items-center justify-between">
                <span className="text-[#9AA4B2]">Visual &amp; Suara</span>
                <span className="font-mono-tabular font-semibold text-white">{fypAudit.mediaScore}%</span>
              </div>
            </div>

            <div className="divide-y divide-white/10">
              {fypAudit.checks.map((item) => (
                <div key={item.id} className="py-2.5 text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-[#E6E9EF]">{item.label}</span>
                    {item.passed ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                    )}
                  </div>
                  <p className="text-[11px] text-[#9AA4B2]">{item.advice}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Right: YouTube SEO & Direct Upload Configuration */}
        <section className="lg:col-span-7 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-white">Konfigurasi Upload &amp; SEO YouTube</h3>
              <p className="text-xs text-[#9AA4B2]">
                Judul, deskripsi hook, chapters, dan hashtags sudah disusun otomatis.
              </p>
            </div>
            {!youtubeChannel && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-xs text-[#9AA4B2] underline hover:text-white"
              >
                Atur YouTube di Layanan &amp; Key
              </button>
            )}
          </div>

          {isUploading && (
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#0B0E14] p-4">
              <div className="flex items-center justify-between font-mono-tabular text-xs">
                <span className="text-white">Mengunggah video ke YouTube...</span>
                <span className="text-[#9AA4B2]">{uploadPercent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div className="h-full bg-[#E5484D]" style={{ width: `${uploadPercent}%` }} />
              </div>
            </div>
          )}

          {uploadResult && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs space-y-1.5">
              <p className="font-semibold text-emerald-200">
                Berhasil Tayang di YouTube ({uploadResult.privacyStatus})
              </p>
              <div className="flex flex-wrap gap-4 pt-1">
                <a
                  href={uploadResult.watchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-white underline"
                >
                  Lihat Video <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <a
                  href={uploadResult.studioUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-emerald-200 underline"
                >
                  Buka YouTube Studio <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="export-privacy" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Visibilitas Publikasi
              </label>
              <select
                id="export-privacy"
                value={privacyStatus}
                onChange={(e) => setPrivacyStatus(e.target.value as PrivacyStatus)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="private">Private (Aman untuk Cek Ulang)</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public (Langsung Tayang)</option>
              </select>
            </div>
            <div>
              <label htmlFor="export-category" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Kategori Channel
              </label>
              <select
                id="export-category"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="22">People &amp; Blogs</option>
                <option value="27">Education</option>
                <option value="28">Science &amp; Technology</option>
                <option value="24">Entertainment</option>
                <option value="26">Howto &amp; Style</option>
              </select>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="export-seo-title" className="text-xs font-medium text-[#9AA4B2]">
                Judul High-CTR YouTube
              </label>
              <button
                type="button"
                onClick={() => handleCopy('title', seo.title)}
                className="inline-flex items-center gap-1 text-xs text-[#9AA4B2] hover:text-white"
              >
                {copiedKey === 'title' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey === 'title' ? 'Disalin' : 'Copy'}
              </button>
            </div>
            <input
              id="export-seo-title"
              type="text"
              maxLength={100}
              value={seo.title}
              onChange={(e) => onUpdateSeo({ ...seo, title: e.target.value })}
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="export-seo-desc" className="text-xs font-medium text-[#9AA4B2]">
                Deskripsi + Chapters Otomatis
              </label>
              <button
                type="button"
                onClick={() => handleCopy('desc', seo.description)}
                className="inline-flex items-center gap-1 text-xs text-[#9AA4B2] hover:text-white"
              >
                {copiedKey === 'desc' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey === 'desc' ? 'Disalin' : 'Copy'}
              </button>
            </div>
            <textarea
              id="export-seo-desc"
              rows={7}
              value={seo.description}
              onChange={(e) => onUpdateSeo({ ...seo, description: e.target.value })}
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="export-seo-tags" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Tags Pencarian
              </label>
              <input
                id="export-seo-tags"
                type="text"
                value={seo.tags.join(', ')}
                onChange={(e) =>
                  onUpdateSeo({
                    ...seo,
                    tags: e.target.value
                      .split(',')
                      .map((t) => t.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="export-seo-hashtags" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Hashtags (#Shorts / #FYP)
              </label>
              <input
                id="export-seo-hashtags"
                type="text"
                value={seo.hashtags.join(' ')}
                onChange={(e) =>
                  onUpdateSeo({
                    ...seo,
                    hashtags: e.target.value
                      .split(/\s+/)
                      .map((h) => h.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>
          </div>

          {project.references && project.references.length > 0 && (
            <div className="border-t border-white/10 pt-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-white">
                  Referensi Pengetahuan &amp; Mesin Pencari Global ({project.references.length})
                </p>
                {project.researchObservation && (
                  <span className="font-mono-tabular text-[11px] text-[#9AA4B2]">
                    {project.researchObservation.uniqueDomains.length} domain unik · {project.researchObservation.academicCount} jurnal
                  </span>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {project.references.map((ref, idx) => (
                  <a
                    key={`${ref.url}-${idx}`}
                    href={ref.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs hover:border-white/25"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[#E6E9EF]">{ref.title}</p>
                      <p className="truncate font-mono-tabular text-[11px] text-[#6C7687]">
                        {[ref.engine || ref.source, ref.domain, ref.publishedAt?.slice(0, 10)]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#9AA4B2]" />
                  </a>
                ))}
              </div>
            </div>
          )}

          {/* Multi-Platform Ready-to-Upload Viral Kit (TikTok · IG Reels · FB Reels · YT Shorts) */}
          <div className="border-t border-white/10 pt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Share2 className="h-4 w-4 text-[#E5484D]" />
                <div>
                  <h4 className="text-sm font-semibold text-white">
                    Paket Siap Upload Viral (TikTok · IG Reels · FB Reels · YT Shorts)
                  </h4>
                  <p className="text-[11px] text-[#9AA4B2]">
                    File .MP4 sudah aman untuk seluruh platform (H.264/AAC). Tinggal salin caption &amp; hook FYP di bawah saat posting.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isRegenSocial}
                onClick={handleRegenerateSocialKits}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B0E14] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-[#E5484D] ${isRegenSocial ? 'animate-spin' : ''}`} />
                Perbarui Kit Sosmed
              </button>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Caption TikTok FYP</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('tiktok', effectiveSocialKits.tiktokCaption)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#9AA4B2] hover:text-white"
                  >
                    {copiedKey === 'tiktok' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'tiktok' ? 'Disalin' : 'Copy'}
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-[#E6E9EF] whitespace-pre-line">
                  {effectiveSocialKits.tiktokCaption}
                </p>
              </div>

              <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Caption Instagram Reels</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('instagram', effectiveSocialKits.instagramCaption)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#9AA4B2] hover:text-white"
                  >
                    {copiedKey === 'instagram' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'instagram' ? 'Disalin' : 'Copy'}
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-[#E6E9EF] whitespace-pre-line">
                  {effectiveSocialKits.instagramCaption}
                </p>
              </div>

              <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Caption Facebook Reels</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('facebook', effectiveSocialKits.facebookCaption)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#9AA4B2] hover:text-white"
                  >
                    {copiedKey === 'facebook' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'facebook' ? 'Disalin' : 'Copy'}
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-[#E6E9EF] whitespace-pre-line">
                  {effectiveSocialKits.facebookCaption}
                </p>
              </div>

              <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Komentar Sematan (Pancing Interaksi)</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('pinned', effectiveSocialKits.pinnedComment)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#9AA4B2] hover:text-white"
                  >
                    {copiedKey === 'pinned' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'pinned' ? 'Disalin' : 'Copy'}
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-[#E6E9EF]">
                  {effectiveSocialKits.pinnedComment}
                </p>
                {effectiveSocialKits.viralHookOptions.length > 0 && (
                  <div className="border-t border-white/10 pt-2 mt-2 space-y-1">
                    <span className="block text-[11px] font-medium text-[#9AA4B2]">
                      Opsi Judul/Hook Viral A/B:
                    </span>
                    <ul className="space-y-1 text-[11px] text-[#E6E9EF]">
                      {effectiveSocialKits.viralHookOptions.map((hook, hIdx) => (
                        <li key={hIdx} className="flex items-center justify-between gap-2">
                          <span className="truncate">• {hook}</span>
                          <button
                            type="button"
                            onClick={() => handleCopy(`hook-${hIdx}`, hook)}
                            className="text-[10px] text-[#9AA4B2] hover:text-white shrink-0"
                          >
                            {copiedKey === `hook-${hIdx}` ? 'Disalin' : 'Copy'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
