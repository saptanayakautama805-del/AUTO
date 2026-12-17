import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
  UploadCloud,
  Volume2,
  X,
  Youtube,
} from 'lucide-react';
import readmeRaw from '../../README.md?raw';
import { FREE_TIER_GEMINI_MODELS, normalizeFreeGeminiModel } from '../services/geminiClient';
import {
  enableGitHubPagesSite,
  ensureOrRenameGitHubRepo,
  GitHubUser,
  pushFilesToGitHubRepo,
  verifyGitHubToken,
} from '../services/githubClient';
import {
  AI_PROVIDER_OPTIONS,
  CLAUDE_MODELS,
  OPENAI_MODELS,
  OPENAI_TTS_VOICES,
} from '../services/multiAiClient';
import { ELEVENLABS_MODELS, fetchElevenLabsAccountInfo } from '../services/ttsClient';
import { AiProvider, ElevenLabsModelId, StudioConfig, StudioThemePreset, YouTubeChannel } from '../types/studio';

export type IntegrationHubTab = 'all' | 'ai' | 'youtube' | 'github';

const THEME_PRESET_OPTIONS: Array<{ id: StudioThemePreset; label: string; swatch: string }> = [
  { id: 'cobalt', label: 'Cobalt Modern', swatch: '#3B82F6' },
  { id: 'crimson', label: 'Crimson Editorial', swatch: '#E5484D' },
  { id: 'emerald', label: 'Emerald Creator', swatch: '#10B981' },
  { id: 'amber', label: 'Amber Cinema', swatch: '#F59E0B' },
];

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: IntegrationHubTab;
  config: StudioConfig;
  onSaveConfig: (next: StudioConfig) => void;
  onResetKeys: () => void;
  themePreset?: StudioThemePreset;
  onChangeThemePreset?: (next: StudioThemePreset) => void;
  youtubeChannel?: YouTubeChannel | null;
  isConnectingYt?: boolean;
  onConnectYouTube?: () => Promise<void> | void;
  onDisconnectYouTube?: () => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

type ExportFileKey = 'index.html' | 'style.css' | 'app.js' | 'README.md';

const GH_TOKEN_STORAGE_KEY = 'faivs_gh_pat_v1';
const GH_TARGET_STORAGE_KEY = 'faivs_gh_target_v1';

function loadSavedGhTarget(): { user: string; repo: string; renameFrom: string } {
  try {
    const raw = localStorage.getItem(GH_TARGET_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { user?: string; repo?: string; renameFrom?: string };
      return {
        user: String(parsed.user || ''),
        repo: String(parsed.repo || 'studio-video-ai'),
        renameFrom: String(parsed.renameFrom || ''),
      };
    }
  } catch {
    // Ignore
  }
  return { user: '', repo: 'studio-video-ai', renameFrom: '' };
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'all',
  config,
  onSaveConfig,
  onResetKeys,
  themePreset = 'cobalt',
  onChangeThemePreset,
  youtubeChannel = null,
  isConnectingYt = false,
  onConnectYouTube,
  onDisconnectYouTube,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<IntegrationHubTab>(initialTab);
  const [draft, setDraft] = useState<StudioConfig>(config);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showOpenaiKey, setShowOpenaiKey] = useState(false);
  const [showClaudeKey, setShowClaudeKey] = useState(false);
  const [showElevenKey, setShowElevenKey] = useState(false);
  const [showTtsKey, setShowTtsKey] = useState(false);
  const [showGhToken, setShowGhToken] = useState(false);
  const [testingEleven, setTestingEleven] = useState(false);
  const [elevenStatusMsg, setElevenStatusMsg] = useState('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Unified GitHub Pages state (previously separate modal)
  const initialTarget = loadSavedGhTarget();
  const [activeFile, setActiveFile] = useState<ExportFileKey>('index.html');
  const [githubUser, setGithubUser] = useState(initialTarget.user);
  const [repoName, setRepoName] = useState(initialTarget.repo);
  const [renameFromRepo, setRenameFromRepo] = useState(initialTarget.renameFrom);
  const [ghToken, setGhToken] = useState(() => {
    try {
      return localStorage.getItem(GH_TOKEN_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [connectedUser, setConnectedUser] = useState<GitHubUser | null>(null);
  const [isConnectingGh, setIsConnectingGh] = useState(false);
  const [isPushingGh, setIsPushingGh] = useState(false);
  const [pushStatus, setPushStatus] = useState('');
  const [pushError, setPushError] = useState('');
  const [publishedUrl, setPublishedUrl] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [contents, setContents] = useState<Record<ExportFileKey, string>>({
    'index.html': '',
    'style.css': '',
    'app.js': '',
    'README.md': readmeRaw,
  });

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setDraft(config);
    setElevenStatusMsg('');

    let cancelled = false;
    const loadStaticFiles = async () => {
      try {
        const [htmlRes, cssRes, jsRes] = await Promise.all([
          fetch('./github-pages/index.html'),
          fetch('./github-pages/style.css'),
          fetch('./github-pages/app.js'),
        ]);
        const [html, css, js] = await Promise.all([
          htmlRes.text(),
          cssRes.text(),
          jsRes.text(),
        ]);
        if (!cancelled) {
          setContents({
            'index.html': html,
            'style.css': css,
            'app.js': js,
            'README.md': readmeRaw,
          });
        }
      } catch {
        // Keep existing state
      }
    };
    void loadStaticFiles();

    if (ghToken.trim() && !connectedUser) {
      verifyGitHubToken(ghToken)
        .then((u) => {
          if (!cancelled) {
            setConnectedUser(u);
            setGithubUser(u.login);
          }
        })
        .catch(() => {
          // Wait for manual reconnect
        });
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialTab, config]);

  useEffect(() => {
    try {
      localStorage.setItem(
        GH_TARGET_STORAGE_KEY,
        JSON.stringify({ user: githubUser, repo: repoName, renameFrom: renameFromRepo })
      );
    } catch {
      // Ignore
    }
  }, [githubUser, repoName, renameFromRepo]);

  if (!isOpen) return null;

  const commitDraftToApp = (closeAfter = false) => {
    const cleaned: StudioConfig = {
      ...draft,
      aiProvider: draft.aiProvider || 'auto',
      geminiApiKey: draft.geminiApiKey.trim(),
      openaiApiKey: (draft.openaiApiKey || '').trim(),
      openaiModel: draft.openaiModel || 'gpt-4o-mini',
      claudeApiKey: (draft.claudeApiKey || '').trim(),
      claudeModel: draft.claudeModel || 'claude-sonnet-4-20250514',
      openaiTtsVoice: draft.openaiTtsVoice || 'coral',
      googleClientId: draft.googleClientId.trim(),
      elevenLabsApiKey: draft.elevenLabsApiKey.trim(),
      elevenLabsModel: draft.elevenLabsModel || 'eleven_multilingual_v2',
      externalTtsApiKey: draft.externalTtsApiKey.trim(),
      geminiModel: normalizeFreeGeminiModel(draft.geminiModel),
    };
    onSaveConfig(cleaned);
    if (closeAfter) {
      onNotify('success', 'Semua pengaturan layanan & kunci Multi-AI disimpan ke browser.');
      onClose();
    }
    return cleaned;
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    commitDraftToApp(true);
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

  const handleConnectYouTubeFromHub = async () => {
    const saved = commitDraftToApp(false);
    if (!saved.googleClientId) {
      onNotify(
        'warning',
        'Tempel dulu Google Client ID pada kolom di atas sebelum menghubungkan akun YouTube.'
      );
      return;
    }
    await onConnectYouTube?.();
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
        aiProvider:
          imported.aiProvider === 'gemini' ||
          imported.aiProvider === 'openai' ||
          imported.aiProvider === 'claude' ||
          imported.aiProvider === 'free-ai'
            ? imported.aiProvider
            : 'auto',
        geminiApiKey: String(imported.geminiApiKey ?? ''),
        geminiModel: normalizeFreeGeminiModel(String(imported.geminiModel ?? 'gemini-4-hydrogen')),
        openaiApiKey: String(imported.openaiApiKey ?? ''),
        openaiModel: String(imported.openaiModel ?? 'gpt-4o-mini'),
        claudeApiKey: String(imported.claudeApiKey ?? ''),
        claudeModel: String(imported.claudeModel ?? 'claude-sonnet-4-20250514'),
        openaiTtsVoice: String(imported.openaiTtsVoice ?? 'coral'),
        googleClientId: String(imported.googleClientId ?? ''),
        ttsProvider:
          imported.ttsProvider === 'edge-tts' ||
          imported.ttsProvider === 'voice-clone' ||
          imported.ttsProvider === 'openai-tts' ||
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

  const handleResetAll = () => {
    onResetKeys();
    setDraft({
      aiProvider: 'auto',
      geminiApiKey: '',
      geminiModel: 'gemini-4-hydrogen',
      openaiApiKey: '',
      openaiModel: 'gpt-4o-mini',
      claudeApiKey: '',
      claudeModel: 'claude-sonnet-4-20250514',
      openaiTtsVoice: 'coral',
      googleClientId: '',
      ttsProvider: 'edge-tts',
      elevenLabsApiKey: '',
      elevenLabsModel: 'eleven_multilingual_v2',
      externalTtsApiKey: '',
    });
    setElevenStatusMsg('');
    setConnectedUser(null);
    setGhToken('');
    setPublishedUrl('');
    setPushStatus('');
    setPushError('');
    try {
      localStorage.removeItem(GH_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore
    }
    onNotify('info', 'Semua API Key, Client ID, dan Token GitHub telah dihapus dari browser.');
  };

  // GitHub handlers
  const cleanUser = githubUser.trim().replace(/[^a-zA-Z0-9-]/g, '') || 'username-anda';
  const cleanRepo = repoName.trim().replace(/[^a-zA-Z0-9._-]/g, '') || 'studio-video-ai';
  const isUserSite = cleanRepo.toLowerCase() === `${cleanUser.toLowerCase()}.github.io`;
  const githubPagesOrigin = `https://${cleanUser}.github.io`;
  const githubPagesUrl = isUserSite ? `${githubPagesOrigin}/` : `${githubPagesOrigin}/${cleanRepo}/`;
  const gitRemoteUrl = `https://github.com/${cleanUser}/${cleanRepo}.git`;
  const gitCommands = [
    'git init',
    'git add index.html style.css app.js README.md',
    'git commit -m "Deploy Free AI Video Studio"',
    'git branch -M main',
    `git remote add origin ${gitRemoteUrl}`,
    'git push -u origin main',
  ].join('\n');

  const handleConnectGitHub = async () => {
    setPushError('');
    setPushStatus('');
    setIsConnectingGh(true);
    try {
      const user = await verifyGitHubToken(ghToken);
      setConnectedUser(user);
      setGithubUser(user.login);
      try {
        localStorage.setItem(GH_TOKEN_STORAGE_KEY, ghToken.trim());
      } catch {
        // Ignore
      }
      onNotify('success', `Akun GitHub @${user.login} terhubung.`);
    } catch (err) {
      setPushError(err instanceof Error ? err.message : 'Gagal terhubung ke GitHub.');
    } finally {
      setIsConnectingGh(false);
    }
  };

  const handleDisconnectGitHub = () => {
    setConnectedUser(null);
    setGhToken('');
    setPublishedUrl('');
    setPushStatus('');
    setPushError('');
    try {
      localStorage.removeItem(GH_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  const handleDirectPush = async () => {
    setPushError('');
    setPublishedUrl('');
    if (!ghToken.trim()) {
      setPushError('Masukkan Token GitHub terlebih dahulu.');
      return;
    }
    if (!contents['index.html'] || !contents['app.js']) {
      setPushError('File statis belum selesai dimuat. Tunggu sebentar lalu coba lagi.');
      return;
    }

    setIsPushingGh(true);
    try {
      setPushStatus('Memverifikasi akun GitHub...');
      const user = connectedUser || (await verifyGitHubToken(ghToken));
      setConnectedUser(user);
      const owner = user.login;
      setGithubUser(owner);

      setPushStatus(`Menyiapkan repository "${cleanRepo}"...`);
      const repoInfo = await ensureOrRenameGitHubRepo({
        token: ghToken,
        owner,
        targetRepo: cleanRepo,
        renameFromRepo: renameFromRepo.trim(),
      });

      const actionLabel =
        repoInfo.action === 'renamed'
          ? `Repository "${renameFromRepo}" berhasil diubah menjadi "${repoInfo.repoName}".`
          : repoInfo.action === 'created'
          ? `Repository baru "${repoInfo.repoName}" dibuat.`
          : `Repository "${repoInfo.repoName}" ditemukan.`;
      setPushStatus(actionLabel);

      await pushFilesToGitHubRepo({
        token: ghToken,
        owner,
        repo: repoInfo.repoName,
        branch: repoInfo.defaultBranch,
        files: [
          { path: 'index.html', content: contents['index.html'] },
          { path: 'style.css', content: contents['style.css'] },
          { path: 'app.js', content: contents['app.js'] },
          { path: 'README.md', content: contents['README.md'] },
          { path: '.nojekyll', content: '' },
        ],
        onProgress: (msg) => setPushStatus(msg),
      });

      setPushStatus('Mengaktifkan GitHub Pages...');
      const liveUrl = await enableGitHubPagesSite({
        token: ghToken,
        owner,
        repo: repoInfo.repoName,
        branch: repoInfo.defaultBranch,
      });

      setPublishedUrl(liveUrl);
      setPushStatus('Selesai! File berhasil di-push dan GitHub Pages aktif.');
    } catch (err) {
      setPushError(err instanceof Error ? err.message : 'Gagal push ke GitHub.');
    } finally {
      setIsPushingGh(false);
    }
  };

  const downloadFile = (filename: ExportFileKey) => {
    const text = contents[filename];
    if (!text) return;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadAll = () => {
    (['index.html', 'style.css', 'app.js', 'README.md'] as ExportFileKey[]).forEach((name, idx) => {
      setTimeout(() => downloadFile(name), idx * 180);
    });
  };

  const handleCopy = async (key: string, value: string) => {
    if (!value) return;
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const showAi = activeTab === 'all' || activeTab === 'ai';
  const showYoutube = activeTab === 'all' || activeTab === 'youtube';
  const showGithub = activeTab === 'all' || activeTab === 'github';

  const geminiReady = Boolean(draft.geminiApiKey.trim());
  const multiAiKeyReady = Boolean(
    geminiReady || draft.openaiApiKey?.trim() || draft.claudeApiKey?.trim()
  );
  const elevenReady = Boolean(draft.elevenLabsApiKey.trim());
  const youtubeReady = Boolean(youtubeChannel || draft.googleClientId.trim());
  const githubReady = Boolean(connectedUser || ghToken.trim());

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-xl border border-white/10 bg-[#121722] shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/10 bg-[#121722]/95 px-6 py-4 backdrop-blur">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-[#E5484D]" aria-hidden="true" />
            <div>
              <h2 id="settings-modal-title" className="text-lg font-semibold text-white">
                Pusat Layanan Pihak ke-3 &amp; Key
              </h2>
              <p className="text-xs text-[#9AA4B2]">
                Semua koneksi luar (Gemini AI, Suara, YouTube, GitHub) dikumpulkan di sini.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Pusat Layanan"
            className="rounded-lg p-2 text-[#9AA4B2] transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5484D]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-6 p-6">
          {/* Plain-language Beginner Reassurance Banner */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-100">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold text-emerald-200">
                  Tidak paham API Key? Tidak masalah — semua di bawah ini OPSIONAL!
                </p>
                <p className="text-xs leading-relaxed text-emerald-100/90">
                  Anda bisa langsung membuat video secara <strong>GRATIS tanpa mengisi apa pun</strong> (memakai suara Edge Neural &amp; pembuat naskah lokal). Isi bagian yang Anda butuhkan saja, dan semua kunci tersimpan aman hanya di browser Anda sendiri.
                </p>
              </div>
            </div>
          </div>

          {/* Unified Quick Status Strip + Filter Tabs */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <button
                type="button"
                onClick={() => setActiveTab('ai')}
                className="rounded-lg border border-white/10 bg-[#0B0E14] p-3 text-left transition-colors hover:border-white/25"
              >
                <div className="flex items-center justify-between">
                  <Sparkles className="h-4 w-4 text-[#E5484D]" />
                  <span
                    className={`text-[10px] font-semibold ${
                      multiAiKeyReady ? 'text-emerald-400' : 'text-sky-300'
                    }`}
                  >
                    {multiAiKeyReady ? 'Key Aktif' : 'Free AI Aktif'}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-semibold text-white">1. Multi-AI</p>
                <p className="text-[11px] text-[#9AA4B2]">Gemini · ChatGPT · Claude</p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('ai')}
                className="rounded-lg border border-white/10 bg-[#0B0E14] p-3 text-left transition-colors hover:border-white/25"
              >
                <div className="flex items-center justify-between">
                  <Volume2 className="h-4 w-4 text-[#E5484D]" />
                  <span
                    className={`text-[10px] font-semibold ${
                      elevenReady ? 'text-emerald-400' : 'text-sky-300'
                    }`}
                  >
                    {draft.ttsProvider === 'voice-clone'
                      ? 'Voice Clone'
                      : elevenReady
                      ? 'ElevenLabs'
                      : 'Gratis Aktif'}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-semibold text-white">2. Suara &amp; Kloning</p>
                <p className="text-[11px] text-[#9AA4B2]">Clone · Edge · ChatGPT</p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('youtube')}
                className="rounded-lg border border-white/10 bg-[#0B0E14] p-3 text-left transition-colors hover:border-white/25"
              >
                <div className="flex items-center justify-between">
                  <Youtube className="h-4 w-4 text-[#E5484D]" />
                  <span
                    className={`text-[10px] font-semibold ${
                      youtubeChannel
                        ? 'text-emerald-400'
                        : youtubeReady
                        ? 'text-amber-300'
                        : 'text-[#9AA4B2]'
                    }`}
                  >
                    {youtubeChannel ? 'Terhubung' : youtubeReady ? 'Siap Connect' : 'Opsional'}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-semibold text-white">3. YouTube</p>
                <p className="text-[11px] text-[#9AA4B2]">Upload video otomatis</p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('github')}
                className="rounded-lg border border-white/10 bg-[#0B0E14] p-3 text-left transition-colors hover:border-white/25"
              >
                <div className="flex items-center justify-between">
                  <FileCode2 className="h-4 w-4 text-[#E5484D]" />
                  <span
                    className={`text-[10px] font-semibold ${
                      githubReady ? 'text-emerald-400' : 'text-[#9AA4B2]'
                    }`}
                  >
                    {connectedUser ? `@${connectedUser.login}` : githubReady ? 'Token Ada' : 'Opsional'}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-semibold text-white">4. GitHub Pages</p>
                <p className="text-[11px] text-[#9AA4B2]">Online-kan web statis</p>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'ai', label: 'AI & Suara' },
                    { id: 'youtube', label: 'YouTube & Google' },
                    { id: 'github', label: 'GitHub Pages' },
                  ] as Array<{ id: IntegrationHubTab; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === tab.id
                        ? 'bg-[#E5484D] text-white'
                        : 'border border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {onChangeThemePreset && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[#9AA4B2] mr-1">Aksen:</span>
                  {THEME_PRESET_OPTIONS.map((t) => {
                    const active = themePreset === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        title={t.label}
                        onClick={() => onChangeThemePreset(t.id)}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors whitespace-nowrap ${
                          active
                            ? 'border-white/30 bg-[#181E2C] text-white font-medium'
                            : 'border-white/10 bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
                        }`}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: t.swatch }}
                        />
                        <span className="hidden sm:inline">{t.label.split(' ')[0]}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* SECTION 1 & 2: AI Gemini + Voice Engines */}
          {showAi && (
            <div className="space-y-5">
              {/* Card 1: Multi-AI (Auto Gratis + Gemini + ChatGPT + Claude) */}
              <section className="rounded-xl border border-white/10 bg-[#0B0E14] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      1. Otak AI Naskah &amp; Riset — Multi-AI (Auto Gratis · Gemini · ChatGPT · Claude)
                    </h3>
                    <p className="mt-0.5 text-xs text-[#9AA4B2]">
                      Semua key bersifat <strong>opsional</strong>. Jika dibiarkan kosong, studio tetap menyusun naskah &amp; riset lewat <strong>100% Free AI Engine</strong>. Isi key bila ingin memakai akun pribadi Gemini, OpenAI (ChatGPT), atau Anthropic (Claude).
                    </p>
                  </div>
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#121722] px-3 py-1.5 text-xs font-medium text-[#E6E9EF] hover:border-[#E5484D] hover:text-white whitespace-nowrap shrink-0"
                  >
                    Key Gemini Gratis <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>

                <div>
                  <label htmlFor="ai-provider-select" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                    Prioritas Otak AI Utama
                  </label>
                  <select
                    id="ai-provider-select"
                    value={draft.aiProvider || 'auto'}
                    onChange={(e) =>
                      setDraft({ ...draft, aiProvider: e.target.value as AiProvider })
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    {AI_PROVIDER_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label} — {opt.description}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="gemini-api-key" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                      Gemini API Key (Opsional)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="gemini-api-key"
                        type={showGeminiKey ? 'text' : 'password'}
                        value={draft.geminiApiKey}
                        onChange={(e) => setDraft({ ...draft, geminiApiKey: e.target.value })}
                        placeholder="AIzaSy... (opsional)"
                        autoComplete="off"
                        className="w-full rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowGeminiKey((v) => !v)}
                        className="shrink-0 rounded-lg border border-white/10 bg-[#181E2C] px-2.5 text-[#9AA4B2] hover:text-white"
                        aria-label={showGeminiKey ? 'Sembunyikan Gemini API Key' : 'Tampilkan Gemini API Key'}
                      >
                        {showGeminiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="gemini-model" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                      Model Gemini AI
                    </label>
                    <select
                      id="gemini-model"
                      value={draft.geminiModel}
                      onChange={(e) => setDraft({ ...draft, geminiModel: e.target.value })}
                      className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                    >
                      {FREE_TIER_GEMINI_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="openai-api-key" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                      ChatGPT / OpenAI API Key (Opsional)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="openai-api-key"
                        type={showOpenaiKey ? 'text' : 'password'}
                        value={draft.openaiApiKey || ''}
                        onChange={(e) => setDraft({ ...draft, openaiApiKey: e.target.value })}
                        placeholder="sk-proj-... (kosongkan untuk mode gratis)"
                        autoComplete="off"
                        className="w-full rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowOpenaiKey((v) => !v)}
                        className="shrink-0 rounded-lg border border-white/10 bg-[#181E2C] px-2.5 text-[#9AA4B2] hover:text-white"
                        aria-label={showOpenaiKey ? 'Sembunyikan OpenAI Key' : 'Tampilkan OpenAI Key'}
                      >
                        {showOpenaiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="openai-model" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                      Model ChatGPT (OpenAI)
                    </label>
                    <select
                      id="openai-model"
                      value={draft.openaiModel || 'gpt-4o-mini'}
                      onChange={(e) => setDraft({ ...draft, openaiModel: e.target.value })}
                      className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                    >
                      {OPENAI_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="claude-api-key" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                      Claude / Anthropic API Key (Opsional)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="claude-api-key"
                        type={showClaudeKey ? 'text' : 'password'}
                        value={draft.claudeApiKey || ''}
                        onChange={(e) => setDraft({ ...draft, claudeApiKey: e.target.value })}
                        placeholder="sk-ant-... (kosongkan untuk mode gratis)"
                        autoComplete="off"
                        className="w-full rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowClaudeKey((v) => !v)}
                        className="shrink-0 rounded-lg border border-white/10 bg-[#181E2C] px-2.5 text-[#9AA4B2] hover:text-white"
                        aria-label={showClaudeKey ? 'Sembunyikan Claude Key' : 'Tampilkan Claude Key'}
                      >
                        {showClaudeKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="claude-model" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                      Model Claude AI
                    </label>
                    <select
                      id="claude-model"
                      value={draft.claudeModel || 'claude-sonnet-4-20250514'}
                      onChange={(e) => setDraft({ ...draft, claudeModel: e.target.value })}
                      className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                    >
                      {CLAUDE_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </section>

              {/* Card 2: Suara AI Studio (Edge Default + Voice Cloning + ChatGPT Voice + ElevenLabs) */}
              <section className="rounded-xl border border-white/10 bg-[#0B0E14] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      2. Mesin Suara Narator &amp; AI Voice Cloning
                    </h3>
                    <p className="mt-0.5 text-xs text-[#9AA4B2]">
                      Default memakai <strong>Edge TTS Neural (Gratis tanpa key)</strong>, atau pilih <strong>AI Voice Cloning</strong> (kloning suara sendiri gratis di Tahap 2), <strong>ChatGPT Smart Voice</strong>, Gemini TTS, maupun ElevenLabs.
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
                    Tes Key ElevenLabs
                  </button>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="tts-provider" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                      Suara Utama Autopilot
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
                      className="w-full rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2.5 text-sm text-white focus:border-[#E5484D] focus:outline-none"
                    >
                      <option value="edge-tts">Edge TTS Neural (Gratis · Tanpa API Key)</option>
                      <option value="voice-clone">AI Voice Cloning (Suara Sendiri Gratis / ElevenLabs)</option>
                      <option value="openai-tts">ChatGPT / OpenAI Smart Voice</option>
                      <option value="gemini-tts">Gemini AI TTS (Gratis via Gemini Key)</option>
                      <option value="elevenlabs">ElevenLabs AI (Studio · Opsional Key)</option>
                      <option value="webspeech">Suara Bawaan Browser (Web Speech)</option>
                      <option value="voicerss">VoiceRSS (Lanjutan)</option>
                      <option value="huggingface">Hugging Face Router (Lanjutan)</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="elevenlabs-api-key" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                      ElevenLabs API Key (Opsional)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="elevenlabs-api-key"
                        type={showElevenKey ? 'text' : 'password'}
                        value={draft.elevenLabsApiKey}
                        onChange={(e) => setDraft({ ...draft, elevenLabsApiKey: e.target.value })}
                        placeholder="sk_... (boleh dikosongkan)"
                        autoComplete="off"
                        className="w-full rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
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
                </div>

                <div>
                  <label htmlFor="openai-tts-voice" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
                    Karakter Suara ChatGPT (OpenAI TTS)
                  </label>
                  <select
                    id="openai-tts-voice"
                    value={draft.openaiTtsVoice || 'coral'}
                    onChange={(e) => setDraft({ ...draft, openaiTtsVoice: e.target.value })}
                    className="w-full rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                  >
                    {OPENAI_TTS_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                {elevenStatusMsg && (
                  <p className="text-xs font-mono-tabular text-emerald-300">{elevenStatusMsg}</p>
                )}

                {/* Collapsed Advanced TTS Options so beginners aren't overwhelmed */}
                <details className="rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2.5">
                  <summary className="flex cursor-pointer items-center justify-between text-xs font-medium text-[#9AA4B2] hover:text-white list-none">
                    <span>Pengaturan Suara Tambahan (Model ElevenLabs, VoiceRSS &amp; Hugging Face)</span>
                    <ChevronDown className="h-4 w-4" />
                  </summary>
                  <div className="mt-3 grid gap-4 border-t border-white/10 pt-3 sm:grid-cols-2">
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
                        className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
                      >
                        {ELEVENLABS_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="external-tts-key" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                        API Key VoiceRSS / Hugging Face
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="external-tts-key"
                          type={showTtsKey ? 'text' : 'password'}
                          value={draft.externalTtsApiKey}
                          onChange={(e) => setDraft({ ...draft, externalTtsApiKey: e.target.value })}
                          placeholder="Hanya jika pilih VoiceRSS / HF"
                          autoComplete="off"
                          className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowTtsKey((v) => !v)}
                          className="shrink-0 rounded-lg border border-white/10 bg-[#181E2C] px-2.5 text-[#9AA4B2] hover:text-white"
                          aria-label={showTtsKey ? 'Sembunyikan TTS Key' : 'Tampilkan TTS Key'}
                        >
                          {showTtsKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>
                </details>
              </section>
            </div>
          )}

          {/* SECTION 3: Google Account & YouTube Upload */}
          {showYoutube && (
            <section className="rounded-xl border border-white/10 bg-[#0B0E14] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    3. Upload Langsung ke YouTube &amp; Login Gmail (Opsional)
                  </h3>
                  <p className="mt-0.5 text-xs text-[#9AA4B2]">
                    Hanya dibutuhkan jika ingin langsung <strong>upload video ke YouTube</strong> dari aplikasi ini. Anda tetap bisa mengunduh video (.MP4/.WebM) lalu upload manual ke YouTube Studio tanpa mengisi bagian ini.
                  </p>
                </div>

                {onConnectYouTube && (
                  youtubeChannel ? (
                    <div className="flex items-center gap-2">
                      <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300">
                        {youtubeChannel.title}
                      </span>
                      {onDisconnectYouTube && (
                        <button
                          type="button"
                          onClick={onDisconnectYouTube}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs text-[#E6E9EF] hover:bg-white/10 whitespace-nowrap"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          Putus
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isConnectingYt}
                      onClick={handleConnectYouTubeFromHub}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {isConnectingYt ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Youtube className="h-3.5 w-3.5" />
                      )}
                      {isConnectingYt ? 'Menghubungkan...' : 'Hubungkan YouTube'}
                    </button>
                  )
                )}
              </div>

              <div>
                <label htmlFor="google-client-id" className="mb-1.5 block text-xs font-medium text-[#E6E9EF]">
                  Google Client ID (dari Google Cloud Console)
                </label>
                <input
                  id="google-client-id"
                  type="text"
                  value={draft.googleClientId}
                  onChange={(e) => setDraft({ ...draft, googleClientId: e.target.value })}
                  placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                  autoComplete="off"
                  className="w-full rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2.5 text-sm text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9AA4B2]">
                  <span>
                    Alamat website ini (Origin):{' '}
                    <code className="font-mono-tabular text-[#E6E9EF]">{window.location.origin}</code>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy('origin-yt', window.location.origin)}
                    className="inline-flex items-center gap-1 text-white hover:underline"
                  >
                    {copiedKey === 'origin-yt' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'origin-yt' ? 'Origin Disalin' : 'Salin Origin'}
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* SECTION 4: GitHub Pages Deploy (Merged from GitHubExportModal) */}
          {showGithub && (
            <section className="rounded-xl border border-white/10 bg-[#0B0E14] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    4. Online-kan Web ke GitHub Pages (Opsional · Khusus Developer)
                  </h3>
                  <p className="mt-0.5 text-xs text-[#9AA4B2]">
                    Abaikan bagian ini jika Anda cukup memakai aplikasi di sini. Gunakan hanya bila ingin mengirim versi web statis ke akun GitHub Anda sendiri.
                  </p>
                </div>
                <a
                  href="https://github.com/settings/tokens/new?scopes=repo&description=Free+AI+Video+Studio"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#121722] px-3 py-1.5 text-xs font-medium text-[#E6E9EF] hover:border-[#E5484D] hover:text-white whitespace-nowrap shrink-0"
                >
                  Buat Token GitHub <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>

              <div className="flex flex-wrap gap-2">
                <input
                  type={showGhToken ? 'text' : 'password'}
                  value={ghToken}
                  onChange={(e) => setGhToken(e.target.value)}
                  placeholder="Token GitHub (ghp_... atau github_pat_...)"
                  autoComplete="off"
                  className="min-w-[220px] flex-1 rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowGhToken((v) => !v)}
                  className="shrink-0 rounded-lg border border-white/10 bg-[#181E2C] px-3 text-[#9AA4B2] hover:text-white"
                  aria-label={showGhToken ? 'Sembunyikan Token GitHub' : 'Tampilkan Token GitHub'}
                >
                  {showGhToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
                {connectedUser ? (
                  <button
                    type="button"
                    onClick={handleDisconnectGitHub}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-[#E6E9EF] hover:bg-white/10"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Putus (@{connectedUser.login})
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isConnectingGh}
                    onClick={handleConnectGitHub}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-4 py-2 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50"
                  >
                    {isConnectingGh ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <KeyRound className="h-3.5 w-3.5" />
                    )}
                    Hubungkan Akun
                  </button>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="gh-user-input" className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                    Username GitHub
                  </label>
                  <input
                    id="gh-user-input"
                    type="text"
                    value={githubUser}
                    onChange={(e) => setGithubUser(e.target.value)}
                    placeholder="username-anda"
                    className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="gh-rename-input" className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                    Ubah dari Repo Lama (Opsional)
                  </label>
                  <input
                    id="gh-rename-input"
                    type="text"
                    value={renameFromRepo}
                    onChange={(e) => setRenameFromRepo(e.target.value)}
                    placeholder="Kosongkan jika baru"
                    className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="gh-repo-input" className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                    Nama Repo Target
                  </label>
                  <input
                    id="gh-repo-input"
                    type="text"
                    value={repoName}
                    onChange={(e) => setRepoName(e.target.value)}
                    placeholder="studio-video-ai"
                    className="w-full rounded-lg border border-white/10 bg-[#121722] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 text-xs text-[#9AA4B2]">
                  <Globe className="h-3.5 w-3.5 text-[#E5484D]" />
                  <span>Target:</span>
                  <span className="font-mono-tabular text-emerald-300">{githubPagesUrl}</span>
                </div>
                <button
                  type="button"
                  disabled={isPushingGh || !ghToken.trim()}
                  onClick={handleDirectPush}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap"
                >
                  {isPushingGh ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
                  {isPushingGh ? 'Memproses...' : 'Push ke GitHub Pages'}
                </button>
              </div>

              {pushStatus && (
                <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-100">
                  {pushStatus}
                </div>
              )}

              {pushError && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-100">
                  {pushError}
                </div>
              )}

              {publishedUrl && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs space-y-1">
                  <p className="font-semibold text-emerald-200">
                    Berhasil! Website sedang dibangun oleh GitHub Pages (±30–60 detik):
                  </p>
                  <a
                    href={publishedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-mono-tabular text-white underline"
                  >
                    {publishedUrl} <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}

              <details className="rounded-lg border border-white/10 bg-[#121722] px-3.5 py-2.5">
                <summary className="flex cursor-pointer items-center justify-between text-xs font-medium text-[#9AA4B2] hover:text-white list-none">
                  <span>Unduh File Web Statis / Perintah Git Manual</span>
                  <ChevronDown className="h-4 w-4" />
                </summary>
                <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(['index.html', 'style.css', 'app.js', 'README.md'] as ExportFileKey[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setActiveFile(key)}
                          className={`rounded-md px-2.5 py-1 font-mono-tabular text-xs font-medium ${
                            activeFile === key
                              ? 'bg-[#E5484D] text-white'
                              : 'bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
                          }`}
                        >
                          {key}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopy('git-cmd', gitCommands)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#181E2C] px-2.5 py-1.5 text-xs text-white hover:bg-white/10"
                      >
                        {copiedKey === 'git-cmd' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedKey === 'git-cmd' ? 'Disalin' : 'Copy Git CLI'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadAll}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#181E2C] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Unduh 4 File
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-48 overflow-auto rounded-lg border border-white/10 bg-[#0B0E14] p-3 font-mono-tabular text-[11px] leading-relaxed text-[#E6E9EF]">
                    <code>{contents[activeFile] || 'Memuat isi file...'}</code>
                  </pre>
                </div>
              </details>
            </section>
          )}

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportConfig}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-[#E6E9EF] transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Backup Key (.json)
              </button>

              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-[#E6E9EF] transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                Pulihkan (.json)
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
                onClick={handleResetAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Hapus Semua Key
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-[#9AA4B2] transition-colors hover:text-white whitespace-nowrap shrink-0"
              >
                Tutup
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#E5484D] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] whitespace-nowrap shrink-0"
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
