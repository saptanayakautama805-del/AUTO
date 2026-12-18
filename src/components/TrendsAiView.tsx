import React, { useCallback, useEffect, useState } from 'react';
import {
  ExternalLink,
  Flame,
  Loader2,
  RefreshCw,
  Rocket,
  Search,
  Sparkles,
  TrendingUp,
  Wand2,
} from 'lucide-react';
import { fetchLiveAiTrends, remixTrendWithFreeAi } from '../services/trendsClient';
import { AiTrendItem, StudioConfig, TrendCategoryId } from '../types/studio';

interface TrendsAiViewProps {
  config: StudioConfig;
  onUseInAiMaker: (trend: AiTrendItem) => void;
  onUseInAutopilot: (trend: AiTrendItem) => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

const CATEGORY_TABS: Array<{ id: TrendCategoryId; label: string }> = [
  { id: 'all', label: 'Semua Tren' },
  { id: 'viral', label: 'Berita & Viral' },
  { id: 'tech', label: 'Teknologi & AI' },
  { id: 'education', label: 'Fakta & Edukasi' },
  { id: 'business', label: 'Bisnis & Keuangan' },
  { id: 'history', label: 'Sejarah & Kisah' },
  { id: 'lifestyle', label: 'Gaya Hidup' },
];

const CATEGORY_LABEL_ID: Record<Exclude<TrendCategoryId, 'all'>, string> = {
  viral: 'Berita & Viral',
  tech: 'Teknologi & AI',
  education: 'Fakta & Edukasi',
  business: 'Bisnis & Keuangan',
  history: 'Sejarah & Kisah',
  lifestyle: 'Gaya Hidup',
};

export const TrendsAiView: React.FC<TrendsAiViewProps> = ({
  config,
  onUseInAiMaker,
  onUseInAutopilot,
  onNotify,
}) => {
  const [category, setCategory] = useState<TrendCategoryId>('all');
  const [region, setRegion] = useState<'ALL' | 'ID' | 'US'>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [items, setItems] = useState<AiTrendItem[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [remixingId, setRemixingId] = useState<string | null>(null);

  const loadTrends = useCallback(
    async (forceRefresh = false) => {
      setIsLoading(true);
      try {
        const res = await fetchLiveAiTrends({
          category,
          region,
          query: appliedQuery,
          forceRefresh,
        });
        setItems(res.items || []);
        setUpdatedAt(res.updatedAt || '');
      } catch (err) {
        onNotify('warning', err instanceof Error ? err.message : 'Gagal memuat Tren AI langsung.');
      } finally {
        setIsLoading(false);
      }
    },
    [appliedQuery, category, onNotify, region]
  );

  useEffect(() => {
    void loadTrends(false);
  }, [loadTrends]);

  const handleRemixTrend = async (trend: AiTrendItem) => {
    setRemixingId(trend.id);
    try {
      const remixed = await remixTrendWithFreeAi(trend, config);
      setItems((prev) =>
        prev.map((item) =>
          item.id === trend.id
            ? {
                ...item,
                hookFormula: remixed.hookFormula,
                promptTemplate: remixed.promptTemplate,
              }
            : item
        )
      );
      onNotify('success', `Sudut pandang & hook "${trend.title.slice(0, 32)}..." berhasil di-remix AI gratis.`);
    } finally {
      setRemixingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">
            Tren AI · Riset Topik Viral &amp; Template Gaya CapCut (100% Gratis)
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Tren AI Hari Ini &amp; Preset Viral FYP
          </h1>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono-tabular text-[#9AA4B2]">
          <span>{items.length} topik aktif</span>
          {updatedAt && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Update {new Date(updatedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <section className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedQuery(searchInput.trim());
            }}
            className="flex flex-1 min-w-[240px] items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6C7687]" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Cari topik tren, misal: AI, ekonomi, timnas, sejarah..."
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] pl-9 pr-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
            >
              Filter
            </button>
          </form>

          <select
            aria-label="Wilayah Tren"
            value={region}
            onChange={(e) => setRegion(e.target.value as 'ALL' | 'ID' | 'US')}
            className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
          >
            <option value="ALL">Indonesia + Global</option>
            <option value="ID">Khusus Indonesia (ID)</option>
            <option value="US">Khusus Global (US/Tech)</option>
          </select>

          <button
            type="button"
            disabled={isLoading}
            onClick={() => void loadTrends(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-[#E5484D]" />
            )}
            Muat Ulang Tren
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3">
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#E5484D] text-white'
                    : 'bg-[#0B0E14] text-[#9AA4B2] border border-white/10 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Trends Feed Grid */}
      {isLoading ? (
        <div className="rounded-xl border border-white/10 bg-[#121722] p-12 text-center space-y-2">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#E5484D]" />
          <p className="text-sm font-medium text-white">Mengambil topik tren live dari Google Trends &amp; News...</p>
          <p className="text-xs text-[#9AA4B2]">Gratis tanpa batas · Data langsung diperbarui</p>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/15 bg-[#121722] p-12 text-center space-y-3">
          <TrendingUp className="mx-auto h-7 w-7 text-[#6C7687]" />
          <p className="text-sm font-semibold text-white">Belum ada tren yang cocok dengan filter ini</p>
          <p className="text-xs text-[#9AA4B2]">
            Coba pilih kategori "Semua Tren" atau hapus kata kunci pencarian.
          </p>
          <button
            type="button"
            onClick={() => {
              setCategory('all');
              setRegion('ALL');
              setSearchInput('');
              setAppliedQuery('');
            }}
            className="rounded-lg bg-[#181E2C] border border-white/15 px-4 py-2 text-xs font-medium text-white hover:bg-white/10"
          >
            Reset Filter Tren
          </button>
        </div>
      ) : (
        <section className="grid gap-4 md:grid-cols-2">
          {items.map((trend) => {
            const isRemixing = remixingId === trend.id;
            return (
              <article
                key={trend.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-white/10 bg-[#121722] p-5 transition-colors hover:border-white/20"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-[11px] font-mono-tabular text-[#9AA4B2]">
                        {CATEGORY_LABEL_ID[trend.category]} · {trend.source} · {trend.trafficLabel}
                      </p>
                      <h2 className="text-base font-semibold leading-snug text-white">
                        {trend.title}
                      </h2>
                    </div>
                    {trend.sourceUrl && (
                      <a
                        href={trend.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Buka sumber berita ${trend.title}`}
                        className="rounded-lg border border-white/10 bg-[#0B0E14] p-1.5 text-[#9AA4B2] hover:text-white shrink-0"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>

                  <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                      <Flame className="h-3.5 w-3.5" />
                      <span>Formula Hook 3 Detik (Gaya Tren AI)</span>
                    </div>
                    <p className="text-xs font-medium text-white">“{trend.hookFormula}”</p>
                    <p className="text-[11px] leading-relaxed text-[#9AA4B2] line-clamp-3">
                      {trend.promptTemplate}
                    </p>
                  </div>

                  <p className="text-[11px] font-mono-tabular text-[#9AA4B2]">
                    Preset: {trend.recommendedAspectRatio} · {trend.recommendedDurationSec}d · Gaya{' '}
                    {trend.recommendedStyle} · Subtitle {trend.recommendedSubtitle}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                  <button
                    type="button"
                    onClick={() => onUseInAiMaker(trend)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap shrink-0"
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    Buat di Pembuat AI
                  </button>

                  <button
                    type="button"
                    onClick={() => onUseInAutopilot(trend)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    <Rocket className="h-3.5 w-3.5 text-emerald-400" />
                    Kirim ke Autopilot
                  </button>

                  <button
                    type="button"
                    disabled={isRemixing}
                    onClick={() => handleRemixTrend(trend)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-100 hover:bg-sky-500/20 disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {isRemixing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-sky-300" />
                    )}
                    Remix AI
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
};
