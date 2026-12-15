import React, { useMemo, useRef, useState } from 'react';
import { ArrowRight, KeyRound, LockKeyhole, Mail, Play, ShieldCheck, Sparkles, UserCheck } from 'lucide-react';
import studioBackdropImg from '../assets/images/studio_login_backdrop_1797358269784.jpg';

export interface UserSession {
  email: string;
  name: string;
  provider: 'email' | 'google';
  loggedInAt: string;
}

interface EmailLoginGateProps {
  savedGoogleClientId?: string;
  onLoginSuccess: (session: UserSession) => void;
  onOpenSettings: () => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function getRecentEmails(): string[] {
  try {
    const emails: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('faivs_config_v1::')) {
        const email = k.replace('faivs_config_v1::', '').trim().toLowerCase();
        if (EMAIL_REGEX.test(email) && !emails.includes(email)) {
          emails.push(email);
        }
      }
    }
    return emails.slice(0, 3);
  } catch {
    return [];
  }
}

export const EmailLoginGate: React.FC<EmailLoginGateProps> = ({
  savedGoogleClientId,
  onLoginSuccess,
  onOpenSettings,
}) => {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [highlightForm, setHighlightForm] = useState(false);

  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const formCardRef = useRef<HTMLDivElement | null>(null);
  const recentEmails = useMemo(() => getRecentEmails(), []);

  const submitLogin = (targetEmail: string, targetName?: string) => {
    const cleanEmail = targetEmail.trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      setError('Masukkan alamat email yang valid (contoh: nama@gmail.com).');
      focusLoginForm();
      return;
    }
    setError('');
    const derivedName = (targetName ?? name).trim() || cleanEmail.split('@')[0] || 'Kreator';
    onLoginSuccess({
      email: cleanEmail,
      name: derivedName,
      provider: 'email',
      loggedInAt: new Date().toISOString(),
    });
  };

  const handleEmailSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitLogin(email, name);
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
    focusLoginForm();
  };

  const handleGoogleSignIn = () => {
    const cid = (savedGoogleClientId || '').trim();
    if (!cid) {
      onOpenSettings();
      setError(
        'Untuk login langsung dengan tombol Google, isi Google OAuth Client ID di Settings terlebih dahulu — atau masukkan email Anda di form sebelah.'
      );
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
      setError('Skrip Google Identity Services belum siap. Gunakan form email di atas atau muat ulang halaman.');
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
            setError('Login Google dibatalkan atau gagal.');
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
      setError('Gagal membuka jendela login Google.');
    }
  };

  return (
    <div className="relative min-h-screen flex flex-col bg-[#0B0E14] text-[#E6E9EF] overflow-x-clip">
      {/* Subtle architectural grid & radial obsidian illumination */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(229,72,77,0.12),transparent_52%),radial-gradient(ellipse_at_bottom_left,rgba(56,189,248,0.06),transparent_50%)]"
      />

      {/* Top Navigation Bar: strict 3-Zone Contract */}
      <header className="relative z-20 border-b border-white/10 bg-[#0B0E14]/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-8 px-4 py-3.5 sm:px-8">
          <a
            href="#portal-hero"
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Free AI Video Studio
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#9AA4B2]" aria-label="Navigasi Portal">
            <a href="#alur-produksi" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Alur Produksi
            </a>
            <a href="#keunggulan-gratis" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Mode Gratis
            </a>
            <button
              type="button"
              onClick={onOpenSettings}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Pengaturan Key
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleFloatingLoginClick}
              className="rounded-lg border border-white/15 bg-[#121722] px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-[#E5484D] hover:bg-[#181E2C] whitespace-nowrap shrink-0"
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
                <span>Studio Produksi Video Browser</span>
                <span aria-hidden="true">·</span>
                <span>100% Client-Side</span>
                <span aria-hidden="true">·</span>
                <span>Tanpa Biaya Server</span>
              </div>

              <h1
                className="font-display text-3xl font-bold tracking-tight text-white sm:text-5xl lg:leading-[1.12]"
                style={{ textWrap: 'balance' }}
              >
                Produksi Video Profesional Dari Ide Hingga Tayang di YouTube
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-[#9AA4B2]">
                Riset fakta web otomatis layaknya mesin pencari, tulis naskah hook 3 detik, rakit narasi suara serta
                visual storyboard di HTML5 Canvas, lalu unduh atau unggah langsung ke kanal Anda.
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

            {/* Clean Editorial Capability Strip (No Nested Cards) */}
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
                <p className="mt-1 text-sm font-semibold text-white">Naskah Hook 3s</p>
                <p className="mt-0.5 text-xs text-[#9AA4B2]">Struktur retensi &amp; CTA Subscribe</p>
              </div>
              <div>
                <p className="font-mono-tabular text-xs text-[#E5484D]">03</p>
                <p className="mt-1 text-sm font-semibold text-white">Suara &amp; Visual</p>
                <p className="mt-0.5 text-xs text-[#9AA4B2]">TTS gratis + storyboard dinamis</p>
              </div>
              <div>
                <p className="font-mono-tabular text-xs text-[#E5484D]">04</p>
                <p className="mt-1 text-sm font-semibold text-white">Render &amp; Push</p>
                <p className="mt-0.5 text-xs text-[#9AA4B2]">Simpan lokal atau unggah YouTube</p>
              </div>
            </div>
          </section>

          {/* Right Column: Elevated Glass Login Portal */}
          <section className="lg:col-span-5 flex flex-col justify-center">
            <div
              ref={formCardRef}
              className={`rounded-2xl border bg-[#121722]/95 p-6 sm:p-8 shadow-[0_24px_70px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-all duration-200 space-y-6 ${
                highlightForm
                  ? 'border-[#E5484D] ring-2 ring-[#E5484D]/35'
                  : 'border-white/15'
              }`}
            >
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#E5484D]">Akses Ruang Kerja Pribadi</p>
                <h2 className="font-display text-2xl font-bold tracking-tight text-white">
                  Masuk ke Studio Kreator
                </h2>
                <p className="text-sm text-[#9AA4B2]">
                  Gunakan email Anda untuk memisahkan riwayat proyek, preferensi format, dan kunci API secara lokal.
                </p>
              </div>

              {recentEmails.length > 0 && (
                <div className="space-y-2 border-b border-white/10 pb-4">
                  <p className="text-xs font-medium text-[#9AA4B2]">Akun tersimpan di browser ini:</p>
                  <div className="flex flex-wrap gap-2">
                    {recentEmails.map((savedEmail) => (
                      <button
                        key={savedEmail}
                        type="button"
                        onClick={() => submitLogin(savedEmail)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-1.5 text-xs font-medium text-[#E6E9EF] hover:border-[#E5484D]/60 hover:text-white transition-colors"
                      >
                        <UserCheck className="h-3.5 w-3.5 text-[#E5484D]" />
                        <span className="max-w-[200px] truncate">{savedEmail}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={handleEmailSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                    Alamat Email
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
                    Nama Kreator atau Channel (Opsional)
                  </label>
                  <input
                    id="login-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Contoh: Studio Edukasi ID"
                    autoComplete="name"
                    className="w-full rounded-xl border border-white/12 bg-[#0B0E14] px-4 py-3 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none transition-colors"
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

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5484D] px-6 py-3.5 text-sm font-semibold text-white shadow-[0_12px_32px_rgba(229,72,77,0.38)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#F2555A] hover:shadow-[0_16px_36px_rgba(229,72,77,0.48)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5484D]"
                >
                  <span>Masuk dengan Email</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>

              <div className="relative flex items-center">
                <div className="flex-grow border-t border-white/10" />
                <span className="mx-3 text-xs text-[#6C7687]">atau lanjutkan dengan</span>
                <div className="flex-grow border-t border-white/10" />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={isGoogleLoading}
                  onClick={handleGoogleSignIn}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#181E2C] px-4 py-3 text-xs font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#E5484D]" />
                  <span>{isGoogleLoading ? 'Menghubungkan...' : 'Google OAuth'}</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#0B0E14] px-4 py-3 text-xs font-medium text-[#E6E9EF] transition-colors hover:border-white/25 hover:text-white whitespace-nowrap"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[#9AA4B2]" />
                  <span>Atur API Key</span>
                </button>
              </div>

              <div id="keunggulan-gratis" className="border-t border-white/10 pt-5 space-y-2 text-xs text-[#9AA4B2]">
                <div className="flex items-center gap-2 font-medium text-white">
                  <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Gratis Permanen (Opsi B) · Tanpa Kartu Kredit</span>
                </div>
                <p className="leading-relaxed">
                  Seluruh proses berjalan langsung di browser Anda tanpa server berbayar. Anda tetap bisa meriset topik
                  dan merender video tanpa API Key, atau menambahkan Gemini Free Tier Key pribadi kapan saja.
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="relative z-10 border-t border-white/10 bg-[#0B0E14] py-5 pb-24 sm:pb-6">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-4 px-4 text-xs text-[#9AA4B2] sm:px-8">
          <span>Free AI Video Studio · Workspace Lokal Terisolasi Per Email</span>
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
          className="group inline-flex items-center gap-2.5 rounded-xl border border-white/20 bg-[#E5484D] px-5 py-3 text-sm font-semibold text-white shadow-[0_18px_42px_rgba(229,72,77,0.48)] backdrop-blur-md transition-all duration-200 hover:-translate-y-1 hover:bg-[#F2555A] hover:shadow-[0_22px_48px_rgba(229,72,77,0.62)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white whitespace-nowrap shrink-0"
        >
          <LockKeyhole className="h-4 w-4 shrink-0" />
          <span>{EMAIL_REGEX.test(email.trim().toLowerCase()) ? 'Masuk Sekarang' : 'Log In Studio'}</span>
          <ArrowRight className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
        </button>
      </div>
    </div>
  );
};
