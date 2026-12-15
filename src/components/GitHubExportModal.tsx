import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, Globe, X } from 'lucide-react';
import readmeRaw from '../../README.md?raw';

interface GitHubExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type ExportFileKey = 'index.html' | 'style.css' | 'app.js' | 'README.md';

export const GitHubExportModal: React.FC<GitHubExportModalProps> = ({ isOpen, onClose }) => {
  const [activeFile, setActiveFile] = useState<ExportFileKey>('index.html');
  const [githubUser, setGithubUser] = useState('username-anda');
  const [repoName, setRepoName] = useState('Free-AI-VIDEO');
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
          fetch('/github-pages/index.html'),
          fetch('/github-pages/style.css'),
          fetch('/github-pages/app.js'),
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
        // Keep existing state if fetch fails
      }
    };
    loadStaticFiles();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const cleanUser = githubUser.trim().replace(/[^a-zA-Z0-9-]/g, '') || 'username-anda';
  const cleanRepo = repoName.trim().replace(/[^a-zA-Z0-9._-]/g, '') || 'Free-AI-VIDEO';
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
              Alamat Web &amp; Paket Push ke GitHub Pages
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

        {/* GitHub Pages URL & Git Command Builder */}
        <div className="border-b border-white/10 bg-[#0B0E14]/60 px-6 py-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="gh-user-input" className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                Username GitHub Anda
              </label>
              <input
                id="gh-user-input"
                type="text"
                value={githubUser}
                onChange={(e) => setGithubUser(e.target.value)}
                placeholder="misal: budisantoso"
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="gh-repo-input" className="mb-1 block text-xs font-medium text-[#9AA4B2]">
                Nama Repository GitHub
              </label>
              <input
                id="gh-repo-input"
                type="text"
                value={repoName}
                onChange={(e) => setRepoName(e.target.value)}
                placeholder="free-ai-video-studio"
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white focus:border-[#E5484D] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3">
              <div className="flex items-center justify-between text-[11px] text-[#9AA4B2]">
                <span className="inline-flex items-center gap-1">
                  <Globe className="h-3.5 w-3.5 text-[#E5484D]" />
                  Alamat Web GitHub Pages Anda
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

          <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3">
            <div className="flex items-center justify-between text-[11px] text-[#9AA4B2]">
              <span>Perintah Git Siap Push (jalankan di folder hasil unduhan 4 file)</span>
              <button
                type="button"
                onClick={() => handleCopy('git-cmd', gitCommands)}
                className="text-white hover:underline"
              >
                {copiedKey === 'git-cmd' ? 'Disalin' : 'Copy Commands'}
              </button>
            </div>
            <pre className="mt-1.5 overflow-x-auto font-mono-tabular text-[11px] leading-relaxed text-[#E6E9EF]">
              <code>{gitCommands}</code>
            </pre>
          </div>
        </div>

        {/* File Tabs & Download */}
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
              onClick={() => handleCopy('file', contents[activeFile])}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10"
            >
              {copiedKey === 'file' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey === 'file' ? 'Disalin' : `Salin ${activeFile}`}
            </button>
            <button
              type="button"
              onClick={() => downloadFile(activeFile)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh {activeFile}
            </button>
            <button
              type="button"
              onClick={handleDownloadAll}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5484D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#F2555A]"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh 4 File
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-6">
          <pre className="rounded-lg border border-white/10 bg-[#0B0E14] p-4 font-mono-tabular text-xs leading-relaxed text-[#E6E9EF] overflow-x-auto">
            <code>{contents[activeFile] || 'Memuat isi file...'}</code>
          </pre>
        </div>
      </div>
    </div>
  );
};
