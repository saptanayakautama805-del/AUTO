import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Download,
  Loader2,
  Mic,
  Play,
  Square,
  Trash2,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import { tryGeminiFreeTts } from '../services/geminiClient';
import { generateVoiceoverForScene } from '../services/ttsClient';
import { SceneSegment, ScriptProject, StudioConfig, VoiceSettings } from '../types/studio';

interface Stage2VoiceoverProps {
  project: ScriptProject;
  config: StudioConfig;
  voiceSettings: VoiceSettings;
  onUpdateVoiceSettings: (next: VoiceSettings) => void;
  onUpdateProject: (updater: (prev: ScriptProject) => ScriptProject) => void;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  onNextStage: () => void;
}

export const Stage2Voiceover: React.FC<Stage2VoiceoverProps> = ({
  project,
  config,
  voiceSettings,
  onUpdateVoiceSettings,
  onUpdateProject,
  onNotify,
  onNextStage,
}) => {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speakingSceneId, setSpeakingSceneId] = useState<string | null>(null);
  const [isPreviewingAll, setIsPreviewingAll] = useState(false);
  const [recordingSceneId, setRecordingSceneId] = useState<string | null>(null);
  const [synthesizingSceneId, setSynthesizingSceneId] = useState<string | null>(null);
  const [isGeneratingAllVoice, setIsGeneratingAllVoice] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const previewAllAbortRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      const sorted = [...list].sort((a, b) => {
        const aId = a.lang.toLowerCase().startsWith('id') ? 0 : a.lang.toLowerCase().startsWith('en') ? 1 : 2;
        const bId = b.lang.toLowerCase().startsWith('id') ? 0 : b.lang.toLowerCase().startsWith('en') ? 1 : 2;
        if (aId !== bId) return aId - bId;
        return a.name.localeCompare(b.name);
      });
      setVoices(sorted);
      if (!voiceSettings.voiceURI && sorted.length > 0) {
        onUpdateVoiceSettings({ ...voiceSettings, voiceURI: sorted[0].voiceURI });
      }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
      window.speechSynthesis.cancel();
    };
  }, []);

  const stopSpeech = () => {
    previewAllAbortRef.current = true;
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingSceneId(null);
    setIsPreviewingAll(false);
  };

  const speakSingleScene = (scene: SceneSegment) => {
    if (!('speechSynthesis' in window)) {
      onNotify('warning', 'Browser tidak mendukung Web Speech API. Gunakan Upload Audio atau Rekam Mic.');
      return;
    }
    if (!scene.narration.trim()) {
      onNotify('warning', 'Narasi segmen ini masih kosong.');
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(scene.narration);
    const chosen = voices.find((v) => v.voiceURI === voiceSettings.voiceURI);
    if (chosen) utterance.voice = chosen;
    utterance.rate = voiceSettings.rate;
    utterance.pitch = voiceSettings.pitch;
    utterance.onstart = () => setSpeakingSceneId(scene.id);
    utterance.onend = () => setSpeakingSceneId(null);
    utterance.onerror = () => setSpeakingSceneId(null);
    window.speechSynthesis.speak(utterance);
  };

  const handlePreviewAll = async () => {
    if (!('speechSynthesis' in window)) {
      onNotify('warning', 'Web Speech API tidak tersedia di browser ini.');
      return;
    }
    previewAllAbortRef.current = false;
    setIsPreviewingAll(true);
    window.speechSynthesis.cancel();

    for (const scene of project.scenes) {
      if (previewAllAbortRef.current) break;
      if (!scene.narration.trim()) continue;
      await new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(scene.narration);
        const chosen = voices.find((v) => v.voiceURI === voiceSettings.voiceURI);
        if (chosen) u.voice = chosen;
        u.rate = voiceSettings.rate;
        u.pitch = voiceSettings.pitch;
        u.onstart = () => setSpeakingSceneId(scene.id);
        u.onend = () => resolve();
        u.onerror = () => resolve();
        window.speechSynthesis.speak(u);
      });
    }
    setSpeakingSceneId(null);
    setIsPreviewingAll(false);
  };

  const readAudioDuration = (dataUrl: string): Promise<number> => {
    return new Promise((resolve) => {
      const audio = new Audio();
      audio.onloadedmetadata = () => {
        const dur = Number.isFinite(audio.duration) ? Math.max(1, Math.round(audio.duration * 10) / 10) : 6;
        resolve(dur);
      };
      audio.onerror = () => resolve(6);
      audio.src = dataUrl;
    });
  };

  const attachAudioBlobToScene = async (
    sceneId: string,
    blob: Blob,
    fileName: string,
    source: SceneSegment['audioSource']
  ) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Gagal membaca file audio.'));
      reader.readAsDataURL(blob);
    });
    const audioDurationSec = await readAudioDuration(dataUrl);
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) =>
        s.id === sceneId
          ? {
              ...s,
              audioDataUrl: dataUrl,
              audioFileName: fileName,
              audioDurationSec,
              durationSec: Math.max(2, Math.round(audioDurationSec)),
              audioSource: source,
            }
          : s
      ),
    }));
  };

  const handleUploadAudio = async (sceneId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await attachAudioBlobToScene(sceneId, file, file.name, 'uploaded');
      onNotify('success', `Audio "${file.name}" terpasang pada segmen.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengunggah audio.');
    } finally {
      e.target.value = '';
    }
  };

  const toggleMicRecord = async (scene: SceneSegment) => {
    if (recordingSceneId === scene.id) {
      mediaRecorderRef.current?.stop();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      onNotify('error', 'Browser Anda tidak mendukung perekaman mikrofon.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        await attachAudioBlobToScene(scene.id, blob, `${scene.title || 'rekaman'}.webm`, 'recorded');
        setRecordingSceneId(null);
        onNotify('success', `Rekaman suara untuk "${scene.title}" tersimpan.`);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingSceneId(scene.id);
    } catch {
      onNotify('error', 'Izin mikrofon ditolak atau perangkat audio tidak tersedia.');
    }
  };

  const handleExternalTts = async (scene: SceneSegment) => {
    if (!scene.narration.trim()) {
      onNotify('warning', 'Narasi segmen kosong.');
      return;
    }

    if (config.ttsProvider === 'gemini-tts') {
      if (!config.geminiApiKey.trim()) {
        onNotify('warning', 'Masukkan Gemini API Key gratis di menu Settings (Free Mode) untuk memakai Gemini 3.8 Flash TTS.');
        return;
      }
      setSynthesizingSceneId(scene.id);
      try {
        const blob = await tryGeminiFreeTts({
          apiKey: config.geminiApiKey,
          text: scene.narration,
        });
        if (!blob) {
          throw new Error('Gemini 3.8 Flash TTS sedang sibuk/kuota tercapai.');
        }
        await attachAudioBlobToScene(scene.id, blob, `${scene.title || 'gemini-tts'}.wav`, 'gemini-tts');
        onNotify('success', 'Audio narasi berhasil dibuat via Gemini 3.8 Flash TTS (Gratis).');
      } catch (err) {
        onNotify(
          'error',
          `${err instanceof Error ? err.message : 'Gagal sintesis Gemini TTS.'} Gunakan Rekaman Mic atau Web Speech.`
        );
      } finally {
        setSynthesizingSceneId(null);
      }
      return;
    }

    if (config.ttsProvider === 'webspeech' || !config.externalTtsApiKey.trim()) {
      onNotify(
        'warning',
        'Untuk menghasilkan file audio eksternal, pilih Gemini TTS / VoiceRSS / HuggingFace di Settings (Free Mode).'
      );
      return;
    }

    setSynthesizingSceneId(scene.id);
    try {
      if (config.ttsProvider === 'voicerss') {
        const lang = project.language === 'English' ? 'en-us' : 'id-id';
        const url = `https://api.voicerss.org/?key=${encodeURIComponent(
          config.externalTtsApiKey.trim()
        )}&hl=${lang}&c=MP3&f=44khz_16bit_stereo&src=${encodeURIComponent(scene.narration)}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`VoiceRSS HTTP ${res.status}`);
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('audio')) {
          const textErr = await res.text();
          throw new Error(textErr || 'VoiceRSS mengembalikan respons non-audio.');
        }
        const blob = await res.blob();
        await attachAudioBlobToScene(scene.id, blob, `${scene.title || 'voicerss'}.mp3`, 'external-tts');
        onNotify('success', 'Audio MP3 berhasil dibuat via VoiceRSS Free Tier.');
      } else if (config.ttsProvider === 'huggingface') {
        const hfModel = project.language === 'English' ? 'facebook/mms-tts-eng' : 'facebook/mms-tts-ind';
        const res = await fetch(
          `https://router.huggingface.co/hf-inference/models/${hfModel}`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.externalTtsApiKey.trim()}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ inputs: scene.narration }),
          }
        );
        if (!res.ok) {
          throw new Error(`Hugging Face Router TTS HTTP ${res.status} (model mungkin sedang warm-up atau limit).`);
        }
        const blob = await res.blob();
        await attachAudioBlobToScene(scene.id, blob, `${scene.title || 'hf-tts'}.flac`, 'external-tts');
        onNotify('success', 'Audio berhasil dibuat via Hugging Face Router.');
      }
    } catch (err) {
      onNotify(
        'error',
        `${err instanceof Error ? err.message : 'Gagal sintesis TTS.'} Anda tetap dapat menggunakan Rekaman Mic atau Upload Audio manual.`
      );
    } finally {
      setSynthesizingSceneId(null);
    }
  };

  const removeSceneAudio = (sceneId: string) => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) =>
        s.id === sceneId
          ? {
              ...s,
              audioDataUrl: undefined,
              audioFileName: undefined,
              audioDurationSec: undefined,
              audioSource: undefined,
            }
          : s
      ),
    }));
  };

  const downloadSceneAudio = (scene: SceneSegment) => {
    if (!scene.audioDataUrl) return;
    const a = document.createElement('a');
    a.href = scene.audioDataUrl;
    a.download = scene.audioFileName || `${scene.title || scene.id}.audio`;
    a.click();
  };

  const handleGenerateFreeVoiceSingle = async (scene: SceneSegment, idx: number) => {
    if (!scene.narration.trim()) {
      onNotify('warning', 'Narasi segmen masih kosong.');
      return;
    }
    setSynthesizingSceneId(scene.id);
    try {
      const updated = await generateVoiceoverForScene({
        scene: { ...scene, audioDataUrl: undefined },
        index: idx,
        language: project.language,
        geminiApiKey: config.geminiApiKey,
      });
      if (!updated.audioDataUrl) {
        throw new Error('Server TTS sedang sibuk. Gunakan Rekam Mic atau Upload Audio.');
      }
      onUpdateProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) => (s.id === scene.id ? updated : s)),
      }));
      onNotify('success', `Audio narasi AI gratis dipasang pada "${scene.title}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat audio narasi.');
    } finally {
      setSynthesizingSceneId(null);
    }
  };

  const handleGenerateAllFreeVoices = async () => {
    if (project.scenes.length === 0) return;
    setIsGeneratingAllVoice(true);
    let successCount = 0;
    try {
      const updatedScenes: SceneSegment[] = [];
      for (let i = 0; i < project.scenes.length; i++) {
        const sc = project.scenes[i];
        const res = await generateVoiceoverForScene({
          scene: sc,
          index: i,
          language: project.language,
          geminiApiKey: config.geminiApiKey,
        });
        if (res.audioDataUrl) successCount++;
        updatedScenes.push(res);
      }
      onUpdateProject((prev) => ({ ...prev, scenes: updatedScenes }));
      onNotify(
        successCount > 0 ? 'success' : 'warning',
        successCount > 0
          ? `Audio narator AI berhasil tertanam di ${successCount}/${project.scenes.length} segmen (siap dirender dengan speaker penuh!).`
          : 'Tidak dapat membuat audio server TTS. Gunakan Rekam Mic atau Preview Web Speech.'
      );
    } finally {
      setIsGeneratingAllVoice(false);
    }
  };

  const attachedCount = project.scenes.filter((s) => Boolean(s.audioDataUrl)).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA4B2]">Tahap 02 · Voiceover & Text-to-Speech</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Suara Narasi & Audio Per Segmen
          </h1>
        </div>
        <div className="flex items-center gap-4 text-xs text-[#9AA4B2] font-mono-tabular">
          <span>Audio terpasang: {attachedCount}/{project.scenes.length}</span>
          <span aria-hidden="true">·</span>
          <span>Browser TTS: Aktif (Gratis)</span>
        </div>
      </div>

      {/* Web Speech Controls */}
      <section className="rounded-xl border border-white/10 bg-[#121722] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">Kontrol Web Speech API (Gratis Bawaan Browser)</h2>
            <p className="text-xs text-[#9AA4B2] mt-1">
              Gunakan Web Speech untuk preview suara instan tanpa kuota. Untuk menyertakan file suara saat render video di Tahap 4, unggah file <code className="font-mono-tabular">.mp3/.wav</code>, rekam langsung lewat mikrofon, atau gunakan slot TTS eksternal gratis.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isPreviewingAll || speakingSceneId ? (
              <button
                type="button"
                onClick={stopSpeech}
                className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-medium text-red-200 hover:bg-red-500/20 whitespace-nowrap shrink-0"
              >
                <Square className="h-3.5 w-3.5" />
                Hentikan Preview
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePreviewAll}
                disabled={project.scenes.length === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-[#181E2C] border border-white/10 px-4 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Volume2 className="h-4 w-4 text-[#E5484D]" />
                Preview Semua Segmen
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <label htmlFor="speech-voice" className="mb-1.5 block text-xs font-medium text-[#9AA4B2]">
              Pilih Suara Browser ({voices.length} tersedia)
            </label>
            <select
              id="speech-voice"
              value={voiceSettings.voiceURI}
              onChange={(e) =>
                onUpdateVoiceSettings({ ...voiceSettings, voiceURI: e.target.value })
              }
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white focus:border-[#E5484D] focus:outline-none"
            >
              {voices.length === 0 && <option value="">Suara default sistem</option>}
              {voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="speech-rate" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
              <span>Kecepatan Bicara</span>
              <span className="font-mono-tabular text-white">{voiceSettings.rate.toFixed(2)}x</span>
            </label>
            <input
              id="speech-rate"
              type="range"
              min={0.6}
              max={1.5}
              step={0.05}
              value={voiceSettings.rate}
              onChange={(e) =>
                onUpdateVoiceSettings({ ...voiceSettings, rate: Number(e.target.value) })
              }
              className="w-full accent-[#E5484D]"
            />
          </div>

          <div>
            <label htmlFor="speech-pitch" className="mb-1.5 flex justify-between text-xs font-medium text-[#9AA4B2]">
              <span>Nada Suara (Pitch)</span>
              <span className="font-mono-tabular text-white">{voiceSettings.pitch.toFixed(2)}</span>
            </label>
            <input
              id="speech-pitch"
              type="range"
              min={0.7}
              max={1.3}
              step={0.05}
              value={voiceSettings.pitch}
              onChange={(e) =>
                onUpdateVoiceSettings({ ...voiceSettings, pitch: Number(e.target.value) })
              }
              className="w-full accent-[#E5484D]"
            />
          </div>
        </div>
      </section>

      {/* Per-scene audio list */}
      <section className="space-y-3">
        {project.scenes.map((scene, idx) => {
          const isSpeaking = speakingSceneId === scene.id;
          const isRecording = recordingSceneId === scene.id;
          const isSynth = synthesizingSceneId === scene.id;

          return (
            <div key={scene.id} className="rounded-xl border border-white/10 bg-[#121722] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-[#9AA4B2] font-mono-tabular">
                  <span className="font-semibold text-white">Scene {String(idx + 1).padStart(2, '0')}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E6E9EF]">{scene.title}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {scene.audioDurationSec
                      ? `Audio ${scene.audioDurationSec}s`
                      : `Target ${scene.durationSec}s`}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => (isSpeaking ? stopSpeech() : speakSingleScene(scene))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    {isSpeaking ? <Square className="h-3.5 w-3.5 text-[#E5484D]" /> : <Play className="h-3.5 w-3.5 text-[#E5484D]" />}
                    {isSpeaking ? 'Stop' : 'Preview Web Speech'}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleMicRecord(scene)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
                      isRecording
                        ? 'border-red-500 bg-red-500/20 text-red-200'
                        : 'border-white/10 bg-[#181E2C] text-white hover:bg-white/10'
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    {isRecording ? 'Selesai Rekam' : 'Rekam Mic'}
                  </button>

                  <button
                    type="button"
                    disabled={isSynth}
                    onClick={() => handleGenerateFreeVoiceSingle(scene, idx)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5484D]/40 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-[#E5484D]/20 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isSynth ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 text-[#E5484D]" />}
                    Buat Suara AI (Gratis)
                  </button>

                  {config.ttsProvider !== 'webspeech' && config.externalTtsApiKey.trim() && (
                    <button
                      type="button"
                      disabled={isSynth}
                      onClick={() => handleExternalTts(scene)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {isSynth ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                      Generate TTS Eksternal
                    </button>
                  )}

                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#181E2C] px-3 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0">
                    <Upload className="h-3.5 w-3.5" />
                    Upload Audio (.mp3/.wav)
                    <input
                      type="file"
                      accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
                      onChange={(e) => handleUploadAudio(scene.id, e)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <p className="text-sm leading-relaxed text-[#E6E9EF]">{scene.narration || '(Narasi kosong)'}</p>

              {scene.audioDataUrl && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0B0E14] p-3">
                  <audio controls src={scene.audioDataUrl} className="h-9 max-w-full flex-1 min-w-[220px]" />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadSceneAudio(scene)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#181E2C] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Unduh Audio
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSceneAudio(scene.id)}
                      aria-label={`Hapus audio ${scene.title}`}
                      className="rounded-md border border-red-500/25 bg-red-500/10 p-1.5 text-red-300 hover:bg-red-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>

      <div className="flex justify-end border-t border-white/10 pt-5">
        <button
          type="button"
          onClick={onNextStage}
          disabled={project.scenes.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-[#E5484D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F2555A] disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          Lanjut ke Tahap 3: Visual & Adegan
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
