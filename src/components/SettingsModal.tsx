import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { FREE_TIER_GEMINI_MODELS, normalizeFreeGeminiModel } from '../services/geminiClient';
import { ELEVENLABS_MODELS, fetchElevenLabsAccountInfo } from '../services/ttsClient';
import { ElevenLabsModelId, StudioConfig } from '../types/studio';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: StudioConfig;
  onSaveConfig: (next: StudioConfig) => void;
  onResetKeys: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  config,
  onSaveConfig,
  onResetKeys,
  onNotify,
}) => {
  const [draft, setDraft] = useState<StudioConfig>(config);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showElevenKey, setShowElevenKey] = useState(false);
  const [showTtsKey, setShowTtsKey] = useState(false);
  const [testingEleven, setTestingEleven] = useState(false);
  const [elevenStatusMsg, setElevenStatusMsg] = useState('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (isOpen) {
      setDraft(config);
      setElevenStatusMsg('');
    }
  }, [isOpen, config]);

  if (!isOpen) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig({
      ...draft,
      geminiApiKey: draft.geminiApiKey.trim(),
      googleClientId: draft.googleClientId.trim(),
      elevenLabsApiKey: draft.elevenLabsApiKey.trim(),
      elevenLabsModel: draft.elevenLabsModel || 'eleven_multilingual_v2',
      externalTtsApiKey: draft.externalTtsApiKey.trim(),
      geminiModel: normalizeFreeGeminiModel(draft.geminiModel),
    });
    onNotify('success', 'Konfigurasi Settings disimpan ke localStorage browser.');
    onClose();
  };

  const handleTestElevenLabsKey = async () => {
    const key = draft.elevenLabsApiKey.trim();
    if (!key) {
      onNotify('warning', 'Masukkan ElevenLabs API Key terlebih dahulu sebelum mengetes.');
      return;
    }
    setTestingEleven(true);
    setElevenStatusMsg('');
    try {
      const info = await fetchElevenLabsAccountInfo(key);
      const quotaText =
        typeof info.characterCount === 'number' && typeof info.characterLimit === 'number'
          ? ` · Sisa kuota ${(info.characterLimit - info.characterCount).toLocaleString('id-ID')}/${info.characterLimit.toLocaleString('id-ID')} karakter`
          : '';
      const msg = `Terhubung (${info.voices.length} suara tersedia${quotaText})`;
      setElevenStatusMsg(msg);
      onNotify('success', `ElevenLabs API Key valid! ${msg}.`);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gagal memverifikasi key ElevenLabs.';
      setElevenStatusMsg(errMsg);
      onNotify('error', errMsg);
    } finally {
      setTestingEleven(false);
    }
  };

  const handleExportConfig = () => {
    const payload = {
      app: 'Free AI Video Studio',
      exportedAt: new Date().toISOString(),
      config: draft,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `free-ai-video-studio-config-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('info', 'File konfigurasi (.json) berhasil diunduh.');
  };

  const handleImportConfig = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { config?: Partial<StudioConfig> } & Partial<StudioConfig>;
      const imported = parsed.config ?? parsed;
      const merged: StudioConfig = {
        geminiApiKey: String(imported.geminiApiKey ?? ''),
        geminiModel: normalizeFreeGeminiModel(String(imported.geminiModel ?? 'gemini-4-hydrogen')),
        googleClientId: String(imported.googleClientId ?? ''),
        ttsProvider:
          imported.ttsProvider === 'edge-tts' ||
          imported.ttsProvider === 'elevenlabs' ||
          imported.ttsProvider === 'gemini-tts' ||
          imported.ttsProvider === 'voicerss' ||
          imported.ttsProvider === 'huggingface' ||
          imported.ttsProvider === 'webspeech'
            ? imported.ttsProvider
            : 'edge-tts',
        elevenLabsApiKey: String(imported.elevenLabsApiKey ?? ''),
        elevenLabsModel:
          imported.elevenLabsModel === 'eleven_flash_v2_5' ||
          imported.elevenLabsModel === 'eleven_turbo_v2_5'
            ? imported.elevenLabsModel
            : 'eleven_multilingual_v2',
        externalTtsApiKey: String(imported.externalTtsApiKey ?? ''),
      };
      setDraft(merged);
      onSaveConfig(merged);
      onNotify('success', 'Konfigurasi berhasil diimpor dari file JSON.');
    } catch {
      onNotify('error', 'File JSON tidak valid atau format konfigurasi tidak dikenali.');
    } finally {
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  const handleReset = () => {
    onResetKeys();
    setDraft({
      geminiApiKey: '',
      geminiModel: 'gemini-4-hydrogen',
      googleClientId: '',
      ttsProvider: 'edge-tts',
      elevenLabsApiKey: '',
      elevenLabsModel: 'eleven_multilingual_v2',
      externalTtsApiKey: '',
    });
    setElevenStatusMsg('');
    onNotify('info', 'Semua API Key & Client ID telah dihapus dari localStorage.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-white/10 bg-[#121722] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-[#E5484D]" aria-hidden="true" />
            <h2 id="settings-modal-title" className="text-lg font-semibold text-white">
              Settings (Free Mode &amp; API Keys)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Settings"
            className="rounded-lg p-2 text-[#9AA4B2] transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5484D]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-6 p-6">
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100">
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-medium text-amber-200">
                  Prioritas Free Tier &amp; Zero Hardcoded Secrets
                </p>
                <p className="text-xs leading-relaxed text-amber-100/90">
                  Semua kredensial hanya disimpan lokal di <code className="font-mono-tabular">localStorage</code> browser Anda. Gunakan Gemini Free Tier + Edge TTS secara gratis, atau tambahkan ElevenLabs API Key untuk narasi suara ultra-natural kelas studio.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label htmlFor="gemini-api-key" className="mb-1.5 block text-sm font-medium text-[#E6E9EF]">
                Gemini API Key (Gratis dari aistudio.google.com)
              </label>
              <div className="flex gap-2">
                <input
                  id="gemini-api-key"
                  type={showGeminiKey ? 'text' : 'password'}
                  value={draft.geminiApiKey}
                  onChange={(e) => setDraft({ ...draft, geminiApiKey: e.target.value })}
                  placeholder="AIzaSy..."
                  autoComplete="off"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowGeminiKey((v) => !v)}
                  className="shrink-0 rounded-lg border border-white/10 bg-[#181E2C] px-3 text-[#9AA4B2] hover:text-white"
                  aria-label={showGeminiKey ? 'Sembunyikan Gemini API Key' : 'Tampilkan Gemini API Key'}
                >
                  {showGeminiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="gemini-model" className="mb-1.5 block text-sm font-medium text-[#E6E9EF]">
                Model Gemini Prioritas Free Tier
              </label>
              <select
                id="gemini-model"
                value={draft.geminiModel}
                onChange={(e) => setDraft({ ...draft, geminiModel: e.target.value })}
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
              >
                {FREE_TIER_GEMINI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs text-[#9AA4B2]">
                Jika muncul HTTP 429 atau 404 pada satu varian Flash, pindah sementara ke model free-tier alternatif di daftar ini.
              </p>
            </div>

            <div className="border-t border-white/10 pt-4">
              <label htmlFor="google-client-id" className="mb-1.5 block text-sm font-medium text-[#E6E9EF]">
                Google OAuth 2.0 Client ID (Untuk Upload YouTube)
              </label>
              <input
                id="google-client-id"
                type="text"
                value={draft.googleClientId}
                onChange={(e) => setDraft({ ...draft, googleClientId: e.target.value })}
                placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                autoComplete="off"
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
              />
              <p className="mt-1.5 text-xs text-[#9AA4B2]">
                Origin saat ini: <span className="font-mono-tabular text-[#E6E9EF]">{window.location.origin}</span> — wajib didaftarkan di Google Cloud Console &gt; Authorized JavaScript origins.
              </p>
            </div>

            {/* Dedicated ElevenLabs Studio Integration */}
            <div className="border-t border-white/10 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    ElevenLabs API Key (Opsional · Suara Ultra-Natural)
                  </h3>
                  <p className="text-xs text-[#9AA4B2]">
                    Dapatkan key gratis (10.000 karakter/bulan) dari elevenlabs.io untuk narasi manusia ultra-realistis langsung di browser maupun Autopilot.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={testingEleven || !draft.elevenLabsApiKey.trim()}
                  onClick={handleTestElevenLabsKey}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {testingEleven ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5484D]" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  Tes Key &amp; Cek Kuota
                </button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="elevenlabs-api-key" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                    ElevenLabs API Key
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="elevenlabs-api-key"
                      type={showElevenKey ? 'text' : 'password'}
                      value={draft.elevenLabsApiKey}
                      onChange={(e) => setDraft({ ...draft, elevenLabsApiKey: e.target.value })}
                      placeholder="sk_..."
                      autoComplete="off"
                      className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowElevenKey((v) => !v)}
                      className="shrink-0 rounded-lg border border-white/10 bg-[#181E2C] px-3 text-[#9AA4B2] hover:text-white"
                      aria-label={showElevenKey ? 'Sembunyikan ElevenLabs API Key' : 'Tampilkan ElevenLabs API Key'}
                    >
                      {showElevenKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="elevenlabs-model" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                    Model Suara ElevenLabs
                  </label>
                  <select
                    id="elevenlabs-model"
                    value={draft.elevenLabsModel}
                    onChange={(e) =>
                      setDraft({ ...draft, elevenLabsModel: e.target.value as ElevenLabsModelId })
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    {ELEVENLABS_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {elevenStatusMsg && (
                <p className="text-xs font-mono-tabular text-emerald-300">{elevenStatusMsg}</p>
              )}
            </div>

            <div className="border-t border-white/10 pt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="tts-provider" className="mb-1.5 block text-sm font-medium text-[#E6E9EF]">
                  Mesin TTS Default (Autopilot &amp; Voiceover)
                </label>
                <select
                  id="tts-provider"
                  value={draft.ttsProvider}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      ttsProvider: e.target.value as StudioConfig['ttsProvider'],
                    })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                >
                  <option value="edge-tts">Edge TTS Neural (Gratis &amp; Natural, 0 API Key)</option>
                  <option value="elevenlabs">ElevenLabs AI (Ultra-Natural Studio)</option>
                  <option value="webspeech">Web Speech API (Bawaan Browser Gratis)</option>
                  <option value="gemini-tts">Gemini 3.8 / 2.5 Flash TTS (Gratis via Gemini Key)</option>
                  <option value="voicerss">VoiceRSS Free Tier (350 req/hari)</option>
                  <option value="huggingface">Hugging Face Router (Free Token)</option>
                </select>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#9AA4B2]">
                  Di GitHub Pages statis, ElevenLabs (API Key), Gemini TTS, VoiceRSS, Hugging Face, dan Web Speech berjalan 100% langsung di browser; Edge TTS tanpa key aktif pada mode server Node.js.
                </p>
              </div>

              <div>
                <label htmlFor="external-tts-key" className="mb-1.5 block text-sm font-medium text-[#E6E9EF]">
                  API Key VoiceRSS / Hugging Face (Opsional)
                </label>
                <div className="flex gap-2">
                  <input
                    id="external-tts-key"
                    type={showTtsKey ? 'text' : 'password'}
                    value={draft.externalTtsApiKey}
                    onChange={(e) => setDraft({ ...draft, externalTtsApiKey: e.target.value })}
                    placeholder="Khusus VoiceRSS atau HuggingFace"
                    autoComplete="off"
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowTtsKey((v) => !v)}
                    className="shrink-0 rounded-lg border border-white/10 bg-[#181E2C] px-3 text-[#9AA4B2] hover:text-white"
                    aria-label={showTtsKey ? 'Sembunyikan TTS Key' : 'Tampilkan TTS Key'}
                  >
                    {showTtsKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportConfig}
                className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-[#E6E9EF] transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4" />
                Export Config (.json)
              </button>

              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-[#E6E9EF] transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                Import Config (.json)
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportConfig}
                className="hidden"
              />

              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-4 w-4" />
                Reset/Clear Keys
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-[#9AA4B2] transition-colors hover:text-white whitespace-nowrap shrink-0"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#E5484D] px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-[#F2555A] whitespace-nowrap shrink-0"
              >
                Simpan Pengaturan
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
