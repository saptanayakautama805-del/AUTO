import React, { useMemo, useState } from 'react';
import { ArrowRight, Layers, PlayCircle, Plus, Search, Trash2 } from 'lucide-react';
import { SavedProjectRecord } from '../types/studio';

interface ProjectHistoryViewProps {
  userEmail: string;
  activeProjectId?: string;
  history: SavedProjectRecord[];
  onResumeProject: (record: SavedProjectRecord) => void;
  onContinueSeries: (record: SavedProjectRecord) => void;
  onDeleteRecord: (id: string) => void;
  onStartNewProject: () => void;
}

function formatUpdatedAt(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Baru saja';
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Baru saja';
  }
}

export const ProjectHistoryView: React.FC<ProjectHistoryViewProps> = ({
  userEmail,
  activeProjectId,
  history,
  onResumeProject,
  onContinueSeries,
  onDeleteRecord,
  onStartNewProject,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSeries, setSelectedSeries] = useState('all');

  const seriesNames = useMemo(() => {
    const set = new Set<string>();
    history.forEach((item) => {
      const sName = (item.seriesName || item.project.seriesName || '').trim();
      if (sName) set.add(sName);
    });
    return Array.from(set);
  }, [history]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return history.filter((item) => {
      const sName = (item.seriesName || item.project.seriesName || '').trim();
      if (selectedSeries !== 'all' && sName !== selectedSeries) return false;
      if (!q) return true;
      const haystack = `${item.project.selectedTitle} ${item.project.topic} ${sName}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [history, searchQuery, selectedSeries]);

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#9AA4B2]">
            Riwayat Akun · {userEmail}
          </p>
          <h1 className="font-display mt-1.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Riwayat Proyek &amp; Video Berseri
          </h1>
          <p className="mt-2 text-sm text-[#9AA4B2]">
            Setiap akun menyimpan proyeknya sendiri. Lanjutkan edit video yang sudah dibuat atau buat episode lanjutan agar nyambung dengan bagian sebelumnya.
          </p>
        </div>

        <button
          type="button"
          onClick={onStartNewProject}
          className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#F2555A] whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Buat Video Baru
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      {history.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#6C7687]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari judul, topik, atau nama seri..."
              className="w-full rounded-lg border border-white/10 bg-[#121722] pl-9 pr-3 py-2 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
            />
          </div>

          {seriesNames.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor="filter-series-select" className="text-xs text-[#9AA4B2] whitespace-nowrap">
                Filter Seri:
              </label>
              <select
                id="filter-series-select"
                value={selectedSeries}
                onChange={(e) => setSelectedSeries(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              >
                <option value="all">Semua Proyek ({history.length})</option>
                {seriesNames.map((name) => (
                  <option key={name} value={name}>
                    Seri: {name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Empty State */}
      {history.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-[#121722] p-10 text-center space-y-4">
          <Layers className="mx-auto h-9 w-9 text-[#E5484D]" />
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-semibold text-white">Belum Ada Riwayat Proyek di Akun Ini</h2>
            <p className="mx-auto max-w-md text-sm text-[#9AA4B2]">
              Buat video pertama Anda lewat Autopilot FYP. Proyek akan otomatis tersimpan ke akun{' '}
              <span className="text-white">{userEmail}</span> sehingga nanti bisa dilanjutkan atau dijadikan seri berlanjut.
            </p>
          </div>
          <button
            type="button"
            onClick={onStartNewProject}
            className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#F2555A]"
          >
            Mulai Buat Video Pertama
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-[#121722] p-8 text-center text-sm text-[#9AA4B2]">
          Tidak ada proyek yang cocok dengan pencarian Anda.
        </div>
      ) : (
        <div className="grid gap-4">
          {filtered.map((item) => {
            const p = item.project;
            const sName = (item.seriesName || p.seriesName || '').trim();
            const epNum = item.episodeNumber || p.episodeNumber || 1;
            const isActive = Boolean(activeProjectId && item.id === activeProjectId);
            const title = p.selectedTitle || p.topic || 'Proyek Tanpa Judul';
            const preview = p.scenes[0]?.narration || p.knowledgeSummary || p.topic;

            return (
              <article
                key={item.id}
                className={`rounded-xl border bg-[#121722] p-5 transition-colors ${
                  isActive ? 'border-[#E5484D]/70' : 'border-white/10 hover:border-white/20'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#9AA4B2] font-mono-tabular">
                      {sName && (
                        <>
                          <span className="font-semibold text-[#E5484D]">
                            Seri: {sName} · Episode {epNum}
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span>{p.aspectRatio}</span>
                      <span aria-hidden="true">·</span>
                      <span>{p.targetDurationSec}s</span>
                      <span aria-hidden="true">·</span>
                      <span>{p.scenes.length} segmen</span>
                      <span aria-hidden="true">·</span>
                      <span>Diperbarui {formatUpdatedAt(item.updatedAt)}</span>
                      {isActive && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-emerald-400">Sedang Dibuka</span>
                        </>
                      )}
                    </div>

                    <h2 className="font-display text-lg font-semibold text-white">{title}</h2>

                    {p.topic && p.selectedTitle && p.topic !== p.selectedTitle && (
                      <p className="text-xs text-[#9AA4B2]">Topik: {p.topic}</p>
                    )}

                    {preview && (
                      <p className="line-clamp-2 text-sm leading-relaxed text-[#9AA4B2]">{preview}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onResumeProject(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10 whitespace-nowrap"
                    >
                      <PlayCircle className="h-3.5 w-3.5 text-[#E5484D]" />
                      Lanjutkan Edit
                    </button>

                    <button
                      type="button"
                      onClick={() => onContinueSeries(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] whitespace-nowrap"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      Buat Episode Lanjutan
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteRecord(item.id)}
                      title="Hapus proyek dari riwayat"
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-2 text-xs text-[#9AA4B2] hover:border-red-500/40 hover:text-red-300 whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
