import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Upload,
  UploadCloud,
  Wand2,
  Youtube,
} from 'lucide-react';
import {
  buildAutoTimestamps,
  buildLocalSeoFallback,
} from '../services/geminiClient';
import {
  buildSocialKitsFallback,
  generateSeoAndSocialKitsWithBestAi,
} from '../services/multiAiClient';
import { uploadThumbnailToYouTube, uploadVideoToYouTube } from '../services/youtubeClient';
import {
  PrivacyStatus,
  RenderResult,
  ScriptProject,
  SeoPackage,
  StudioConfig,
  YouTubeChannel,
  YouTubeUploadResult,
} from '../types/studio';

interface Stage5YouTubeProps {
  project: ScriptProject;
  config: StudioConfig;
  renderResult: RenderResult | null;
  seo: SeoPackage;
  onUpdateSeo: (next: SeoPackage) => void;
  youtubeToken: string | null;
  youtubeChannel: YouTubeChannel | null;
  onConnectYouTube: () => Promise<void>;
  onOpenSettings: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

const YOUTUBE_CATEGORIES = [
  { id: '22', label: 'People & Blogs' },
  { id: '27', label: 'Education' },
  { id: '28', label: 'Science & Technology' },
  { id: '24', label: 'Entertainment' },
  { id: '1', label: 'Film & Animation' },
  { id: '26', label: 'Howto & Style' },
];

export const Stage5YouTube: React.FC<Stage5YouTubeProps> = ({
  project,
  config,
  renderResult,
  seo,
  onUpdateSeo,
  youtubeToken,
  youtubeChannel,
  onConnectYouTube,
  onOpenSettings,
  onNotify,
}) => {
  const [isGeneratingSeo, setIsGeneratingSeo] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyStatus>('private');
  const [categoryId, setCategoryId] = useState('22');
  const [manualVideoFile, setManualVideoFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadBytesText, setUploadBytesText] = useState('');
  const [uploadResult, setUploadResult] = useState<YouTubeUploadResult | null>(null);
  const lastAutoTimestampsRef = useRef<string>('');

  useEffect(() => {
    const autoTimestamps = buildAutoTimestamps(project.scenes);
    if (!autoTimestamps) return;

    const shouldAutoSync =
      !seo.timestampsText.trim() || seo.timestampsText === lastAutoTimestampsRef.current;

    if (shouldAutoSync && autoTimestamps !== seo.timestampsText) {
      const prevTs = lastAutoTimestampsRef.current;
      let nextDesc = seo.description;
      if (!nextDesc.trim()) {
        nextDesc = `${project.selectedTitle || project.topic}\n\nChapters:\n${autoTimestamps}`;
      } else if (prevTs && nextDesc.includes(prevTs)) {
        nextDesc = nextDesc.replace(prevTs, autoTimestamps);
      }

      lastAutoTimestampsRef.current = autoTimestamps;
      onUpdateSeo({
        ...seo,
        title: seo.title || project.selectedTitle || project.topic,
        timestampsText: autoTimestamps,
        description: nextDesc,
      });
    } else if (!lastAutoTimestampsRef.current) {
      lastAutoTimestampsRef.current = autoTimestamps;
    }
  }, [project.scenes, project.selectedTitle, project.topic]);

  const handleCopy = async (key: string, value: string) => {
    if (!value.trim()) return;
    await navigator.clipboard.writeText(value);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1600);
  };

  const handleApplyLocalSeo = () => {
    const localSeo = buildLocalSeoFallback({
      topic: project.topic || project.selectedTitle || 'Video Edukasi',
      selectedTitle: project.selectedTitle,
      aspectRatio: project.aspectRatio,
      language: project.language,
      scenes: project.scenes,
      references: project.references,
    });
    const socialKits = buildSocialKitsFallback({
      topic: project.topic || project.selectedTitle || 'Video Edukasi',
      title: localSeo.title,
      hookHeadline: project.hookHeadline,
      narrationSample: project.scenes[0]?.narration,
      hashtags: localSeo.hashtags,
      aspectRatio: project.aspectRatio,
      language: project.language,
    });
    lastAutoTimestampsRef.current = localSeo.timestampsText;
    onUpdateSeo({ ...localSeo, socialKits });
    onNotify('success', 'SEO Lokal (0 Kuota API) + Paket Sosmed & Chapters terbaru berhasil diterapkan.');
  };

  const handleRefreshChapters = () => {
    const autoTimestamps = buildAutoTimestamps(project.scenes);
    if (!autoTimestamps) {
      onNotify('warning', 'Belum ada adegan untuk dihitung durasinya.');
      return;
    }
    const prevTs = lastAutoTimestampsRef.current;
    let nextDesc = seo.description;
    if (prevTs && nextDesc.includes(prevTs)) {
      nextDesc = nextDesc.replace(prevTs, autoTimestamps);
    } else if (!nextDesc.trim()) {
      nextDesc = `${project.selectedTitle || project.topic}\n\nChapters:\n${autoTimestamps}`;
    }
    lastAutoTimestampsRef.current = autoTimestamps;
    onUpdateSeo({
      ...seo,
      timestampsText: autoTimestamps,
      description: nextDesc,
    });
    onNotify('info', 'Chapters / Timestamps diperbarui mengikuti durasi adegan terbaru.');
  };

  const handleGenerateSeo = async () => {
    setIsGeneratingSeo(true);
    try {
      const result = await generateSeoAndSocialKitsWithBestAi({
        config,
        topic: project.topic || project.selectedTitle || 'Video Edukasi',
        selectedTitle: project.selectedTitle,
        aspectRatio: project.aspectRatio,
        language: project.language,
        hookHeadline: project.hookHeadline,
        scenes: project.scenes,
        references: project.references,
      });
      lastAutoTimestampsRef.current = result.timestampsText;
      onUpdateSeo(result);
      onNotify('success', 'Metadata SEO YouTube, TikTok, IG & FB + Timestamps berhasil disusun Multi-AI.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat metadata SEO.');
    } finally {
      setIsGeneratingSeo(false);
    }
  };

  const activeBlob: Blob | null = manualVideoFile ?? renderResult?.blob ?? null;
  const activeMimeType = manualVideoFile?.type || renderResult?.mimeType || 'video/webm';
  const activeFileName = manualVideoFile
    ? manualVideoFile.name
    : renderResult
    ? 'Hasil Render Studio (Tahap 4)'
    : '';

  const handleUploadYouTube = async () => {
    if (!activeBlob) {
      onNotify(
        'warning',
        'Belum ada video untuk diunggah. Render video di Tahap 4 atau pilih file video manual dari perangkat.'
      );
      return;
    }
    if (!youtubeToken) {
      onNotify('warning', 'Hubungkan akun YouTube Anda terlebih dahulu.');
      return;
    }

    setIsUploading(true);
    setUploadPercent(0);
    setUploadBytesText('');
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

      const fullDescription = [
        seo.description.trim(),
        finalHashtags.length > 0 ? `\n\n${finalHashtags.join(' ')}` : '',
      ]
        .join('')
        .trim();

      const res = await uploadVideoToYouTube({
        accessToken: youtubeToken,
        file: activeBlob,
        mimeType: activeMimeType,
        title: seo.title || project.selectedTitle || 'Free AI Video Studio',
        description: fullDescription,
        tags: seo.tags,
        privacyStatus,
        categoryId,
        onProgress: (pct, loaded, total) => {
          setUploadPercent(pct);
          setUploadBytesText(
            `${(loaded / (1024 * 1024)).toFixed(2)} MB / ${(total / (1024 * 1024)).toFixed(2)} MB`
          );
        },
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
          ? `Video & Thumbnail berhasil diunggah ke YouTube (${res.privacyStatus})!`
          : `Video berhasil diunggah ke YouTube dengan status ${res.privacyStatus}!`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengunggah video ke YouTube.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">Tahap 05 · YouTube SEO & Direct Upload Manager</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Optimasi SEO & Unggah Langsung ke YouTube
          </h1>
        </div>
        <div className="flex items-center gap-3 text-xs text-[#9AA4B2] font-mono-tabular">
          <span>{youtubeChannel ? `Channel: ${youtubeChannel.title}` : 'Channel belum terhubung'}</span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left: SEO Metadata Generator */}
        <section className="lg:col-span-7 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">Kit SEO & Chapters YouTube</h2>
              <p className="text-xs text-[#9AA4B2]">
                Timestamps otomatis dihitung dari durasi aktual setiap segmen.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleApplyLocalSeo}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-[#E6E9EF] hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                SEO Lokal (0 Kuota)
              </button>
              <button
                type="button"
                onClick={handleRefreshChapters}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-[#E6E9EF] hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Perbarui Chapters
              </button>
              <button
                type="button"
                disabled={isGeneratingSeo}
                onClick={handleGenerateSeo}
                className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isGeneratingSeo ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Menyusun SEO...
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3.5 w-3.5" />
                    Generate SEO Multi-AI
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {/* Title */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="yt-title" className="text-xs font-medium text-[#9AA4B2]">
                  Judul Video YouTube
                </label>
                <button
                  type="button"
                  onClick={() => handleCopy('title', seo.title)}
                  className="inline-flex items-center gap-1 text-xs text-[#9AA4B2] hover:text-white"
                >
                  {copiedField === 'title' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedField === 'title' ? 'Disalin' : 'Copy'}
                </button>
              </div>
              <input
                id="yt-title"
                type="text"
                maxLength={100}
                value={seo.title}
                onChange={(e) => onUpdateSeo({ ...seo, title: e.target.value })}
                placeholder="Masukkan judul video YouTube..."
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>

            {/* Description */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="yt-desc" className="text-xs font-medium text-[#9AA4B2]">
                  Deskripsi & Timestamps Otomatis
                </label>
                <button
                  type="button"
                  onClick={() => handleCopy('desc', seo.description)}
                  className="inline-flex items-center gap-1 text-xs text-[#9AA4B2] hover:text-white"
                >
                  {copiedField === 'desc' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedField === 'desc' ? 'Disalin' : 'Copy'}
                </button>
              </div>
              <textarea
                id="yt-desc"
                rows={7}
                value={seo.description}
                onChange={(e) => onUpdateSeo({ ...seo, description: e.target.value })}
                placeholder="Deskripsi video beserta timestamps..."
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>

            {/* Timestamps preview */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="yt-timestamps" className="text-xs font-medium text-[#9AA4B2]">
                  Chapters / Timestamps Terhitung
                </label>
                <button
                  type="button"
                  onClick={() => handleCopy('timestamps', seo.timestampsText)}
                  className="inline-flex items-center gap-1 text-xs text-[#9AA4B2] hover:text-white"
                >
                  {copiedField === 'timestamps' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedField === 'timestamps' ? 'Disalin' : 'Copy'}
                </button>
              </div>
              <textarea
                id="yt-timestamps"
                rows={4}
                value={seo.timestampsText}
                onChange={(e) => onUpdateSeo({ ...seo, timestampsText: e.target.value })}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2 text-xs font-mono-tabular text-[#E6E9EF] focus:border-[#E5484D] focus:outline-none"
              />
            </div>

            {/* Tags & Hashtags */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="yt-tags" className="text-xs font-medium text-[#9AA4B2]">
                    Tags (pisahkan dengan koma)
                  </label>
                  <button
                    type="button"
                    onClick={() => handleCopy('tags', seo.tags.join(', '))}
                    className="inline-flex items-center gap-1 text-xs text-[#9AA4B2] hover:text-white"
                  >
                    {copiedField === 'tags' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedField === 'tags' ? 'Disalin' : 'Copy'}
                  </button>
                </div>
                <input
                  id="yt-tags"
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
                  placeholder="tutorial, produktivitas, tips"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="yt-hashtags" className="text-xs font-medium text-[#9AA4B2]">
                    Hashtags
                  </label>
                  <button
                    type="button"
                    onClick={() => handleCopy('hashtags', seo.hashtags.join(' '))}
                    className="inline-flex items-center gap-1 text-xs text-[#9AA4B2] hover:text-white"
                  >
                    {copiedField === 'hashtags' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedField === 'hashtags' ? 'Disalin' : 'Copy'}
                  </button>
                </div>
                <input
                  id="yt-hashtags"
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
                  placeholder="#produktivitas #edukasi"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                />
              </div>
            </div>

            {/* Thumbnail Prompt */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="yt-thumb-prompt" className="text-xs font-medium text-[#9AA4B2]">
                  Ide Prompt Thumbnail (English)
                </label>
                <button
                  type="button"
                  onClick={() => handleCopy('thumb', seo.thumbnailPrompt)}
                  className="inline-flex items-center gap-1 text-xs text-[#9AA4B2] hover:text-white"
                >
                  {copiedField === 'thumb' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedField === 'thumb' ? 'Disalin' : 'Copy'}
                </button>
              </div>
              <textarea
                id="yt-thumb-prompt"
                rows={2}
                value={seo.thumbnailPrompt}
                onChange={(e) => onUpdateSeo({ ...seo, thumbnailPrompt: e.target.value })}
                placeholder="Prompt ide thumbnail untuk generator gambar..."
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* Right: Direct YouTube Upload Manager */}
        <section className="lg:col-span-5 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <h2 className="text-base font-semibold text-white">Direct Upload Manager (YouTube Data API v3)</h2>

          {/* Account connection status */}
          <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-4">
            {youtubeChannel ? (
              <div className="flex items-center gap-3">
                {youtubeChannel.thumbnailUrl ? (
                  <img
                    src={youtubeChannel.thumbnailUrl}
                    alt={youtubeChannel.title}
                    referrerPolicy="no-referrer"
                    className="h-10 w-10 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#181E2C]">
                    <Youtube className="h-5 w-5 text-[#E5484D]" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-white">{youtubeChannel.title}</p>
                  <p className="truncate text-xs text-emerald-400">
                    Terhubung via Google Identity Services
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-[#9AA4B2]">
                  Belum ada akun YouTube yang terhubung. Pastikan Google Client ID sudah diisi pada Layanan &amp; Key.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={onConnectYouTube}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap shrink-0"
                  >
                    <Youtube className="h-4 w-4" />
                    Connect YouTube
                  </button>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-[#E6E9EF] hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    Buka Layanan &amp; Key
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Video File Selection */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#9AA4B2]">Sumber File Video</span>
            <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3.5 text-xs">
              {activeBlob ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-white">{activeFileName}</p>
                    <p className="mt-0.5 font-mono-tabular text-[#9AA4B2]">
                      {(activeBlob.size / (1024 * 1024)).toFixed(2)} MB · {activeMimeType}
                    </p>
                  </div>
                  {manualVideoFile && (
                    <button
                      type="button"
                      onClick={() => setManualVideoFile(null)}
                      className="text-xs text-[#9AA4B2] underline hover:text-white shrink-0"
                    >
                      Pakai Hasil Render
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-[#9AA4B2]">
                  Belum ada hasil render dari Tahap 4. Anda bisa render terlebih dahulu atau pilih file video dari perangkat di bawah.
                </p>
              )}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10">
              <Upload className="h-3.5 w-3.5" />
              Pilih File Video Manual (.mp4 / .webm / .mov)
              <input
                type="file"
                accept="video/*"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  setManualVideoFile(file);
                }}
                className="hidden"
              />
            </label>
          </div>

          {/* Privacy & Category */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="yt-privacy" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Status Privasi
              </label>
              <select
                id="yt-privacy"
                disabled={isUploading}
                value={privacyStatus}
                onChange={(e) => setPrivacyStatus(e.target.value as PrivacyStatus)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="private">Private (Default Aman)</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public</option>
              </select>
            </div>

            <div>
              <label htmlFor="yt-category" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Kategori YouTube
              </label>
              <select
                id="yt-category"
                disabled={isUploading}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              >
                {YOUTUBE_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Upload Progress */}
          {isUploading && (
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#0B0E14] p-4">
              <div className="flex items-center justify-between text-xs font-mono-tabular">
                <span className="text-white">Mengunggah ke YouTube...</span>
                <span className="text-[#9AA4B2]">{uploadPercent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-[#E5484D] transition-[width] duration-150"
                  style={{ width: `${uploadPercent}%` }}
                />
              </div>
              {uploadBytesText && (
                <p className="text-[11px] font-mono-tabular text-[#9AA4B2]">{uploadBytesText}</p>
              )}
            </div>
          )}

          {/* Upload Result */}
          {uploadResult && (
            <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs">
              <p className="font-semibold text-emerald-200">Upload Selesai ({uploadResult.privacyStatus})</p>
              <p className="text-emerald-100/90">Video ID: <span className="font-mono-tabular">{uploadResult.videoId}</span></p>
              <div className="flex flex-wrap gap-3 pt-1">
                <a
                  href={uploadResult.watchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-white underline"
                >
                  Buka Video <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <a
                  href={uploadResult.studioUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-emerald-200 underline"
                >
                  YouTube Studio <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={isUploading || !activeBlob}
            onClick={() => {
              if (!youtubeToken) {
                void onConnectYouTube();
                return;
              }
              void handleUploadYouTube();
            }}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50"
          >
            {isUploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Mengunggah ({uploadPercent}%)...
              </>
            ) : !youtubeToken ? (
              <>
                <Youtube className="h-4 w-4" />
                Hubungkan Akun &amp; Upload ke YouTube
              </>
            ) : (
              <>
                <UploadCloud className="h-4 w-4" />
                Upload Video ke YouTube
              </>
            )}
          </button>

          <p className="text-[11px] leading-relaxed text-[#9AA4B2]">
            Catatan Kuota Gratis: YouTube Data API v3 menyediakan 10.000 unit gratis/hari (~1.600 unit per 1x upload video). Jika aplikasi OAuth masih berstatus "Testing" di Google Cloud Console, video yang diunggah dalam mode Private/Unlisted dapat dikunci hingga akun Anda terdaftar sebagai Test User.
          </p>
        </section>
      </div>
    </div>
  );
};
