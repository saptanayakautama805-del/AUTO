import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  Flame,
  Loader2,
  Play,
  Scissors,
  Sparkles,
  Square,
  Upload,
  Youtube,
} from 'lucide-react';
import {
  analyzeUploadedVideoForViralClips,
  formatClipTime,
  MAX_BROWSER_NATIVE_VIDEO_GB,
  MAX_SERVER_TRANSCODE_MB,
  readVideoMetadata,
  renderSingleClipFromVideo,
  SourceVideoMetadata,
  transcodeVideoViaServerFallback,
  YOUTUBE_SHORTS_MAX_SEC,
} from '../services/videoClipper';
import {
  AspectRatio,
  RenderedClipResult,
  StudioConfig,
  ViralClipCandidate,
} from '../types/studio';

interface VideoClipperViewProps {
  config: StudioConfig;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  onSendClipToExport: (clip: RenderedClipResult) => void;
}

export const VideoClipperView: React.FC<VideoClipperViewProps> = ({
  config,
  onNotify,
  onSendClipToExport,
}) => {
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string>('');
  const [metadata, setMetadata] = useState<SourceVideoMetadata | null>(null);
  const [topicContext, setTopicContext] = useState('');
  const [outputRatio, setOutputRatio] = useState<AspectRatio>('9:16');
  const [outputResolution, setOutputResolution] = useState<'720p' | '1080p'>('720p');
  const [showHookBanner, setShowHookBanner] = useState(true);
  const [enableViralEffects, setEnableViralEffects] = useState(true);

  const [isDragging, setIsDragging] = useState(false);
  const [isTranscoding, setIsTranscoding] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeStatus, setAnalyzeStatus] = useState('');
  const [candidates, setCandidates] = useState<ViralClipCandidate[]>([]);

  const [isCutting, setIsCutting] = useState(false);
  const [cuttingIdx, setCuttingIdx] = useState(0);
  const [cuttingPct, setCuttingPct] = useState(0);
  const [renderedClips, setRenderedClips] = useState<RenderedClipResult[]>([]);

  const sourcePreviewRef = useRef<HTMLVideoElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      renderedClips.forEach((c) => URL.revokeObjectURL(c.render.url));
    };
  }, []);

  const processSelectedFile = async (file: File) => {
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    renderedClips.forEach((c) => URL.revokeObjectURL(c.render.url));
    setRenderedClips([]);
    setCandidates([]);
    setMetadata(null);

    let activeUrl = URL.createObjectURL(file);
    let activeFile: File = file;
    setSourceFile(file);
    setSourceUrl(activeUrl);

    try {
      const meta = await readVideoMetadata(activeUrl, file);
      setMetadata(meta);
      const gbNotice =
        file.size > MAX_BROWSER_NATIVE_VIDEO_GB * 1024 * 1024 * 1024
          ? ' File >2 GB terdeteksi: pemrosesan berjalan langsung dari disk browser.'
          : '';
      onNotify(
        'success',
        `Video "${file.name}" dimuat (${formatClipTime(meta.durationSec)} · ${meta.width}x${meta.height}).${gbNotice} Klik "Analisis & Deteksi 5 Momen Viral".`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'CODEC_UNSUPPORTED') {
        setIsTranscoding(true);
        onNotify(
          'info',
          `Format "${file.name}" sedang dikonversi otomatis ke MP4 agar bisa diputar & dipotong di browser...`
        );
        try {
          const mp4Blob = await transcodeVideoViaServerFallback(file);
          URL.revokeObjectURL(activeUrl);
          activeFile = new File([mp4Blob], `${file.name.replace(/\.[^.]+$/, '')}.mp4`, {
            type: 'video/mp4',
          });
          activeUrl = URL.createObjectURL(mp4Blob);
          setSourceFile(activeFile);
          setSourceUrl(activeUrl);

          const meta = await readVideoMetadata(activeUrl, activeFile);
          setMetadata({ ...meta, fileName: file.name, transcodedFromExotic: true });
          onNotify(
            'success',
            `Berhasil mengonversi "${file.name}" ke MP4 (${formatClipTime(meta.durationSec)} · ${meta.width}x${meta.height}). Siap dianalisis!`
          );
        } catch (convErr) {
          URL.revokeObjectURL(activeUrl);
          onNotify(
            'error',
            convErr instanceof Error ? convErr.message : 'Gagal mengonversi format video.'
          );
          setSourceFile(null);
          setSourceUrl('');
          setMetadata(null);
        } finally {
          setIsTranscoding(false);
        }
      } else {
        URL.revokeObjectURL(activeUrl);
        onNotify('error', msg || 'Gagal membaca file video.');
        setSourceFile(null);
        setSourceUrl('');
        setMetadata(null);
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processSelectedFile(file);
  };

  const handleDropFile = async (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (isAnalyzing || isCutting || isTranscoding) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processSelectedFile(file);
  };

  const handleAnalyzeViralMoments = async () => {
    if (!sourceFile || !sourceUrl || !metadata) {
      onNotify('warning', 'Unggah file video terlebih dahulu.');
      return;
    }

    setIsAnalyzing(true);
    setAnalyzeStatus('Memulai pemindaian audio & gerak visual...');
    try {
      const top5 = await analyzeUploadedVideoForViralClips({
        file: sourceFile,
        objectUrl: sourceUrl,
        metadata,
        targetRatio: outputRatio,
        topicContext,
        geminiApiKey: config.geminiApiKey,
        geminiModel: config.geminiModel,
        onProgress: (msg) => setAnalyzeStatus(msg),
      });
      setCandidates(top5);
      onNotify('success', 'Berhasil mendeteksi 5 potongan momen paling berpotensi viral / FYP!');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menganalisis video.');
    } finally {
      setIsAnalyzing(false);
      setAnalyzeStatus('');
    }
  };

  const handlePreviewSegment = (clip: ViralClipCandidate) => {
    const vid = sourcePreviewRef.current;
    if (!vid) return;
    vid.currentTime = clip.startSec;
    vid.muted = false;
    void vid.play().catch(() => undefined);
  };

  const updateCandidate = (id: string, patch: Partial<ViralClipCandidate>) => {
    setCandidates((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next = { ...c, ...patch };
        if (outputRatio === '9:16' && next.endSec - next.startSec > YOUTUBE_SHORTS_MAX_SEC) {
          next.endSec = Math.round((next.startSec + YOUTUBE_SHORTS_MAX_SEC) * 10) / 10;
        }
        return next;
      })
    );
  };

  const handleRatioChange = (ratio: AspectRatio) => {
    setOutputRatio(ratio);
    if (ratio === '9:16') {
      setCandidates((prev) =>
        prev.map((c) =>
          c.endSec - c.startSec > YOUTUBE_SHORTS_MAX_SEC
            ? { ...c, endSec: Math.round((c.startSec + YOUTUBE_SHORTS_MAX_SEC) * 10) / 10 }
            : c
        )
      );
    }
  };

  const handleCutAllFiveClips = async () => {
    if (!sourceUrl || candidates.length === 0) {
      onNotify('warning', 'Analisis momen viral terlebih dahulu.');
      return;
    }

    renderedClips.forEach((c) => URL.revokeObjectURL(c.render.url));
    setRenderedClips([]);

    const controller = new AbortController();
    abortRef.current = controller;
    setIsCutting(true);
    setCuttingIdx(0);
    setCuttingPct(0);

    const results: RenderedClipResult[] = [];
    try {
      for (let i = 0; i < candidates.length; i++) {
        if (controller.signal.aborted) break;
        const clip = candidates[i];
        setCuttingIdx(i);
        setCuttingPct(0);

        const rendered = await renderSingleClipFromVideo({
          objectUrl: sourceUrl,
          clip,
          aspectRatio: outputRatio,
          showHookBanner,
          enableViralEffects,
          resolution: outputResolution,
          signal: controller.signal,
          onProgress: (pct) => setCuttingPct(pct),
        });

        const item: RenderedClipResult = {
          clipId: clip.id,
          rank: clip.rank,
          title: clip.title,
          hookOverlay: clip.hookOverlay,
          viralScore: clip.viralScore,
          startSec: clip.startSec,
          endSec: clip.endSec,
          render: rendered,
        };
        results.push(item);
        setRenderedClips([...results]);
      }

      onNotify(
        'success',
        `Selesai! ${results.length} video klip viral berhasil dipotong dan siap diunduh atau langsung di-push ke YouTube.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Pemotongan klip terhenti.');
    } finally {
      setIsCutting(false);
      abortRef.current = null;
    }
  };

  const handleCancelCutting = () => {
    abortRef.current?.abort();
  };

  const downloadClip = (item: RenderedClipResult) => {
    const ext = item.render.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const slug = item.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 42);
    const a = document.createElement('a');
    a.href = item.render.url;
    a.download = `clip-${item.rank}-${slug || 'viral'}.${ext}`;
    a.click();
  };

  const downloadAllClips = () => {
    renderedClips.forEach((clip, idx) => {
      window.setTimeout(() => downloadClip(clip), idx * 350);
    });
    onNotify('info', `Mengunduh ${renderedClips.length} file video klip...`);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#9AA4B2]">
            AI Auto-Clipper · Deteksi Momen Viral &amp; Potong 5 Klip Otomatis
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Upload Video Panjang, Temukan 5 Potongan Paling Berpotensi Viral
          </h1>
          <p className="mt-1.5 text-sm text-[#9AA4B2]">
            AI memindai lonjakan energi suara, perubahan adegan visual, dan konteks topik untuk memotong 5 klip siap tayang Shorts/Reels secara otomatis.
          </p>
        </div>

        {metadata && (
          <div className="flex items-center gap-3 text-xs font-mono-tabular text-[#9AA4B2]">
            <span>Durasi {formatClipTime(metadata.durationSec)}</span>
            <span aria-hidden="true">·</span>
            <span>{metadata.width}x{metadata.height}</span>
            <span aria-hidden="true">·</span>
            <span>{(metadata.sizeBytes / (1024 * 1024)).toFixed(1)} MB</span>
          </div>
        )}
      </div>

      {/* Upload + Source Preview Split */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <section className="lg:col-span-5 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div>
            <span className="mb-2 block text-sm font-semibold text-white">
              1. Upload Semua Format Video
            </span>
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDropFile}
              className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center transition-colors ${
                isDragging
                  ? 'border-[#E5484D] bg-[#E5484D]/10'
                  : 'border-white/20 bg-[#0B0E14] hover:border-[#E5484D]/70'
              }`}
            >
              {isTranscoding ? (
                <Loader2 className="h-6 w-6 animate-spin text-[#E5484D]" />
              ) : (
                <Upload className="h-6 w-6 text-[#E5484D]" />
              )}
              <span className="text-sm font-medium text-white">
                {isTranscoding
                  ? 'Mengonversi format video ke MP4...'
                  : sourceFile
                  ? sourceFile.name
                  : 'Pilih atau tarik-jatuhkan video Anda ke sini'}
              </span>
              <span className="text-[11px] leading-relaxed text-[#9AA4B2]">
                Semua format didukung: MP4, WebM, MOV, MKV, AVI, FLV, WMV, 3GP, TS
              </span>
              <input
                type="file"
                accept="video/*,.mp4,.mkv,.mov,.webm,.avi,.m4v,.flv,.3gp,.ogv,.ts,.mts,.wmv"
                disabled={isTranscoding || isAnalyzing || isCutting}
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
            <div className="mt-2.5 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-[11px] leading-relaxed text-[#9AA4B2]">
              <strong className="text-white">Kapasitas Maksimal:</strong> hingga{' '}
              <span className="text-emerald-400 font-semibold">{MAX_BROWSER_NATIVE_VIDEO_GB} GB – 4 GB</span>{' '}
              untuk MP4/WebM/MOV (diproses langsung di browser) atau maks{' '}
              <span className="text-amber-400 font-semibold">{MAX_SERVER_TRANSCODE_MB} MB</span> untuk konversi otomatis MKV/AVI/FLV/WMV.
            </div>
          </div>

          <div>
            <label htmlFor="clipper-topic" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
              Konteks / Topik Video (Opsional, membantu AI menamai hook viral)
            </label>
            <input
              id="clipper-topic"
              type="text"
              value={topicContext}
              onChange={(e) => setTopicContext(e.target.value)}
              placeholder="Contoh: Podcast strategi bisnis digital 2026..."
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">Format Output 5 Klip</span>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-1">
                {(['9:16', '16:9'] as AspectRatio[]).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    disabled={isCutting}
                    onClick={() => handleRatioChange(ratio)}
                    className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      outputRatio === ratio
                        ? 'bg-[#181E2C] text-white border border-white/15'
                        : 'text-[#9AA4B2] hover:text-white'
                    }`}
                  >
                    {ratio === '9:16' ? '9:16 Shorts' : '16:9 Asli'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">Resolusi Ekspor</span>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-1">
                {(['720p', '1080p'] as const).map((resOpt) => (
                  <button
                    key={resOpt}
                    type="button"
                    disabled={isCutting}
                    onClick={() => setOutputResolution(resOpt)}
                    className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      outputResolution === resOpt
                        ? 'bg-[#181E2C] text-white border border-white/15'
                        : 'text-[#9AA4B2] hover:text-white'
                    }`}
                  >
                    {resOpt === '1080p' ? '1080p Full HD' : '720p Cepat'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2.5 text-xs text-[#E6E9EF]">
              <span>Teks Hook Layar</span>
              <input
                type="checkbox"
                checked={showHookBanner}
                disabled={isCutting}
                onChange={(e) => setShowHookBanner(e.target.checked)}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2.5 text-xs text-[#E6E9EF]">
              <span>Auto-Edit Efek Viral</span>
              <input
                type="checkbox"
                checked={enableViralEffects}
                disabled={isCutting}
                onChange={(e) => setEnableViralEffects(e.target.checked)}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>
          </div>

          {enableViralEffects && (
            <p className="text-[11px] leading-relaxed text-[#9AA4B2]">
              Otomatis menerapkan standar YouTube Shorts (<span className="text-white">≤ {YOUTUBE_SHORTS_MAX_SEC}s</span>), Zoom-Punch &amp; Ken Burns, Color Pop, Audio Booster, Equalizer Bar, Transisi Fade, dan Closing CTA.
            </p>
          )}

          <button
            type="button"
            disabled={!sourceFile || isTranscoding || isAnalyzing || isCutting}
            onClick={handleAnalyzeViralMoments}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#E5484D] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {analyzeStatus || 'Menganalisis Video...'}
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Analisis &amp; Deteksi 5 Momen Viral
              </>
            )}
          </button>
        </section>

        <section className="lg:col-span-7 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Pratinjau Video Sumber</h2>
            {metadata && (
              <span className="text-xs text-[#9AA4B2] truncate max-w-[260px]">{metadata.fileName}</span>
            )}
          </div>

          <div className="aspect-video w-full overflow-hidden rounded-lg border border-white/10 bg-black">
            {sourceUrl ? (
              <video
                ref={sourcePreviewRef}
                src={sourceUrl}
                controls
                playsInline
                className="h-full w-full object-contain"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                <Film className="h-10 w-10 text-[#6C7687]" />
                <p className="mt-2.5 text-sm font-medium text-white">Belum ada video diunggah</p>
                <p className="mt-1 text-xs text-[#9AA4B2]">
                  Unggah video panjang untuk memindai 5 momen terbaik yang paling layak FYP.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Top 5 Detected Viral Moments */}
      {candidates.length > 0 && (
        <section className="rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div>
              <h2 className="text-base font-semibold text-white">
                5 Potongan Momen Viral Terdeteksi
              </h2>
              <p className="text-xs text-[#9AA4B2]">
                Anda dapat melihat preview, menyesuaikan waktu mulai/selesai atau judul hook, lalu memotong ke-5 video sekaligus.
              </p>
            </div>

            {isCutting ? (
              <button
                type="button"
                onClick={handleCancelCutting}
                className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/15 px-4 py-2.5 text-xs font-semibold text-red-200 hover:bg-red-500/25 whitespace-nowrap shrink-0"
              >
                <Square className="h-3.5 w-3.5" />
                Hentikan Pemotongan
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCutAllFiveClips}
                className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] whitespace-nowrap shrink-0"
              >
                <Scissors className="h-4 w-4" />
                Potong &amp; Hasilkan 5 Video Klip
              </button>
            )}
          </div>

          {isCutting && (
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#0B0E14] p-4">
              <div className="flex items-center justify-between text-xs font-mono-tabular">
                <span className="inline-flex items-center gap-2 text-white">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                  Memotong Klip {cuttingIdx + 1} / {candidates.length}
                </span>
                <span className="text-[#9AA4B2]">{cuttingPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-[#E5484D] transition-all duration-150"
                  style={{ width: `${cuttingPct}%` }}
                />
              </div>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            {candidates.map((clip) => (
              <article
                key={clip.id}
                className="rounded-xl border border-white/10 bg-[#0B0E14] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-mono-tabular">
                    <span className="inline-flex items-center gap-1 font-semibold text-[#E5484D]">
                      <Flame className="h-3.5 w-3.5" />
                      Peringkat #{clip.rank}
                    </span>
                    <span className="text-[#6C7687]" aria-hidden="true">·</span>
                    <span className="text-emerald-400 font-semibold">
                      Skor Viral {clip.viralScore}/100
                    </span>
                    <span className="text-[#6C7687]" aria-hidden="true">·</span>
                    <span className="text-[#9AA4B2]">
                      {formatClipTime(clip.startSec)}–{formatClipTime(clip.endSec)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handlePreviewSegment(clip)}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#121722] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/10"
                  >
                    <Play className="h-3 w-3 text-[#E5484D]" />
                    Preview
                  </button>
                </div>

                <input
                  type="text"
                  value={clip.title}
                  disabled={isCutting}
                  onChange={(e) => updateCandidate(clip.id, { title: e.target.value })}
                  className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-1.5 text-sm font-medium text-white focus:border-[#E5484D] focus:outline-none"
                />

                <p className="text-xs leading-relaxed text-[#9AA4B2]">{clip.reason}</p>

                <div className="grid gap-2.5 sm:grid-cols-3 pt-1">
                  <div>
                    <label className="mb-1 block text-[11px] text-[#9AA4B2]">Mulai (detik)</label>
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, (metadata?.durationSec || 60) - 1)}
                      step={0.5}
                      disabled={isCutting}
                      value={clip.startSec}
                      onChange={(e) =>
                        updateCandidate(clip.id, {
                          startSec: Math.max(0, Math.min(clip.endSec - 1, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#121722] px-2.5 py-1.5 text-xs font-mono-tabular text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[#9AA4B2]">Selesai (detik)</label>
                    <input
                      type="number"
                      min={clip.startSec + 1}
                      max={metadata?.durationSec || 600}
                      step={0.5}
                      disabled={isCutting}
                      value={clip.endSec}
                      onChange={(e) =>
                        updateCandidate(clip.id, {
                          endSec: Math.min(
                            metadata?.durationSec || 600,
                            Math.max(clip.startSec + 1.5, Number(e.target.value) || clip.startSec + 5)
                          ),
                        })
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#121722] px-2.5 py-1.5 text-xs font-mono-tabular text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[#9AA4B2]">Teks Hook Layar</label>
                    <input
                      type="text"
                      disabled={isCutting}
                      value={clip.hookOverlay}
                      onChange={(e) => updateCandidate(clip.id, { hookOverlay: e.target.value })}
                      className="w-full rounded-lg border border-white/10 bg-[#121722] px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Rendered 5 Clips Output */}
      {renderedClips.length > 0 && (
        <section className="rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              <div>
                <h2 className="text-base font-semibold text-white">
                  {renderedClips.length} Video Klip Siap Tayang ({outputRatio})
                </h2>
                <p className="text-xs text-[#9AA4B2]">
                  Audio asli tetap tersimpan di setiap klip. Unduh satu per satu, unduh semua, atau langsung push ke YouTube.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={downloadAllClips}
              className="inline-flex items-center gap-2 rounded-lg bg-[#181E2C] border border-white/15 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10 whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4 text-[#E5484D]" />
              Download Semua ({renderedClips.length} Klip)
            </button>
          </div>

          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {renderedClips.map((item) => (
              <article
                key={item.clipId}
                className="rounded-xl border border-white/10 bg-[#0B0E14] p-4 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between text-xs font-mono-tabular">
                  <span className="font-semibold text-white">Klip #{item.rank}</span>
                  <span className="text-emerald-400">Skor {item.viralScore}/100</span>
                </div>

                <div
                  className={`overflow-hidden rounded-lg border border-white/10 bg-black ${
                    outputRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16] max-h-[340px] mx-auto w-full'
                  }`}
                >
                  <video
                    src={item.render.url}
                    controls
                    playsInline
                    className="h-full w-full object-contain"
                  />
                </div>

                <p className="text-xs font-medium text-white line-clamp-2">{item.title}</p>
                <p className="font-mono-tabular text-[11px] text-[#9AA4B2]">
                  {formatClipTime(item.startSec)}–{formatClipTime(item.endSec)} ·{' '}
                  {Math.round(item.render.durationSec)}s ·{' '}
                  {(item.render.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                </p>

                <div className="mt-auto flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => downloadClip(item)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Unduh
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendClipToExport(item)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E5484D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap"
                  >
                    <Youtube className="h-3.5 w-3.5" />
                    Push YouTube
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
