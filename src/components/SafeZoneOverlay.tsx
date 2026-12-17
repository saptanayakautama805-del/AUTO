import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { AspectRatio } from '../types/studio';

interface SafeZoneToggleButtonProps {
  visible: boolean;
  onToggle: () => void;
}

export const SafeZoneToggleButton: React.FC<SafeZoneToggleButtonProps> = ({
  visible,
  onToggle,
}) => (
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
    Safe-Zone {visible ? 'Aktif' : 'Shorts/Reels'}
  </button>
);

interface SafeZoneGuideProps {
  aspectRatio: AspectRatio;
  visible: boolean;
}

export const SafeZoneGuide: React.FC<SafeZoneGuideProps> = ({ aspectRatio, visible }) => {
  if (!visible) return null;

  if (aspectRatio === '9:16') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 select-none text-[9px] font-mono-tabular uppercase tracking-wider"
      >
        <div className="absolute inset-x-0 top-0 h-[12%] border-b border-amber-400/45 bg-amber-500/15 flex items-center justify-center text-amber-200">
          Bar Status &amp; Pencarian
        </div>
        <div className="absolute right-0 top-[42%] bottom-[19%] w-[16%] border-l border-amber-400/45 bg-amber-500/15 flex items-center justify-center text-center text-amber-200 px-0.5">
          Like &amp; Share
        </div>
        <div className="absolute inset-x-0 bottom-0 h-[19%] border-t border-amber-400/45 bg-amber-500/15 flex items-center justify-center text-amber-200">
          Caption &amp; Deskripsi Bawah
        </div>
        <div className="absolute left-[4%] right-[17%] top-[13%] bottom-[20%] rounded border border-dashed border-emerald-400/60 flex items-start justify-start p-1">
          <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-emerald-200">
            Area Aman FYP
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
        Area Kontrol Pemutar YouTube
      </div>
      <div className="absolute left-[4%] right-[4%] top-[6%] bottom-[16%] rounded border border-dashed border-emerald-400/60 flex items-start justify-start p-1">
        <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-emerald-200">
          Area Aman 16:9
        </span>
      </div>
    </div>
  );
};
