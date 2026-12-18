import { buildAutoTimestamps, extractEnglishVisualQuery } from './geminiClient';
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
  'mistake', 'why', 'never', 'actually', 'how', 'kisah', 'sejarah', 'wajib',
];

const GENERIC_TRAP_WORDS = new Set([
  'book', 'books', 'notebook', 'textbook', 'diary', 'journal', 'office', 'desk', 'laptop',
]);

function hasBookTrapWithoutIntent(query: string, narration: string, topic: string): boolean {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.some((t) => GENERIC_TRAP_WORDS.has(t))) return false;
  return !/\b(buku|kitab|catatan|kantor|meja|laptop|book|notebook|desk|library)\b/i.test(
    `${narration} ${topic}`
  );
}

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
      : 'Persingkat narasi Scene 1 menjadi 8–20 kata yang langsung memancing rasa penasaran.',
  });

  // 2. Zero Dead-Air / Pacing Cepat
  const avgWords =
    scenes.length > 0
      ? scenes.reduce((s, sc) => s + (sc.narration || '').trim().split(/\s+/).filter(Boolean).length, 0) /
        scenes.length
      : 0;
  const hasLoosePause = scenes.some((sc) => {
    const w = (sc.narration || '').trim().split(/\s+/).filter(Boolean).length;
    const estVoiceSec = w / 2.55;
    const dur = sc.audioDurationSec || sc.durationSec || 6;
    return w > 0 && dur - estVoiceSec > 2.4;
  });
  const pacingOk = scenes.length >= 4 && !hasLoosePause && avgWords >= 7;
  checks.push({
    id: 'zero-pause',
    label: 'Ritme Interaktif & Nol Jeda Kosong',
    passed: pacingOk,
    scoreImpact: 20,
    advice: pacingOk
      ? 'Durasi tiap adegan rapat mengikuti kecepatan bicara tanpa jeda membosankan.'
      : 'Rapikan durasi segmen agar sesuai panjang kalimat narasi sehingga tidak ada jeda kosong.',
  });

  // 3. Ketersediaan Full Visual / Query Adegan
  const visualReadyCount = scenes.filter(
    (s) => Boolean(s.videoDataUrl || (s.imageDataUrl && s.imageSource !== 'canvas-card'))
  ).length;
  const visualQueryReady =
    scenes.length > 0 && scenes.every((s) => Boolean(s.visualSearchQuery?.trim() && s.visualPrompt?.trim()));
  const visualOk =
    scenes.length > 0 &&
    (visualReadyCount === scenes.length ||
      scenes.every((s) => Boolean(s.imageDataUrl)) ||
      visualQueryReady);
  checks.push({
    id: 'full-scenes',
    label: 'Visual & Kata Kunci Sinkron di Setiap Segmen',
    passed: visualOk,
    scoreImpact: 20,
    advice:
      visualReadyCount === scenes.length && scenes.length > 0
        ? `${visualReadyCount}/${scenes.length} segmen memiliki visual penuh + animasi gerak.`
        : visualQueryReady
        ? `Kata kunci & prompt visual seluruh ${scenes.length} segmen siap dirender di Tahap 3.`
        : 'Lengkapi kata kunci visual atau gambar/klip video di setiap segmen agar layar selalu hidup.',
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
  const thumbOk = Boolean(project.thumbnailText?.trim());
  const ctrOk = hasCtrTrigger && titleLenOk && thumbOk;
  checks.push({
    id: 'high-ctr',
    label: 'Judul High-CTR & Teks Thumbnail Kontras',
    passed: ctrOk,
    scoreImpact: 12,
    advice: ctrOk
      ? 'Judul memakai pemicu klik dan teks thumbnail kontras siap digunakan.'
      : 'Tambahkan angka atau kata pemicu rasa penasaran pada judul & isi teks thumbnail.',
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

  const earned = checks.reduce(
    (sum, c) => sum + (c.passed ? c.scoreImpact : Math.round(c.scoreImpact * 0.35)),
    0
  );
  const overallScore = Math.max(15, Math.min(99, earned));

  const hookScore = hookOk ? 94 : hasHookBanner ? 68 : 45;
  const pacingScore = pacingOk ? 93 : 62;
  const ctrScore = ctrOk ? 92 : hasCtrTrigger ? 74 : 58;
  const mediaScore =
    voiceOk && visualReadyCount === scenes.length && scenes.length > 0
      ? 96
      : voiceOk || visualOk
      ? 78
      : 48;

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
  const topicEn = extractEnglishVisualQuery(topic);
  const isEnglish = project.language === 'English';
  const changesSummary: string[] = [];

  // Split overly long scenes if total scenes < 4 and no audio has been baked yet
  let workingScenes: SceneSegment[] = [...project.scenes];
  const anyBakedAudio = workingScenes.some((s) => Boolean(s.audioDataUrl));
  if (workingScenes.length > 0 && workingScenes.length < 4 && !anyBakedAudio) {
    const expanded: SceneSegment[] = [];
    for (const sc of workingScenes) {
      const sentences = (sc.narration || '')
        .split(/(?<=[.!?])\s+/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (sentences.length >= 2 && expanded.length + sentences.length <= 8) {
        sentences.forEach((sent, sIdx) => {
          const w = sent.split(/\s+/).filter(Boolean).length;
          expanded.push({
            ...sc,
            id: sIdx === 0 ? sc.id : `${sc.id}-beat-${sIdx + 1}`,
            title: sIdx === 0 ? sc.title : `${sc.title} (Bagian ${sIdx + 1})`,
            narration: sent,
            durationSec: Math.max(3, Math.round(w / 2.45 + 0.5)),
            visualSearchQuery: extractEnglishVisualQuery(sent, topicEn),
          });
        });
      } else {
        expanded.push(sc);
      }
    }
    if (expanded.length > workingScenes.length) {
      workingScenes = expanded;
      changesSummary.push(`Ritme dipecah menjadi ${expanded.length} beat cepat`);
    }
  }

  // Tighten every scene to eliminate dead pauses, remove filler phrases, and enforce visual sync
  const optimizedScenes: SceneSegment[] = workingScenes.map((sc, idx) => {
    let narration = (sc.narration || '').trim();
    const cleaned = narration
      .replace(
        /^(selamat datang di video kali ini|halo semuanya|hai guys|pada video kali ini kita akan membahas|kali ini kita bahas|di video ini kita akan)\s*[.,!:-]?\s*/i,
        ''
      )
      .replace(
        /^(welcome back to the channel|hello everyone|hey guys|in today'?s video we will discuss|in this video we'?ll look at)\s*[.,!:-]?\s*/i,
        ''
      )
      .trim();
    if (cleaned.length >= 12 && cleaned !== narration) {
      narration = cleaned;
      changesSummary.push('Basa-basi pembuka dipangkas');
    }

    // Ensure Scene 1 hook fits comfortably in 3-4 seconds (<= 20 words)
    if (idx === 0) {
      const wordsArr = narration.split(/\s+/).filter(Boolean);
      if (wordsArr.length > 20) {
        const firstSentence = narration.split(/(?<=[.!?])\s+/)[0]?.trim() || '';
        const firstWords = firstSentence.split(/\s+/).filter(Boolean);
        if (firstWords.length >= 6 && firstWords.length <= 20) {
          narration = firstSentence;
        } else {
          narration = `${wordsArr.slice(0, 18).join(' ').replace(/[,:;]+$/, '')}!`;
        }
        changesSummary.push('Hook Scene 1 diringkas menjadi 3 detik tajam');
      }
      if (narration && !/[!?]$/.test(narration)) {
        narration = narration.replace(/\.$/, '') + '!';
      }
    }

    const words = narration.split(/\s+/).filter(Boolean).length;
    const isShortHook = idx === 0 || sc.role === 'hook';
    const wordBasedDur = Math.max(isShortHook ? 3 : 4, Math.round(words / 2.45 + 0.5));
    const tightDur = sc.audioDurationSec
      ? Math.max(1.5, Math.round(sc.audioDurationSec * 10) / 10)
      : wordBasedDur;

    const existingQuery = (sc.visualSearchQuery || '').trim();
    const validEnglishQuery =
      existingQuery &&
      /^[a-zA-Z0-9\s,'-]+$/.test(existingQuery) &&
      existingQuery.split(/\s+/).length >= 2 &&
      !hasBookTrapWithoutIntent(existingQuery, narration, topic)
        ? existingQuery
        : extractEnglishVisualQuery(`${narration} ${sc.visualHint || ''}`, topicEn);

    const nextVisualPrompt =
      sc.visualPrompt?.trim() ||
      `${project.visualStyle} scene clearly depicting ${validEnglishQuery}${
        topicEn && !validEnglishQuery.includes(topicEn) ? ` for ${topicEn}` : ''
      }, dramatic lighting, crisp detail, zero embedded text`;

    return {
      ...sc,
      narration,
      durationSec: tightDur,
      visualSearchQuery: validEnglishQuery,
      visualPrompt: nextVisualPrompt,
      visualHint: sc.visualHint?.trim() || `Visual dinamis sesuai narasi ${sc.title}`,
    };
  });

  if (optimizedScenes.some((sc, i) => sc.durationSec !== project.scenes[i]?.durationSec)) {
    changesSummary.push('Durasi tiap segmen disinkronkan presisi tanpa jeda kosong');
  }

  const baseTitle = (seo?.title || project.selectedTitle || topic).trim();
  const hasTrigger =
    CURIOSITY_WORDS.some((w) => baseTitle.toLowerCase().includes(w)) || /\d/.test(baseTitle);
  const optimizedTitle = hasTrigger
    ? baseTitle.slice(0, 72)
    : isEnglish
    ? `Why ${baseTitle} Matters More Than You Think`.slice(0, 72)
    : `Fakta Mengejutkan ${baseTitle} yang Jarang Diketahui!`.slice(0, 72);

  if (optimizedTitle !== project.selectedTitle) {
    changesSummary.push('Judul ditingkatkan dengan pemicu CTR tinggi');
  }

  const titleOptions =
    project.titleOptions && project.titleOptions.length >= 2
      ? project.titleOptions.map((t, i) => (i === 0 ? optimizedTitle : t))
      : isEnglish
      ? [
          optimizedTitle,
          `The Hidden Truth Behind ${topic}`.slice(0, 72),
          `${topic}: 3 Key Insights You Missed`.slice(0, 72),
        ]
      : [
          optimizedTitle,
          `Kisah & Fakta Nyata di Balik ${topic}`.slice(0, 72),
          `Ternyata Ini Kunci Penting ${topic}!`.slice(0, 72),
        ];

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
  const topicTag = `#${topic
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join('')}`.slice(0, 24);
  const defaultHashtags = isShorts
    ? ['#Shorts', '#FYP', ...(topicTag.length > 2 ? [topicTag] : []), '#YouTubeShorts', '#Trending2026']
    : ['#FYP', ...(topicTag.length > 2 ? [topicTag] : []), '#Trending2026', '#YouTubeIndonesia'];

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

  changesSummary.push('Kata kunci visual, bab timestamp, & hashtag FYP disinkronkan');

  const nextSeo: SeoPackage = {
    title: optimizedTitle,
    description: updatedDesc,
    timestampsText: nextTimestamps,
    tags:
      seo?.tags && seo.tags.length >= 4
        ? seo.tags
        : [topic, 'fyp', 'trending 2026', isShorts ? 'youtube shorts' : 'video viral'],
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
      titleOptions,
      hookHeadline,
      thumbnailText,
      ctaText,
      scenes: optimizedScenes,
    },
    seo: nextSeo,
    changesSummary: Array.from(new Set(changesSummary)),
  };
}
