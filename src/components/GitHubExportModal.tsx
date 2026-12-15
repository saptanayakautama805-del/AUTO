import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, X } from 'lucide-react';
import readmeRaw from '../../README.md?raw';

interface GitHubExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type ExportFileKey = 'index.html' | 'style.css' | 'app.js' | 'README.md';

export const GitHubExportModal: React.FC<GitHubExportModalProps> = ({ isOpen, onClose }) => {
  const [activeFile, setActiveFile] = useState<ExportFileKey>('index.html');
  const [contents, setContents] = useState<Record<ExportFileKey, string>>({
    'index.html': '',
    'style.css': '',
    'app.js': '',
    'README.md': readmeRaw,
  });
  const [copied, setCopied] = useState(false);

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

  const handleCopyCurrent = async () => {
    const text = contents[activeFile];
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gh-export-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-xl border border-white/10 bg-[#121722] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <FileCode2 className="h-5 w-5 text-[#E5484D]" />
            <h2 id="gh-export-title" className="text-lg font-semibold text-white">
              Paket File Statis Siap GitHub Pages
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
              onClick={handleCopyCurrent}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Disalin' : `Salin ${activeFile}`}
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
