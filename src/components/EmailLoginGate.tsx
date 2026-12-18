import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  KeyRound,
  LockKeyhole,
  Mail,
  Play,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import studioBackdropImg from '../assets/images/studio_login_backdrop_1797358269784.jpg';
import { SavedAccountProfile, StudioThemePreset } from '../types/studio';

export interface UserSession {
  email: string;
  name: string;
  provider: 'email' | 'google';
  loggedInAt: string;
}

interface EmailLoginGateProps {
  savedGoogleClientId?: string;
  onSaveGoogleClientId: (clientId: string) => void;
  onLoginSuccess: (session: UserSession) => void;
  onOpenSettings: () => void;
  themePreset?: StudioThemePreset;
  onChangeThemePreset?: (theme: StudioThemePreset) => void;
}

const LOGIN_THEME_SWATCHES: Array<{ id: StudioThemePreset; label: string; color: string }> = [
  { id: 'cobalt', label: 'Cobalt Blue', color: '#3B82F6' },
  { id: 'crimson', label: 'Crimson Studio', color: '#E5484D' },
  { id: 'emerald', label: 'Emerald Pro', color: '#10B981' },
  { id: 'amber', label: 'Amber Cinema', color: '#F59E0B' },
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const STORAGE_SAVED_ACCOUNTS_KEY = 'faivs_saved_accounts_v1';

function loadSavedAccounts(): SavedAccountProfile[] {
  const byEmail = new Map<string, SavedAccountProfile>();

  try {
    const raw = localStorage.getItem(STORAGE_SAVED_ACCOUNTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((item: Partial<SavedAccountProfile>) => {
          const email = String(item?.email || '').trim().toLowerCase();
          if (EMAIL_REGEX.test(email)) {
            byEmail.set(email, {
              email,
              name: String(item?.name || email.split('@')[0] || 'Kreator'),
              provider: item?.provider === 'google' ? 'google' : 'email',
              lastLoginAt: String(item?.lastLoginAt || new Date().toISOString()),
            });
          }
        });
      }
    }
  } catch {
    // Ignore storage read error
  }

  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('faivs_config_v1::')) {
        const email = k.replace('faivs_config_v1::', '').trim().toLowerCase();
        if (EMAIL_REGEX.test(email) && !byEmail.has(email)) {
          byEmail.set(email, {
            email,
            name: email.split('@')[0] || 'Kreator',
            provider: email.endsWith('@gmail.com') ? 'google' : 'email',
            lastLoginAt: new Date(0).toISOString(),
          });
        }
      }
    }
  } catch {
    // Ignore
  }

  return Array.from(byEmail.values()).slice(0, 6);
}

const GoogleLogoSvg: React.FC = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M12 5.04c1.64 0 3.11.56 4.27 1.66l3.2-3.2C17.53 1.7 14.95.67 12 .67 7.36.67 3.36 3.33 1.43 7.2l3.73 2.9C6.04 7.16 8.77 5.04 12 5.04Z"
    />
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.78-.07-1.53-.2-2.25H12v4.26h6.45c-.28 1.5-1.12 2.77-2.39 3.62l3.69 2.86c2.16-1.99 3.74-4.92 3.74-8.49Z"
    />
    <path
      fill="#FBBC05"
      d="M5.16 14.9a7.17 7.17 0 0 1 0-4.56L1.43 7.44a11.33 11.33 0 0 0 0 10.36l3.73-2.9Z"
    />
    <path
      fill="#34A853"
      d="M12 23.33c3.05 0 5.61-1.01 7.48-2.74l-3.69-2.86c-1.01.68-2.31 1.09-3.79 1.09-3.23 0-5.96-2.12-6.84-5.06L1.43 16.66C3.36 20.67 7.36 23.33 12 23.33Z"
    />
  </svg>
);

export const EmailLoginGate: React.FC<EmailLoginGateProps> = ({
  savedGoogleClientId,
  onSaveGoogleClientId,
  onLoginSuccess,
  onOpenSettings,
  themePreset = 'cobalt',
  onChangeThemePreset,
}) => {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [highlightForm, setHighlightForm] = useState(false);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountProfile[]>(loadSavedAccounts);
  const [showGoogleSetup, setShowGoogleSetup] = useState(false);
  const [inlineClientId, setInlineClientId] = useState(savedGoogleClientId || '');

  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const formCardRef = useRef<HTMLDivElement | null>(null);

  const hasValidTypedEmail = useMemo(() => EMAIL_REGEX.test(email.trim().toLowerCase()), [email]);

  const submitLogin = (targetEmail: string, targetName?: string, provider: 'email' | 'google' = 'email') => {
    const cleanEmail = targetEmail.trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      setError('Masukkan alamat email atau Gmail yang valid (contoh: nama@gmail.com).');
      focusLoginForm();
      return;
    }
    setError('');
    const derivedName = (targetName ?? name).trim() || cleanEmail.split('@')[0] || 'Kreator';
    onLoginSuccess({
      email: cleanEmail,
      name: derivedName,
      provider,
      loggedInAt: new Date().toISOString(),
    });
  };

  const handleEmailSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitLogin(email, name, email.trim().toLowerCase().endsWith('@gmail.com') ? 'google' : 'email');
  };

  const handleRemoveSavedAccount = (targetEmail: string) => {
    const updated = savedAccounts.filter((acc) => acc.email !== targetEmail);
    setSavedAccounts(updated);
    try {
      localStorage.setItem(STORAGE_SAVED_ACCOUNTS_KEY, JSON.stringify(updated));
    } catch {
      // Ignore
    }
  };

  const focusLoginForm = () => {
    formCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightForm(true);
    window.setTimeout(() => {
      emailInputRef.current?.focus();
    }, 180);
    window.setTimeout(() => {
      setHighlightForm(false);
    }, 1400);
  };

  const handleFloatingLoginClick = () => {
    const cleanEmail = email.trim().toLowerCase();
    if (EMAIL_REGEX.test(cleanEmail)) {
      submitLogin(cleanEmail, name);
      return;
    }
    if (savedAccounts.length === 1) {
      const acc = savedAccounts[0];
      submitLogin(acc.email, acc.name, acc.provider);
      return;
    }
    focusLoginForm();
  };

  const triggerGoogleOAuth = (clientIdOverride?: string) => {
    const cid = (clientIdOverride ?? savedGoogleClientId ?? '').trim();
    if (!cid) {
      setShowGoogleSetup(true);
      setError('');
      return;
    }

    const gAccounts = (window as unknown as {
      google?: {
        accounts?: {
          oauth2?: {
            initTokenClient: (cfg: {
              client_id: string;
              scope: string;
              callback: (resp: { access_token?: string; error?: string }) => void;
            }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
          };
        };
      };
    }).google?.accounts?.oauth2;

    if (!gAccounts) {
      setError('Skrip Google Identity Services belum siap. Muat ulang halaman atau pilih akun Gmail tersimpan di bawah.');
      return;
    }

    setError('');
    setIsGoogleLoading(true);
    try {
      const client = gAccounts.initTokenClient({
        client_id: cid,
        scope: 'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
        callback: async (resp) => {
          if (resp.error || !resp.access_token) {
            setIsGoogleLoading(false);
            setError('Login Google Gmail dibatalkan atau gagal.');
            return;
          }
          try {
            const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
              headers: { Authorization: `Bearer ${resp.access_token}` },
            });
            const profile = (await res.json()) as { email?: string; name?: string };
            if (!profile?.email) {
              throw new Error('Email Google tidak terbaca.');
            }
            onLoginSuccess({
              email: profile.email.toLowerCase(),
              name: profile.name || profile.email.split('@')[0],
              provider: 'google',
              loggedInAt: new Date().toISOString(),
            });
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal membaca profil Google.');
          } finally {
            setIsGoogleLoading(false);
          }
        },
      });
      client.requestAccessToken({ prompt: 'select_account' });
    } catch {
      setIsGoogleLoading(false);
      setError('Gagal membuka pemilih akun Google Gmail.');
    }
  };

  const handleSaveInlineClientId = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inlineClientId.trim();
    if (!trimmed) {
      setError('Masukkan Google OAuth 2.0 Client ID terlebih dahulu.');
      return;
    }
    onSaveGoogleClientId(trimmed);
    setShowGoogleSetup(false);
    triggerGoogleOAuth(trimmed);
  };

  return (
    <div className="relative min-h-screen flex flex-col bg-[#0B0E14] text-[#E6E9EF] overflow-x-clip">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 studio-ambient-glow"
      />

      {/* Top Navigation Bar: strict 3-Zone Contract */}
      <header className="relative z-20 border-b border-white/10 bg-[#0B0E14]/95">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-4 sm:gap-8 px-4 py-3.5 sm:px-8">
          <a
            href="#portal-hero"
            className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <span className="h-2.5 w-2.5 rounded-sm bg-[#E5484D]" aria-hidden="true" />
            <span>Free AI Video Studio</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#9AA4B2]" aria-label="Navigasi Portal">
            <a href="#alur-produksi" className="hover:text-white whitespace-nowrap shrink-0">
              Alur Produksi
            </a>
            <a href="#keunggulan-gratis" className="hover:text-white whitespace-nowrap shrink-0">
              Riwayat &amp; Seri
            </a>
            <button
              type="button"
              onClick={onOpenSettings}
              className="hover:text-white whitespace-nowrap shrink-0"
            >
              Layanan &amp; Key
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {onChangeThemePreset && (
              <div
                className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121722] px-2 py-1.5"
                title="Pilih Warna Tema Studio"
              >
                {LOGIN_THEME_SWATCHES.map((t) => {
                  const active = themePreset === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onChangeThemePreset(t.id)}
                      aria-label={`Tema ${t.label}`}
                      aria-pressed={active}
                      title={`Tema ${t.label}`}
                      style={{ backgroundColor: t.color }}
                      className={`h-3.5 w-3.5 rounded-full ${
                        active ? 'ring-2 ring-white scale-110' : 'opacity-65 hover:opacity-100'
                      }`}
                    />
                  );
                })}
              </div>
            )}
            <button
              type="button"
              onClick={handleFloatingLoginClick}
              className="rounded-lg border border-white/15 bg-[#121722] px-4 py-2 text-xs font-semibold text-white hover:border-[#E5484D] hover:bg-[#181E2C] whitespace-nowrap shrink-0"
            >
              Masuk Studio
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Portal Content */}
      <main id="portal-hero" className="relative z-10 mx-auto w-full max-w-[1360px] flex-1 px-4 py-10 sm:px-8 lg:py-14">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-stretch">
          {/* Left Column: Editorial Studio Showcase */}
          <section className="lg:col-span-7 flex flex-col justify-between gap-8">
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#9AA4B2]">
                <span>Studio Kreator AI 2026</span>
                <span aria-hidden="true">·</span>
                <span>100% Client-Side</span>
                <span aria-hidden="true">·</span>
                <span>Ekspor 1 File .MP4 Terpadu</span>
              </div>

              <h1
                className="font-display text-3xl font-bold tracking-tight text-white sm:text-5xl lg:leading-[1.12]"
                style={{ textWrap: 'balance' }}
              >
                Produksi Video FYP Profesional Dari Ide Hingga Tayang di YouTube
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-[#9AA4B2]">
                Masuk 1 klik lewat Google Gmail atau email Anda. Naskah, suara narator, musik latar, subtitle karaoke, hingga thumbnail terkemas menjadi 1 file .MP4 siap unggah dan riwayat proyek tersimpan per akun.
              </p>
            </div>

            {/* Studio Visual Frame with Scrim & Zero-Broken-Image Fallback */}
            <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-[#141A26] via-[#101520] to-[#0B0E14] aspect-[16/9]">
              {!backdropFailed ? (
                <img
                  src={studioBackdropImg}
                  alt="Meja penyuntingan video studio profesional dengan monitor timeline warna gelap dan pencahayaan aksen merah"
                  referrerPolicy="no-referrer"
                  onError={() => setBackdropFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center p-8 text-center">
                  <Play className="h-10 w-10 text-[#E5484D]" />
                  <p className="mt-3 font-display text-lg font-semibold text-white">Ruang Kerja Produksi Video AI</p>
                  <p className="mt-1 text-xs text-[#9AA4B2]">Storyboard, Voiceover &amp; Render HTML5 Canvas</p>
                </div>
              )}

              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#0B0E14] via-[#0B0E14]/35 to-transparent"
              />

              <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-4 p-5 sm:p-6">
                <div>
                  <p className="font-mono-tabular text-xs text-[#E5484D]">Alur Otomatis Terintegrasi</p>
                  <p className="mt-1 font-display text-lg font-semibold text-white">
                    Shorts 9:16 &amp; YouTube 16:9 Siap Unggah
                  </p>
                </div>
                <button
                  type="button"
                  onClick={focusLoginForm}
                  className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-3.5 py-2 text-xs font-medium text-white backdrop-blur-md border border-white/15 hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="h-3.5 w-3.5 text-[#E5484D]" />
                  Mulai Proyek Pertama
                </button>
              </div>
            </div>

            {/* Clean Editorial Capability Strip */}
            <div
              id="alur-produksi"
              className="grid grid-cols-2 gap-6 border-t border-white/10 pt-6 sm:grid-cols-4"
            >
              <div>
                <p className="font-mono-tabular text-xs text-[#E5484D]">01</p>
                <p className="mt-1 text-sm font-semibold text-white">Riset Fakta Web</p>
                <p className="mt-0.5 text-xs text-[#9AA4B2]">Wikipedia ID/EN &amp; Knowledge Graph</p>
              </div>
              <div>
                <p className="font-mono-tabular text-xs text-[#E5484D]">02</p>
                <p className="mt-1 text-sm font-semibold text-white">Naskah &amp; Seri</p>
                <p className="mt-0.5 text-xs text-[#9AA4B2]">Hook 3 detik &amp; lanjutan episode</p>
              </div>
              <div>
                <p className="font-mono-tabular text-xs text-[#E5484D]">03</p>
                <p className="mt-1 text-sm font-semibold text-white">Suara &amp; Visual</p>
                <p className="mt-0.5 text-xs text-[#9AA4B2]">TTS gratis + storyboard dinamis</p>
              </div>
              <div>
                <p className="font-mono-tabular text-xs text-[#E5484D]">04</p>
                <p className="mt-1 text-sm font-semibold text-white">Riwayat Per Email</p>
                <p className="mt-0.5 text-xs text-[#9AA4B2]">Lanjutkan edit atau buat seri baru</p>
              </div>
            </div>
          </section>

          {/* Right Column: Elevated Glass Login Portal */}
          <section className="lg:col-span-5 flex flex-col justify-center">
            <div
              ref={formCardRef}
              className={`rounded-2xl border bg-[#121722] p-6 sm:p-8 shadow-[0_24px_70px_rgba(0,0,0,0.65)] space-y-5 ${
                highlightForm
                  ? 'border-[#E5484D] ring-2 ring-[#E5484D]/35'
                  : 'border-white/15'
              }`}
            >
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#E5484D]">Akses Ruang Kerja &amp; Riwayat Proyek</p>
                <h2 className="font-display text-2xl font-bold tracking-tight text-white">
                  Masuk ke Studio Kreator
                </h2>
                <p className="text-sm text-[#9AA4B2]">
                  Pilih akun Google Gmail Anda atau masuk sekali dengan email agar proyek tersimpan rapi per akun.
                </p>
              </div>

              {/* Primary Google Gmail One-Click Button */}
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={isGoogleLoading}
                  onClick={() => triggerGoogleOAuth()}
                  className="w-full inline-flex items-center justify-center gap-3 rounded-xl border border-white/20 bg-white px-5 py-3.5 text-sm font-semibold text-[#0B0E14] shadow-[0_10px_28px_rgba(255,255,255,0.12)] transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#F3F4F6] disabled:opacity-60"
                >
                  <GoogleLogoSvg />
                  <span>{isGoogleLoading ? 'Membuka Google Gmail...' : 'Masuk dengan Google (Gmail)'}</span>
                </button>

                {showGoogleSetup && (
                  <form
                    onSubmit={handleSaveInlineClientId}
                    className="rounded-xl border border-white/15 bg-[#0B0E14] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs leading-relaxed text-[#9AA4B2]">
                        Opsional: tempel Google Client ID di bawah, atau langsung ketik alamat email Anda di formulir bawah tanpa perlu Client ID.
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowGoogleSetup(false)}
                        aria-label="Tutup form Client ID"
                        className="text-[#9AA4B2] hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={inlineClientId}
                      onChange={(e) => setInlineClientId(e.target.value)}
                      placeholder="1234567890-xxxx.apps.googleusercontent.com"
                      className="w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="text-xs text-[#9AA4B2] underline underline-offset-2 hover:text-white"
                      >
                        Buka Layanan &amp; Key
                      </button>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#F2555A]"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Simpan &amp; Lanjut Google
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Quick 1-Click Saved Gmail / Email Accounts (No Retyping!) */}
              {savedAccounts.length > 0 && (
                <div className="space-y-2 border-t border-white/10 pt-4">
                  <p className="text-xs font-medium text-[#9AA4B2]">
                    Masuk cepat 1 klik (tidak perlu ketik ulang email):
                  </p>
                  <div className="space-y-2">
                    {savedAccounts.map((acc) => (
                      <div
                        key={acc.email}
                        className="flex items-center justify-between gap-2 rounded-xl border border-white/12 bg-[#0B0E14] px-3 py-2 hover:border-[#E5484D]/60 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => submitLogin(acc.email, acc.name, acc.provider)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          {acc.provider === 'google' || acc.email.endsWith('@gmail.com') ? (
                            <GoogleLogoSvg />
                          ) : (
                            <UserCheck className="h-4 w-4 text-[#E5484D] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-white">{acc.name}</p>
                            <p className="truncate text-[11px] text-[#9AA4B2]">{acc.email}</p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveSavedAccount(acc.email)}
                          title="Hapus akun dari daftar cepat"
                          className="shrink-0 rounded p-1 text-[#6C7687] hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="relative flex items-center">
                <div className="flex-grow border-t border-white/10" />
                <span className="mx-3 text-xs text-[#6C7687]">atau tulis email baru</span>
                <div className="flex-grow border-t border-white/10" />
              </div>

              <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                <div>
                  <label htmlFor="login-email" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                    Alamat Gmail / Email
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#6C7687]" />
                    <input
                      ref={emailInputRef}
                      id="login-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nama@gmail.com"
                      autoComplete="email"
                      className="w-full rounded-xl border border-white/12 bg-[#0B0E14] pl-10 pr-4 py-3 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="login-name" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                    Nama Kreator / Channel (Opsional)
                  </label>
                  <input
                    id="login-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Contoh: Studio Edukasi ID"
                    autoComplete="name"
                    className="w-full rounded-xl border border-white/12 bg-[#0B0E14] px-4 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none transition-colors"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
                  >
                    {error}
                  </div>
                )}

                <div className="flex gap-2.5">
                  <button
                    type="submit"
                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5484D] px-5 py-3 text-sm font-semibold text-white studio-cta-shadow transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#F2555A] whitespace-nowrap"
                  >
                    <span>Masuk dengan Email</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    title="Semua layanan pihak ke-3 (Gemini, Suara, YouTube, GitHub)"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#0B0E14] px-3.5 py-3 text-xs font-medium text-[#E6E9EF] hover:border-white/25 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#9AA4B2]" />
                    <span>Layanan &amp; Key</span>
                  </button>
                </div>
              </form>

              <div id="keunggulan-gratis" className="border-t border-white/10 pt-4 space-y-1.5 text-xs text-[#9AA4B2]">
                <div className="flex items-center gap-2 font-medium text-white">
                  <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Gratis Permanen (Opsi B) · Riwayat Proyek Tersimpan Per Email</span>
                </div>
                <p className="leading-relaxed">
                  Setiap akun menyimpan riwayat video &amp; seri masing-masing di browser Anda agar mudah dilanjutkan ke episode berikutnya.
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="relative z-10 border-t border-white/10 bg-[#0B0E14] py-5 pb-24 sm:pb-6">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-4 px-4 text-xs text-[#9AA4B2] sm:px-8">
          <span>Free AI Video Studio · Workspace &amp; Riwayat Proyek Per Email</span>
          <span className="inline-flex items-center gap-1.5">
            <LockKeyhole className="h-3.5 w-3.5 text-[#6C7687]" />
            Zero Hardcoded Secrets
          </span>
        </div>
      </footer>

      {/* Floating Action Login Button (Tombol Log In Melayang) */}
      <div className="fixed bottom-5 right-5 z-40 sm:bottom-7 sm:right-7">
        <button
          type="button"
          onClick={handleFloatingLoginClick}
          className="group inline-flex items-center gap-2.5 rounded-xl border border-white/20 bg-[#E5484D] px-5 py-3 text-sm font-semibold text-white studio-cta-shadow-lg transition-transform duration-150 hover:-translate-y-1 hover:bg-[#F2555A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white whitespace-nowrap shrink-0"
        >
          <LockKeyhole className="h-4 w-4 shrink-0" />
          <span>
            {hasValidTypedEmail
              ? 'Masuk Sekarang'
              : savedAccounts.length === 1
                ? `Masuk (${savedAccounts[0].name})`
                : 'Log In Studio'}
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
        </button>
      </div>
    </div>
  );
};
