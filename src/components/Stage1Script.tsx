import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileText,
  Flame,
  Globe,
  Loader2,
  Mic,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { analyzeFypReadiness, optimizeProjectLocallyForFyp } from '../services/fypAnalyzer';
import { buildViralTemplateFallback } from '../services/geminiClient';
import { AI_PROVIDER_OPTIONS, generateScriptWithBestAi } from '../services/multiAiClient';
import { researchTopicKnowledge } from '../services/knowledgeClient';
import {
  autoFixScriptPrecision,
  validateScriptPrecision,
  validateScriptWithFreeAi,
} from '../services/scriptValidator';
import { extractTextFromDocumentFile, extractTextFromUrl } from '../services/sourceExtractor';
import {
  AiProvider,
  AspectRatio,
  SceneSegment,
  ScriptProject,
  SeoPackage,
  StudioConfig,
} from '../types/studio';

interface Stage1ScriptProps {
  project: ScriptProject;
  seo?: SeoPackage;
  config: StudioConfig;
  onUpdateConfig?: (updater: (prev: StudioConfig) => StudioConfig) => void;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onUpdateSeo?: (seo: SeoPackage) => void;
  onOpenSettings: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  onNextStage: () => void;
}

const TONE_OPTIONS = [
  'Edukatif & Jelas',
  'Storytelling Emosional',
  'Dokumenter Profesional',
  'Santai & Komunikatif',
  'Berita & Fakta Cepat',
  'Inspiratif & Motivasi',
];

const DURATION_OPTIONS = [
  { label: '30 detik (Shorts)', value: 30 },
  { label: '45 detik (Shorts FYP)', value: 45 },
  { label: '60 detik (1 menit)', value: 60 },
  { label: '90 detik (1.5 menit)', value: 90 },
  { label: '180 detik (3 menit)', value: 180 },
  { label: '300 detik (5 menit)', value: 300 },
];

export const Stage1Script: React.FC<Stage1ScriptProps> = ({
  project,
  seo,
  config,
  onUpdateConfig,
  onUpdateProject,
  onUpdateSeo,
  onOpenSettings,
  onNotify,
  onNextStage,
}) => {
  const [isGenerating, setIsGenerating] = useState(false);
  const [isObserving, setIsObserving] = useState(false);
  const [isValidatingAi, setIsValidatingAi] = useState(false);
  const [aiAuditNotes, setAiAuditNotes] = useState<string[] | null>(null);
  const [articleUrlInput, setArticleUrlInput] = useState(project.sourceUrl || '');
  const [isExtractingSource, setIsExtractingSource] = useState(false);

  const totalEstimatedSec = project.scenes.reduce((acc, s) => acc + (Number(s.durationSec) || 0), 0);
  const fypAudit = useMemo(() => analyzeFypReadiness(project, seo), [project, seo]);
  const precisionReport = useMemo(() => validateScriptPrecision(project), [project]);

  const handleExtractFromUrl = async () => {
    if (!articleUrlInput.trim()) {
      onNotify('warning', 'Tempel tautan artikel atau blog yang ingin dijadikan video.');
      return;
    }
    setIsExtractingSource(true);
    try {
      const doc = await extractTextFromUrl(articleUrlInput);
      onUpdateProject((prev) => ({
        ...prev,
        topic: prev.topic.trim() ? prev.topic : doc.title,
        sourceUrl: doc.sourceUrl || articleUrlInput.trim(),
        sourceTextContext: doc.text,
      }));
      onNotify(
        'success',
        `Artikel "${doc.title}" berhasil diekstrak (${doc.wordCount} kata). Klik Generate Naskah atau Template Manual!`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengekstrak link artikel.');
    } finally {
      setIsExtractingSource(false);
    }
  };

  const handleUploadDocument = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsExtractingSource(true);
    try {
      const doc = await extractTextFromDocumentFile(file);
      onUpdateProject((prev) => ({
        ...prev,
        topic: prev.topic.trim() ? prev.topic : doc.title,
        sourceUrl: undefined,
        sourceTextContext: doc.text,
      }));
      onNotify(
        'success',
        `Dokumen "${file.name}" terbaca (${doc.wordCount} kata${doc.pageCount ? ` · ${doc.pageCount} hal` : ''}). Klik Generate Naskah!`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membaca file PDF/TXT.');
    } finally {
      setIsExtractingSource(false);
    }
  };

  const handleOptimizeFyp = () => {
    if (project.scenes.length === 0) {
      onNotify('warning', 'Buat atau generate segmen naskah terlebih dahulu.');
      return;
    }
    const beforeScore = fypAudit.overallScore;
    const { project: optimized, seo: optimizedSeo, changesSummary } = optimizeProjectLocallyForFyp(
      project,
      seo
    );
    const afterAudit = analyzeFypReadiness(optimized, optimizedSeo);
    onUpdateProject(() => optimized);
    onUpdateSeo?.(optimizedSeo);
    const summaryNote =
      changesSummary.length > 0 ? ` (${changesSummary.slice(0, 2).join(', ')})` : '';
    onNotify(
      'success',
      `Optimasi FYP selesai: skor ${beforeScore} -> ${afterAudit.overallScore}/100!${summaryNote}`
    );
  };

  const handleAutoFixPrecision = () => {
    if (project.scenes.length === 0) {
      onNotify('warning', 'Buat segmen naskah terlebih dahulu sebelum validasi.');
      return;
    }
    const beforeScore = precisionReport.overallScore;
    const { project: fixedProject, fixedCount, summary } = autoFixScriptPrecision(project);
    const afterReport = validateScriptPrecision(fixedProject);
    onUpdateProject(() => fixedProject);
    if (fixedCount === 0 && afterReport.overallScore === beforeScore) {
      onNotify('info', `Naskah sudah presisi (${afterReport.overallScore}/100). Tidak ada perbaikan mendesak.`);
      return;
    }
    onNotify(
      'success',
      `Presisi naskah ditingkatkan ${beforeScore} -> ${afterReport.overallScore}/100${
        summary.length ? ` (${summary.slice(0, 2).join('; ')})` : ''
      }.`
    );
  };

  const handleRunAiPrecisionCheck = async () => {
    if (project.scenes.length === 0) {
      onNotify('warning', 'Tambahkan minimal 1 segmen naskah terlebih dahulu.');
      return;
    }
    setIsValidatingAi(true);
    try {
      const notes = await validateScriptWithFreeAi(project, config);
      setAiAuditNotes(notes);
      onNotify('success', `Validasi presisi mendalam selesai (${notes.length} catatan audit).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menjalankan cek AI.');
    } finally {
      setIsValidatingAi(false);
    }
  };

  const handleGenerateScript = async () => {
    if (!project.topic.trim() && !project.sourceTextContext?.trim()) {
      onNotify('warning', 'Tuliskan topik, tempel link artikel, atau unggah PDF terlebih dahulu.');
      return;
    }

    setIsGenerating(true);
    try {
      const cleanTopic = project.topic.trim() || 'Ringkasan Artikel & Dokumen';
      const aiOptions = {
        aiProvider: config.aiProvider || 'auto',
        openaiApiKey: config.openaiApiKey,
        claudeApiKey: config.claudeApiKey,
      };
      const knowledge = project.sourceTextContext?.trim()
        ? undefined
        : await researchTopicKnowledge(
            cleanTopic,
            project.language,
            config.geminiApiKey,
            aiOptions
          ).catch(() => undefined);

      const result = await generateScriptWithBestAi({
        config,
        topic: cleanTopic,
        aspectRatio: project.aspectRatio,
        targetDurationSec: project.targetDurationSec,
        tone: project.tone,
        language: project.language,
        knowledge,
        dialogueMode: Boolean(project.dialogueMode),
        sourceContent: project.sourceTextContext?.trim()
          ? {
              title: cleanTopic,
              text: project.sourceTextContext,
              url: project.sourceUrl,
            }
          : undefined,
      });

      onUpdateProject((prev) => ({
        ...prev,
        titleOptions: result.titleOptions,
        selectedTitle: result.titleOptions[0] || cleanTopic,
        hookHeadline: result.hookHeadline,
        thumbnailText: result.thumbnailText,
        ctaText: result.ctaText,
        knowledgeSummary: result.knowledgeSummary,
        references: result.references,
        researchObservation: result.researchObservation || knowledge?.observation || prev.researchObservation,
        scenes: result.scenes,
      }));
      const brainTag = result.aiProviderUsed ? ` via ${result.aiProviderUsed}` : '';
      onNotify('success', `Naskah faktual FYP berhasil dibuat${brainTag} (${result.scenes.length} segmen adegan).`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal membuat naskah.';
      onNotify('error', message);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRunObservation = async () => {
    const cleanTopic = project.topic.trim();
    if (!cleanTopic) {
      onNotify('warning', 'Isi topik video terlebih dahulu untuk melakukan observasi lintas mesin pencari.');
      return;
    }
    setIsObserving(true);
    try {
      const kb = await researchTopicKnowledge(cleanTopic, project.language, config.geminiApiKey, {
        aiProvider: config.aiProvider || 'auto',
        openaiApiKey: config.openaiApiKey,
        claudeApiKey: config.claudeApiKey,
      });
      onUpdateProject((prev) => ({
        ...prev,
        knowledgeSummary: kb.summary || prev.knowledgeSummary,
        references: kb.references.length > 0 ? kb.references : prev.references,
        researchObservation: kb.observation || prev.researchObservation,
      }));
      const count = kb.references.length;
      const enginesCount = kb.observation?.enginesResponded.length || 0;
      onNotify(
        count > 0 ? 'success' : 'info',
        count > 0
          ? `Observasi selesai: ${count} sumber terverifikasi dari ${enginesCount} mesin pencari global + konsensus AI.`
          : 'Observasi selesai, coba perluas kata kunci topik untuk hasil lebih banyak.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menjalankan observasi multi-search.');
    } finally {
      setIsObserving(false);
    }
  };

  const handleInsertFactAsScene = (factText: string, idx: number) => {
    const cleanFact = factText.trim();
    if (!cleanFact) return;
    onUpdateProject((prev) => ({
      ...prev,
      scenes: [
        ...prev.scenes,
        {
          id: `scene-fact-${Date.now()}-${idx}`,
          title: `Fakta Riset #${idx + 1}`,
          narration: cleanFact,
          durationSec: Math.max(5, Math.min(12, Math.round(cleanFact.split(/\s+/).length / 2.4) + 2)),
          visualHint: `Data graphic & documentary footage illustrating: ${cleanFact.slice(0, 90)}`,
          visualPrompt: '',
          role: 'body',
        },
      ],
    }));
    onNotify('success', `Fakta #${idx + 1} ditambahkan sebagai segmen adegan baru.`);
  };

  const handleCreateManualTemplate = async () => {
    setIsGenerating(true);
    try {
      const cleanTopic = project.topic.trim();
      const knowledge =
        cleanTopic && !project.sourceTextContext?.trim()
          ? await researchTopicKnowledge(cleanTopic, project.language, config.geminiApiKey, {
              aiProvider: config.aiProvider || 'auto',
              openaiApiKey: config.openaiApiKey,
              claudeApiKey: config.claudeApiKey,
            }).catch(() => undefined)
          : undefined;
      const fallback = buildViralTemplateFallback({
        topic: cleanTopic || 'Ringkasan Dokumen',
        aspectRatio: project.aspectRatio,
        targetDurationSec: project.targetDurationSec,
        language: project.language,
        knowledge,
        dialogueMode: Boolean(project.dialogueMode),
        sourceContent: project.sourceTextContext?.trim()
          ? {
              title: cleanTopic || undefined,
              text: project.sourceTextContext,
              url: project.sourceUrl,
            }
          : undefined,
      });

      onUpdateProject((prev) => ({
        ...prev,
        titleOptions: fallback.titleOptions,
        selectedTitle: fallback.titleOptions[0] || prev.topic,
        hookHeadline: fallback.hookHeadline,
        thumbnailText: fallback.thumbnailText,
        ctaText: fallback.ctaText,
        knowledgeSummary: fallback.knowledgeSummary,
        references: fallback.references,
        researchObservation: fallback.researchObservation || knowledge?.observation || prev.researchObservation,
        scenes: fallback.scenes,
      }));
      onNotify(
        'info',
        project.sourceTextContext?.trim()
          ? 'Naskah otomatis dirangkum dari artikel/PDF tanpa kuota Gemini API.'
          : knowledge?.references.length
          ? `Naskah faktual dibuat dari ${knowledge.references.length} referensi multi-search tanpa kuota Gemini API.`
          : 'Template FYP (Hook + Value + CTA Subscribe) dibuat tanpa memakai kuota Gemini API.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const updateScene = (id: string, patch: Partial<SceneSegment>) => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const addScene = () => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: [
        ...prev.scenes,
        {
          id: `scene-${Date.now()}`,
          title: `Scene ${prev.scenes.length + 1}`,
          narration: '',
          durationSec: 8,
          visualHint: '',
          visualPrompt: '',
        },
      ],
    }));
  };

  const deleteScene = (id: string) => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.filter((s) => s.id !== id),
    }));
  };

  const moveScene = (index: number, direction: -1 | 1) => {
    onUpdateProject((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.scenes.length) return prev;
      const copy = [...prev.scenes];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return { ...prev, scenes: copy };
    });
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">Tahap 01 · Ideation & Script Generator</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Rancang Konsep & Naskah Video
          </h1>
        </div>
        <div className="flex items-center gap-4 text-xs text-[#9AA4B2] font-mono-tabular">
          <span>
            Otak AI:{' '}
            {AI_PROVIDER_OPTIONS.find((o) => o.id === (config.aiProvider || 'auto'))?.label || 'Auto Gratis'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{project.scenes.length} segmen</span>
          <span aria-hidden="true">·</span>
          <span>Total {totalEstimatedSec}s</span>
        </div>
      </div>

      {/* Input Configuration Grid */}
      <section className="rounded-xl border border-white/10 bg-[#121722] p-6">
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="lg:col-span-12">
            <label htmlFor="video-topic" className="mb-2 block text-sm font-medium text-[#E6E9EF]">
              Topik / Ide Utama Video
            </label>
            <textarea
              id="video-topic"
              rows={2}
              value={project.topic}
              onChange={(e) => onUpdateProject((prev) => ({ ...prev, topic: e.target.value }))}
              placeholder="Contoh: 5 kebiasaan pagi sederhana untuk meningkatkan fokus kerja tanpa kopi berlebihan"
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-4 py-3 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
            />
          </div>

          {/* 1-Click Link Artikel / Blog & PDF Importer */}
          <div className="lg:col-span-12 rounded-lg border border-white/10 bg-[#0B0E14] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Globe className="h-4 w-4 text-[#E5484D]" />
                <span>Konversi Link Artikel / Blog atau File PDF/TXT ke Naskah (1-Klik)</span>
              </div>
              {project.sourceTextContext && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      sourceUrl: undefined,
                      sourceTextContext: undefined,
                    }))
                  }
                  className="inline-flex items-center gap-1 text-[11px] text-[#9AA4B2] hover:text-white whitespace-nowrap"
                >
                  <X className="h-3 w-3" />
                  Hapus Sumber Teks
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="url"
                aria-label="URL Artikel atau Blog"
                disabled={isExtractingSource || isGenerating}
                value={articleUrlInput}
                onChange={(e) => setArticleUrlInput(e.target.value)}
                placeholder="https://id.wikipedia.org/wiki/... atau tautan artikel blog..."
                className="flex-1 min-w-[220px] rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
              />
              <button
                type="button"
                disabled={isExtractingSource || isGenerating}
                onClick={handleExtractFromUrl}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5484D]/50 bg-[#E5484D]/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#E5484D]/30 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isExtractingSource ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5 text-[#E5484D]" />}
                Ekstrak Link
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0">
                <Upload className="h-3.5 w-3.5 text-[#E5484D]" />
                Impor PDF / TXT
                <input
                  type="file"
                  accept=".pdf,.txt,.md,application/pdf,text/plain"
                  disabled={isExtractingSource || isGenerating}
                  onChange={handleUploadDocument}
                  className="hidden"
                />
              </label>
            </div>

            {project.sourceTextContext && (
              <p className="text-[11px] text-emerald-300 font-mono-tabular">
                Sumber aktif: {project.sourceTextContext.split(/\s+/).filter(Boolean).length} kata siap dirangkum menjadi segmen video.
              </p>
            )}
          </div>

          <div className="lg:col-span-3">
            <span className="mb-2 block text-sm font-medium text-[#E6E9EF]">Rasio Video</span>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-1">
              {(['16:9', '9:16'] as AspectRatio[]).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => onUpdateProject((prev) => ({ ...prev, aspectRatio: ratio }))}
                  className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    project.aspectRatio === ratio
                      ? 'bg-[#181E2C] text-white border border-white/15'
                      : 'text-[#9AA4B2] hover:text-white'
                  }`}
                >
                  {ratio === '16:9' ? '16:9 YouTube' : '9:16 Shorts'}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="target-duration" className="mb-2 block text-sm font-medium text-[#E6E9EF]">
              Estimasi Durasi
            </label>
            <select
              id="target-duration"
              value={project.targetDurationSec}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  targetDurationSec: Number(e.target.value),
                }))
              }
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
            >
              {DURATION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="script-tone" className="mb-2 block text-sm font-medium text-[#E6E9EF]">
              Gaya Bahasa
            </label>
            <select
              id="script-tone"
              value={project.tone}
              onChange={(e) => onUpdateProject((prev) => ({ ...prev, tone: e.target.value }))}
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
            >
              {TONE_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="script-lang" className="mb-2 block text-sm font-medium text-[#E6E9EF]">
              Bahasa Naskah
            </label>
            <select
              id="script-lang"
              value={project.language}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  language: e.target.value as ScriptProject['language'],
                }))
              }
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
            >
              <option value="Bahasa Indonesia">Bahasa Indonesia</option>
              <option value="English">English</option>
              <option value="Bilingual (ID + EN)">Bilingual (ID + EN)</option>
            </select>
          </div>

          <div className="lg:col-span-12">
            <label className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] px-4 py-2.5 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <Mic className="h-4 w-4 text-[#E5484D] shrink-0" />
                <div>
                  <span className="block text-xs font-semibold text-white">
                    Mode Dialog 2 Suara (Podcast Host A &amp; Host B)
                  </span>
                  <span className="block text-[11px] text-[#9AA4B2]">
                    Naskah disusun sebagai percakapan bergantian antar 2 karakter suara berbeda di Tahap 2 Voiceover.
                  </span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(project.dialogueMode)}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    dialogueMode: e.target.checked,
                    scenes: prev.scenes.map((sc, sIdx) => ({
                      ...sc,
                      speakerRole: e.target.checked
                        ? sc.speakerRole || (sIdx % 2 === 0 ? 'A' : 'B')
                        : undefined,
                    })),
                  }))
                }
                className="h-4 w-4 accent-[#E5484D] shrink-0"
              />
            </label>
          </div>
          <div className="lg:col-span-12 grid gap-3 sm:grid-cols-[1fr_auto] items-end rounded-lg border border-white/10 bg-[#0B0E14] p-3.5">
            <div>
              <label htmlFor="stage1-ai-provider" className="mb-1.5 block text-xs font-semibold text-white">
                Otak AI Naskah &amp; Riset (100% Gratis Tanpa Wajib Key)
              </label>
              <select
                id="stage1-ai-provider"
                disabled={isGenerating}
                value={config.aiProvider || 'auto'}
                onChange={(e) => {
                  const next = e.target.value as AiProvider;
                  onUpdateConfig?.((prev) => ({ ...prev, aiProvider: next }));
                }}
                className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                {AI_PROVIDER_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label} — {opt.description}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-[#E6E9EF] hover:bg-white/10 whitespace-nowrap"
            >
              Atur Key Gemini / ChatGPT / Claude
            </button>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={isObserving || isGenerating}
              onClick={handleRunObservation}
              className="inline-flex items-center gap-2 rounded-lg border border-sky-400/35 bg-sky-500/10 px-4 py-2.5 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/20 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {isObserving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Mengobservasi Mesin Pencari...
                </>
              ) : (
                <>
                  <Search className="h-3.5 w-3.5 text-sky-300" />
                  Observasi Riset Multi-Search
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isGenerating}
              onClick={handleCreateManualTemplate}
              className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#181E2C] px-4 py-2.5 text-sm font-medium text-[#E6E9EF] transition-colors hover:bg-white/10 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <FileText className="h-4 w-4 text-[#9AA4B2]" />
              Template Riset Lokal
            </button>
          </div>

          <button
            type="button"
            disabled={isGenerating}
            onClick={handleGenerateScript}
            className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Menyusun Naskah...
              </>
            ) : (
              <>
                <Wand2 className="h-4 w-4" />
                Generate Naskah Multi-AI (Gratis)
              </>
            )}
          </button>
        </div>
      </section>

      {(project.researchObservation || (project.references && project.references.length > 0)) && (
        <section className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#E5484D]" />
              <h2 className="text-sm font-semibold text-white">
                Observasi Data &amp; Referensi Multi-Search Dunia
              </h2>
              {typeof project.researchObservation?.strictSyncScore === 'number' && (
                <span
                  className={`rounded-md px-2 py-0.5 font-mono-tabular text-[11px] font-semibold ${
                    project.researchObservation.strictSyncScore >= 75
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : project.researchObservation.strictSyncScore >= 50
                        ? 'bg-amber-500/20 text-amber-200'
                        : 'bg-red-500/20 text-red-200'
                  }`}
                >
                  Sinkron Fakta {project.researchObservation.strictSyncScore}%
                </span>
              )}
            </div>
            {project.researchObservation && (
              <p className="text-xs font-mono-tabular text-[#9AA4B2]">
                {project.researchObservation.enginesResponded.length} mesin merespons ·{' '}
                {project.researchObservation.uniqueDomains.length} domain unik ·{' '}
                {project.researchObservation.corroboratedFactCount ?? 0} terkoroborasi ·{' '}
                {project.researchObservation.tier1Count ?? 0} Tier-1 ·{' '}
                {project.researchObservation.rejectedOffTopicCount ?? 0} off-topic disaring
              </p>
            )}
          </div>

          {project.researchObservation?.enginesResponded.length ? (
            <div className="space-y-1.5 text-xs text-[#9AA4B2]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>
                  Mesin pencari aktif:{' '}
                  <span className="font-mono-tabular text-[#E6E9EF]">
                    {project.researchObservation.enginesResponded.join(' · ')}
                  </span>
                  {project.researchObservation.aiConsensusProvider && (
                    <span className="ml-2 text-emerald-300">
                      · Konsensus AI: {project.researchObservation.aiConsensusProvider}
                    </span>
                  )}
                </p>
                {project.researchObservation.researchStandard && (
                  <span className="text-[11px] font-medium text-emerald-300">
                    {project.researchObservation.researchStandard}
                  </span>
                )}
              </div>
              {(project.researchObservation.consensusStandardsPassed?.length ||
                project.researchObservation.consensusModels?.length) && (
                <p className="text-[11px] text-[#9AA4B2]">
                  {project.researchObservation.consensusStandardsPassed?.length
                    ? `Standar lolos: ${project.researchObservation.consensusStandardsPassed.join(' · ')}`
                    : ''}
                  {project.researchObservation.consensusModels?.length
                    ? `${project.researchObservation.consensusStandardsPassed?.length ? ' · ' : ''}Model: ${project.researchObservation.consensusModels.join(' · ')}`
                    : ''}
                </p>
              )}
            </div>
          ) : null}

          {((project.researchObservation?.verifiedFacts &&
            project.researchObservation.verifiedFacts.length > 0) ||
            (project.researchObservation?.keyFacts &&
              project.researchObservation.keyFacts.length > 0)) && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-white">
                Poin Fakta Konsensus Terverifikasi (Klik untuk Sisipkan ke Naskah)
              </p>
              <div className="grid gap-2 md:grid-cols-2">
                {(project.researchObservation?.verifiedFacts &&
                project.researchObservation.verifiedFacts.length > 0
                  ? project.researchObservation.verifiedFacts.slice(0, 6)
                  : (project.researchObservation?.keyFacts || []).slice(0, 6).map((fact) => ({
                      text: fact,
                      citationTags: [],
                      corroboratedBy: [],
                      authorityTier: 'tier2' as const,
                      consensusLevel: 'medium' as const,
                    }))
                ).map((item, fIdx) => (
                  <div
                    key={`${item.text.slice(0, 24)}-${fIdx}`}
                    className="flex items-start justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] p-3"
                  >
                    <div className="space-y-1">
                      <p className="text-xs leading-relaxed text-[#E6E9EF]">{item.text}</p>
                      {(item.citationTags.length > 0 || item.corroboratedBy.length > 0) && (
                        <p className="font-mono-tabular text-[10px] text-[#9AA4B2]">
                          {item.citationTags.length > 0 ? `[${item.citationTags.join(', ')}] · ` : ''}
                          {item.corroboratedBy.join(' + ')}
                          {item.consensusLevel === 'high' ? ' · Konsensus Kuat' : ''}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleInsertFactAsScene(item.text, fIdx)}
                      className="rounded border border-white/15 bg-[#181E2C] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      + Adegan
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {project.references && project.references.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-white">
                Sumber Referensi Terverifikasi ({project.references.length})
              </p>
              <div className="grid gap-2.5 md:grid-cols-2">
                {project.references.slice(0, 8).map((ref, rIdx) => (
                  <a
                    key={`${ref.url}-${rIdx}`}
                    href={ref.url}
                    target="_blank"
                    rel="noreferrer"
                    className="group flex flex-col justify-between gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] p-3 transition-colors hover:border-white/25"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-medium text-white group-hover:text-[#FBBF24] line-clamp-1">
                        [{ref.citationLabel || `S${rIdx + 1}`}] {ref.title}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {ref.authorityTier === 'tier1' && (
                          <span className="font-mono-tabular text-[10px] font-semibold text-emerald-300">
                            Tier-1
                          </span>
                        )}
                        <ExternalLink className="h-3.5 w-3.5 text-[#9AA4B2]" />
                      </div>
                    </div>
                    {ref.snippet && (
                      <p className="text-[11px] leading-relaxed text-[#9AA4B2] line-clamp-2">
                        {ref.snippet}
                      </p>
                    )}
                    <p className="text-[11px] font-mono-tabular text-[#6C7687]">
                      {[
                        ref.engine || ref.source,
                        ref.domain,
                        ref.corroboratedDomains && ref.corroboratedDomains >= 2
                          ? `${ref.corroboratedDomains} domain cocok`
                          : '',
                        ref.publishedAt?.slice(0, 10),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      {typeof ref.citationCount === 'number' && ref.citationCount > 0
                        ? ` · ${ref.citationCount} sitasi`
                        : ''}
                    </p>
                  </a>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {project.scenes.length > 0 && (
        <section className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck
                  className={`h-4 w-4 ${
                    precisionReport.overallScore >= 85
                      ? 'text-emerald-400'
                      : precisionReport.overallScore >= 65
                      ? 'text-amber-400'
                      : 'text-[#E5484D]'
                  }`}
                />
                <span>Validasi Presisi Naskah: {precisionReport.overallScore}/100</span>
              </div>
              <p className="text-xs font-mono-tabular text-[#9AA4B2]">
                Sinkron Durasi: {precisionReport.durationScore}/100 · Relevansi Topik:{' '}
                {precisionReport.topicScore}/100 · Sinkron Visual: {precisionReport.visualSyncScore}
                /100 · Struktur: {precisionReport.structureScore}/100
              </p>
              <p className="text-[11px] font-mono-tabular text-[#6C7687]">
                {precisionReport.totalWords} kata · Estimasi suara ±{precisionReport.estimatedVoiceSec}
                d · Durasi slide {precisionReport.configuredDurationSec}d (Target{' '}
                {precisionReport.targetDurationSec}d)
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isValidatingAi || isGenerating}
                onClick={handleRunAiPrecisionCheck}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/35 bg-sky-500/10 px-3.5 py-2 text-xs font-semibold text-sky-100 hover:bg-sky-500/20 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {isValidatingAi ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Memvalidasi AI...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5 text-sky-300" />
                    Cek Presisi Mendalam (Gratis)
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleAutoFixPrecision}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#181E2C] border border-white/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                <Wand2 className="h-3.5 w-3.5 text-emerald-400" />
                Perbaiki Presisi Otomatis
              </button>
            </div>
          </div>

          {precisionReport.issues.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                Seluruh segmen naskah lolos validasi presisi: durasi WPM, keterkaitan topik, dan kata
                kunci visual sudah selaras.
              </span>
            </div>
          ) : (
            <div className="grid gap-2 border-t border-white/10 pt-3 md:grid-cols-2">
              {precisionReport.issues.slice(0, 6).map((issue, iIdx) => (
                <div
                  key={`${issue.sceneId || issue.category}-${iIdx}`}
                  className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2.5 text-xs space-y-1"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        issue.severity === 'warning' ? 'text-amber-400' : 'text-sky-400'
                      }`}
                    />
                    <span className="font-medium text-[#E6E9EF]">{issue.message}</span>
                  </div>
                  <p className="pl-5 text-[11px] text-[#9AA4B2]">{issue.suggestion}</p>
                </div>
              ))}
            </div>
          )}

          {aiAuditNotes && aiAuditNotes.length > 0 && (
            <div className="rounded-lg border border-sky-400/25 bg-[#0B0E14] p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-sky-200">
                  Hasil Audit Semantik &amp; Fakta (AI Gratis)
                </span>
                <button
                  type="button"
                  onClick={() => setAiAuditNotes(null)}
                  className="text-[11px] text-[#9AA4B2] hover:text-white"
                >
                  Tutup
                </button>
              </div>
              <ul className="space-y-1 text-xs text-[#E6E9EF] list-disc pl-4">
                {aiAuditNotes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {project.scenes.length > 0 && (
        <section className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Flame className="h-4 w-4 text-[#E5484D]" />
                <span>Potensi FYP &amp; Retensi: {fypAudit.overallScore}/100 ({fypAudit.verdict})</span>
              </div>
              <p className="text-xs font-mono-tabular text-[#9AA4B2]">
                Hook 3s: {fypAudit.hookScore}/100 · Nol Jeda: {fypAudit.pacingScore}/100 · CTR Judul: {fypAudit.ctrScore}/100
              </p>
            </div>
            <button
              type="button"
              onClick={handleOptimizeFyp}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#F2555A] whitespace-nowrap shrink-0"
            >
              <Wand2 className="h-3.5 w-3.5" />
              Optimasi FYP &amp; Hapus Jeda (1 Klik)
            </button>
          </div>

          <div className="grid gap-2 border-t border-white/10 pt-3 sm:grid-cols-2 lg:grid-cols-3">
            {fypAudit.checks.map((chk) => (
              <div
                key={chk.id}
                className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs"
              >
                {chk.passed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                )}
                <span className={chk.passed ? 'text-[#E6E9EF]' : 'text-[#9AA4B2]'}>{chk.label}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Title Options & Viral Overlay Fields */}
      {(project.titleOptions.length > 0 || project.scenes.length > 0) && (
        <section className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
          {project.titleOptions.length > 0 && (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">3 Opsi Judul Video</h2>
                <span className="text-xs text-[#9AA4B2]">Klik salah satu opsi atau edit langsung</span>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                {project.titleOptions.map((title, idx) => {
                  const active = project.selectedTitle === title;
                  return (
                    <button
                      key={`${title}-${idx}`}
                      type="button"
                      onClick={() => onUpdateProject((prev) => ({ ...prev, selectedTitle: title }))}
                      className={`rounded-xl border p-4 text-left transition-colors ${
                        active
                          ? 'border-[#E5484D] bg-[#E5484D]/10 text-white'
                          : 'border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:border-white/20 hover:text-white'
                      }`}
                    >
                      <div className="text-xs font-mono-tabular text-[#9AA4B2]">
                        Opsi {idx + 1} {active ? '· Dipilih' : ''}
                      </div>
                      <div className="mt-1.5 text-sm font-medium leading-snug text-white">{title}</div>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label htmlFor="selected-title-input" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Judul Aktif Proyek (High-CTR)
              </label>
              <input
                id="selected-title-input"
                type="text"
                value={project.selectedTitle}
                onChange={(e) => onUpdateProject((prev) => ({ ...prev, selectedTitle: e.target.value }))}
                placeholder="Judul video terpilih..."
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-4 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="hook-headline-input" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Hook Layar 3 Detik Pertama (Banner Video)
              </label>
              <input
                id="hook-headline-input"
                type="text"
                value={project.hookHeadline || ''}
                onChange={(e) => onUpdateProject((prev) => ({ ...prev, hookHeadline: e.target.value }))}
                placeholder="Contoh: JARANG ORANG TAHU INI!"
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2 text-xs font-semibold text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="thumbnail-text-input" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                Teks Thumbnail &amp; CTA Penutup
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  id="thumbnail-text-input"
                  type="text"
                  aria-label="Teks Thumbnail"
                  value={project.thumbnailText || ''}
                  onChange={(e) => onUpdateProject((prev) => ({ ...prev, thumbnailText: e.target.value }))}
                  placeholder="FAKTA TERBONGKAR"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                />
                <input
                  type="text"
                  aria-label="CTA Penutup Video"
                  value={project.ctaText || ''}
                  onChange={(e) => onUpdateProject((prev) => ({ ...prev, ctaText: e.target.value }))}
                  placeholder="Komen & Subscribe!"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                />
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Scene Editor */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">Daftar Segmen Naskah (Storyboard Script)</h2>
            <p className="text-xs text-[#9AA4B2]">
              Edit narasi, durasi estimasi, tambah atau hapus adegan sesuai kebutuhan.
            </p>
          </div>
          <button
            type="button"
            onClick={addScene}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#181E2C] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Tambah Segmen
          </button>
        </div>

        {project.scenes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 bg-[#121722] p-10 text-center">
            <p className="text-sm font-medium text-white">Belum ada segmen naskah</p>
            <p className="mt-1 text-xs text-[#9AA4B2]">
              Masukkan topik di atas lalu klik "Generate Naskah dengan Gemini", atau klik "Buat Template Manual" / "Tambah Segmen".
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {project.scenes.map((scene, index) => (
              <div
                key={scene.id}
                className="rounded-xl border border-white/10 bg-[#121722] p-5 transition-colors hover:border-white/20"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-xs text-[#9AA4B2] font-mono-tabular">
                    <span className="font-semibold text-white">Scene {String(index + 1).padStart(2, '0')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{scene.durationSec} detik</span>
                    {project.dialogueMode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <select
                          aria-label={`Pembicara Scene ${index + 1}`}
                          value={scene.speakerRole || (index % 2 === 0 ? 'A' : 'B')}
                          onChange={(e) =>
                            updateScene(scene.id, { speakerRole: e.target.value as 'A' | 'B' })
                          }
                          className="rounded border border-white/15 bg-[#0B0E14] px-2 py-0.5 text-[11px] font-medium text-white"
                        >
                          <option value="A">Host A (Utama)</option>
                          <option value="B">Host B (Partner)</option>
                        </select>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => moveScene(index, -1)}
                      disabled={index === 0}
                      aria-label={`Pindahkan Scene ${index + 1} ke atas`}
                      className="rounded-md border border-white/10 p-1.5 text-[#9AA4B2] hover:text-white disabled:opacity-30"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveScene(index, 1)}
                      disabled={index === project.scenes.length - 1}
                      aria-label={`Pindahkan Scene ${index + 1} ke bawah`}
                      className="rounded-md border border-white/10 p-1.5 text-[#9AA4B2] hover:text-white disabled:opacity-30"
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteScene(scene.id)}
                      aria-label={`Hapus Scene ${index + 1}`}
                      className="rounded-md border border-red-500/25 bg-red-500/10 p-1.5 text-red-300 hover:bg-red-500/20"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-12">
                  <div className="md:col-span-8">
                    <label className="mb-1 block text-xs text-[#9AA4B2]">Judul Segmen / Chapter</label>
                    <input
                      type="text"
                      value={scene.title}
                      onChange={(e) => updateScene(scene.id, { title: e.target.value })}
                      className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className="mb-1 block text-xs text-[#9AA4B2]">Durasi Slide (detik)</label>
                    <input
                      type="number"
                      min={2}
                      max={180}
                      value={scene.durationSec}
                      onChange={(e) =>
                        updateScene(scene.id, {
                          durationSec: Math.max(2, Number(e.target.value) || 5),
                        })
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white font-mono-tabular focus:border-[#E5484D] focus:outline-none"
                    />
                  </div>
                  <div className="md:col-span-12">
                    <label className="mb-1 block text-xs text-[#9AA4B2]">Naskah Narasi (Voiceover & Subtitle)</label>
                    <textarea
                      rows={3}
                      value={scene.narration}
                      onChange={(e) => updateScene(scene.id, { narration: e.target.value })}
                      placeholder="Tuliskan kalimat narasi yang akan dibacakan..."
                      className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                    />
                  </div>
                  <div className="md:col-span-12">
                    <label className="mb-1 block text-xs text-[#9AA4B2]">
                      Kata Kunci Pencarian Visual Akurat (English — agar gambar/footage 100% nyambung)
                    </label>
                    <input
                      type="text"
                      value={scene.visualSearchQuery || ''}
                      onChange={(e) => updateScene(scene.id, { visualSearchQuery: e.target.value })}
                      placeholder="Contoh: quantum computer processor lab, sleeping domestic cat..."
                      className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-sky-200 placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="flex justify-end border-t border-white/10 pt-5">
        <button
          type="button"
          onClick={onNextStage}
          disabled={project.scenes.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          Lanjut ke Tahap 2: Voiceover
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
