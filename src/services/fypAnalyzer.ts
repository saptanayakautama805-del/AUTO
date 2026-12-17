import { buildAutoTimestamps } from './geminiClient';
import { buildSocialKitsFallback } from './multiAiClient';
import {
  FypAuditCheck,
  FypAuditResult,
  SceneSegment,
  ScriptProject,
  SeoPackage,
} from '../types/studio';

const CURIOSITY_WORDS = [
  'rahasia', 'jarang', 'terbongkar', 'ternyata', 'kesalahan', 'kenapa', 'mengapa',
  'stop', 'jangan', 'fakta', 'cara', 'bukti', 'triliunan', 'secret', 'truth',
  'mistake', 'why', 'never', 'actually', 'how',
];

export function analyzeFypReadiness(project: ScriptProject, seo?: SeoPackage): FypAuditResult {
  const checks: FypAuditCheck[] = [];
  const scenes = project.scenes || [];
  const hookScene = scenes[0];

  // 1. Hook 3 Detik Pertama
  const hookWords = (hookScene?.narration || '').trim().split(/\s+/).filter(Boolean).length;
  const hasHookBanner = Boolean(project.hookHeadline?.trim());
  const hookConcise = hookWords > 0 && hookWords <= 24;
  const hookOk = hasHookBanner && hookConcise;
  checks.push({
    id: 'hook-3s',
    label: 'Hook 3 Detik Tajam (Tanpa Basa-Basi)',
    passed: hookOk,
    scoreImpact: 22,
    advice: hookOk
      ? 'Hook pembuka padat dan memicu rasa penasaran di 3 detik awal.'
      : 'Persingkat narasi Scene 1 menjadi 10–20 kata yang langsung memancing rasa penasaran.',
  });

  // 2. Zero Dead-Air / Pacing Cepat
  const avgWords =
    scenes.length > 0
      ? scenes.reduce((s, sc) => s + (sc.narration || '').trim().split(/\s+/).filter(Boolean).length, 0) /
        scenes.length
      : 0;
  const hasLoosePause = scenes.some((sc) => {
    const w = (sc.narration || '').trim().split(/\s+/).filter(Boolean).length;
    const estVoiceSec = w / 2.6;
    const dur = sc.audioDurationSec || sc.durationSec || 6;
    return w > 0 && dur - estVoiceSec > 2.2;
  });
  const pacingOk = scenes.length >= 4 && !hasLoosePause && avgWords >= 8;
  checks.push({
    id: 'zero-pause',
    label: 'Ritme Interaktif & Nol Jeda Kosong',
    passed: pacingOk,
    scoreImpact: 20,
    advice: pacingOk
      ? 'Durasi tiap adegan rapat mengikuti kecepatan bicara tanpa jeda membosankan.'
      : 'Rapikan durasi segmen agar sesuai panjang kalimat narasi sehingga tidak ada jeda kosong.',
  });

  // 3. Ketersediaan Full Visual Adegan
  const visualReadyCount = scenes.filter(
    (s) => Boolean(s.videoDataUrl || (s.imageDataUrl && s.imageSource !== 'canvas-card'))
  ).length;
  const visualOk = scenes.length > 0 && (visualReadyCount === scenes.length || scenes.every((s) => Boolean(s.imageDataUrl)));
  checks.push({
    id: 'full-scenes',
    label: 'Visual Penuh di Setiap Segmen (Bukan Subtitle Kosong)',
    passed: visualOk,
    scoreImpact: 20,
    advice: visualOk
      ? `${visualReadyCount}/${scenes.length} segmen memiliki visual penuh + animasi gerak.`
      : 'Lengkapi gambar/ilustrasi atau klip video di setiap segmen agar layar selalu hidup.',
  });

  // 4. Voiceover / Speaker Aktif
  const voiceCount = scenes.filter((s) => Boolean(s.audioDataUrl)).length;
  const voiceOk = scenes.length > 0 && voiceCount >= Math.max(1, Math.floor(scenes.length * 0.8));
  checks.push({
    id: 'voice-baked',
    label: 'Suara Narator Tertanam di Video (Speaker Aktif)',
    passed: voiceOk,
    scoreImpact: 18,
    advice: voiceOk
      ? 'Audio suara narasi sudah tertanam di file video.'
      : 'Generate suara narasi AI di Tahap 2 atau Autopilot agar speaker otomatis terdengar di file video.',
  });

  // 5. High-CTR Judul & Thumbnail
  const titleLower = (seo?.title || project.selectedTitle || project.topic || '').toLowerCase();
  const hasCtrTrigger =
    CURIOSITY_WORDS.some((w) => titleLower.includes(w)) || /\d+/.test(titleLower);
  const titleLenOk = titleLower.length >= 16 && titleLower.length <= 78;
  const thumbOk = Boolean(project.thumbnailText?.trim() && project.thumbnailDataUrl);
  const ctrOk = hasCtrTrigger && titleLenOk && thumbOk;
  checks.push({
    id: 'high-ctr',
    label: 'Judul High-CTR & Thumbnail Kontras Tinggi',
    passed: ctrOk,
    scoreImpact: 12,
    advice: ctrOk
      ? 'Judul memakai pemicu klik dan thumbnail kontras tinggi sudah siap.'
      : 'Tambahkan angka atau kata pemicu rasa penasaran pada judul & buat thumbnail kontras tinggi.',
  });

  // 6. Hashtag FYP & CTA Engagement
  const tagsOk =
    Boolean(project.ctaText?.trim()) &&
    ((seo?.hashtags?.length ?? 0) >= 3 || project.aspectRatio === '9:16');
  checks.push({
    id: 'fyp-cta',
    label: 'CTA Komentar/Subscribe & Hashtag Algoritma',
    passed: tagsOk,
    scoreImpact: 8,
    advice: tagsOk
      ? 'Ajakan interaksi dan tag penemuan FYP sudah aktif.'
      : 'Pastikan CTA penutup dan minimal 3 hashtag relevan (#Shorts / #FYP) terpasang.',
  });

  const earned = checks.reduce((sum, c) => sum + (c.passed ? c.scoreImpact : Math.round(c.scoreImpact * 0.35)), 0);
  const overallScore = Math.max(15, Math.min(99, earned));

  const hookScore = hookOk ? 94 : hasHookBanner ? 68 : 45;
  const pacingScore = pacingOk ? 93 : 62;
  const ctrScore = ctrOk ? 92 : hasCtrTrigger ? 74 : 58;
  const mediaScore = voiceOk && visualOk ? 96 : voiceOk || visualOk ? 72 : 45;

  const verdict: FypAuditResult['verdict'] =
    overallScore >= 84
      ? 'Siap FYP / Trending'
      : overallScore >= 65
      ? 'Potensi Tinggi (Perlu Poles)'
      : 'Perlu Optimasi FYP';

  return {
    overallScore,
    hookScore,
    pacingScore,
    ctrScore,
    mediaScore,
    verdict,
    checks,
  };
}

export function optimizeProjectLocallyForFyp(
  project: ScriptProject,
  seo?: SeoPackage
): { project: ScriptProject; seo: SeoPackage; changesSummary: string[] } {
  const topic = (project.topic || project.selectedTitle || 'Topik Menarik').trim();
  const isEnglish = project.language === 'English';
  const changesSummary: string[] = [];

  // Tighten every scene to eliminate dead pauses and remove filler phrases
  const optimizedScenes: SceneSegment[] = project.scenes.map((sc, idx) => {
    let narration = (sc.narration || '').trim();
    const cleaned = narration
      .replace(/^(selamat datang di video kali ini|halo semuanya|hai guys|pada video kali ini kita akan membahas|kali ini kita bahas|di video ini kita akan)\s*[.,!:-]?\s*/i, '')
      .replace(/^(welcome back to the channel|hello everyone|hey guys|in today'?s video we will discuss|in this video we'?ll look at)\s*[.,!:-]?\s*/i, '')
      .trim();
    if (cleaned.length >= 12) {
      narration = cleaned;
    }

    // Ensure Scene 1 hook fits comfortably in 3-4 seconds (<= 21 words)
    if (idx === 0) {
      const wordsArr = narration.split(/\s+/).filter(Boolean);
      if (wordsArr.length > 21) {
        const firstSentence = narration.split(/(?<=[.!?])\s+/)[0]?.trim() || '';
        const firstWords = firstSentence.split(/\s+/).filter(Boolean);
        if (firstWords.length >= 6 && firstWords.length <= 21) {
          narration = firstSentence;
        } else {
          narration = `${wordsArr.slice(0, 19).join(' ').replace(/[,:;]+$/, '')}!`;
        }
        changesSummary.push('Hook Scene 1 diringkas menjadi 3 detik tajam');
      }
      if (narration && !/[!?]$/.test(narration)) {
        narration = narration.replace(/\.$/, '') + '!';
      }
    }

    const words = narration.split(/\s+/).filter(Boolean).length;
    const isShortHook = idx === 0 || sc.role === 'hook';
    const wordBasedDur = Math.max(isShortHook ? 3 : 5, Math.round(words / 2.45 + 0.5));
    const tightDur = sc.audioDurationSec
      ? Math.max(1.5, Math.round(sc.audioDurationSec * 10) / 10)
      : isShortHook
      ? wordBasedDur
      : Math.max(sc.durationSec || wordBasedDur, wordBasedDur);

    return {
      ...sc,
      narration,
      durationSec: tightDur,
      visualHint: sc.visualHint || `Visual dinamis berenergi tinggi untuk ${sc.title}`,
    };
  });

  if (optimizedScenes.some((sc, i) => sc.durationSec !== project.scenes[i]?.durationSec)) {
    changesSummary.push('Jeda kosong antar segmen dirapatkan');
  }

  const baseTitle = (seo?.title || project.selectedTitle || topic).trim();
  const hasTrigger =
    CURIOSITY_WORDS.some((w) => baseTitle.toLowerCase().includes(w)) || /\d/.test(baseTitle);
  const optimizedTitle = hasTrigger
    ? baseTitle.slice(0, 72)
    : isEnglish
    ? `Why ${baseTitle} Changes Everything in 2026`.slice(0, 72)
    : `Fakta Mengejutkan ${baseTitle} yang Wajib Kamu Tahu!`.slice(0, 72);

  if (optimizedTitle !== project.selectedTitle) {
    changesSummary.push('Judul ditingkatkan dengan pemicu CTR tinggi');
  }

  const currentHookWords = (project.hookHeadline || '').trim().split(/\s+/).filter(Boolean);
  const hookHeadline =
    currentHookWords.length > 0 && currentHookWords.length <= 5
      ? project.hookHeadline!.trim().toUpperCase()
      : isEnglish
      ? 'STOP! DO NOT MISS THIS'
      : 'JARANG ORANG TAHU INI!';

  const thumbnailText =
    project.thumbnailText?.trim() ||
    (isEnglish ? 'REAL TRUTH' : 'FAKTA TERBONGKAR');

  const isShorts = project.aspectRatio === '9:16';
  const defaultHashtags = isShorts
    ? ['#Shorts', '#YouTubeShorts', '#FYP', '#Trending2026', '#Edukasi']
    : ['#Trending2026', '#FYP', '#Edukasi', '#WajibTahu', '#YouTubeIndonesia'];

  const mergedHashtags = Array.from(
    new Set([...(isShorts ? ['#Shorts'] : []), ...(seo?.hashtags || []), ...defaultHashtags])
  ).slice(0, 6);

  const nextTimestamps = buildAutoTimestamps(optimizedScenes);
  const existingDesc = (seo?.description || '').trim();
  const updatedDesc = existingDesc
    ? existingDesc.includes('Chapters:')
      ? existingDesc.replace(/Chapters:\s*[\s\S]*$/i, `Chapters:\n${nextTimestamps}`)
      : `${existingDesc}\n\nChapters:\n${nextTimestamps}`
    : `${optimizedScenes[0]?.narration || topic}\n\nTulis pendapat Anda di komentar dan Subscribe untuk pembahasan berikutnya.\n\nChapters:\n${nextTimestamps}`;

  const ctaText =
    project.ctaText?.trim() ||
    (isEnglish ? 'Comment & Subscribe for Part 2!' : 'Komen & Subscribe untuk Part 2!');

  changesSummary.push('Timestamp bab & hashtag FYP disinkronkan');

  const nextSeo: SeoPackage = {
    title: optimizedTitle,
    description: updatedDesc,
    timestampsText: nextTimestamps,
    tags:
      seo?.tags && seo.tags.length >= 4
        ? seo.tags
        : [topic, 'fyp', 'trending 2026', isShorts ? 'youtube shorts' : 'video viral', 'edukasi'],
    hashtags: mergedHashtags,
    thumbnailPrompt:
      seo?.thumbnailPrompt ||
      `High-contrast viral YouTube thumbnail for "${optimizedTitle}", dramatic lighting, bold focal point`,
    socialKits:
      seo?.socialKits ||
      buildSocialKitsFallback({
        topic,
        title: optimizedTitle,
        hookHeadline,
        narrationSample: optimizedScenes[0]?.narration,
        hashtags: mergedHashtags,
        aspectRatio: project.aspectRatio,
        language: project.language,
      }),
  };

  return {
    project: {
      ...project,
      selectedTitle: optimizedTitle,
      hookHeadline,
      thumbnailText,
      ctaText,
      scenes: optimizedScenes,
    },
    seo: nextSeo,
    changesSummary,
  };
}
