import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  BarChart3,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Film,
  Flame,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Scissors,
  Square,
  Upload,
  Youtube,
} from 'lucide-react';
import { SafeZoneGuide, SafeZoneToggleButton } from './SafeZoneOverlay';
import { convertVideoBlobToMp4Best } from '../services/browserFfmpeg';
import { downloadAllClipsZipBundle, downloadClipZipBundle } from '../services/zipExporter';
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
  ClipperCaptionStyle,
  ClipperDurationPreset,
  ClipperFramingMode,
  RenderedClipResult,
  StudioConfig,
  TargetPlatform,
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
  const [clipCount, setClipCount] = useState<number>(5);
  const [durationPreset, setDurationPreset] = useState<ClipperDurationPreset>('auto');
  const [framingMode, setFramingMode] = useState<ClipperFramingMode>('auto-track');
  const [captionStyle, setCaptionStyle] = useState<ClipperCaptionStyle>('hormozi');
  const [captionPosition, setCaptionPosition] = useState<'bottom' | 'center'>('bottom');
  const [outputResolution, setOutputResolution] = useState<'720p' | '1080p'>('720p');
  const [showHookBanner, setShowHookBanner] = useState(true);
  const [enableViralEffects, setEnableViralEffects] = useState(true);

  const [isDragging, setIsDragging] = useState(false);
  const [isTranscoding, setIsTranscoding] = useState(false);
  const [transcodeProgress, setTranscodeProgress] = useState(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeStatus, setAnalyzeStatus] = useState('');
  const [candidates, setCandidates] = useState<ViralClipCandidate[]>([]);

  const [isCutting, setIsCutting] = useState(false);
  const [cuttingClipId, setCuttingClipId] = useState<string | null>(null);
  const [cuttingIdx, setCuttingIdx] = useState(0);
  const [cuttingTotal, setCuttingTotal] = useState(0);
  const [cuttingPct, setCuttingPct] = useState(0);
  const [renderedClips, setRenderedClips] = useState<RenderedClipResult[]>([]);
  const [convertingClipId, setConvertingClipId] = useState<string | null>(null);
  const [mp4ClipPct, setMp4ClipPct] = useState(0);
  const [isZippingAll, setIsZippingAll] = useState(false);
  const [zippingClipId, setZippingClipId] = useState<string | null>(null);
  const [listeningClipId, setListeningClipId] = useState<string | null>(null);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [safeZonePlatform, setSafeZonePlatform] = useState<TargetPlatform>('tiktok');

  const sourcePreviewRef = useRef<HTMLVideoElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sourceUrlRef = useRef<string>('');
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    sourceUrlRef.current = sourceUrl;
  }, [sourceUrl]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore
      }
      if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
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
        `Video "${file.name}" dimuat (${formatClipTime(meta.durationSec)} · ${meta.width}x${meta.height}).${gbNotice} Klik "Analisis & Deteksi Momen Viral".`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'CODEC_UNSUPPORTED') {
        setIsTranscoding(true);
        setTranscodeProgress(0);
        onNotify(
          'info',
          `Format "${file.name}" sedang dikonversi otomatis ke MP4 agar bisa diputar & dipotong di browser...`
        );
        try {
          const mp4Blob = await transcodeVideoViaServerFallback(file, (pct) =>
            setTranscodeProgress(pct)
          );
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
    setAnalyzeStatus('Memulai pemindaian audio, jeda kalimat & fokus subjek...');
    try {
      const detected = await analyzeUploadedVideoForViralClips({
        file: sourceFile,
        objectUrl: sourceUrl,
        metadata,
        targetRatio: outputRatio,
        clipCount,
        durationPreset,
        framingMode,
        topicContext,
        geminiApiKey: config.geminiApiKey,
        geminiModel: config.geminiModel,
        onProgress: (msg) => setAnalyzeStatus(msg),
      });
      setCandidates(detected);
      const hasTranscript = detected.some((c) => Boolean(c.transcript?.trim()));
      onNotify(
        'success',
        `Berhasil menemukan ${detected.length} momen viral!${
          hasTranscript
            ? ' Transkrip kata-per-kata otomatis terisi dari audio video.'
            : ' Anda dapat mengisi/edit transkrip di tiap klip untuk subtitle Hormozi.'
        }`
      );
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

  const stopLiveTranscript = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    recognitionRef.current = null;
    setListeningClipId(null);
    const vid = sourcePreviewRef.current;
    if (vid && !vid.paused) vid.pause();
  };

  const handleToggleLiveTranscript = (clip: ViralClipCandidate) => {
    if (listeningClipId === clip.id) {
      stopLiveTranscript();
      return;
    }

    interface BrowserSpeechRecEvent {
      resultIndex: number;
      results: ArrayLike<{
        isFinal: boolean;
        0: { transcript: string };
      }>;
    }
    interface BrowserSpeechRec {
      lang: string;
      continuous: boolean;
      interimResults: boolean;
      onresult: ((ev: BrowserSpeechRecEvent) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRec;
      webkitSpeechRecognition?: new () => BrowserSpeechRec;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      onNotify(
        'warning',
        'Browser ini belum mendukung SpeechRecognition live. Anda tetap bisa isi transkrip manual atau aktifkan Gemini API Key di Layanan & Key.'
      );
      return;
    }

    stopLiveTranscript();
    const rec = new SpeechRec();
    rec.lang = 'id-ID';
    rec.continuous = true;
    rec.interimResults = false;

    const vid = sourcePreviewRef.current;
    if (vid) {
      vid.currentTime = clip.startSec;
      vid.muted = false;
      void vid.play().catch(() => undefined);
    }

    const checkInterval = window.setInterval(() => {
      if (vid && vid.currentTime >= clip.endSec) {
        window.clearInterval(checkInterval);
        try {
          rec.stop();
        } catch {
          // Ignore
        }
      }
    }, 300);

    rec.onresult = (ev) => {
      let chunk = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) {
          chunk += ` ${ev.results[i][0].transcript}`;
        }
      }
      const cleanChunk = chunk.trim();
      if (cleanChunk) {
        setCandidates((prev) =>
          prev.map((c) =>
            c.id === clip.id
              ? {
                  ...c,
                  transcript: c.transcript ? `${c.transcript} ${cleanChunk}` : cleanChunk,
                }
              : c
          )
        );
      }
    };

    rec.onerror = () => {
      window.clearInterval(checkInterval);
      setListeningClipId(null);
      recognitionRef.current = null;
    };

    rec.onend = () => {
      window.clearInterval(checkInterval);
      setListeningClipId(null);
      recognitionRef.current = null;
      if (vid && !vid.paused) vid.pause();
    };

    recognitionRef.current = rec;
    setListeningClipId(clip.id);
    try {
      rec.start();
      onNotify(
        'info',
        `Mendengarkan audio segmen #${clip.rank} (${formatClipTime(clip.startSec)}–${formatClipTime(clip.endSec)})...`
      );
    } catch {
      window.clearInterval(checkInterval);
      setListeningClipId(null);
    }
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
      if (durationPreset === 'long') setDurationPreset('medium');
      setCandidates((prev) =>
        prev.map((c) =>
          c.endSec - c.startSec > YOUTUBE_SHORTS_MAX_SEC
            ? { ...c, endSec: Math.round((c.startSec + YOUTUBE_SHORTS_MAX_SEC) * 10) / 10 }
            : c
        )
      );
    }
  };

  const handleCutClips = async (targetList: ViralClipCandidate[]) => {
    if (!sourceUrl || targetList.length === 0) {
      onNotify('warning', 'Analisis momen viral terlebih dahulu.');
      return;
    }

    const isBatchAll = targetList.length > 1;
    if (isBatchAll) {
      renderedClips.forEach((c) => URL.revokeObjectURL(c.render.url));
      setRenderedClips([]);
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsCutting(true);
    setCuttingTotal(targetList.length);
    setCuttingIdx(0);
    setCuttingPct(0);

    try {
      let currentResults: RenderedClipResult[] = isBatchAll ? [] : [...renderedClips];
      for (let i = 0; i < targetList.length; i++) {
        if (controller.signal.aborted) break;
        const clip = targetList[i];
        setCuttingClipId(clip.id);
        setCuttingIdx(i);
        setCuttingPct(0);

        const rendered = await renderSingleClipFromVideo({
          sourceFile,
          objectUrl: sourceUrl,
          clip,
          aspectRatio: outputRatio,
          showHookBanner,
          enableViralEffects,
          framingMode: clip.framingMode || framingMode,
          captionStyle,
          captionPosition,
          resolution: outputResolution,
          signal: controller.signal,
          onProgress: (pct) => setCuttingPct(pct),
        });

        let finalRendered = rendered;
        if (!rendered.mimeType.includes('mp4')) {
          try {
            const mp4Blob = await convertVideoBlobToMp4Best(rendered.blob);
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
            // Keep WebM if transcode unavailable
          }
        }

        const item: RenderedClipResult = {
          clipId: clip.id,
          rank: clip.rank,
          title: clip.title,
          hookOverlay: clip.hookOverlay,
          transcript: clip.transcript,
          hashtags: clip.hashtags,
          viralScore: clip.viralScore,
          startSec: clip.startSec,
          endSec: clip.endSec,
          render: finalRendered,
        };

        currentResults = [...currentResults.filter((x) => x.clipId !== clip.id), item].sort(
          (a, b) => a.rank - b.rank
        );
        setRenderedClips(currentResults);
      }

      onNotify(
        'success',
        `Selesai! ${targetList.length} video klip viral siap FYP dengan suara asli & subtitle menyatu.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Pemotongan klip terhenti.');
    } finally {
      setIsCutting(false);
      setCuttingClipId(null);
      abortRef.current = null;
    }
  };

  const handleCancelCutting = () => {
    abortRef.current?.abort();
  };

  const triggerClipDownload = (item: RenderedClipResult) => {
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

  const downloadClip = async (item: RenderedClipResult) => {
    if (item.render.mimeType.includes('mp4')) {
      triggerClipDownload(item);
      return;
    }
    setConvertingClipId(item.clipId);
    setMp4ClipPct(0);
    try {
      const mp4Blob = await convertVideoBlobToMp4Best(item.render.blob, (pct) => setMp4ClipPct(pct));
      const nextUrl = URL.createObjectURL(mp4Blob);
      const oldUrl = item.render.url;
      const upgraded: RenderedClipResult = {
        ...item,
        render: {
          ...item.render,
          blob: mp4Blob,
          url: nextUrl,
          mimeType: 'video/mp4',
          sizeBytes: mp4Blob.size,
        },
      };
      setRenderedClips((prev) => prev.map((c) => (c.clipId === item.clipId ? upgraded : c)));
      URL.revokeObjectURL(oldUrl);
      triggerClipDownload(upgraded);
    } catch {
      triggerClipDownload(item);
    } finally {
      setConvertingClipId(null);
      setMp4ClipPct(0);
    }
  };

  const downloadAllClips = () => {
    renderedClips.forEach((clip, idx) => {
      window.setTimeout(() => void downloadClip(clip), idx * 350);
    });
    onNotify('info', `Mengunduh ${renderedClips.length} file video klip...`);
  };

  const handleDownloadClipZip = async (item: RenderedClipResult) => {
    setZippingClipId(item.clipId);
    try {
      const zipName = await downloadClipZipBundle(item);
      onNotify('success', `Paket klip "${zipName}" (video + .srt + metadata) diunduh.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat paket .ZIP klip.');
    } finally {
      setZippingClipId(null);
    }
  };

  const handleDownloadAllClipsZip = async () => {
    if (renderedClips.length === 0) return;
    setIsZippingAll(true);
    try {
      const zipName = await downloadAllClipsZipBundle(renderedClips);
      onNotify(
        'success',
        `Paket lengkap "${zipName}" (${renderedClips.length} klip + subtitle .srt + ringkasan viral) diunduh.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat paket batch .ZIP.');
    } finally {
      setIsZippingAll(false);
    }
  };

  const handleConvertClipToMp4 = async (item: RenderedClipResult) => {
    if (item.render.mimeType.includes('mp4')) return;
    setConvertingClipId(item.clipId);
    setMp4ClipPct(0);
    onNotify('info', `Mengonversi Klip #${item.rank} ke MP4 terpadu...`);
    try {
      const mp4Blob = await convertVideoBlobToMp4Best(item.render.blob, (pct) =>
        setMp4ClipPct(pct)
      );
      const nextUrl = URL.createObjectURL(mp4Blob);
      const oldUrl = item.render.url;
      setRenderedClips((prev) =>
        prev.map((c) =>
          c.clipId === item.clipId
            ? {
                ...c,
                render: {
                  ...c.render,
                  blob: mp4Blob,
                  url: nextUrl,
                  mimeType: 'video/mp4',
                  sizeBytes: mp4Blob.size,
                },
              }
            : c
        )
      );
      URL.revokeObjectURL(oldUrl);
      onNotify(
        'success',
        `Klip #${item.rank} berhasil dikonversi ke MP4 (${(mp4Blob.size / (1024 * 1024)).toFixed(2)} MB).`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal konversi klip ke MP4.');
    } finally {
      setConvertingClipId(null);
      setMp4ClipPct(0);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#9AA4B2]">
            AI Auto-Clipper Studio · Auto-Reframe Wajah, Transkrip &amp; Skor Virality 4-Dimensi
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Ubah Video Panjang Menjadi Klip Viral Siap FYP Secara Otomatis
          </h1>
          <p className="mt-1.5 text-sm text-[#9AA4B2]">
            Deteksi puncak hook &amp; jeda kalimat (VAD), transkrip suara otomatis via Gemini, pelacakan subjek 9:16 mulus, dan subtitle kata-per-kata ala Hormozi dalam satu alur.
          </p>
        </div>

        {metadata && (
          <div className="flex items-center gap-3 text-xs font-mono-tabular text-[#9AA4B2]">
            <span>Durasi {formatClipTime(metadata.durationSec)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {metadata.width}x{metadata.height}
            </span>
            <span aria-hidden="true">·</span>
            <span>{(metadata.sizeBytes / (1024 * 1024)).toFixed(1)} MB</span>
          </div>
        )}
      </div>

      {/* Upload + Configuration + Source Preview Split */}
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
              className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-5 text-center transition-colors ${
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
              <span className="text-sm font-medium text-white truncate max-w-full">
                {isTranscoding
                  ? transcodeProgress > 0
                    ? `Mengonversi format video ke MP4 (${transcodeProgress}%)...`
                    : 'Mengonversi format video ke MP4 (FFmpeg)...'
                  : sourceFile
                  ? sourceFile.name
                  : 'Pilih atau tarik-jatuhkan video Anda ke sini'}
              </span>
              <span className="text-[11px] leading-relaxed text-[#9AA4B2]">
                MP4, WebM, MOV (hingga {MAX_BROWSER_NATIVE_VIDEO_GB}–4 GB lokal) · MKV, AVI, FLV, WMV (server maks {MAX_SERVER_TRANSCODE_MB} MB / FFmpeg.wasm browser)
              </span>
              <input
                type="file"
                accept="video/*,.mp4,.mkv,.mov,.webm,.avi,.m4v,.flv,.3gp,.ogv,.ts,.mts,.wmv"
                disabled={isTranscoding || isAnalyzing || isCutting}
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>

          <div>
            <label htmlFor="clipper-topic" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
              Konteks / Niche Video (Opsional)
            </label>
            <input
              id="clipper-topic"
              type="text"
              value={topicContext}
              onChange={(e) => setTopicContext(e.target.value)}
              placeholder="Contoh: Podcast strategi bisnis digital 2026..."
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
            />
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">Rasio Output</span>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-1">
                {(['9:16', '16:9'] as AspectRatio[]).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    disabled={isCutting}
                    onClick={() => handleRatioChange(ratio)}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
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
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      outputResolution === resOpt
                        ? 'bg-[#181E2C] text-white border border-white/15'
                        : 'text-[#9AA4B2] hover:text-white'
                    }`}
                  >
                    {resOpt === '1080p' ? '1080p HD' : '720p Cepat'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="clipper-count" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Jumlah Klip AI
              </label>
              <select
                id="clipper-count"
                disabled={isAnalyzing || isCutting}
                value={clipCount}
                onChange={(e) => setClipCount(Number(e.target.value))}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value={3}>3 Klip Teratas</option>
                <option value={5}>5 Klip Rekomendasi</option>
                <option value={8}>8 Klip Batch</option>
                <option value={10}>10 Klip Maksimal</option>
              </select>
            </div>

            <div>
              <label htmlFor="clipper-duration" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Target Durasi Klip
              </label>
              <select
                id="clipper-duration"
                disabled={isAnalyzing || isCutting}
                value={durationPreset}
                onChange={(e) => setDurationPreset(e.target.value as ClipperDurationPreset)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="auto">Otomatis (Sesuai Durasi)</option>
                <option value="short">Cepat (15–30 detik)</option>
                <option value="medium">Sweet Spot (30–58 detik)</option>
                {outputRatio === '16:9' && <option value="long">Panjang (60–90 detik)</option>}
              </select>
            </div>

            <div>
              <label htmlFor="clipper-framing" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Auto-Reframe (9:16)
              </label>
              <select
                id="clipper-framing"
                disabled={isCutting}
                value={framingMode}
                onChange={(e) => setFramingMode(e.target.value as ClipperFramingMode)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="auto-track">Auto-Track Subjek (Full Vertikal)</option>
                <option value="fit-blur">Cinema Fit + Ambient Blur</option>
                <option value="split-screen">Split Screen (Atas Dekat / Bawah Luas)</option>
              </select>
            </div>

            <div>
              <label htmlFor="clipper-caption-style" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Gaya Subtitle Dinamis
              </label>
              <select
                id="clipper-caption-style"
                disabled={isCutting}
                value={captionStyle}
                onChange={(e) => setCaptionStyle(e.target.value as ClipperCaptionStyle)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="hormozi">Hormozi Bold (Pop Kata-per-Kata)</option>
                <option value="karaoke-pill">Karaoke Pill Progresif</option>
                <option value="minimal">Minimal Clean</option>
                <option value="off">Tanpa Subtitle</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-[#E6E9EF]">
              <span>Hook Layar</span>
              <input
                type="checkbox"
                checked={showHookBanner}
                disabled={isCutting}
                onChange={(e) => setShowHookBanner(e.target.checked)}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-[#E6E9EF]">
              <span>Efek Viral</span>
              <input
                type="checkbox"
                checked={enableViralEffects}
                disabled={isCutting}
                onChange={(e) => setEnableViralEffects(e.target.checked)}
                className="h-4 w-4 accent-[#E5484D]"
              />
            </label>

            <select
              aria-label="Posisi Subtitle"
              disabled={isCutting || captionStyle === 'off'}
              value={captionPosition}
              onChange={(e) => setCaptionPosition(e.target.value as 'bottom' | 'center')}
              className="rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-2 text-xs text-white disabled:opacity-50"
            >
              <option value="bottom">Teks Bawah</option>
              <option value="center">Teks Tengah</option>
            </select>
          </div>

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
                <Scissors className="h-4 w-4" />
                Analisis &amp; Deteksi {clipCount} Momen Viral
              </>
            )}
          </button>
        </section>

        <section className="lg:col-span-7 rounded-xl border border-white/10 bg-[#121722] p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-white">Pratinjau Video Sumber</h2>
            {metadata && (
              <span className="text-xs text-[#9AA4B2] truncate max-w-[280px]">{metadata.fileName}</span>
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
                <p className="mt-1 text-xs text-[#9AA4B2] max-w-md">
                  Unggah video panjang (podcast, seminar, review, atau gameplay). AI akan menyelaraskan batas awal/akhir ucapan, mentranskrip audio jika Gemini API aktif, serta melacak subjek untuk 9:16 Auto-Reframe.
                </p>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-3 text-xs text-[#9AA4B2] border-t border-white/10 pt-3">
            <div>
              <p className="font-semibold text-white">Auto-Reframe Wajah</p>
              <p className="mt-0.5 leading-relaxed">
                Pelacakan gerak &amp; wajah pembicara menggeser framing 9:16 secara halus tanpa terpotong.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white">Subtitle Hormozi Audio-Sync</p>
              <p className="mt-0.5 leading-relaxed">
                Kata per kata menyala mengikuti energi vokal asli video dengan efek pop dinamis.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white">Skor Virality 4-Sumbu</p>
              <p className="mt-0.5 leading-relaxed">
                Penilaian Hook 3s, Flow cerita, Engagement, &amp; Trend untuk memilih klip paling siap FYP.
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* Top Detected Viral Moments */}
      {candidates.length > 0 && (
        <section className="rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div>
              <h2 className="text-base font-semibold text-white">
                {candidates.length} Potongan Momen Viral Terdeteksi
              </h2>
              <p className="text-xs text-[#9AA4B2]">
                Tinjau skor virality, ubah batas detik/judul/framing, atau sunting teks transkrip sebelum memotong menjadi video siap upload.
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
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const highScoreClips = candidates.filter((c) => c.viralScore >= 85);
                  const bestSubset = highScoreClips.length > 0 ? highScoreClips : candidates.slice(0, Math.min(3, candidates.length));
                  return (
                    <button
                      type="button"
                      onClick={() => handleCutClips(bestSubset)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/35 bg-sky-500/10 px-4 py-2.5 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/20 whitespace-nowrap shrink-0"
                    >
                      <BarChart3 className="h-3.5 w-3.5 text-sky-300" />
                      {highScoreClips.length > 0
                        ? `Potong Top Skor >=85 (${highScoreClips.length})`
                        : `Potong Top ${bestSubset.length} Otomatis`}
                    </button>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => handleCutClips(candidates)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] whitespace-nowrap shrink-0"
                >
                  <Scissors className="h-4 w-4" />
                  Potong Semua ({candidates.length} Klip)
                </button>
              </div>
            )}
          </div>

          {isCutting && (
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#0B0E14] p-4">
              <div className="flex items-center justify-between text-xs font-mono-tabular">
                <span className="inline-flex items-center gap-2 text-white">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                  Memotong &amp; Merender Klip {cuttingIdx + 1} / {cuttingTotal}
                </span>
                <span className="text-[#9AA4B2]">{cuttingPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-[#E5484D] transition-[width] duration-150"
                  style={{ width: `${cuttingPct}%` }}
                />
              </div>
            </div>
          )}

          <div className="grid gap-5 lg:grid-cols-2">
            {candidates.map((clip) => {
              const clipDuration = Math.max(0, clip.endSec - clip.startSec);
              const isCuttingThis = isCutting && cuttingClipId === clip.id;

              return (
                <article
                  key={clip.id}
                  className="rounded-xl border border-white/10 bg-[#0B0E14] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#E5484D]">
                        <Flame className="h-3.5 w-3.5" />
                        Peringkat #{clip.rank}
                      </span>
                      <span className="text-[#6C7687]" aria-hidden="true">·</span>
                      <span className="text-emerald-400 font-semibold">
                        Skor {clip.viralScore}/100
                      </span>
                      <span className="text-[#6C7687]" aria-hidden="true">·</span>
                      <span className="text-[#9AA4B2]">
                        {formatClipTime(clip.startSec)}–{formatClipTime(clip.endSec)} ({clipDuration.toFixed(0)}s)
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handlePreviewSegment(clip)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#121722] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/10"
                      >
                        <Play className="h-3 w-3 text-[#E5484D]" />
                        Preview
                      </button>
                      <button
                        type="button"
                        disabled={isCutting}
                        onClick={() => handleCutClips([clip])}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E5484D]/40 bg-[#E5484D]/15 px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#E5484D]/30 disabled:opacity-50"
                      >
                        {isCuttingThis ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Scissors className="h-3 w-3" />
                        )}
                        Potong Klip
                      </button>
                    </div>
                  </div>

                  {/* Opus 4-Dimension Virality Breakdown */}
                  <div className="grid grid-cols-4 gap-2 border-y border-white/10 py-2.5 text-[11px] font-mono-tabular">
                    <div>
                      <div className="flex justify-between text-[#9AA4B2]">
                        <span>Hook</span>
                        <span className="text-white font-semibold">{clip.viralityBreakdown.hook}</span>
                      </div>
                      <div className="mt-1 h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-[#E5484D]"
                          style={{ width: `${clip.viralityBreakdown.hook}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-[#9AA4B2]">
                        <span>Flow</span>
                        <span className="text-white font-semibold">{clip.viralityBreakdown.flow}</span>
                      </div>
                      <div className="mt-1 h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-amber-400"
                          style={{ width: `${clip.viralityBreakdown.flow}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-[#9AA4B2]">
                        <span>Engage</span>
                        <span className="text-white font-semibold">{clip.viralityBreakdown.engagement}</span>
                      </div>
                      <div className="mt-1 h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-emerald-400"
                          style={{ width: `${clip.viralityBreakdown.engagement}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-[#9AA4B2]">
                        <span>Trend</span>
                        <span className="text-white font-semibold">{clip.viralityBreakdown.trend}</span>
                      </div>
                      <div className="mt-1 h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-sky-400"
                          style={{ width: `${clip.viralityBreakdown.trend}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={clip.title}
                    disabled={isCutting}
                    onChange={(e) => updateCandidate(clip.id, { title: e.target.value })}
                    className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-1.5 text-sm font-medium text-white focus:border-[#E5484D] focus:outline-none"
                  />

                  <p className="text-xs leading-relaxed text-[#9AA4B2]">
                    {clip.reason}
                    {clip.hashtags.length > 0 && (
                      <span className="ml-2 text-[#E6E9EF] font-mono-tabular">
                        {clip.hashtags.join(' ')}
                      </span>
                    )}
                  </p>

                  {clip.observationData && (
                    <div className="rounded-lg border border-white/10 bg-[#121722] p-3 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-[#9AA4B2]">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#E6E9EF]">
                          <BarChart3 className="h-3.5 w-3.5 text-sky-400" />
                          Data Observasi Sinyal &amp; Tren
                        </span>
                        <span>
                          Vokal {clip.observationData.voicedRatioPct}% · Crest {clip.observationData.crestFactorDb} dB · Gerak {clip.observationData.motionVarianceScore}/100
                        </span>
                      </div>
                      <p className="text-[11px] text-[#9AA4B2] leading-relaxed">
                        {clip.observationData.selectionBasis}
                      </p>
                      {clip.observationData.trendSources.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px]">
                          <span className="text-[#6C7687]">Referensi tren:</span>
                          {clip.observationData.trendSources.slice(0, 2).map((src, sIdx) => (
                            <a
                              key={`${src.url}-${sIdx}`}
                              href={src.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 underline underline-offset-2 truncate max-w-[230px]"
                            >
                              {src.domain || src.engine || src.source}: {src.title.slice(0, 30)}
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid gap-2.5 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#9AA4B2]">Mulai (dtk)</label>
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
                      <label className="mb-1 block text-[11px] text-[#9AA4B2]">Selesai (dtk)</label>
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
                      <label className="mb-1 block text-[11px] text-[#9AA4B2]">Hook Layar</label>
                      <input
                        type="text"
                        disabled={isCutting}
                        value={clip.hookOverlay}
                        onChange={(e) => updateCandidate(clip.id, { hookOverlay: e.target.value })}
                        className="w-full rounded-lg border border-white/10 bg-[#121722] px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#9AA4B2]">Framing Klip</label>
                      <select
                        disabled={isCutting}
                        value={clip.framingMode || framingMode}
                        onChange={(e) =>
                          updateCandidate(clip.id, {
                            framingMode: e.target.value as ClipperFramingMode,
                          })
                        }
                        className="w-full rounded-lg border border-white/10 bg-[#121722] px-2 py-1.5 text-xs text-white"
                      >
                        <option value="auto-track">Auto-Track</option>
                        <option value="fit-blur">Fit + Blur</option>
                        <option value="split-screen">Split Screen</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <label className="text-[11px] text-[#9AA4B2]">
                        Transkrip / Subtitle Kata-per-Kata (Disorot otomatis mengikuti vokal)
                      </label>
                      <button
                        type="button"
                        disabled={isCutting}
                        onClick={() => handleToggleLiveTranscript(clip)}
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          listeningClipId === clip.id
                            ? 'bg-red-500/20 text-red-200 border border-red-500/40'
                            : 'bg-[#121722] text-[#E6E9EF] border border-white/15 hover:border-[#E5484D]/60'
                        }`}
                      >
                        <Mic className="h-3 w-3 text-[#E5484D]" />
                        {listeningClipId === clip.id
                          ? 'Hentikan Transkrip'
                          : 'Auto-Transkrip Browser (Gratis)'}
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      disabled={isCutting}
                      value={clip.transcript}
                      onChange={(e) => updateCandidate(clip.id, { transcript: e.target.value })}
                      placeholder="Otomatis terisi bila Gemini API Key aktif, klik Auto-Transkrip Browser di atas, atau ketik/tempel ucapan pembicara..."
                      className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs leading-relaxed text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                    />
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Rendered Clips Output */}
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
                  Audio asli, auto-reframe subjek, &amp; subtitle kata-per-kata tertanam. Unduh atau langsung push ke YouTube.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {showSafeZone && (
                <select
                  aria-label="Platform Safe-Zone Klip"
                  value={safeZonePlatform}
                  onChange={(e) => setSafeZonePlatform(e.target.value as TargetPlatform)}
                  className="rounded-md border border-white/15 bg-[#0B0E14] px-2 py-1 text-[11px] text-white"
                >
                  <option value="tiktok">TikTok</option>
                  <option value="instagram">IG Reels</option>
                  <option value="facebook">FB Reels</option>
                  <option value="youtube">YouTube</option>
                </select>
              )}
              <SafeZoneToggleButton
                visible={showSafeZone}
                platform={safeZonePlatform}
                onToggle={() => setShowSafeZone((v) => !v)}
              />
              <button
                type="button"
                onClick={downloadAllClips}
                className="inline-flex items-center gap-2 rounded-lg bg-[#181E2C] border border-white/15 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4 text-[#E5484D]" />
                Download Semua ({renderedClips.length} Klip)
              </button>
              <button
                type="button"
                disabled={isZippingAll}
                onClick={handleDownloadAllClipsZip}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isZippingAll ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Archive className="h-4 w-4 text-emerald-400" />
                )}
                Semua Paket (.ZIP)
              </button>
            </div>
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
                  className={`relative overflow-hidden rounded-lg border border-white/10 bg-black ${
                    outputRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16] max-h-[340px] mx-auto w-full'
                  }`}
                >
                  <video
                    src={item.render.url}
                    controls
                    playsInline
                    className="h-full w-full object-contain"
                  />
                  <SafeZoneGuide
                    aspectRatio={outputRatio}
                    visible={showSafeZone}
                    platform={safeZonePlatform}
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
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Unduh ({item.render.mimeType.includes('mp4') ? 'MP4' : 'WebM'})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const tags = (item.hashtags?.length ? item.hashtags : ['#Shorts', '#FYP', '#Reels', '#TikTokViral']).join(' ');
                      const copyBody = `${item.hookOverlay || item.title}\n\n${item.transcript?.trim() || item.title}\n\nSimpan & bagikan jika bermanfaat!\n\n${tags}`;
                      void navigator.clipboard.writeText(copyBody).then(() => {
                        onNotify('success', `Caption & hashtag Klip #${item.rank} (TikTok/IG/FB/YT) disalin!`);
                      });
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#121722] px-2.5 py-2 text-xs font-medium text-[#E6E9EF] hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    <Copy className="h-3.5 w-3.5 text-sky-300" />
                    Caption FYP
                  </button>
                  {!item.render.mimeType.includes('mp4') && (
                    <button
                      type="button"
                      disabled={convertingClipId === item.clipId}
                      onClick={() => handleConvertClipToMp4(item)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#121722] px-2.5 py-2 text-xs font-medium text-[#E6E9EF] hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {convertingClipId === item.clipId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 text-[#E5484D]" />
                      )}
                      {convertingClipId === item.clipId ? `${mp4ClipPct}%` : 'MP4'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={zippingClipId === item.clipId}
                    onClick={() => handleDownloadClipZip(item)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {zippingClipId === item.clipId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Archive className="h-3.5 w-3.5 text-emerald-400" />
                    )}
                    .ZIP
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendClipToExport(item)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E5484D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap shrink-0"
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
