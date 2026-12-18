export type AspectRatio = '16:9' | '9:16';

export type StudioStage = 1 | 2 | 3 | 4 | 5;

export type StudioViewMode =
  | 'autopilot'
  | 'ai-maker'
  | 'autocut'
  | 'trends'
  | 'clipper'
  | 'history'
  | 'editor'
  | 'export';

export type MusicMood = 'ambient' | 'lofi' | 'upbeat' | 'none';

export type SceneTransitionStyle =
  | 'auto'
  | 'fade'
  | 'slide-left'
  | 'slide-up'
  | 'wipe'
  | 'zoom-blur'
  | 'none';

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

export type ElevenLabsModelId =
  | 'eleven_multilingual_v2'
  | 'eleven_flash_v2_5'
  | 'eleven_turbo_v2_5';

export type ClipperFramingMode = 'auto-track' | 'fit-blur' | 'split-screen';

export type ClipperCaptionStyle = 'hormozi' | 'karaoke-pill' | 'minimal' | 'off';

export type ClipperDurationPreset = 'auto' | 'short' | 'medium' | 'long';

export type AiProvider = 'auto' | 'gemini' | 'openai' | 'claude' | 'free-ai';

export type SafeZonePlatform =
  | 'universal'
  | 'tiktok'
  | 'instagram'
  | 'facebook'
  | 'youtube-shorts';

export type TargetPlatform = SafeZonePlatform;

export interface VoiceCloneEq {
  lowGainDb: number;
  midFreqHz: number;
  midGainDb: number;
  presenceGainDb: number;
  airGainDb: number;
}

export interface VoiceCloneProfile {
  id: string;
  name: string;
  mode: 'local-neural' | 'elevenlabs';
  baseEdgeVoice: string;
  baseGeminiVoice: string;
  pitchFactor: number;
  rateFactor: number;
  f0Hz: number;
  genderProfile: 'male' | 'female' | 'neutral';
  formantEq: VoiceCloneEq;
  elevenLabsVoiceId?: string;
  sampleDurationSec?: number;
  createdAt: string;
}

export interface StudioConfig {
  geminiApiKey: string;
  geminiModel: string;
  aiProvider?: AiProvider;
  openaiApiKey?: string;
  openaiModel?: string;
  claudeApiKey?: string;
  claudeModel?: string;
  openaiTtsVoice?: string;
  googleClientId: string;
  ttsProvider:
    | 'edge-tts'
    | 'voice-clone'
    | 'openai-tts'
    | 'elevenlabs'
    | 'webspeech'
    | 'gemini-tts'
    | 'voicerss'
    | 'huggingface';
  elevenLabsApiKey: string;
  elevenLabsModel: ElevenLabsModelId;
  externalTtsApiKey: string;
}

export interface SceneSegment {
  id: string;
  title: string;
  narration: string;
  durationSec: number;
  visualPrompt: string;
  visualHint: string;
  visualSearchQuery?: string;
  visualKeywordTags?: string[];
  role?: 'hook' | 'body' | 'cta';
  imageDataUrl?: string;
  imageSource?: 'uploaded' | 'pollinations' | 'canvas-card';
  videoDataUrl?: string;
  videoBlob?: Blob;
  videoFileName?: string;
  videoStartSec?: number;
  audioDataUrl?: string;
  audioFileName?: string;
  audioDurationSec?: number;
  audioSource?:
    | 'uploaded'
    | 'recorded'
    | 'external-tts'
    | 'gemini-tts'
    | 'openai-tts'
    | 'voice-clone'
    | 'free-tts'
    | 'edge-tts'
    | 'elevenlabs';
  speakerRole?: 'A' | 'B';
  transitionIn?: SceneTransitionStyle;
}

export interface KnowledgeReference {
  title: string;
  url: string;
  source: string;
  snippet?: string;
  engine?: string;
  publishedAt?: string;
  domain?: string;
  relevanceScore?: number;
  citationCount?: number;
  authorityTier?: 'tier1' | 'tier2' | 'tier3';
  isVerifiedConsensus?: boolean;
  corroboratedDomains?: number;
  citationLabel?: string;
}

export interface VerifiedConsensusFact {
  text: string;
  citationTags: string[];
  corroboratedBy: string[];
  authorityTier: 'tier1' | 'tier2' | 'tier3';
  consensusLevel: 'high' | 'medium' | 'single';
}

export interface ResearchObservation {
  enginesQueried: string[];
  enginesResponded: string[];
  uniqueDomains: string[];
  academicCount: number;
  newsCount: number;
  keyFacts?: string[];
  verifiedFacts?: VerifiedConsensusFact[];
  corroboratedFactCount?: number;
  consensusModels?: string[];
  consensusStandardsPassed?: string[];
  aiConsensusProvider?: string;
  strictSyncScore?: number;
  tier1Count?: number;
  rejectedOffTopicCount?: number;
  anchorTerms?: string[];
  researchStandard?: string;
  researchedAt: string;
}

export type ReverbPreset = 'none' | 'studio' | 'room' | 'cinema';
export type VoiceEqPreset = 'natural' | 'broadcast' | 'podcast';
export type SubtitleStylePreset = 'karaoke-pill' | 'hormozi-bold' | 'cinema-clean';
export type ColorGradePreset = 'natural' | 'cinema-teal' | 'warm-film' | 'vivid-shorts';
export type StudioThemePreset = 'crimson' | 'cobalt' | 'emerald' | 'amber';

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
  dialogueMode?: boolean;
  sourceUrl?: string;
  sourceTextContext?: string;
  customBgmDataUrl?: string;
  customBgmName?: string;
  selectedTitle: string;
  titleOptions: string[];
  hookHeadline: string;
  thumbnailText: string;
  ctaText: string;
  musicMood: MusicMood;
  visualStyle: VisualStyle;
  transitionStyle?: SceneTransitionStyle;
  transitionDurationSec?: number;
  subtitleStyle?: SubtitleStylePreset;
  colorGrade?: ColorGradePreset;
  channelWatermark?: string;
  thumbnailDataUrl?: string;
  knowledgeSummary?: string;
  references?: KnowledgeReference[];
  researchObservation?: ResearchObservation;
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

export interface DialogueHostVoice {
  geminiVoice?: string;
  edgeVoice?: string;
  elevenLabsVoiceId?: string;
  voiceURI?: string;
  rate?: number;
  pitch?: number;
}

export interface VoiceSettings {
  voiceURI: string;
  rate: number;
  pitch: number;
  geminiVoice?: string;
  edgeVoice?: string;
  openaiVoice?: string;
  activeVoiceCloneId?: string;
  voiceCloneEq?: VoiceCloneEq;
  elevenLabsVoiceId?: string;
  elevenLabsStability?: number;
  elevenLabsSimilarity?: number;
  elevenLabsStyle?: number;
  dialogueHostB?: DialogueHostVoice;
  reverbPreset?: ReverbPreset;
  reverbMix?: number;
  autoDucking?: boolean;
  duckingDepth?: number;
  voiceEqPreset?: VoiceEqPreset;
  bgmVolume?: number;
  transitionSfx?: boolean;
}

export interface RenderOptions {
  fps: number;
  resolution: '720p' | '1080p';
  enableKenBurns: boolean;
  enableCrossfade: boolean;
  transitionStyle?: SceneTransitionStyle;
  transitionDurationSec?: number;
  showSubtitles: boolean;
  subtitlePosition: 'bottom' | 'center';
  subtitleFontSize: 'sm' | 'md' | 'lg';
  subtitleStyle?: SubtitleStylePreset;
  colorGrade?: ColorGradePreset;
  channelWatermark?: string;
  showChapterIntro?: boolean;
  showSourceCitations?: boolean;
  normalizeLoudness?: boolean;
  references?: KnowledgeReference[];
  showHookBanner: boolean;
  showSubscribeCta: boolean;
  musicMood: MusicMood;
  customBgmDataUrl?: string;
  customBgmName?: string;
  hookHeadline: string;
  ctaText: string;
  audioFx?: {
    reverbPreset?: ReverbPreset;
    reverbMix?: number;
    autoDucking?: boolean;
    duckingDepth?: number;
    voiceEqPreset?: VoiceEqPreset;
    bgmVolume?: number;
    transitionSfx?: boolean;
    voiceCloneEq?: VoiceCloneEq;
  };
}

export interface RenderResult {
  blob: Blob;
  url: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  createdAt: string;
  hasBakedVoice?: boolean;
  resolutionLabel?: string;
  fps?: number;
  subtitleCueCount?: number;
  verifiedSourceCount?: number;
  normalizedLoudness?: string;
}

export interface SeoSocialKits {
  tiktokCaption: string;
  instagramCaption: string;
  facebookCaption: string;
  pinnedComment: string;
  viralHookOptions: string[];
}

export interface SeoPackage {
  title: string;
  description: string;
  timestampsText: string;
  tags: string[];
  hashtags: string[];
  thumbnailPrompt: string;
  socialKits?: SeoSocialKits;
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

export interface FypAuditCheck {
  id: string;
  label: string;
  passed: boolean;
  scoreImpact: number;
  advice: string;
}

export interface FypAuditResult {
  overallScore: number;
  hookScore: number;
  pacingScore: number;
  ctrScore: number;
  mediaScore: number;
  verdict: 'Siap FYP / Trending' | 'Potensi Tinggi (Perlu Poles)' | 'Perlu Optimasi FYP';
  checks: FypAuditCheck[];
}

export interface ClipViralityBreakdown {
  hook: number;
  flow: number;
  engagement: number;
  trend: number;
}

export interface ClipObservationMetrics {
  voicedRatioPct: number;
  crestFactorDb: number;
  motionVarianceScore: number;
  trendMatchHits: number;
  trendSources: KnowledgeReference[];
  selectionBasis: string;
}

export interface ViralClipCandidate {
  id: string;
  rank: number;
  title: string;
  hookOverlay: string;
  reason: string;
  transcript: string;
  hashtags: string[];
  viralScore: number;
  viralityBreakdown: ClipViralityBreakdown;
  startSec: number;
  endSec: number;
  energyPeakScore: number;
  motionScore: number;
  framingMode?: ClipperFramingMode;
  observationData?: ClipObservationMetrics;
}

export interface RenderedClipResult {
  clipId: string;
  rank: number;
  title: string;
  hookOverlay: string;
  transcript?: string;
  hashtags?: string[];
  viralScore: number;
  startSec: number;
  endSec: number;
  render: RenderResult;
}

export interface ScriptPrecisionIssue {
  sceneId?: string;
  sceneIndex?: number;
  category: 'duration' | 'topic' | 'visual' | 'structure';
  severity: 'warning' | 'info';
  message: string;
  suggestion: string;
}

export interface ScriptPrecisionReport {
  overallScore: number;
  durationScore: number;
  topicScore: number;
  visualSyncScore: number;
  structureScore: number;
  totalWords: number;
  estimatedVoiceSec: number;
  configuredDurationSec: number;
  targetDurationSec: number;
  issues: ScriptPrecisionIssue[];
  aiNotes?: string[];
}

export type TrendCategoryId =
  | 'all'
  | 'tech'
  | 'education'
  | 'lifestyle'
  | 'business'
  | 'history'
  | 'viral';

export interface AiTrendItem {
  id: string;
  title: string;
  category: Exclude<TrendCategoryId, 'all'>;
  region: string;
  trafficLabel: string;
  source: string;
  sourceUrl?: string;
  publishedAt?: string;
  summary: string;
  hookFormula: string;
  promptTemplate: string;
  recommendedStyle: VisualStyle;
  recommendedSubtitle: SubtitleStylePreset;
  recommendedColorGrade: ColorGradePreset;
  recommendedMusic: MusicMood;
  recommendedAspectRatio: AspectRatio;
  recommendedDurationSec: number;
  hashtags: string[];
}
