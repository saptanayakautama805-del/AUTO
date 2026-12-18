import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, FileCode2, Flame, LogOut, Scissors, SlidersHorizontal, Sparkles, User, Wand2, X } from 'lucide-react';
import { AiCreatorView } from './components/AiCreatorView';
import { AutoCutView } from './components/AutoCutView';
import { AutopilotStudio } from './components/AutopilotStudio';
import {
  EmailLoginGate,
  STORAGE_SAVED_ACCOUNTS_KEY,
  UserSession,
} from './components/EmailLoginGate';
import { FinalExportHub } from './components/FinalExportHub';
import { ProjectHistoryView } from './components/ProjectHistoryView';
import { IntegrationHubTab, SettingsModal } from './components/SettingsModal';
import { Stage1Script } from './components/Stage1Script';
import { Stage2Voiceover } from './components/Stage2Voiceover';
import { Stage3Visuals } from './components/Stage3Visuals';
import { Stage4Assembly } from './components/Stage4Assembly';
import { Stage5YouTube } from './components/Stage5YouTube';
import { TrendsAiView } from './components/TrendsAiView';
import { VideoClipperView } from './components/VideoClipperView';
import { connectYouTubeAccount, disconnectYouTubeAccount } from './services/youtubeClient';
import { normalizeFreeGeminiModel } from './services/geminiClient';
import { buildSocialKitsFallback } from './services/multiAiClient';
import { loadVoiceClones } from './services/voiceCloneClient';
import {
  deleteProjectAssetsFromVault,
  hydrateProjectMediaFromVault,
  loadRenderedVideoFromVault,
  saveProjectMediaToVault,
  saveRenderedVideoToVault,
} from './services/mediaStore';
import {
  AiTrendItem,
  AspectRatio,
  ColorGradePreset,
  MusicMood,
  NoticeBanner,
  RenderedClipResult,
  RenderResult,
  SavedAccountProfile,
  SavedProjectRecord,
  ScriptProject,
  SeoPackage,
  StudioConfig,
  StudioStage,
  StudioThemePreset,
  StudioViewMode,
  SubtitleStylePreset,
  VisualStyle,
  VoiceSettings,
  YouTubeChannel,
} from './types/studio';

const STORAGE_SESSION_KEY = 'faivs_user_session_v1';
const STORAGE_CONFIG_KEY = 'faivs_config_v1';
const STORAGE_PROJECT_KEY = 'faivs_project_v1';
const STORAGE_HISTORY_KEY = 'faivs_projects_history_v1';
const STORAGE_KNOWN_GOOGLE_CLIENT_ID = 'faivs_known_google_client_id_v1';
const STORAGE_THEME_KEY = 'faivs_studio_theme_v1';

const STUDIO_THEMES: Array<{ id: StudioThemePreset; label: string; color: string }> = [
  { id: 'cobalt', label: 'Cobalt Blue', color: '#3B82F6' },
  { id: 'crimson', label: 'Crimson Studio', color: '#E5484D' },
  { id: 'emerald', label: 'Emerald Pro', color: '#10B981' },
  { id: 'amber', label: 'Amber Cinema', color: '#F59E0B' },
];

function loadInitialTheme(): StudioThemePreset {
  try {
    const domTheme = document.documentElement.getAttribute('data-studio-theme');
    if (domTheme === 'cobalt' || domTheme === 'emerald' || domTheme === 'amber' || domTheme === 'crimson') {
      return domTheme;
    }
    const saved = localStorage.getItem(STORAGE_THEME_KEY);
    if (saved === 'cobalt' || saved === 'emerald' || saved === 'amber' || saved === 'crimson') {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'cobalt';
}

function getConfigStorageKey(email?: string): string {
  return email ? `${STORAGE_CONFIG_KEY}::${email.toLowerCase()}` : STORAGE_CONFIG_KEY;
}

function getProjectStorageKey(email?: string): string {
  return email ? `${STORAGE_PROJECT_KEY}::${email.toLowerCase()}` : STORAGE_PROJECT_KEY;
}

function getHistoryStorageKey(email?: string): string {
  return email ? `${STORAGE_HISTORY_KEY}::${email.toLowerCase()}` : STORAGE_HISTORY_KEY;
}

function createProjectId(): string {
  return `proj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

const DEFAULT_CONFIG: StudioConfig = {
  geminiApiKey: '',
  geminiModel: 'gemini-4-hydrogen',
  aiProvider: 'auto',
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
};

const DEFAULT_PROJECT: ScriptProject = {
  topic: '',
  aspectRatio: '9:16',
  targetDurationSec: 45,
  tone: 'Edukatif & Jelas',
  language: 'Bahasa Indonesia',
  selectedTitle: '',
  titleOptions: [],
  hookHeadline: 'STOP! INI KESALAHAN TERBESARNYA',
  thumbnailText: 'RAHASIA LAYAK FYP',
  ctaText: 'Subscribe & nyalakan loncengnya',
  musicMood: 'ambient',
  visualStyle: 'Cinematic',
  transitionStyle: 'auto',
  transitionDurationSec: 0.6,
  subtitleStyle: 'karaoke-pill',
  colorGrade: 'vivid-shorts',
  channelWatermark: '',
  scenes: [],
};

function createFreshProject(overrides?: Partial<ScriptProject>): ScriptProject {
  return {
    ...DEFAULT_PROJECT,
    id: createProjectId(),
    scenes: [],
    titleOptions: [],
    references: [],
    ...overrides,
  };
}

const EDITOR_STAGES: Array<{ id: StudioStage; label: string }> = [
  { id: 1, label: '1. Ide & Naskah' },
  { id: 2, label: '2. Voiceover' },
  { id: 3, label: '3. Visual & Adegan' },
  { id: 4, label: '4. Render Canvas' },
  { id: 5, label: '5. SEO & YouTube' },
];

function loadKnownGoogleClientId(): string {
  try {
    const direct = localStorage.getItem(STORAGE_KNOWN_GOOGLE_CLIENT_ID);
    if (direct && direct.trim()) return direct.trim();
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(STORAGE_CONFIG_KEY)) {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as Partial<StudioConfig> | null;
        if (parsed?.googleClientId?.trim()) return parsed.googleClientId.trim();
      }
    }
  } catch {
    // Ignore
  }
  return '';
}

function saveAccountToDirectory(session: UserSession) {
  try {
    const raw = localStorage.getItem(STORAGE_SAVED_ACCOUNTS_KEY);
    const existing: SavedAccountProfile[] = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(existing) ? existing : [];
    const filtered = list.filter((a) => a?.email?.toLowerCase() !== session.email.toLowerCase());
    const next: SavedAccountProfile[] = [
      {
        email: session.email.toLowerCase(),
        name: session.name,
        provider: session.provider,
        lastLoginAt: session.loggedInAt,
      },
      ...filtered,
    ].slice(0, 6);
    localStorage.setItem(STORAGE_SAVED_ACCOUNTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
}

function compactProjectForStorage(p: ScriptProject): ScriptProject {
  return {
    ...p,
    id: p.id || createProjectId(),
    thumbnailDataUrl: undefined,
    customBgmDataUrl: undefined,
    sourceTextContext: p.sourceTextContext ? p.sourceTextContext.slice(0, 3500) : undefined,
    scenes: Array.isArray(p.scenes)
      ? p.scenes.filter(Boolean).map((s) => ({
          ...s,
          imageDataUrl: undefined,
          audioDataUrl: undefined,
          videoDataUrl: undefined,
          videoBlob: undefined,
        }))
      : [],
  };
}

function sanitizeProject(parsed: Partial<ScriptProject> | null | undefined): ScriptProject {
  if (!parsed || typeof parsed !== 'object') return createFreshProject();
  return {
    ...DEFAULT_PROJECT,
    id: parsed.id ? String(parsed.id) : createProjectId(),
    seriesName: parsed.seriesName ? String(parsed.seriesName) : undefined,
    episodeNumber: parsed.episodeNumber ? Number(parsed.episodeNumber) : undefined,
    previousEpisodeSummary: parsed.previousEpisodeSummary
      ? String(parsed.previousEpisodeSummary)
      : undefined,
    updatedAt: parsed.updatedAt ? String(parsed.updatedAt) : undefined,
    topic: String(parsed.topic || ''),
    aspectRatio: parsed.aspectRatio === '16:9' ? '16:9' : '9:16',
    targetDurationSec: Number(parsed.targetDurationSec) || 45,
    tone: String(parsed.tone || DEFAULT_PROJECT.tone),
    language:
      parsed.language === 'English' || parsed.language === 'Bilingual (ID + EN)'
        ? parsed.language
        : 'Bahasa Indonesia',
    dialogueMode: Boolean(parsed.dialogueMode),
    sourceUrl: parsed.sourceUrl ? String(parsed.sourceUrl) : undefined,
    sourceTextContext: parsed.sourceTextContext ? String(parsed.sourceTextContext) : undefined,
    customBgmName: parsed.customBgmName ? String(parsed.customBgmName) : undefined,
    selectedTitle: String(parsed.selectedTitle || ''),
    hookHeadline: String(parsed.hookHeadline || DEFAULT_PROJECT.hookHeadline),
    thumbnailText: String(parsed.thumbnailText || DEFAULT_PROJECT.thumbnailText),
    ctaText: String(parsed.ctaText || DEFAULT_PROJECT.ctaText),
    visualStyle: parsed.visualStyle || 'Cinematic',
    musicMood: parsed.musicMood || 'ambient',
    transitionStyle: parsed.transitionStyle || 'auto',
    transitionDurationSec: Number(parsed.transitionDurationSec) || 0.6,
    subtitleStyle: parsed.subtitleStyle || 'karaoke-pill',
    colorGrade: parsed.colorGrade || 'vivid-shorts',
    channelWatermark: parsed.channelWatermark ? String(parsed.channelWatermark) : '',
    knowledgeSummary: parsed.knowledgeSummary ? String(parsed.knowledgeSummary) : undefined,
    researchObservation: parsed.researchObservation || undefined,
    scenes: Array.isArray(parsed.scenes) ? parsed.scenes.filter(Boolean) : [],
    titleOptions: Array.isArray(parsed.titleOptions) ? parsed.titleOptions.map(String) : [],
    references: Array.isArray(parsed.references) ? parsed.references.filter(Boolean) : [],
  };
}

function loadInitialSession(): UserSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserSession> | null;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.email !== 'string') return null;
    const cleanEmail = parsed.email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) return null;
    return {
      email: cleanEmail,
      name: String(parsed.name || cleanEmail.split('@')[0] || 'Kreator'),
      provider: parsed.provider === 'google' ? 'google' : 'email',
      loggedInAt: String(parsed.loggedInAt || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

function loadInitialConfig(email?: string): StudioConfig {
  const knownClientId = loadKnownGoogleClientId();
  try {
    const raw =
      localStorage.getItem(getConfigStorageKey(email)) ??
      (email ? localStorage.getItem(STORAGE_CONFIG_KEY) : null);
    if (!raw) return { ...DEFAULT_CONFIG, googleClientId: knownClientId };
    const parsed = JSON.parse(raw) as Partial<StudioConfig> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_CONFIG, googleClientId: knownClientId };
    const legacyExternal = String(parsed.externalTtsApiKey || '');
    const migratedEleven =
      String(parsed.elevenLabsApiKey || '') ||
      (parsed.ttsProvider === 'elevenlabs' || legacyExternal.startsWith('sk_') ? legacyExternal : '');
    const cleanExternal =
      migratedEleven && legacyExternal === migratedEleven ? '' : legacyExternal;
    const validModel =
      parsed.elevenLabsModel === 'eleven_flash_v2_5' || parsed.elevenLabsModel === 'eleven_turbo_v2_5'
        ? parsed.elevenLabsModel
        : 'eleven_multilingual_v2';
    const validAiProvider =
      parsed.aiProvider === 'gemini' ||
      parsed.aiProvider === 'openai' ||
      parsed.aiProvider === 'claude' ||
      parsed.aiProvider === 'free-ai'
        ? parsed.aiProvider
        : 'auto';
    const validTtsProvider: StudioConfig['ttsProvider'] =
      parsed.ttsProvider === 'edge-tts' ||
      parsed.ttsProvider === 'voice-clone' ||
      parsed.ttsProvider === 'openai-tts' ||
      parsed.ttsProvider === 'elevenlabs' ||
      parsed.ttsProvider === 'webspeech' ||
      parsed.ttsProvider === 'gemini-tts' ||
      parsed.ttsProvider === 'voicerss' ||
      parsed.ttsProvider === 'huggingface'
        ? parsed.ttsProvider
        : 'edge-tts';
    return {
      geminiApiKey: String(parsed.geminiApiKey || ''),
      geminiModel: normalizeFreeGeminiModel(String(parsed.geminiModel || DEFAULT_CONFIG.geminiModel)),
      aiProvider: validAiProvider,
      openaiApiKey: String(parsed.openaiApiKey || ''),
      openaiModel: String(parsed.openaiModel || 'gpt-4o-mini'),
      claudeApiKey: String(parsed.claudeApiKey || ''),
      claudeModel: String(parsed.claudeModel || 'claude-sonnet-4-20250514'),
      openaiTtsVoice: String(parsed.openaiTtsVoice || 'coral'),
      googleClientId: String(parsed.googleClientId || knownClientId || ''),
      ttsProvider: validTtsProvider,
      elevenLabsApiKey: migratedEleven,
      elevenLabsModel: validModel,
      externalTtsApiKey: cleanExternal,
    };
  } catch {
    return { ...DEFAULT_CONFIG, googleClientId: knownClientId };
  }
}

function loadInitialProject(email?: string): ScriptProject {
  try {
    const raw =
      localStorage.getItem(getProjectStorageKey(email)) ??
      (email ? localStorage.getItem(STORAGE_PROJECT_KEY) : null);
    if (!raw) return createFreshProject();
    return sanitizeProject(JSON.parse(raw) as Partial<ScriptProject> | null);
  } catch {
    return createFreshProject();
  }
}

function loadProjectHistory(email?: string, seedProject?: ScriptProject): SavedProjectRecord[] {
  if (!email) return [];
  try {
    const raw = localStorage.getItem(getHistoryStorageKey(email));
    let list: SavedProjectRecord[] = [];
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed
          .filter((item) => item && typeof item === 'object' && item.project)
          .map((item) => {
            const p = sanitizeProject(item.project);
            return {
              id: String(item.id || p.id || createProjectId()),
              seriesName: item.seriesName ? String(item.seriesName) : p.seriesName,
              episodeNumber: item.episodeNumber ? Number(item.episodeNumber) : p.episodeNumber,
              updatedAt: String(item.updatedAt || p.updatedAt || new Date().toISOString()),
              project: p,
              seo: item.seo,
            };
          });
      }
    }
    if (list.length === 0 && seedProject && (seedProject.topic.trim() || seedProject.scenes.length > 0)) {
      const id = seedProject.id || createProjectId();
      list = [
        {
          id,
          seriesName: seedProject.seriesName,
          episodeNumber: seedProject.episodeNumber,
          updatedAt: seedProject.updatedAt || new Date().toISOString(),
          project: compactProjectForStorage({ ...seedProject, id }),
        },
      ];
    }
    return list;
  } catch {
    return [];
  }
}

class StudioErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Terjadi kesalahan tampilan.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#0B0E14] p-6 text-center text-[#E6E9EF]">
          <div className="max-w-md rounded-xl border border-white/10 bg-[#121722] p-6 space-y-4">
            <h1 className="text-lg font-bold text-white">Free AI Video Studio</h1>
            <p className="text-sm text-[#9AA4B2]">
              Terjadi gangguan lokal saat memuat data tersimpan ({this.state.message}).
            </p>
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.removeItem(STORAGE_SESSION_KEY);
                  localStorage.removeItem(STORAGE_PROJECT_KEY);
                  localStorage.removeItem(STORAGE_CONFIG_KEY);
                } catch {
                  // Ignore
                }
                window.location.reload();
              }}
              className="rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#F2555A]"
            >
              Reset Data Lokal &amp; Muat Ulang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [userSession, setUserSession] = useState<UserSession | null>(loadInitialSession);
  const [viewMode, setViewMode] = useState<StudioViewMode>('autopilot');
  const [stage, setStage] = useState<StudioStage>(1);
  const [config, setConfig] = useState<StudioConfig>(() => loadInitialConfig(loadInitialSession()?.email));
  const [project, setProject] = useState<ScriptProject>(() => loadInitialProject(loadInitialSession()?.email));
  const [projectHistory, setProjectHistory] = useState<SavedProjectRecord[]>(() => {
    const s = loadInitialSession();
    const p = loadInitialProject(s?.email);
    return loadProjectHistory(s?.email, p);
  });
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => {
    const savedClones = loadVoiceClones();
    const firstClone = savedClones[0];
    return {
      voiceURI: '',
      rate: 1.0,
      pitch: 1.0,
      geminiVoice: 'Kore',
      openaiVoice: 'coral',
      activeVoiceCloneId: firstClone?.id,
      voiceCloneEq: firstClone?.formantEq,
      elevenLabsStability: 0.45,
      elevenLabsSimilarity: 0.78,
      elevenLabsStyle: 0.32,
      dialogueHostB: {
        geminiVoice: 'Puck',
        edgeVoice: 'id-ID-ArdiNeural',
        elevenLabsVoiceId: 'TxGEqnHWrfWFTfGW9XjX',
        rate: 1.02,
        pitch: 0.98,
      },
      reverbPreset: 'studio',
      reverbMix: 0.14,
      autoDucking: true,
      duckingDepth: 0.65,
      voiceEqPreset: 'broadcast',
      bgmVolume: 1.0,
      transitionSfx: true,
    };
  });
  const [renderResult, setRenderResult] = useState<RenderResult | null>(null);
  const [seo, setSeo] = useState<SeoPackage>({
    title: '',
    description: '',
    timestampsText: '',
    tags: [],
    hashtags: [],
    thumbnailPrompt: '',
  });

  const [youtubeToken, setYoutubeToken] = useState<string | null>(null);
  const [youtubeChannel, setYoutubeChannel] = useState<YouTubeChannel | null>(null);
  const [isConnectingYt, setIsConnectingYt] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<IntegrationHubTab>('all');
  const [notice, setNotice] = useState<NoticeBanner | null>(null);
  const [themePreset, setThemePreset] = useState<StudioThemePreset>(loadInitialTheme);
  const [pendingAiPrompt, setPendingAiPrompt] = useState<{
    prompt: string;
    style?: VisualStyle;
    subtitleStyle?: SubtitleStylePreset;
    colorGrade?: ColorGradePreset;
    musicMood?: MusicMood;
    aspectRatio?: AspectRatio;
    durationSec?: number;
  } | null>(null);

  const [aiSuiteOpen, setAiSuiteOpen] = useState(false);
  const aiSuiteMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!aiSuiteOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (aiSuiteMenuRef.current && !aiSuiteMenuRef.current.contains(e.target as Node)) {
        setAiSuiteOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [aiSuiteOpen]);

  const applyThemePreset = (next: StudioThemePreset) => {
    document.documentElement.setAttribute('data-studio-theme', next);
    try {
      localStorage.setItem(STORAGE_THEME_KEY, next);
    } catch {
      // Ignore
    }
    setThemePreset(next);
  };

  const openIntegrations = (tab: IntegrationHubTab = 'all') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  useEffect(() => {
    if (document.documentElement.getAttribute('data-studio-theme') !== themePreset) {
      document.documentElement.setAttribute('data-studio-theme', themePreset);
    }
  }, [themePreset]);

  useEffect(() => {
    try {
      localStorage.setItem(getConfigStorageKey(userSession?.email), JSON.stringify(config));
      if (config.googleClientId.trim()) {
        localStorage.setItem(STORAGE_KNOWN_GOOGLE_CLIENT_ID, config.googleClientId.trim());
      }
    } catch {
      // Ignore storage write error
    }
  }, [config, userSession?.email]);

  // Hydrate initial active project's media & rendered video from IndexedDB on boot
  useEffect(() => {
    const activeId = project.id;
    if (!userSession?.email || !activeId) return;
    let cancelled = false;

    const matchingHist = projectHistory.find((x) => x.id === activeId);
    if (matchingHist?.seo && !seo.title && !seo.description) {
      setSeo(matchingHist.seo);
    }

    Promise.all([
      hydrateProjectMediaFromVault(project),
      loadRenderedVideoFromVault(activeId),
    ]).then(([hydratedProj, savedRender]) => {
      if (cancelled) {
        if (savedRender?.url) URL.revokeObjectURL(savedRender.url);
        return;
      }
      const hadNewMedia =
        (hydratedProj.thumbnailDataUrl && !project.thumbnailDataUrl) ||
        (hydratedProj.customBgmDataUrl && !project.customBgmDataUrl) ||
        hydratedProj.scenes.some((s, idx) => {
          const orig = project.scenes[idx];
          return Boolean(
            orig &&
              ((s.imageDataUrl && !orig.imageDataUrl) ||
                (s.audioDataUrl && !orig.audioDataUrl) ||
                (s.videoDataUrl && !orig.videoDataUrl) ||
                (s.videoBlob && !orig.videoBlob))
          );
        });
      if (hadNewMedia) {
        setProject((curr) =>
          curr.id === activeId
            ? {
                ...curr,
                thumbnailDataUrl: curr.thumbnailDataUrl || hydratedProj.thumbnailDataUrl,
                customBgmDataUrl: curr.customBgmDataUrl || hydratedProj.customBgmDataUrl,
                customBgmName: curr.customBgmName || hydratedProj.customBgmName,
                scenes: curr.scenes.map((sc) => {
                  const m = hydratedProj.scenes.find((hs) => hs.id === sc.id);
                  return m
                    ? {
                        ...sc,
                        imageDataUrl: sc.imageDataUrl || m.imageDataUrl,
                        audioDataUrl: sc.audioDataUrl || m.audioDataUrl,
                        videoDataUrl: sc.videoDataUrl || m.videoDataUrl,
                        videoBlob: sc.videoBlob || m.videoBlob,
                      }
                    : sc;
                }),
              }
            : curr
        );
      }
      if (savedRender) {
        setRenderResult((curr) => curr ?? savedRender);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [userSession?.email]);

  const lastHistoryFingerprintRef = useRef<string>('');

  useEffect(() => {
    if (!userSession?.email) return;
    const emailKey = userSession.email;

    const persistTimer = window.setTimeout(() => {
      const compact = compactProjectForStorage(project);
      try {
        localStorage.setItem(getProjectStorageKey(emailKey), JSON.stringify(compact));
      } catch {
        // Ignore quota exceeded
      }

      if (compact.topic.trim() || compact.scenes.length > 0) {
        const fingerprint = JSON.stringify({
          compact,
          seoTitle: seo.title,
          seoDesc: seo.description,
          seoHash: seo.hashtags.length,
        });
        if (fingerprint !== lastHistoryFingerprintRef.current) {
          lastHistoryFingerprintRef.current = fingerprint;
          const nowIso = new Date().toISOString();
          const recordId = compact.id || createProjectId();
          setProjectHistory((prev) => {
            const entry: SavedProjectRecord = {
              id: recordId,
              seriesName: compact.seriesName,
              episodeNumber: compact.episodeNumber,
              updatedAt: nowIso,
              project: { ...compact, id: recordId, updatedAt: nowIso },
              seo: seo.title || seo.description ? seo : prev.find((x) => x.id === recordId)?.seo,
            };
            const next = [entry, ...prev.filter((x) => x.id !== recordId)].slice(0, 30);
            try {
              localStorage.setItem(getHistoryStorageKey(emailKey), JSON.stringify(next));
            } catch {
              // Ignore quota exceeded
            }
            return next;
          });
        }
      }
    }, 220);

    const mediaTimer = window.setTimeout(() => {
      void saveProjectMediaToVault(project);
    }, 450);

    return () => {
      window.clearTimeout(persistTimer);
      window.clearTimeout(mediaTimer);
    };
  }, [project, seo, userSession?.email]);

  useEffect(() => {
    if (!userSession?.email || !project.id || !renderResult) return;
    void saveRenderedVideoToVault(project.id, renderResult);
  }, [renderResult, project.id, userSession?.email]);

  const notify = (type: NoticeBanner['type'], message: string) => {
    setNotice({ type, message });
  };

  const handleSaveGoogleClientIdFromGate = (clientId: string) => {
    const clean = clientId.trim();
    setConfig((prev) => ({ ...prev, googleClientId: clean }));
    try {
      if (clean) localStorage.setItem(STORAGE_KNOWN_GOOGLE_CLIENT_ID, clean);
    } catch {
      // Ignore
    }
  };

  const handleLoginSuccess = (session: UserSession) => {
    try {
      localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(session));
    } catch {
      // Ignore
    }
    saveAccountToDirectory(session);

    const nextConfig = loadInitialConfig(session.email);
    if (!nextConfig.googleClientId && config.googleClientId) {
      nextConfig.googleClientId = config.googleClientId;
    }
    if (!nextConfig.geminiApiKey && config.geminiApiKey) {
      nextConfig.geminiApiKey = config.geminiApiKey;
    }

    const loadedProject = loadInitialProject(session.email);
    const loadedHistory = loadProjectHistory(session.email, loadedProject);

    setUserSession(session);
    setConfig(nextConfig);
    setProject(loadedProject);
    setProjectHistory(loadedHistory);
    setRenderResult(null);
    setViewMode('autopilot');
    setNotice({
      type: 'success',
      message:
        loadedHistory.length > 0
          ? `Selamat datang kembali, ${session.email}. ${loadedHistory.length} proyek tersimpan siap dilanjutkan.`
          : `Selamat datang, ${session.email}. Ruang kerja lokal Anda siap digunakan.`,
    });

    if (loadedProject.id) {
      const targetId = loadedProject.id;
      void Promise.all([
        hydrateProjectMediaFromVault(loadedProject),
        loadRenderedVideoFromVault(targetId),
      ]).then(([hydratedProj, savedRender]) => {
        setProject((curr) => (curr.id === targetId ? hydratedProj : curr));
        if (savedRender) {
          setRenderResult(savedRender);
        }
      });
    }
  };

  const handleLogout = () => {
    if (youtubeToken) {
      disconnectYouTubeAccount(youtubeToken);
      setYoutubeToken(null);
      setYoutubeChannel(null);
    }
    try {
      localStorage.removeItem(STORAGE_SESSION_KEY);
    } catch {
      // Ignore
    }
    setUserSession(null);
    setConfig(loadInitialConfig(undefined));
    setProjectHistory([]);
    setRenderResult(null);
    setNotice(null);
  };

  const handleResumeProject = (record: SavedProjectRecord) => {
    const restored = sanitizeProject({ ...record.project, id: record.id });
    setProject(restored);
    if (record.seo) {
      setSeo(record.seo);
    }
    setRenderResult(null);
    if (restored.scenes.length > 0) {
      setViewMode('editor');
      setStage(1);
      notify('info', `Melanjutkan pengeditan "${restored.selectedTitle || restored.topic}".`);
    } else {
      setViewMode('autopilot');
      notify('info', `Draf proyek "${restored.topic}" dimuat kembali.`);
    }

    void Promise.all([
      hydrateProjectMediaFromVault(restored),
      loadRenderedVideoFromVault(record.id),
    ]).then(([hydratedProj, savedRender]) => {
      setProject((curr) => (curr.id === record.id ? hydratedProj : curr));
      if (savedRender) {
        setRenderResult(savedRender);
      }
    });
  };

  const handleContinueSeries = (record: SavedProjectRecord) => {
    const base = record.project;
    const seriesName = (record.seriesName || base.seriesName || base.selectedTitle || base.topic || 'Seri Video').trim();
    const maxEp = projectHistory.reduce((acc, item) => {
      const s = (item.seriesName || item.project.seriesName || '').trim().toLowerCase();
      if (s === seriesName.toLowerCase()) {
        return Math.max(acc, item.episodeNumber || item.project.episodeNumber || 1);
      }
      return acc;
    }, record.episodeNumber || base.episodeNumber || 1);
    const nextEp = maxEp + 1;
    const prevSummary = `${base.selectedTitle || base.topic}${base.scenes[0]?.narration ? ` — ${base.scenes[0].narration.slice(0, 110)}` : ''}`;

    const nextProj = createFreshProject({
      seriesName,
      episodeNumber: nextEp,
      previousEpisodeSummary: prevSummary,
      topic: '',
      aspectRatio: base.aspectRatio,
      targetDurationSec: base.targetDurationSec,
      tone: base.tone,
      language: base.language,
      musicMood: base.musicMood,
      visualStyle: base.visualStyle,
      ctaText: base.ctaText,
    });

    setProject(nextProj);
    setSeo({
      title: '',
      description: '',
      timestampsText: '',
      tags: [],
      hashtags: [],
      thumbnailPrompt: '',
    });
    setRenderResult(null);
    setViewMode('autopilot');
    notify(
      'success',
      `Menyiapkan Episode ${nextEp} untuk seri "${seriesName}". Masukkan ide lanjutan Anda lalu jalankan Autopilot.`
    );
  };

  const handleStartNewProject = () => {
    setProject(createFreshProject());
    setSeo({
      title: '',
      description: '',
      timestampsText: '',
      tags: [],
      hashtags: [],
      thumbnailPrompt: '',
    });
    setRenderResult(null);
    setViewMode('autopilot');
    notify('info', 'Kanvas proyek baru siap. Proyek sebelumnya tetap tersimpan aman di Riwayat & Seri.');
  };

  const handleDeleteHistoryRecord = (id: string) => {
    if (!userSession?.email) return;
    void deleteProjectAssetsFromVault(id);
    setProjectHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      try {
        localStorage.setItem(getHistoryStorageKey(userSession.email), JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
    notify('info', 'Proyek beserta media tersimpannya dihapus dari riwayat akun ini.');
  };

  const handleResetKeys = () => {
    setConfig(DEFAULT_CONFIG);
    try {
      localStorage.removeItem(getConfigStorageKey(userSession?.email));
    } catch {
      // Ignore
    }
  };

  const handleConnectYouTube = async () => {
    if (!config.googleClientId.trim()) {
      notify(
        'warning',
        'Masukkan Google Client ID pada bagian YouTube di Layanan & Key terlebih dahulu.'
      );
      openIntegrations('youtube');
      return;
    }

    setIsConnectingYt(true);
    try {
      const res = await connectYouTubeAccount(config.googleClientId);
      setYoutubeToken(res.accessToken);
      setYoutubeChannel(res.channel);
      notify('success', `Channel "${res.channel.title}" berhasil terhubung.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal menghubungkan akun YouTube.');
    } finally {
      setIsConnectingYt(false);
    }
  };

  const handleDisconnectYouTube = () => {
    disconnectYouTubeAccount(youtubeToken);
    setYoutubeToken(null);
    setYoutubeChannel(null);
    notify('info', 'Koneksi akun YouTube diputus.');
  };

  const handleSendClipToExport = (clip: RenderedClipResult) => {
    const tagsFromHash =
      clip.hashtags?.map((h) => h.replace(/^#/, '').toLowerCase()).filter(Boolean) || [];
    setRenderResult(clip.render);
    setProject((prev) => ({
      ...prev,
      id: createProjectId(),
      seriesName: undefined,
      episodeNumber: undefined,
      previousEpisodeSummary: undefined,
      thumbnailDataUrl: undefined,
      topic: clip.title,
      selectedTitle: clip.title,
      hookHeadline: clip.hookOverlay,
      thumbnailText: clip.hookOverlay.split(/\s+/).slice(0, 4).join(' ').toUpperCase(),
      aspectRatio: '9:16',
      scenes: [
        {
          id: `clip-${clip.clipId}`,
          title: clip.title,
          narration:
            clip.transcript?.trim() ||
            `Klip #${clip.rank} (Skor Viral ${clip.viralScore}/100): ${clip.hookOverlay}`,
          visualPrompt: clip.hookOverlay,
          visualHint: clip.hookOverlay,
          durationSec: Math.round(clip.render.durationSec),
          audioDataUrl: 'clip-baked-audio',
          audioDurationSec: clip.render.durationSec,
        },
      ],
    }));
    const clipHashtags =
      clip.hashtags && clip.hashtags.length > 0
        ? clip.hashtags
        : ['#Shorts', '#FYP', '#Viral', '#Highlights'];
    setSeo({
      title: clip.title.slice(0, 95),
      description: `${clip.hookOverlay}${clip.transcript ? `\n\n${clip.transcript}` : ''}\n\nPotongan momen viral #${clip.rank} (Skor FYP ${clip.viralScore}/100).\nSubscribe untuk potongan klip menarik berikutnya!`,
      timestampsText: '00:00 Momen Viral',
      tags: Array.from(new Set(['shorts', 'fyp', 'viral clip', 'highlights', ...tagsFromHash])),
      hashtags: clipHashtags,
      thumbnailPrompt: `High-contrast YouTube thumbnail for "${clip.title}"`,
      socialKits: buildSocialKitsFallback({
        topic: clip.title,
        title: clip.title,
        hookHeadline: clip.hookOverlay,
        narrationSample: clip.transcript,
        hashtags: clipHashtags,
        aspectRatio: '9:16',
        language: project.language,
      }),
    });
    setViewMode('export');
    notify('success', `Klip "${clip.title}" siap disimpan atau di-push ke YouTube, TikTok, IG & FB!`);
  };

  const handleUseTrendInAiMaker = (trend: AiTrendItem) => {
    setPendingAiPrompt({
      prompt: trend.promptTemplate || trend.title,
      style: trend.recommendedStyle,
      subtitleStyle: trend.recommendedSubtitle,
      colorGrade: trend.recommendedColorGrade,
      musicMood: trend.recommendedMusic,
      aspectRatio: trend.recommendedAspectRatio,
      durationSec: trend.recommendedDurationSec,
    });
    setProject((prev) => ({
      ...prev,
      topic: trend.title,
      hookHeadline: trend.hookFormula.slice(0, 48).toUpperCase(),
      visualStyle: trend.recommendedStyle,
      subtitleStyle: trend.recommendedSubtitle,
      colorGrade: trend.recommendedColorGrade,
      musicMood: trend.recommendedMusic,
      aspectRatio: trend.recommendedAspectRatio,
      targetDurationSec: trend.recommendedDurationSec,
    }));
    setViewMode('ai-maker');
    notify('success', `Tren "${trend.title.slice(0, 38)}..." siap dibuat di Pembuat AI!`);
  };

  const handleUseTrendInAutopilot = (trend: AiTrendItem) => {
    setProject((prev) => ({
      ...prev,
      topic: trend.promptTemplate || trend.title,
      hookHeadline: trend.hookFormula.slice(0, 48).toUpperCase(),
      visualStyle: trend.recommendedStyle,
      subtitleStyle: trend.recommendedSubtitle,
      colorGrade: trend.recommendedColorGrade,
      musicMood: trend.recommendedMusic,
      aspectRatio: trend.recommendedAspectRatio,
      targetDurationSec: trend.recommendedDurationSec,
    }));
    setViewMode('autopilot');
    notify('success', `Topik tren & preset gaya CapCut dipasang ke Autopilot FYP!`);
  };

  const noticeStyles: Record<NoticeBanner['type'], string> = {
    info: 'border-sky-500/30 bg-sky-500/10 text-sky-100',
    success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100',
    warning: 'border-amber-500/30 bg-amber-500/10 text-amber-100',
    error: 'border-red-500/30 bg-red-500/10 text-red-100',
  };

  if (!userSession) {
    return (
      <StudioErrorBoundary>
        <EmailLoginGate
          savedGoogleClientId={config.googleClientId}
          onSaveGoogleClientId={handleSaveGoogleClientIdFromGate}
          onLoginSuccess={handleLoginSuccess}
          onOpenSettings={() => openIntegrations('all')}
          themePreset={themePreset}
          onChangeThemePreset={applyThemePreset}
        />
        <SettingsModal
          isOpen={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          initialTab={settingsTab}
          config={config}
          onSaveConfig={setConfig}
          onResetKeys={handleResetKeys}
          themePreset={themePreset}
          onChangeThemePreset={applyThemePreset}
          onNotify={notify}
        />
      </StudioErrorBoundary>
    );
  }

  return (
    <StudioErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[#0B0E14] text-[#EDF0F5]">
      {/* Top Bar: Clean 3-Zone Navigation */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B0E14]/95">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-4 sm:gap-6 px-4 py-3.5 sm:px-6">
          {/* Zone 1: Minimal Brand Wordmark */}
          <button
            type="button"
            onClick={() => setViewMode('autopilot')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <span className="h-2.5 w-2.5 rounded-sm bg-[#E5484D]" aria-hidden="true" />
            <span className="font-display text-base font-semibold tracking-tight text-white">
              Free AI Video Studio
            </span>
          </button>

          {/* Zone 2: Original Uniform 5-Tab Clean Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 xl:gap-7 text-[13px] font-medium" aria-label="Navigasi Utama">
            <button
              type="button"
              onClick={() => setViewMode('autopilot')}
              className={`relative py-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'autopilot' ? 'text-white font-semibold' : 'text-[#94A0B2] hover:text-white'
              }`}
            >
              Autopilot FYP
              {viewMode === 'autopilot' && (
                <span className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-[#E5484D]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setViewMode('history')}
              className={`relative py-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'history' ? 'text-white font-semibold' : 'text-[#94A0B2] hover:text-white'
              }`}
            >
              Riwayat &amp; Seri{projectHistory.length > 0 ? ` (${projectHistory.length})` : ''}
              {viewMode === 'history' && (
                <span className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-[#E5484D]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setViewMode('editor')}
              className={`relative py-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'editor' ? 'text-white font-semibold' : 'text-[#94A0B2] hover:text-white'
              }`}
            >
              Editor Tahap
              {viewMode === 'editor' && (
                <span className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-[#E5484D]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setViewMode('clipper')}
              className={`relative inline-flex items-center gap-1.5 py-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'clipper' ? 'text-white font-semibold' : 'text-[#94A0B2] hover:text-white'
              }`}
            >
              <Scissors className="h-3.5 w-3.5 text-[#E5484D]" />
              Auto-Clipper AI
              {viewMode === 'clipper' && (
                <span className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-[#E5484D]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setViewMode('export')}
              className={`relative py-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'export' ? 'text-white font-semibold' : 'text-[#94A0B2] hover:text-white'
              }`}
            >
              Simpan &amp; Push
              {viewMode === 'export' && (
                <span className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-[#E5484D]" />
              )}
            </button>

            <div className="relative" ref={aiSuiteMenuRef}>
              <button
                type="button"
                aria-expanded={aiSuiteOpen}
                aria-haspopup="menu"
                onClick={() => setAiSuiteOpen((v) => !v)}
                className={`relative inline-flex items-center gap-1 py-1.5 whitespace-nowrap shrink-0 ${
                  viewMode === 'ai-maker' || viewMode === 'autocut' || viewMode === 'trends'
                    ? 'text-white font-semibold'
                    : 'text-[#94A0B2] hover:text-white'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-[#E5484D]" />
                <span>
                  {viewMode === 'ai-maker'
                    ? 'Pembuat AI'
                    : viewMode === 'autocut'
                    ? 'AutoCut'
                    : viewMode === 'trends'
                    ? 'Tren AI'
                    : 'Fitur AI CapCut'}
                </span>
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${aiSuiteOpen ? 'rotate-180' : ''}`} />
                {(viewMode === 'ai-maker' || viewMode === 'autocut' || viewMode === 'trends') && (
                  <span className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-[#E5484D]" />
                )}
              </button>

              {aiSuiteOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-full mt-2.5 w-64 rounded-xl border border-white/15 bg-[#121722] p-1.5 shadow-2xl z-50"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setViewMode('ai-maker');
                      setAiSuiteOpen(false);
                    }}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left ${
                      viewMode === 'ai-maker' ? 'bg-[#E5484D]/15 text-white' : 'text-[#EDF0F5] hover:bg-white/5'
                    }`}
                  >
                    <Wand2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E5484D]" />
                    <div>
                      <div className="text-xs font-semibold">Pembuat AI (Prompt ke Video)</div>
                      <div className="text-[11px] text-[#94A0B2]">Buat video otomatis s/d 300 detik</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setViewMode('autocut');
                      setAiSuiteOpen(false);
                    }}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left ${
                      viewMode === 'autocut' ? 'bg-[#E5484D]/15 text-white' : 'text-[#EDF0F5] hover:bg-white/5'
                    }`}
                  >
                    <Scissors className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E5484D]" />
                    <div>
                      <div className="text-xs font-semibold">AutoCut (Montase &amp; Potong Hening)</div>
                      <div className="text-[11px] text-[#94A0B2]">Beat-sync klip &amp; buang jeda hening</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setViewMode('trends');
                      setAiSuiteOpen(false);
                    }}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left ${
                      viewMode === 'trends' ? 'bg-[#E5484D]/15 text-white' : 'text-[#EDF0F5] hover:bg-white/5'
                    }`}
                  >
                    <Flame className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E5484D]" />
                    <div>
                      <div className="text-xs font-semibold">Tren AI (Viral Harian)</div>
                      <div className="text-[11px] text-[#94A0B2]">Riset topik viral + 1 klik ke studio</div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </nav>

          {/* Zone 3: Theme Swatches + User Session + Layanan & Key */}
          <div className="flex items-center gap-2 shrink-0">
            <div
              className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121722] px-2 py-1.5"
              title="Pilih Warna Tema Studio"
            >
              {STUDIO_THEMES.map((t) => {
                const active = themePreset === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => applyThemePreset(t.id)}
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

            <div className="hidden lg:flex items-center gap-2 rounded-lg border border-white/10 bg-[#121722] px-3 py-1.5 text-xs text-[#94A0B2]">
              <User className="h-3.5 w-3.5 text-[#94A0B2] shrink-0" />
              <span className="max-w-[140px] truncate text-[#EDF0F5]">{userSession.email}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="ml-1 border-l border-white/10 pl-2 text-[#94A0B2] hover:text-white whitespace-nowrap"
              >
                Keluar
              </button>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              title={`Keluar (${userSession.email})`}
              className="lg:hidden inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#121722] px-2.5 py-2 text-xs text-[#94A0B2] hover:text-white whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>

            {youtubeChannel && (
              <button
                type="button"
                onClick={handleDisconnectYouTube}
                title={`Putuskan ${youtubeChannel.title}`}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121722] px-2.5 py-1.5 text-xs text-emerald-400 hover:text-white whitespace-nowrap shrink-0"
              >
                <span className="max-w-[110px] truncate">{youtubeChannel.title}</span>
                <LogOut className="h-3 w-3 text-[#94A0B2]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => openIntegrations('all')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:border-white/25 hover:bg-white/10 whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#E5484D]" />
              <span>Layanan &amp; Key</span>
            </button>
          </div>
        </div>

        {/* Mobile Nav Strip */}
        <div className="flex md:hidden items-center gap-5 overflow-x-auto border-t border-white/10 px-4 py-2.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setViewMode('autopilot')}
            className={`whitespace-nowrap shrink-0 ${
              viewMode === 'autopilot' ? 'text-white font-semibold underline decoration-[#E5484D] underline-offset-4' : 'text-[#94A0B2]'
            }`}
          >
            Autopilot FYP
          </button>
          <button
            type="button"
            onClick={() => setViewMode('history')}
            className={`whitespace-nowrap shrink-0 ${
              viewMode === 'history' ? 'text-white font-semibold underline decoration-[#E5484D] underline-offset-4' : 'text-[#94A0B2]'
            }`}
          >
            Riwayat &amp; Seri
          </button>
          <button
            type="button"
            onClick={() => setViewMode('editor')}
            className={`whitespace-nowrap shrink-0 ${
              viewMode === 'editor' ? 'text-white font-semibold underline decoration-[#E5484D] underline-offset-4' : 'text-[#94A0B2]'
            }`}
          >
            Editor Tahap
          </button>
          <button
            type="button"
            onClick={() => setViewMode('clipper')}
            className={`whitespace-nowrap shrink-0 ${
              viewMode === 'clipper' ? 'text-white font-semibold underline decoration-[#E5484D] underline-offset-4' : 'text-[#94A0B2]'
            }`}
          >
            Auto-Clipper AI
          </button>
          <button
            type="button"
            onClick={() => setViewMode('ai-maker')}
            className={`whitespace-nowrap shrink-0 ${
              viewMode === 'ai-maker' ? 'text-white font-semibold underline decoration-[#E5484D] underline-offset-4' : 'text-[#94A0B2]'
            }`}
          >
            Pembuat AI
          </button>
          <button
            type="button"
            onClick={() => setViewMode('autocut')}
            className={`whitespace-nowrap shrink-0 ${
              viewMode === 'autocut' ? 'text-white font-semibold underline decoration-[#E5484D] underline-offset-4' : 'text-[#94A0B2]'
            }`}
          >
            AutoCut
          </button>
          <button
            type="button"
            onClick={() => setViewMode('trends')}
            className={`whitespace-nowrap shrink-0 ${
              viewMode === 'trends' ? 'text-white font-semibold underline decoration-[#E5484D] underline-offset-4' : 'text-[#94A0B2]'
            }`}
          >
            Tren AI
          </button>
          <button
            type="button"
            onClick={() => setViewMode('export')}
            className={`whitespace-nowrap shrink-0 ${
              viewMode === 'export' ? 'text-white font-semibold underline decoration-[#E5484D] underline-offset-4' : 'text-[#94A0B2]'
            }`}
          >
            Simpan &amp; Push
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-8 sm:px-6">
        {notice && (
          <div
            role="status"
            className={`mb-6 flex items-center justify-between gap-4 rounded-xl border px-4 py-3 text-sm ${
              noticeStyles[notice.type]
            }`}
          >
            <span>{notice.message}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Tutup notifikasi"
              className="shrink-0 rounded p-1 opacity-80 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {viewMode === 'autopilot' && (
          <AutopilotStudio
            project={project}
            config={config}
            voiceSettings={voiceSettings}
            recentProjects={projectHistory}
            onUpdateProject={setProject}
            onUpdateConfig={setConfig}
            onUpdateVoiceSettings={setVoiceSettings}
            onSetRenderResult={setRenderResult}
            onUpdateSeo={setSeo}
            onCompleteToExport={() => setViewMode('export')}
            onOpenSettings={() => openIntegrations('all')}
            onOpenEditor={() => {
              setViewMode('editor');
              setStage(1);
            }}
            onOpenClipper={() => setViewMode('clipper')}
            onOpenHistory={() => setViewMode('history')}
            onResumeProject={handleResumeProject}
            onStartNewProject={handleStartNewProject}
            onNotify={notify}
          />
        )}

        {viewMode === 'ai-maker' && (
          <AiCreatorView
            project={project}
            config={config}
            voiceSettings={voiceSettings}
            pendingPrompt={pendingAiPrompt}
            onConsumePendingPrompt={() => setPendingAiPrompt(null)}
            onUpdateConfig={setConfig}
            onUpdateProject={setProject}
            onUpdateSeo={setSeo}
            onSetRenderResult={setRenderResult}
            onOpenSettings={() => openIntegrations('ai')}
            onOpenEditor={() => {
              setViewMode('editor');
              setStage(1);
            }}
            onCompleteToExport={() => setViewMode('export')}
            onNotify={notify}
          />
        )}

        {viewMode === 'autocut' && (
          <AutoCutView
            project={project}
            config={config}
            onUpdateProject={setProject}
            onUpdateSeo={setSeo}
            onSetRenderResult={setRenderResult}
            onCompleteToExport={() => setViewMode('export')}
            onOpenClipper={() => setViewMode('clipper')}
            onNotify={notify}
          />
        )}

        {viewMode === 'trends' && (
          <TrendsAiView
            config={config}
            onUseInAiMaker={handleUseTrendInAiMaker}
            onUseInAutopilot={handleUseTrendInAutopilot}
            onNotify={notify}
          />
        )}

        {viewMode === 'history' && (
          <ProjectHistoryView
            userEmail={userSession.email}
            activeProjectId={project.id}
            history={projectHistory}
            onResumeProject={handleResumeProject}
            onContinueSeries={handleContinueSeries}
            onDeleteRecord={handleDeleteHistoryRecord}
            onStartNewProject={handleStartNewProject}
          />
        )}

        {viewMode === 'clipper' && (
          <VideoClipperView
            config={config}
            onNotify={notify}
            onSendClipToExport={handleSendClipToExport}
          />
        )}

        {viewMode === 'export' && (
          <FinalExportHub
            project={project}
            config={config}
            renderResult={renderResult}
            seo={seo}
            youtubeToken={youtubeToken}
            youtubeChannel={youtubeChannel}
            onUpdateProject={setProject}
            onUpdateSeo={setSeo}
            onSetRenderResult={setRenderResult}
            onConnectYouTube={handleConnectYouTube}
            onOpenSettings={() => openIntegrations('youtube')}
            onBackToAutopilot={() => setViewMode('autopilot')}
            onOpenEditor={() => {
              setViewMode('editor');
              setStage(1);
            }}
            onOpenRenderStage={() => {
              setViewMode('editor');
              setStage(4);
            }}
            onNotify={notify}
          />
        )}

        {viewMode === 'editor' && (
          <div className="space-y-6">
            {/* Compact Step Selector Strip below top bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#121722] p-2">
              <div className="flex flex-wrap items-center gap-1">
                {EDITOR_STAGES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStage(item.id)}
                    className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
                      stage === item.id
                        ? 'bg-[#E5484D] text-white'
                        : 'text-[#9AA4B2] hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {renderResult && (
                <button
                  type="button"
                  onClick={() => setViewMode('export')}
                  className="rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  Ke Halaman Simpan &amp; Push
                </button>
              )}
            </div>

            {stage === 1 && (
              <Stage1Script
                project={project}
                seo={seo}
                config={config}
                onUpdateConfig={setConfig}
                onUpdateProject={setProject}
                onUpdateSeo={setSeo}
                onOpenSettings={() => openIntegrations('ai')}
                onNotify={notify}
                onNextStage={() => setStage(2)}
              />
            )}

            {stage === 2 && (
              <Stage2Voiceover
                project={project}
                config={config}
                voiceSettings={voiceSettings}
                onUpdateVoiceSettings={setVoiceSettings}
                onUpdateConfig={setConfig}
                onUpdateProject={setProject}
                onOpenSettings={() => openIntegrations('ai')}
                onNotify={notify}
                onNextStage={() => setStage(3)}
              />
            )}

            {stage === 3 && (
              <Stage3Visuals
                project={project}
                config={config}
                onUpdateProject={setProject}
                onOpenSettings={() => openIntegrations('ai')}
                onNotify={notify}
                onNextStage={() => setStage(4)}
              />
            )}

            {stage === 4 && (
              <Stage4Assembly
                project={project}
                config={config}
                voiceSettings={voiceSettings}
                renderResult={renderResult}
                onUpdateProject={setProject}
                onSetRenderResult={setRenderResult}
                onNotify={notify}
                onNextStage={() => setViewMode('export')}
              />
            )}

            {stage === 5 && (
              <Stage5YouTube
                project={project}
                config={config}
                renderResult={renderResult}
                seo={seo}
                onUpdateSeo={setSeo}
                youtubeToken={youtubeToken}
                youtubeChannel={youtubeChannel}
                onConnectYouTube={handleConnectYouTube}
                onOpenSettings={() => openIntegrations('youtube')}
                onNotify={notify}
              />
            )}
          </div>
        )}
      </main>

      {/* Quiet Studio Footer */}
      <footer className="border-t border-white/10 bg-[#0B0E14] py-5">
        <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-4 px-4 text-xs text-[#94A0B2] sm:px-6">
          <span>Free AI Video Studio · 100% Client-Side</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => openIntegrations('github')}
              className="inline-flex items-center gap-1.5 text-[#EDF0F5] hover:text-white underline underline-offset-4"
            >
              <FileCode2 className="h-3.5 w-3.5 text-[#E5484D]" />
              Deploy GitHub Pages
            </button>
          </div>
        </div>
      </footer>

      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        initialTab={settingsTab}
        config={config}
        onSaveConfig={setConfig}
        onResetKeys={handleResetKeys}
        themePreset={themePreset}
        onChangeThemePreset={applyThemePreset}
        youtubeChannel={youtubeChannel}
        isConnectingYt={isConnectingYt}
        onConnectYouTube={handleConnectYouTube}
        onDisconnectYouTube={handleDisconnectYouTube}
        onNotify={notify}
      />
      </div>
    </StudioErrorBoundary>
  );
}
