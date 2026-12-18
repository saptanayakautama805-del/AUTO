import { extractEnglishVisualQuery } from './geminiClient';
import { callBestAi } from './multiAiClient';
import {
  SceneSegment,
  ScriptPrecisionIssue,
  ScriptPrecisionReport,
  ScriptProject,
  StudioConfig,
} from '../types/studio';

const WORDS_PER_SEC = 2.45;

const STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'untuk', 'dengan', 'dalam', 'pada', 'dari', 'oleh', 'agar',
  'adalah', 'yaitu', 'yakni', 'itu', 'ini', 'tersebut', 'mereka', 'kita', 'kami', 'kamu',
  'anda', 'akan', 'sudah', 'telah', 'belum', 'bisa', 'dapat', 'harus', 'juga', 'hanya',
  'karena', 'sebab', 'sehingga', 'namun', 'tetapi', 'tapi', 'kalau', 'jika', 'bila',
  'ketika', 'saat', 'waktu', 'sebelum', 'sesudah', 'setelah', 'tentang', 'mengenai',
  'seputar', 'video', 'kali', 'fakta', 'kisah', 'cerita', 'sejarah', 'cara', 'rahasia',
  'kenapa', 'mengapa', 'bagaimana', 'apa', 'siapa', 'dimana', 'kapan', 'berapa',
  'the', 'and', 'for', 'with', 'from', 'into', 'about', 'that', 'this', 'what', 'why',
  'how', 'when', 'where', 'are', 'was', 'were', 'been', 'have', 'has', 'had', 'not',
  'but', 'you', 'your', 'they', 'their', 'our', 'his', 'her', 'its', 'more', 'most',
]);

const INDONESIAN_QUERY_LEAKS = new Set([
  'dan', 'yang', 'untuk', 'dengan', 'adalah', 'kisah', 'turunnya', 'surat', 'sejarah',
  'tentang', 'pada', 'saat', 'dalam', 'karena', 'mengapa', 'bagaimana', 'dari', 'oleh',
  'orang', 'manusia', 'cara', 'rahasia', 'fakta', 'terbaru', 'ketika', 'bukan', 'hanya',
]);

const GENERIC_TRAP_WORDS = new Set([
  'book', 'books', 'notebook', 'textbook', 'diary', 'journal', 'office', 'desk', 'laptop', 'paper',
]);

function extractKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
    )
  );
}

function hasTrapWordsWithoutIntent(query: string, narration: string, topic: string): boolean {
  const qTokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!qTokens.some((t) => GENERIC_TRAP_WORDS.has(t))) return false;
  return !/\b(buku|kitab|catatan|kantor|meja|laptop|kertas|book|books|notebook|desk|library|paper)\b/i.test(
    `${narration} ${topic}`
  );
}

function isValidEnglishVisualQuery(query: string, narration: string, topic: string): {
  valid: boolean;
  reason?: string;
} {
  const trimmed = query.trim();
  if (!trimmed) {
    return { valid: false, reason: 'Kata kunci visual masih kosong.' };
  }
  if (!/^[a-zA-Z0-9\s,'-]+$/.test(trimmed)) {
    return { valid: false, reason: 'Kata kunci visual mengandung karakter non-Latin.' };
  }
  const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) {
    return { valid: false, reason: 'Kata kunci visual terlalu pendek (minimal 2 kata bahasa Inggris).' };
  }
  if (tokens.some((t) => INDONESIAN_QUERY_LEAKS.has(t))) {
    return {
      valid: false,
      reason: 'Kata kunci visual masih tercampur bahasa Indonesia sehingga stok media berisiko meleset.',
    };
  }
  if (hasTrapWordsWithoutIntent(trimmed, narration, topic)) {
    return {
      valid: false,
      reason: 'Kata kunci visual memakai objek generik (book/desk/office) yang tidak dibahas di narasi.',
    };
  }
  return { valid: true };
}

function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(extractKeywords(a));
  const setB = new Set(extractKeywords(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter += 1;
  }
  return inter / (setA.size + setB.size - inter);
}

export function validateScriptPrecision(project: ScriptProject): ScriptPrecisionReport {
  const scenes = project.scenes || [];
  const issues: ScriptPrecisionIssue[] = [];

  if (scenes.length === 0) {
    return {
      overallScore: 0,
      durationScore: 0,
      topicScore: 0,
      visualSyncScore: 0,
      structureScore: 0,
      totalWords: 0,
      estimatedVoiceSec: 0,
      configuredDurationSec: 0,
      targetDurationSec: project.targetDurationSec || 45,
      issues: [
        {
          category: 'structure',
          severity: 'warning',
          message: 'Belum ada segmen naskah untuk divalidasi.',
          suggestion: 'Generate naskah terlebih dahulu atau tambahkan segmen manual.',
        },
      ],
    };
  }

  let totalWords = 0;
  let estimatedVoiceSec = 0;
  let configuredDurationSec = 0;
  let durationPenalty = 0;
  let topicPenalty = 0;
  let visualPenalty = 0;
  let structurePenalty = 0;

  const topicWords = extractKeywords(project.topic || project.selectedTitle || '');
  const factCorpus = [
    ...(project.researchObservation?.keyFacts || []),
    project.sourceTextContext ? project.sourceTextContext.slice(0, 1800) : '',
  ]
    .filter(Boolean)
    .join(' ');
  const allNarrationText = scenes.map((s) => s.narration || '').join(' ');
  const maxWordsPerScene = project.aspectRatio === '9:16' ? 38 : 56;

  scenes.forEach((sc, idx) => {
    const narration = (sc.narration || '').trim();
    const words = narration.split(/\s+/).filter(Boolean).length;
    const estSec = words > 0 ? words / WORDS_PER_SEC : 0;
    const dur = Number(sc.audioDurationSec || sc.durationSec || 0);

    totalWords += words;
    estimatedVoiceSec += estSec;
    configuredDurationSec += dur;

    // 1. Duration & WPM check
    if (words === 0) {
      durationPenalty += 18;
      structurePenalty += 15;
      issues.push({
        sceneId: sc.id,
        sceneIndex: idx,
        category: 'structure',
        severity: 'warning',
        message: `Scene ${idx + 1} (${sc.title}) belum memiliki teks narasi.`,
        suggestion: 'Isi narasi singkat atau hapus segmen kosong.',
      });
    } else {
      if (dur - estSec > 2.8) {
        durationPenalty += 10;
        issues.push({
          sceneId: sc.id,
          sceneIndex: idx,
          category: 'duration',
          severity: 'warning',
          message: `Scene ${idx + 1}: durasi ${dur}d lebih panjang dari estimasi suara ${estSec.toFixed(1)}d (potensi jeda kosong).`,
          suggestion: `Turunkan durasi ke ${Math.max(3, Math.round(estSec + 0.5))}d atau klik Perbaiki Presisi Otomatis.`,
        });
      } else if (estSec - dur > 2.2 && dur < estSec * 0.8) {
        durationPenalty += 9;
        issues.push({
          sceneId: sc.id,
          sceneIndex: idx,
          category: 'duration',
          severity: 'warning',
          message: `Scene ${idx + 1}: ${words} kata butuh ±${estSec.toFixed(1)}d, tapi slide diset ${dur}d (risiko audio terpotong).`,
          suggestion: `Sesuaikan durasi ke ±${Math.round(estSec + 0.5)}d atau pecah kalimat.`,
        });
      }
    }

    // 2. Visual query & prompt check
    const qCheck = isValidEnglishVisualQuery(
      sc.visualSearchQuery || '',
      narration,
      project.topic || ''
    );
    if (!qCheck.valid) {
      visualPenalty += 14;
      issues.push({
        sceneId: sc.id,
        sceneIndex: idx,
        category: 'visual',
        severity: 'warning',
        message: `Scene ${idx + 1}: ${qCheck.reason}`,
        suggestion: 'Gunakan Perbaiki Presisi Otomatis untuk mengekstrak query visual Inggris yang sinkron.',
      });
    }
    if (!sc.visualPrompt?.trim()) {
      visualPenalty += 6;
      issues.push({
        sceneId: sc.id,
        sceneIndex: idx,
        category: 'visual',
        severity: 'info',
        message: `Scene ${idx + 1}: deskripsi prompt ilustrasi AI belum terisi.`,
        suggestion: 'Perbaiki otomatis akan melengkapi visualPrompt sesuai narasi adegan.',
      });
    }

    // 3. Structure & retention checks
    if (idx === 0 && words > 22) {
      structurePenalty += 14;
      issues.push({
        sceneId: sc.id,
        sceneIndex: idx,
        category: 'structure',
        severity: 'warning',
        message: `Scene 1 (Hook) terlalu panjang (${words} kata). Hook ideal <= 20 kata agar 3 detik pertama langsung mengikat.`,
        suggestion: 'Ringkas Hook menjadi 1 kalimat tajam tanpa pengantar basa-basi.',
      });
    }
    if (
      /^(selamat datang|halo semuanya|hai guys|pada video kali ini|welcome back|hello everyone|hey guys)/i.test(
        narration
      )
    ) {
      structurePenalty += 10;
      issues.push({
        sceneId: sc.id,
        sceneIndex: idx,
        category: 'structure',
        severity: 'warning',
        message: `Scene ${idx + 1} dimulai dengan basa-basi pembuka yang menurunkan retensi.`,
        suggestion: 'Hapus sapaan pembuka dan langsung masuk ke poin inti.',
      });
    }
    if (words > maxWordsPerScene) {
      structurePenalty += 8;
      issues.push({
        sceneId: sc.id,
        sceneIndex: idx,
        category: 'structure',
        severity: 'info',
        message: `Scene ${idx + 1} berisi ${words} kata (cukup padat untuk satu visual).`,
        suggestion: 'Pecah menjadi 2 beat adegan agar pergantian visual lebih dinamis.',
      });
    }

    // Duplicate narration check against previous scenes
    for (let j = 0; j < idx; j += 1) {
      const prevNarr = scenes[j]?.narration || '';
      if (narration.length > 25 && prevNarr.length > 25 && jaccardSimilarity(narration, prevNarr) > 0.72) {
        structurePenalty += 12;
        issues.push({
          sceneId: sc.id,
          sceneIndex: idx,
          category: 'structure',
          severity: 'warning',
          message: `Scene ${idx + 1} terlalu mirip dengan Scene ${j + 1} (repetitif).`,
          suggestion: 'Ubah sudut pandang atau tambahkan fakta baru agar penonton tidak bosan.',
        });
        break;
      }
    }
  });

  // Total duration drift check against targetDurationSec
  const targetDur = Math.max(10, project.targetDurationSec || 45);
  const voiceDriftRatio = Math.abs(estimatedVoiceSec - targetDur) / targetDur;
  if (voiceDriftRatio > 0.35) {
    durationPenalty += 16;
    issues.push({
      category: 'duration',
      severity: 'warning',
      message: `Estimasi total voiceover (±${Math.round(estimatedVoiceSec)}d) meleset cukup jauh dari target ${targetDur}d.`,
      suggestion:
        estimatedVoiceSec < targetDur
          ? 'Tambahkan poin fakta atau segmen penjelas agar durasi sesuai target.'
          : 'Padatkan kalimat atau pecah ulang durasi target proyek.',
    });
  }

  // Topic alignment check
  if (topicWords.length > 0) {
    const narrationLower = allNarrationText.toLowerCase();
    const matchedTopicWords = topicWords.filter((kw) => narrationLower.includes(kw));
    const ratio = matchedTopicWords.length / topicWords.length;
    if (ratio < 0.35) {
      topicPenalty += 28;
      issues.push({
        category: 'topic',
        severity: 'warning',
        message: `Keterkaitan naskah dengan kata kunci topik "${project.topic}" masih lemah (${Math.round(ratio * 100)}%).`,
        suggestion: 'Pastikan istilah inti topik disebut eksplisit di Hook & segmen isi.',
      });
    } else if (ratio < 0.6) {
      topicPenalty += 10;
      issues.push({
        category: 'topic',
        severity: 'info',
        message: `Beberapa kata kunci topik belum muncul merata di dalam naskah.`,
        suggestion: 'Tambahkan detail spesifik dari topik agar konteks audio semakin tajam.',
      });
    }
  }

  // Factual / consensus source overlap check if research or source text is present
  const strictSync = project.researchObservation?.strictSyncScore;
  if (typeof strictSync === 'number' && strictSync < 60) {
    topicPenalty += 12;
    issues.push({
      category: 'topic',
      severity: 'warning',
      message: `Skor konsensus riset web baru ${strictSync}% (di bawah standar ketepatan 60%).`,
      suggestion: 'Klik Observasi Multi-Search ulang dengan kata kunci lebih spesifik agar sumber Tier-1 terkonfirmasi.',
    });
  }
  const verifiedFacts = project.researchObservation?.verifiedFacts;
  const consensusCorpus =
    verifiedFacts && verifiedFacts.length > 0
      ? verifiedFacts
          .filter((vf) => vf.consensusLevel === 'high' || vf.consensusLevel === 'medium')
          .map((vf) => vf.text)
          .join(' ')
      : factCorpus;
  const consensusKeywords = extractKeywords(consensusCorpus);
  if (consensusKeywords.length >= 6) {
    const narrationLower = allNarrationText.toLowerCase();
    const factMatches = consensusKeywords.filter((kw) => narrationLower.includes(kw)).length;
    const factRatio = factMatches / Math.min(20, consensusKeywords.length);
    if (factRatio < 0.2) {
      topicPenalty += 18;
      issues.push({
        category: 'topic',
        severity: 'warning',
        message: 'Naskah belum banyak menyerap klaim terkoroborasi dari konsensus riset web.',
        suggestion: 'Sisipkan poin fakta berkonsensus tinggi atau generate ulang naskah berbasis sumber.',
      });
    }
  }

  // CTA check
  const lastScene = scenes[scenes.length - 1];
  const hasCta =
    Boolean(project.ctaText?.trim()) ||
    /\b(subscribe|komen|komentar|follow|bagikan|share|like|simpan|save|pendapat)\b/i.test(
      lastScene?.narration || ''
    );
  if (!hasCta) {
    structurePenalty += 10;
    issues.push({
      sceneId: lastScene?.id,
      sceneIndex: scenes.length - 1,
      category: 'structure',
      severity: 'info',
      message: 'Belum terdeteksi ajakan interaksi (CTA) di penutup video.',
      suggestion: 'Tambahkan CTA pertanyaan komentar atau ajakan follow/subscribe di Scene terakhir.',
    });
  }

  const durationScore = Math.max(20, Math.min(100, 100 - durationPenalty));
  const topicScore = Math.max(20, Math.min(100, 100 - topicPenalty));
  const visualSyncScore = Math.max(20, Math.min(100, 100 - visualPenalty));
  const structureScore = Math.max(20, Math.min(100, 100 - structurePenalty));

  const overallScore = Math.round(
    durationScore * 0.28 + topicScore * 0.27 + visualSyncScore * 0.25 + structureScore * 0.2
  );

  return {
    overallScore,
    durationScore,
    topicScore,
    visualSyncScore,
    structureScore,
    totalWords,
    estimatedVoiceSec: Math.round(estimatedVoiceSec * 10) / 10,
    configuredDurationSec: Math.round(configuredDurationSec * 10) / 10,
    targetDurationSec: targetDur,
    issues,
  };
}

export function autoFixScriptPrecision(project: ScriptProject): {
  project: ScriptProject;
  fixedCount: number;
  summary: string[];
} {
  const topic = (project.topic || project.selectedTitle || 'Topik Video').trim();
  const topicEn = extractEnglishVisualQuery(topic);
  const isEnglish = project.language === 'English';
  const maxWordsPerScene = project.aspectRatio === '9:16' ? 36 : 52;
  const summary: string[] = [];
  let fixedCount = 0;

  let working: SceneSegment[] = [];

  for (let i = 0; i < project.scenes.length; i += 1) {
    const sc = project.scenes[i];
    let narration = (sc.narration || '').trim();

    // Strip filler intros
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
      fixedCount += 1;
      summary.push('Basa-basi pembuka dihapus');
    }

    // Tighten Hook scene if > 22 words
    if (i === 0) {
      const wordsArr = narration.split(/\s+/).filter(Boolean);
      if (wordsArr.length > 22) {
        const firstSent = narration.split(/(?<=[.!?])\s+/)[0]?.trim() || '';
        const firstWords = firstSent.split(/\s+/).filter(Boolean);
        if (firstWords.length >= 6 && firstWords.length <= 20) {
          narration = firstSent;
        } else {
          narration = `${wordsArr.slice(0, 18).join(' ').replace(/[,:;]+$/, '')}!`;
        }
        fixedCount += 1;
        summary.push('Hook pembuka diringkas agar tajam di 3 detik awal');
      }
    }

    const wordsCount = narration.split(/\s+/).filter(Boolean).length;

    // Split overly dense unvoiced beats
    if (!sc.audioDataUrl && wordsCount > maxWordsPerScene) {
      const sentences = narration
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (sentences.length >= 2) {
        const mid = Math.ceil(sentences.length / 2);
        const partA = sentences.slice(0, mid).join(' ');
        const partB = sentences.slice(mid).join(' ');
        const wordsA = partA.split(/\s+/).filter(Boolean).length;
        const wordsB = partB.split(/\s+/).filter(Boolean).length;
        const qA = extractEnglishVisualQuery(`${partA} ${sc.visualHint || ''}`, topicEn);
        const qB = extractEnglishVisualQuery(`${partB} ${sc.visualHint || ''}`, topicEn);

        working.push({
          ...sc,
          narration: partA,
          durationSec: Math.max(4, Math.round(wordsA / WORDS_PER_SEC + 0.5)),
          visualSearchQuery: qA,
          visualKeywordTags: qA.split(/\s+/).slice(0, 5),
          visualPrompt:
            sc.visualPrompt?.trim() ||
            `${project.visualStyle} scene depicting ${qA}, crisp documentary detail, zero text`,
        });
        working.push({
          ...sc,
          id: `${sc.id}-split-${Date.now().toString().slice(-4)}`,
          title: `${sc.title} (Lanjutan)`,
          narration: partB,
          durationSec: Math.max(4, Math.round(wordsB / WORDS_PER_SEC + 0.5)),
          visualSearchQuery: qB,
          visualKeywordTags: qB.split(/\s+/).slice(0, 5),
          visualPrompt: `${project.visualStyle} scene depicting ${qB}, natural lighting, zero text`,
          imageDataUrl: undefined,
          videoDataUrl: undefined,
          videoBlob: undefined,
        });
        fixedCount += 1;
        summary.push(`Segmen padat (${sc.title}) dipecah menjadi 2 beat visual`);
        continue;
      }
    }

    // Precision WPM duration sync (skip overriding baked audio duration)
    const targetDur = sc.audioDurationSec
      ? Math.max(1.5, Math.round(sc.audioDurationSec * 10) / 10)
      : Math.max(i === 0 ? 3 : 4, Math.round(wordsCount / WORDS_PER_SEC + 0.5));

    if (Math.abs(targetDur - (sc.durationSec || 0)) >= 1) {
      fixedCount += 1;
    }

    // Repair visualSearchQuery & visualPrompt
    const qValidation = isValidEnglishVisualQuery(
      sc.visualSearchQuery || '',
      narration,
      topic
    );
    const nextSearchQuery = qValidation.valid
      ? sc.visualSearchQuery!.trim()
      : extractEnglishVisualQuery(`${narration} ${sc.visualHint || ''}`, topicEn);

    if (!qValidation.valid) {
      fixedCount += 1;
      summary.push(`Query visual Scene ${working.length + 1} disinkronkan ke "${nextSearchQuery}"`);
    }

    const nextVisualPrompt =
      sc.visualPrompt?.trim() ||
      `${project.visualStyle} cinematic composition clearly illustrating ${nextSearchQuery} for ${topicEn}, sharp detail, zero embedded text`;

    if (!sc.visualPrompt?.trim()) {
      fixedCount += 1;
    }

    working.push({
      ...sc,
      narration,
      durationSec: targetDur,
      visualSearchQuery: nextSearchQuery,
      visualKeywordTags: nextSearchQuery.split(/\s+/).slice(0, 5),
      visualPrompt: nextVisualPrompt,
      visualHint: sc.visualHint?.trim() || `Ilustrasi spesifik untuk: ${nextSearchQuery}`,
    });
  }

  const hookHeadline =
    project.hookHeadline?.trim() || (isEnglish ? 'WAIT FOR THIS!' : 'JARANG ORANG TAHU!');
  const ctaText =
    project.ctaText?.trim() ||
    (isEnglish ? 'Comment & Follow for more!' : 'Tulis pendapatmu di komentar & Subscribe!');

  if (summary.length === 0 && fixedCount > 0) {
    summary.push('Durasi WPM & prompt visual seluruh segmen diselaraskan');
  }

  return {
    project: {
      ...project,
      hookHeadline,
      ctaText,
      scenes: working,
    },
    fixedCount,
    summary: Array.from(new Set(summary)).slice(0, 4),
  };
}

export async function validateScriptWithFreeAi(
  project: ScriptProject,
  config: StudioConfig
): Promise<string[]> {
  const localReport = validateScriptPrecision(project);
  const sceneLines = project.scenes
    .map(
      (s, i) =>
        `${i + 1}. [${s.durationSec}s | visual: "${s.visualSearchQuery || '-'}"] ${s.narration}`
    )
    .join('\n');

  const factsNote = project.researchObservation?.keyFacts?.length
    ? `\nFakta referensi:\n- ${project.researchObservation.keyFacts.slice(0, 5).join('\n- ')}`
    : '';

  const prompt = `Anda editor naskah video dokumenter & FYP berbahasa Indonesia.
Audit presisi naskah berikut terhadap topik, akurasi fakta, ritme bicara, dan kecocokan visual:
- Topik: "${project.topic}"
- Target durasi: ${project.targetDurationSec} detik (${project.aspectRatio})
${factsNote}
Naskah per segmen:
${sceneLines}

Berikan 3 sampai 5 catatan audit yang ringkas, spesifik menyebut nomor segmen jika ada yang melenceng atau visualnya kurang tepat.
Kembalikan HANYA JSON valid:
{ "notes": ["Catatan 1...", "Catatan 2...", "Catatan 3..."] }`;

  try {
    const out = await callBestAi(config, {
      prompt,
      jsonMode: true,
      useSearch: false,
    });
    const cleaned = out.text.trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match ? match[0] : cleaned) as { notes?: string[] };
    if (Array.isArray(parsed.notes) && parsed.notes.length > 0) {
      return parsed.notes.map((n) => String(n).trim()).filter(Boolean).slice(0, 5);
    }
  } catch {
    // Graceful deterministic fallback below (100% free & always returns helpful audit notes)
  }

  const fallbackNotes: string[] = [
    `Skor presisi keseluruhan ${localReport.overallScore}/100: estimasi suara ±${localReport.estimatedVoiceSec}d untuk ${localReport.totalWords} kata (target ${localReport.targetDurationSec}d).`,
    ...localReport.issues.slice(0, 3).map((iss) => `${iss.message} -> ${iss.suggestion}`),
  ];
  if (localReport.issues.length === 0) {
    fallbackNotes.push(
      'Seluruh segmen memiliki narasi, kata kunci visual berbahasa Inggris, dan rasio kata/durasi yang seimbang.'
    );
  }
  return fallbackNotes;
}
