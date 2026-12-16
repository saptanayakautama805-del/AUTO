import { useEffect, useMemo, useRef, useState } from 'react';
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
    const dur = Math.max(2, s.audioDurationSec || s.durationSec || 6);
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

function pickBestSpeechVoice(language: ScriptProject['language']): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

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
}) {
  const { videoRef, scenes, language, videoUrl } = params;
  const hasBakedVoice = useMemo(() => hasEmbeddedVoiceTrack(scenes), [scenes]);
  const timeline = useMemo(() => buildSceneTimeline(scenes), [scenes]);
  const speechSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

  // Auto-enable synchronized browser speaker whenever video lacks baked TTS/mic audio
  const [speakerEnabled, setSpeakerEnabled] = useState<boolean>(() => !hasBakedVoice);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const lastSpokenIdxRef = useRef<number>(-1);

  useEffect(() => {
    setSpeakerEnabled(!hasBakedVoice);
    lastSpokenIdxRef.current = -1;
    if (speechSupported) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, [hasBakedVoice, videoUrl, speechSupported]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    // Ensure video element audio is never accidentally muted
    videoEl.muted = false;
    videoEl.volume = 1;

    if (!speechSupported) return;

    // Pre-warm voices list in Chromium
    window.speechSynthesis.getVoices();

    const speakSceneAt = (sceneIdx: number) => {
      const seg = timeline[sceneIdx];
      if (!seg || !seg.narration) return;
      if (lastSpokenIdxRef.current === sceneIdx) return;

      lastSpokenIdxRef.current = sceneIdx;
      window.speechSynthesis.cancel();

      const utterance = new SpeechSynthesisUtterance(seg.narration);
      utterance.lang = language === 'English' ? 'en-US' : 'id-ID';
      const voice = pickBestSpeechVoice(language);
      if (voice) utterance.voice = voice;
      utterance.rate = 1.02;
      utterance.pitch = 1.0;
      utterance.volume = 1.0;
      utterance.onstart = () => setIsSpeaking(true);
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);

      window.speechSynthesis.speak(utterance);
    };

    const findSceneIndexForTime = (t: number): number => {
      const idx = timeline.findIndex((seg) => t >= seg.startSec && t < seg.endSec);
      return idx !== -1 ? idx : Math.max(0, timeline.length - 1);
    };

    const handlePlay = () => {
      videoEl.muted = false;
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
        window.speechSynthesis.cancel();
        setIsSpeaking(false);
      }
    };

    const handlePauseOrEnd = () => {
      window.speechSynthesis.cancel();
      lastSpokenIdxRef.current = -1;
      setIsSpeaking(false);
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
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    };
  }, [videoRef, timeline, language, speakerEnabled, hasBakedVoice, speechSupported, videoUrl]);

  const toggleSpeaker = () => {
    setSpeakerEnabled((prev) => {
      const next = !prev;
      if (!next && speechSupported) {
        window.speechSynthesis.cancel();
        setIsSpeaking(false);
      } else if (next && speechSupported && videoRef.current && !videoRef.current.paused && !hasBakedVoice) {
        lastSpokenIdxRef.current = -1;
      }
      return next;
    });
  };

  return {
    hasBakedVoice,
    speechSupported,
    speakerEnabled,
    isSpeaking,
    toggleSpeaker,
  };
}
