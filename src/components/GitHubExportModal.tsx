import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  UploadCloud,
  X,
} from 'lucide-react';
import readmeRaw from '../../README.md?raw';
import {
  enableGitHubPagesSite,
  ensureOrRenameGitHubRepo,
  GitHubUser,
  pushFilesToGitHubRepo,
  verifyGitHubToken,
} from '../services/githubClient';

interface GitHubExportModalProps {
  isOpen: boolean;
  onClose: () => void;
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

export const GitHubExportModal: React.FC<GitHubExportModalProps> = ({ isOpen, onClose }) => {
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
  const [isConnecting, setIsConnecting] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [pushStatus, setPushStatus] = useState('');
  const [pushError, setPushError] = useState('');
  const [publishedUrl, setPublishedUrl] = useState('');

  const [contents, setContents] = useState<Record<ExportFileKey, string>>({
    'index.html': '',
    'style.css': '',
    'app.js': '',
    'README.md': readmeRaw,
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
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
    loadStaticFiles();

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
  }, [isOpen]);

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
    setIsConnecting(true);
    try {
      const user = await verifyGitHubToken(ghToken);
      setConnectedUser(user);
      setGithubUser(user.login);
      try {
        localStorage.setItem(GH_TOKEN_STORAGE_KEY, ghToken.trim());
      } catch {
        // Ignore storage error
      }
    } catch (err) {
      setPushError(err instanceof Error ? err.message : 'Gagal terhubung ke GitHub.');
    } finally {
      setIsConnecting(false);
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
      setPushError('Masukkan GitHub Personal Access Token terlebih dahulu.');
      return;
    }
    if (!contents['index.html'] || !contents['app.js']) {
      setPushError('File statis belum selesai dimuat. Tunggu sebentar lalu coba lagi.');
      return;
    }

    setIsPushing(true);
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
      setPushStatus('Selesai! Seluruh file berhasil di-push dan GitHub Pages diaktifkan.');
    } catch (err) {
      setPushError(err instanceof Error ? err.message : 'Gagal push ke GitHub.');
    } finally {
      setIsPushing(false);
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gh-export-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-xl border border-white/10 bg-[#121722] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <FileCode2 className="h-5 w-5 text-[#E5484D]" />
            <h2 id="gh-export-title" className="text-lg font-semibold text-white">
              Akses Akun &amp; Push Langsung ke GitHub Pages
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Export GitHub"
            className="rounded-lg p-2 text-[#9AA4B2] hover:bg-white/5 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* Direct GitHub Account Auth & Push Panel */}
          <div className="border-b border-white/10 bg-[#0B0E14]/70 px-6 py-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  1. Hubungkan Akun GitHub &amp; Ubah / Push Langsung dari Sini
                </h3>
                <p className="text-xs text-[#9AA4B2]">
                  Token hanya disimpan lokal di browser Anda dan dikirim langsung ke <code className="font-mono-tabular">api.github.com</code>.
                </p>
              </div>
              <a
                href="https://github.com/settings/tokens/new?scopes=repo&description=Free+AI+Video+Studio"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#E5484D] hover:underline"
              >
                Buat Token GitHub Gratis (scope: repo) <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="password"
                value={ghToken}
                onChange={(e) => setGhToken(e.target.value)}
                placeholder="ghp_... atau github_pat_..."
                autoComplete="off"
                className="min-w-[240px] flex-1 rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
              />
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
                  disabled={isConnecting}
                  onClick={handleConnectGitHub}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181E2C] px-4 py-2 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50"
                >
                  {isConnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                  Hubungkan Akun GitHub
                </button>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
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
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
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
                  placeholder="Opsional (kosongkan jika baru)"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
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
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white placeholder-[#6C7687] focus:border-[#E5484D] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#9AA4B2]">
                Alamat target: <span className="font-mono-tabular text-emerald-300">{githubPagesUrl}</span>
              </div>
              <button
                type="button"
                disabled={isPushing || !ghToken.trim()}
                onClick={handleDirectPush}
                className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#F2555A] disabled:opacity-50"
              >
                {isPushing ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                {isPushing ? 'Memproses ke GitHub...' : 'Ubah Nama & Push Sekarang'}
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
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs space-y-1.5">
                <p className="font-semibold text-emerald-200">
                  Berhasil! Website Anda sedang dibangun oleh GitHub Pages (tunggu ±30–60 detik):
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

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3">
                <div className="flex items-center justify-between text-[11px] text-[#9AA4B2]">
                  <span className="inline-flex items-center gap-1">
                    <Globe className="h-3.5 w-3.5 text-[#E5484D]" />
                    Alamat Web GitHub Pages
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy('gh-url', githubPagesUrl)}
                    className="text-white hover:underline"
                  >
                    {copiedKey === 'gh-url' ? 'Disalin' : 'Copy'}
                  </button>
                </div>
                <p className="mt-1 truncate font-mono-tabular text-xs font-medium text-emerald-300">
                  {githubPagesUrl}
                </p>
              </div>

              <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3">
                <div className="flex items-center justify-between text-[11px] text-[#9AA4B2]">
                  <span>Authorized JavaScript Origin (Google OAuth)</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('gh-origin', githubPagesOrigin)}
                    className="text-white hover:underline"
                  >
                    {copiedKey === 'gh-origin' ? 'Disalin' : 'Copy'}
                  </button>
                </div>
                <p className="mt-1 truncate font-mono-tabular text-xs font-medium text-white">
                  {githubPagesOrigin}
                </p>
              </div>
            </div>

            {!isUserSite && cleanRepo.toLowerCase().endsWith('.github.io') && (
              <p className="text-[11px] leading-relaxed text-amber-200">
                Catatan GitHub Pages: Karena repo <code className="font-mono-tabular">{cleanRepo}</code> berada di akun pribadi <code className="font-mono-tabular">{cleanUser}</code>, alamatnya menjadi <code className="font-mono-tabular">{githubPagesUrl}</code>. Untuk alamat <code className="font-mono-tabular">https://{cleanUser}.github.io/</code> tanpa subfolder, isi Nama Repo Target dengan <code className="font-mono-tabular">{cleanUser}.github.io</code>.
              </p>
            )}
          </div>

          {/* File Tabs & Manual Backup Download */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-6 py-3">
            <div className="flex flex-wrap gap-1.5">
              {(['index.html', 'style.css', 'app.js', 'README.md'] as ExportFileKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveFile(key)}
                  className={`rounded-md px-3 py-1.5 font-mono-tabular text-xs font-medium transition-colors ${
                    activeFile === key
                      ? 'bg-[#E5484D] text-white'
                      : 'bg-[#0B0E14] text-[#9AA4B2] hover:text-white'
                  }`}
                >
                  {key}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopy('git-cmd', gitCommands)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10"
              >
                {copiedKey === 'git-cmd' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey === 'git-cmd' ? 'Disalin' : 'Copy Git CLI'}
              </button>
              <button
                type="button"
                onClick={() => handleCopy('file', contents[activeFile])}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10"
              >
                {copiedKey === 'file' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey === 'file' ? 'Disalin' : `Salin ${activeFile}`}
              </button>
              <button
                type="button"
                onClick={handleDownloadAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" />
                Unduh 4 File
              </button>
            </div>
          </div>

          <div className="p-6">
            <pre className="max-h-72 overflow-auto rounded-lg border border-white/10 bg-[#0B0E14] p-4 font-mono-tabular text-xs leading-relaxed text-[#E6E9EF]">
              <code>{contents[activeFile] || 'Memuat isi file...'}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
