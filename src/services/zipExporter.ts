import JSZip from 'jszip';
import { RenderedClipResult, RenderResult, ScriptProject, SeoPackage } from '../types/studio';
import { generateSrtFromProject } from './videoRenderer';

function sanitizeSlug(input: string, fallback = 'video-studio'): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

function formatSrtTime(totalSec: number): string {
  const msTotal = Math.max(0, Math.round(totalSec * 1000));
  const hrs = Math.floor(msTotal / 3600000);
  const mins = Math.floor((msTotal % 3600000) / 60000);
  const secs = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(
    2,
    '0'
  )},${String(ms).padStart(3, '0')}`;
}

function buildClipSrtText(transcript: string, durationSec: number): string {
  const words = transcript.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const chunkSize = 6;
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    chunks.push(words.slice(i, i + chunkSize).join(' '));
  }
  const safeDur = Math.max(2, durationSec);
  const perChunk = safeDur / chunks.length;

  return chunks
    .map((line, idx) => {
      const start = idx * perChunk;
      const end = Math.min(safeDur, (idx + 1) * perChunk);
      return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${line}\n`;
    })
    .join('\n');
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

async function dataUrlToUint8Array(dataUrl: string): Promise<Uint8Array> {
  const resp = await fetch(dataUrl);
  const arr = await resp.arrayBuffer();
  return new Uint8Array(arr);
}

export async function downloadProjectZipBundle(params: {
  project: ScriptProject;
  renderResult: RenderResult;
  seo?: SeoPackage;
}): Promise<string> {
  const { project, renderResult, seo } = params;
  const zip = new JSZip();
  const baseTitle = seo?.title || project.selectedTitle || project.topic || 'fyp-video';
  const slug = sanitizeSlug(baseTitle);
  const ext = renderResult.mimeType.includes('mp4') ? 'mp4' : 'webm';

  zip.file(`${slug}.${ext}`, renderResult.blob);

  if (project.thumbnailDataUrl) {
    try {
      const thumbBytes = await dataUrlToUint8Array(project.thumbnailDataUrl);
      zip.file('thumbnail.jpg', thumbBytes);
    } catch {
      // Skip thumbnail if malformed
    }
  }

  const srtText = generateSrtFromProject(project);
  if (srtText.trim()) {
    zip.file('subtitles.srt', srtText);
  }

  const refsBlock =
    project.references && project.references.length > 0
      ? project.references.map((r) => `- ${r.title} (${r.source}): ${r.url}`).join('\n')
      : '-';

  const metadataTxt = [
    '=== PAKET SEO & METADATA SIAP UPLOAD ===',
    `Judul Utama: ${baseTitle}`,
    `Rasio & Durasi: ${project.aspectRatio} · ${Math.round(renderResult.durationSec)} detik`,
    `Hook 3 Detik: ${project.hookHeadline || '-'}`,
    `Teks Thumbnail: ${project.thumbnailText || '-'}`,
    `CTA Penutup: ${project.ctaText || '-'}`,
    '',
    '--- DESKRIPSI + CHAPTERS ---',
    seo?.description?.trim() || project.knowledgeSummary || project.topic || '-',
    '',
    '--- TAGS PENCARIAN ---',
    (seo?.tags || []).join(', ') || '-',
    '',
    '--- HASHTAGS ---',
    (seo?.hashtags || []).join(' ') || '#Shorts #FYP',
    '',
    '--- REFERENSI SUMBER ---',
    refsBlock,
    '',
  ].join('\n');

  zip.file('metadata-seo.txt', metadataTxt);

  if (seo?.socialKits) {
    const socialTxt = [
      '=== PAKET SIAP UPLOAD MULTI-PLATFORM (TIKTOK · IG REELS · FB REELS · YOUTUBE SHORTS) ===',
      '',
      '--- CAPTION TIKTOK (FYP READY) ---',
      seo.socialKits.tiktokCaption,
      '',
      '--- CAPTION INSTAGRAM REELS ---',
      seo.socialKits.instagramCaption,
      '',
      '--- CAPTION FACEBOOK REELS ---',
      seo.socialKits.facebookCaption,
      '',
      '--- PINNED COMMENT PANCING INTERAKSI ---',
      seo.socialKits.pinnedComment,
      '',
      '--- OPSI HOOK 3 DETIK ---',
      ...seo.socialKits.viralHookOptions.map((h, i) => `${i + 1}. ${h}`),
      '',
    ].join('\n');
    zip.file('paket-viral-sosmed.txt', socialTxt);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  const zipName = `${slug}-paket-lengkap.zip`;
  triggerBlobDownload(zipBlob, zipName);
  return zipName;
}

export async function downloadClipZipBundle(clip: RenderedClipResult): Promise<string> {
  const zip = new JSZip();
  const slug = sanitizeSlug(clip.title || `klip-${clip.rank}`, `klip-${clip.rank}`);
  const ext = clip.render.mimeType.includes('mp4') ? 'mp4' : 'webm';

  zip.file(`klip-${clip.rank}-${slug}.${ext}`, clip.render.blob);

  if (clip.transcript?.trim()) {
    const srt = buildClipSrtText(clip.transcript, clip.render.durationSec);
    if (srt) zip.file('subtitles.srt', srt);
  }

  const meta = [
    `=== KLIP VIRAL #${clip.rank} ===`,
    `Judul: ${clip.title}`,
    `Hook Layar: ${clip.hookOverlay || '-'}`,
    `Skor Virality: ${clip.viralScore}/100`,
    `Durasi Klip: ${Math.round(clip.render.durationSec)} detik (${clip.startSec.toFixed(1)}s - ${clip.endSec.toFixed(1)}s)`,
    `Hashtags: ${(clip.hashtags || ['#Shorts', '#FYP']).join(' ')}`,
    '',
    '--- TRANSKRIP ---',
    clip.transcript?.trim() || '-',
    '',
  ].join('\n');

  zip.file('metadata-viral.txt', meta);

  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  const zipName = `klip-${clip.rank}-${slug}-paket.zip`;
  triggerBlobDownload(zipBlob, zipName);
  return zipName;
}

export async function downloadAllClipsZipBundle(clips: RenderedClipResult[]): Promise<string> {
  const zip = new JSZip();
  const summaryLines: string[] = ['=== RINGKASAN BATCH KLIP VIRAL ===', ''];

  for (const clip of clips) {
    const slug = sanitizeSlug(clip.title || `klip-${clip.rank}`, `klip-${clip.rank}`);
    const folder = zip.folder(`klip-${clip.rank}-${slug}`) || zip;
    const ext = clip.render.mimeType.includes('mp4') ? 'mp4' : 'webm';

    folder.file(`klip-${clip.rank}-${slug}.${ext}`, clip.render.blob);
    if (clip.transcript?.trim()) {
      const srt = buildClipSrtText(clip.transcript, clip.render.durationSec);
      if (srt) folder.file('subtitles.srt', srt);
    }
    folder.file(
      'metadata.txt',
      [
        `Judul: ${clip.title}`,
        `Hook: ${clip.hookOverlay || '-'}`,
        `Skor Viral: ${clip.viralScore}/100`,
        `Hashtags: ${(clip.hashtags || ['#Shorts', '#FYP']).join(' ')}`,
        '',
        clip.transcript?.trim() || '',
      ].join('\n')
    );

    summaryLines.push(
      `#${clip.rank} (${clip.viralScore}/100) — ${clip.title} | ${(clip.hashtags || []).join(' ')}`
    );
  }

  zip.file('ringkasan-klip.txt', summaryLines.join('\n'));
  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  const zipName = `batch-${clips.length}-klip-viral.zip`;
  triggerBlobDownload(zipBlob, zipName);
  return zipName;
}
