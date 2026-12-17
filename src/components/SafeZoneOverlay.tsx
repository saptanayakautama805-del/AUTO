import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { AspectRatio, SafeZonePlatform } from '../types/studio';

export const SAFE_ZONE_PLATFORMS: Array<{ id: SafeZonePlatform; label: string }> = [
  { id: 'universal', label: 'Universal (Semua Sosmed)' },
  { id: 'tiktok', label: 'TikTok FYP' },
  { id: 'instagram', label: 'IG Reels' },
  { id: 'facebook', label: 'FB Reels' },
  { id: 'youtube-shorts', label: 'YT Shorts' },
];

interface SafeZoneToggleButtonProps {
  visible: boolean;
  onToggle: () => void;
  platform?: SafeZonePlatform;
  onChangePlatform?: (platform: SafeZonePlatform) => void;
}

export const SafeZoneToggleButton: React.FC<SafeZoneToggleButtonProps> = ({
  visible,
  onToggle,
  platform = 'universal',
  onChangePlatform,
}) => (
  <div className="inline-flex flex-wrap items-center gap-1.5">
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={visible}
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
        visible
          ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
          : 'border-white/15 bg-[#181E2C] text-[#9AA4B2] hover:text-white'
      }`}
    >
      {visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
      Safe-Zone {visible ? 'Aktif' : 'TikTok/Reels/Shorts'}
    </button>
    {visible && onChangePlatform && (
      <select
        aria-label="Pilih Platform Safe-Zone"
        value={platform}
        onChange={(e) => onChangePlatform(e.target.value as SafeZonePlatform)}
        className="rounded-md border border-white/15 bg-[#0B0E14] px-2 py-1 text-[11px] font-medium text-white focus:border-[#E5484D] focus:outline-none"
      >
        {SAFE_ZONE_PLATFORMS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
    )}
  </div>
);

interface SafeZoneGuideProps {
  aspectRatio: AspectRatio;
  visible: boolean;
  platform?: SafeZonePlatform;
}

const PLATFORM_ZONE_SPECS: Record<
  SafeZonePlatform,
  {
    topPct: string;
    rightPct: string;
    bottomPct: string;
    leftPct: string;
    topLabel: string;
    rightLabel: string;
    bottomLabel: string;
    safeLabel: string;
  }
> = {
  universal: {
    topPct: '13%',
    rightPct: '17%',
    bottomPct: '22%',
    leftPct: '4%',
    topLabel: 'Header & Pencarian (YT / TT / IG / FB)',
    rightLabel: 'Tombol Aksi',
    bottomLabel: 'Caption, Audio & CTA Sosmed',
    safeLabel: 'Area Aman Universal FYP',
  },
  tiktok: {
    topPct: '13%',
    rightPct: '18%',
    bottomPct: '24%',
    leftPct: '4%',
    topLabel: 'Tab Following · For You · Cari',
    rightLabel: 'Profil, Like, Komen, Share',
    bottomLabel: 'Username, Caption & Musik TikTok',
    safeLabel: 'Area Aman TikTok FYP',
  },
  instagram: {
    topPct: '11%',
    rightPct: '15%',
    bottomPct: '21%',
    leftPct: '4%',
    topLabel: 'Judul Reels & Kamera',
    rightLabel: 'Like & Kirim',
    bottomLabel: 'Akun IG, Caption & Audio Reels',
    safeLabel: 'Area Aman IG Reels',
  },
  facebook: {
    topPct: '12%',
    rightPct: '16%',
    bottomPct: '23%',
    leftPct: '4%',
    topLabel: 'Reels · Pencarian · Profil',
    rightLabel: 'Suka & Bagikan',
    bottomLabel: 'Nama Halaman & Deskripsi FB Reels',
    safeLabel: 'Area Aman FB Reels',
  },
  'youtube-shorts': {
    topPct: '11%',
    rightPct: '16%',
    bottomPct: '19%',
    leftPct: '4%',
    topLabel: 'Cari & Menu YouTube',
    rightLabel: 'Like, Dislike & Remix',
    bottomLabel: 'Channel, Subscribe & Judul Shorts',
    safeLabel: 'Area Aman YT Shorts',
  },
};

export const SafeZoneGuide: React.FC<SafeZoneGuideProps> = ({
  aspectRatio,
  visible,
  platform = 'universal',
}) => {
  if (!visible) return null;

  if (aspectRatio === '9:16') {
    const spec = PLATFORM_ZONE_SPECS[platform] || PLATFORM_ZONE_SPECS.universal;
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 select-none text-[9px] font-mono-tabular uppercase tracking-wider"
      >
        <div
          className="absolute inset-x-0 top-0 border-b border-amber-400/45 bg-amber-500/15 flex items-center justify-center text-amber-200 px-2 text-center"
          style={{ height: spec.topPct }}
        >
          {spec.topLabel}
        </div>
        <div
          className="absolute right-0 border-l border-amber-400/45 bg-amber-500/15 flex items-center justify-center text-center text-amber-200 px-0.5"
          style={{ top: spec.topPct, bottom: spec.bottomPct, width: spec.rightPct }}
        >
          {spec.rightLabel}
        </div>
        <div
          className="absolute inset-x-0 bottom-0 border-t border-amber-400/45 bg-amber-500/15 flex items-center justify-center text-amber-200 px-2 text-center"
          style={{ height: spec.bottomPct }}
        >
          {spec.bottomLabel}
        </div>
        <div
          className="absolute rounded border border-dashed border-emerald-400/65 flex items-start justify-start p-1"
          style={{
            top: spec.topPct,
            bottom: spec.bottomPct,
            left: spec.leftPct,
            right: spec.rightPct,
          }}
        >
          <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-emerald-200">
            {spec.safeLabel}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 select-none text-[9px] font-mono-tabular uppercase tracking-wider"
    >
      <div className="absolute inset-x-0 bottom-0 h-[14%] border-t border-amber-400/45 bg-amber-500/15 flex items-center justify-center text-amber-200">
        Area Kontrol Pemutar Video (16:9)
      </div>
      <div className="absolute left-[4%] right-[4%] top-[6%] bottom-[16%] rounded border border-dashed border-emerald-400/60 flex items-start justify-start p-1">
        <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-emerald-200">
          Area Aman YouTube &amp; Facebook 16:9
        </span>
      </div>
    </div>
  );
};
