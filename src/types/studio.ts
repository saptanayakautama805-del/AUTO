export type AspectRatio = '16:9' | '9:16';

export type StudioStage = 1 | 2 | 3 | 4 | 5;

export type StudioViewMode = 'autopilot' | 'history' | 'editor' | 'export';

export type MusicMood = 'ambient' | 'lofi' | 'upbeat' | 'none';

export type VisualStyle =
  | 'Cinematic'
  | 'Realistic Photography'
  | 'Anime'
  | '3D Stylized'
  | 'Documentary'
  | 'Minimalist Illustration'
  | 'Retro Film'
  | 'Cyberpunk Neon';

export type PrivacyStatus = 'private' | 'unlisted' | 'public';

export interface StudioConfig {
  geminiApiKey: string;
  geminiModel: string;
  googleClientId: string;
  ttsProvider: 'webspeech' | 'gemini-tts' | 'voicerss' | 'huggingface';
  externalTtsApiKey: string;
}

export interface SceneSegment {
  id: string;
  title: string;
  narration: string;
  durationSec: number;
  visualPrompt: string;
  visualHint: string;
  role?: 'hook' | 'body' | 'cta';
  imageDataUrl?: string;
  imageSource?: 'uploaded' | 'pollinations' | 'canvas-card';
  audioDataUrl?: string;
  audioFileName?: string;
  audioDurationSec?: number;
  audioSource?: 'uploaded' | 'recorded' | 'external-tts' | 'gemini-tts';
}

export interface KnowledgeReference {
  title: string;
  url: string;
  source: string;
  snippet?: string;
}

export interface ScriptProject {
  id?: string;
  seriesName?: string;
  episodeNumber?: number;
  previousEpisodeSummary?: string;
  updatedAt?: string;
  topic: string;
  aspectRatio: AspectRatio;
  targetDurationSec: number;
  tone: string;
  language: 'Bahasa Indonesia' | 'English' | 'Bilingual (ID + EN)';
  selectedTitle: string;
  titleOptions: string[];
  hookHeadline: string;
  thumbnailText: string;
  ctaText: string;
  musicMood: MusicMood;
  visualStyle: VisualStyle;
  thumbnailDataUrl?: string;
  knowledgeSummary?: string;
  references?: KnowledgeReference[];
  scenes: SceneSegment[];
}

export interface SavedProjectRecord {
  id: string;
  seriesName?: string;
  episodeNumber?: number;
  updatedAt: string;
  project: ScriptProject;
  seo?: SeoPackage;
}

export interface SavedAccountProfile {
  email: string;
  name: string;
  provider: 'email' | 'google';
  lastLoginAt: string;
}

export interface VoiceSettings {
  voiceURI: string;
  rate: number;
  pitch: number;
}

export interface RenderOptions {
  fps: number;
  resolution: '720p' | '1080p';
  enableKenBurns: boolean;
  enableCrossfade: boolean;
  showSubtitles: boolean;
  subtitlePosition: 'bottom' | 'center';
  subtitleFontSize: 'sm' | 'md' | 'lg';
  showHookBanner: boolean;
  showSubscribeCta: boolean;
  musicMood: MusicMood;
  hookHeadline: string;
  ctaText: string;
}

export interface RenderResult {
  blob: Blob;
  url: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  createdAt: string;
}

export interface SeoPackage {
  title: string;
  description: string;
  timestampsText: string;
  tags: string[];
  hashtags: string[];
  thumbnailPrompt: string;
}

export interface YouTubeChannel {
  id: string;
  title: string;
  customUrl?: string;
  thumbnailUrl?: string;
  subscriberCount?: string;
}

export interface YouTubeUploadResult {
  videoId: string;
  watchUrl: string;
  studioUrl: string;
  privacyStatus: PrivacyStatus;
  title: string;
}

export interface NoticeBanner {
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
}
