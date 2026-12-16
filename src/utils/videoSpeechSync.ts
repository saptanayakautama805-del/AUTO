import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SceneSegment, ScriptProject } from '../types/studio';

export function hasEmbeddedVoiceTrack(scenes: SceneSegment[]): boolean {
  return scenes.some((s) => Boolean(s.audioDataUrl && s.audioDataUrl.trim()));
}

export interface TimelineSegment {
  index: number;
  startSec: number;
  endSec: number;
  narration: string;
}

export function buildSceneTimeline(scenes: SceneSegment[]): TimelineSegment[] {
  let cursor = 0;
  return scenes.map((s, index) => {
    const wordCount = (s.narration || '').trim().split(/\s+/).filter(Boolean).length;
    const estVoiceSec = Math.max(1.8, Math.round((wordCount / 2.65 + 0.4) * 10) / 10);
    const dur = s.audioDurationSec
      ? Math.max(1.2, s.audioDurationSec)
      : Math.max(1.8, Math.min(s.durationSec || estVoiceSec, estVoiceSec + 1.0));
    const seg: TimelineSegment = {
      index,
      startSec: cursor,
      endSec: cursor + dur,
      narration: (s.narration || '').trim(),
    };
    cursor += dur;
    return seg;
  });
}

function pickBestSpeechVoice(language: ScriptProject['language'], voiceURI?: string): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  if (voiceURI) {
    const exact = voices.find((v) => v.voiceURI === voiceURI);
    if (exact) return exact;
  }

  const preferEnglish = language === 'English';
  const matchers = preferEnglish
    ? [(v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith('en')]
    : [
        (v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith('id'),
        (v: SpeechSynthesisVoice) => v.lang.toLowerCase().includes('indones'),
        (v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith('ms'),
        (v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith('en'),
      ];

  for (const matcher of matchers) {
    const found = voices.find(matcher);
    if (found) return found;
  }
  return voices[0];
}

export function useVideoSpeechSync(params: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  scenes: SceneSegment[];
  language: ScriptProject['language'];
  videoUrl?: string;
  isVideoMounted?: boolean;
  speechRate?: number;
  speechPitch?: number;
  voiceURI?: string;
}) {
  const {
    videoRef,
    scenes,
    language,
    videoUrl,
    isVideoMounted = true,
    speechRate = 1.06,
    speechPitch = 1.0,
    voiceURI,
  } = params;
  const hasBakedVoice = useMemo(() => hasEmbeddedVoiceTrack(scenes), [scenes]);
  const timeline = useMemo(() => buildSceneTimeline(scenes), [scenes]);
  const speechSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  // Auto-enable synchronized browser speaker whenever video lacks baked TTS/mic audio
  const [speakerEnabled, setSpeakerEnabled] = useState<boolean>(() => !hasBakedVoice);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const lastSpokenIdxRef = useRef<number>(-1);
  const keepAliveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setSpeakerEnabled(!hasBakedVoice);
    lastSpokenIdxRef.current = -1;
    if (speechSupported) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, [hasBakedVoice, videoUrl, speechSupported]);

  const stopSpeech = useCallback(() => {
    if (keepAliveTimerRef.current !== null) {
      window.clearInterval(keepAliveTimerRef.current);
      keepAliveTimerRef.current = null;
    }
    if (speechSupported) {
      window.speechSynthesis.cancel();
    }
    lastSpokenIdxRef.current = -1;
    setIsSpeaking(false);
  }, [speechSupported]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !isVideoMounted) return;

    // Ensure video element audio is never accidentally muted
    videoEl.muted = false;
    videoEl.volume = 1;

    if (!speechSupported) return;

    const warmVoices = () => {
      window.speechSynthesis.getVoices();
    };
    warmVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', warmVoices);

    const speakSceneAt = (sceneIdx: number) => {
      const seg = timeline[sceneIdx];
      if (!seg || !seg.narration) return;
      if (lastSpokenIdxRef.current === sceneIdx) return;

      lastSpokenIdxRef.current = sceneIdx;
      window.speechSynthesis.cancel();

      const utterance = new SpeechSynthesisUtterance(seg.narration);
      utterance.lang = language === 'English' ? 'en-US' : 'id-ID';
      const voice = pickBestSpeechVoice(language, voiceURI);
      if (voice) utterance.voice = voice;
      const segDur = Math.max(1.5, seg.endSec - seg.startSec);
      const wordCount = seg.narration.split(/\s+/).filter(Boolean).length;
      const idealRate = wordCount > 0 ? Math.max(0.85, Math.min(1.35, (wordCount / 2.55) / segDur)) : speechRate;
      utterance.rate = Math.max(0.8, Math.min(1.35, (speechRate + idealRate) / 2));
      utterance.pitch = speechPitch;
      utterance.volume = 1.0;
      utterance.onstart = () => setIsSpeaking(true);
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);

      if (keepAliveTimerRef.current !== null) {
        window.clearInterval(keepAliveTimerRef.current);
      }
      // Workaround Chrome bug where speechSynthesis silently pauses mid-utterance
      keepAliveTimerRef.current = window.setInterval(() => {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
      }, 2200);

      window.speechSynthesis.speak(utterance);
    };

    const findSceneIndexForTime = (t: number): number => {
      const idx = timeline.findIndex((seg) => t >= seg.startSec && t < seg.endSec);
      return idx !== -1 ? idx : Math.max(0, timeline.length - 1);
    };

    const handlePlay = () => {
      videoEl.muted = false;
      videoEl.volume = 1;
      if (!speakerEnabled || hasBakedVoice) return;
      lastSpokenIdxRef.current = -1;
      speakSceneAt(findSceneIndexForTime(videoEl.currentTime));
    };

    const handleTimeUpdate = () => {
      if (!speakerEnabled || hasBakedVoice || videoEl.paused) return;
      const idx = findSceneIndexForTime(videoEl.currentTime);
      if (idx !== lastSpokenIdxRef.current) {
        speakSceneAt(idx);
      }
    };

    const handleSeeked = () => {
      if (!speakerEnabled || hasBakedVoice) return;
      lastSpokenIdxRef.current = -1;
      if (!videoEl.paused) {
        speakSceneAt(findSceneIndexForTime(videoEl.currentTime));
      } else {
        stopSpeech();
      }
    };

    const handlePauseOrEnd = () => {
      stopSpeech();
    };

    videoEl.addEventListener('play', handlePlay);
    videoEl.addEventListener('timeupdate', handleTimeUpdate);
    videoEl.addEventListener('seeked', handleSeeked);
    videoEl.addEventListener('pause', handlePauseOrEnd);
    videoEl.addEventListener('ended', handlePauseOrEnd);

    return () => {
      videoEl.removeEventListener('play', handlePlay);
      videoEl.removeEventListener('timeupdate', handleTimeUpdate);
      videoEl.removeEventListener('seeked', handleSeeked);
      videoEl.removeEventListener('pause', handlePauseOrEnd);
      videoEl.removeEventListener('ended', handlePauseOrEnd);
      window.speechSynthesis.removeEventListener?.('voiceschanged', warmVoices);
      stopSpeech();
    };
  }, [
    videoRef,
    timeline,
    language,
    speakerEnabled,
    hasBakedVoice,
    speechSupported,
    videoUrl,
    isVideoMounted,
    speechRate,
    speechPitch,
    voiceURI,
    stopSpeech,
  ]);

  const toggleSpeaker = () => {
    const videoEl = videoRef.current;
    if (hasBakedVoice && videoEl) {
      videoEl.muted = !videoEl.muted;
      setSpeakerEnabled(!videoEl.muted);
      return;
    }

    setSpeakerEnabled((prev) => {
      const next = !prev;
      if (!next) {
        stopSpeech();
      } else if (videoEl && !videoEl.paused && speechSupported) {
        lastSpokenIdxRef.current = -1;
        const t = videoEl.currentTime;
        const idx = timeline.findIndex((seg) => t >= seg.startSec && t < seg.endSec);
        const seg = timeline[idx !== -1 ? idx : 0];
        if (seg?.narration) {
          const u = new SpeechSynthesisUtterance(seg.narration);
          u.lang = language === 'English' ? 'en-US' : 'id-ID';
          const v = pickBestSpeechVoice(language, voiceURI);
          if (v) u.voice = v;
          u.rate = speechRate;
          u.pitch = speechPitch;
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(u);
        }
      }
      return next;
    });
  };

  const playWithSpeaker = async () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    videoEl.muted = false;
    videoEl.volume = 1;
    setSpeakerEnabled(true);
    try {
      if (videoEl.ended) videoEl.currentTime = 0;
      await videoEl.play();
    } catch {
      // Ignore autoplay block
    }
  };

  return {
    hasBakedVoice,
    speechSupported,
    speakerEnabled,
    isSpeaking,
    toggleSpeaker,
    playWithSpeaker,
  };
}
