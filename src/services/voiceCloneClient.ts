import { VoiceCloneEq, VoiceCloneProfile } from '../types/studio';

const VOICE_CLONES_STORAGE_KEY = 'faivs_voice_clones_v1';

export function loadVoiceClones(): VoiceCloneProfile[] {
  try {
    const raw = localStorage.getItem(VOICE_CLONES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v) => v && typeof v.id === 'string' && typeof v.name === 'string');
  } catch {
    return [];
  }
}

export function saveVoiceClone(profile: VoiceCloneProfile): VoiceCloneProfile[] {
  const existing = loadVoiceClones().filter((p) => p.id !== profile.id);
  const next = [profile, ...existing].slice(0, 12);
  try {
    localStorage.setItem(VOICE_CLONES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
  return next;
}

export function deleteVoiceClone(id: string): VoiceCloneProfile[] {
  const next = loadVoiceClones().filter((p) => p.id !== id);
  try {
    localStorage.setItem(VOICE_CLONES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

function goertzelBandEnergy(samples: Float32Array, start: number, len: number, sampleRate: number, freqHz: number): number {
  const omega = (2 * Math.PI * freqHz) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let q1 = 0;
  let q2 = 0;
  const end = Math.min(samples.length, start + len);
  for (let i = start; i < end; i++) {
    const q0 = coeff * q1 - q2 + samples[i];
    q2 = q1;
    q1 = q0;
  }
  const power = q1 * q1 + q2 * q2 - q1 * q2 * coeff;
  return Math.max(0, power) / Math.max(1, len);
}

function estimateFramePitchHz(samples: Float32Array, start: number, frameLen: number, sampleRate: number): number | null {
  let rmsSq = 0;
  for (let i = 0; i < frameLen; i++) {
    const v = samples[start + i];
    rmsSq += v * v;
  }
  const rms = Math.sqrt(rmsSq / frameLen);
  if (rms < 0.015) return null; // Skip silence/unvoiced noise

  const minLag = Math.max(16, Math.floor(sampleRate / 340));
  const maxLag = Math.min(frameLen - 4, Math.floor(sampleRate / 72));
  if (maxLag <= minLag) return null;

  let bestLag = -1;
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let dot = 0;
    let eA = 0;
    let eB = 0;
    const limit = frameLen - lag;
    for (let i = 0; i < limit; i++) {
      const a = samples[start + i];
      const b = samples[start + i + lag];
      dot += a * b;
      eA += a * a;
      eB += b * b;
    }
    const denom = Math.sqrt(eA * eB) + 1e-8;
    const corr = dot / denom;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestCorr < 0.48 || bestLag <= 0) return null;
  return sampleRate / bestLag;
}

function clampDb(v: number, min = -4.5, max = 5.5): number {
  return Math.round(Math.max(min, Math.min(max, v)) * 10) / 10;
}

/**
 * 100% Free Neural Acoustic Voiceprint Analyzer.
 * Extracts fundamental pitch F0, gender timbre, speaking pace, and 4-band formant EQ signature
 * from a 3-30s voice sample directly in browser Web Audio API without external servers or API keys.
 */
export async function analyzeAudioSampleForVoiceClone(
  blob: Blob,
  name: string,
  language: string = 'Bahasa Indonesia'
): Promise<VoiceCloneProfile> {
  const AudioCtxCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxCtor) {
    throw new Error('Browser tidak mendukung Web Audio API untuk analisis voiceprint.');
  }

  const audioCtx = new AudioCtxCtor();
  try {
    const arrBuf = await blob.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(arrBuf);
    const sampleRate = decoded.sampleRate;
    const raw = decoded.getChannelData(0);
    const maxSamples = Math.min(raw.length, Math.floor(sampleRate * 20));
    const samples = raw.subarray(0, maxSamples);

    const frameLen = Math.floor(sampleRate * 0.032); // 32ms frames
    const hop = Math.floor(sampleRate * 0.02);
    const pitches: number[] = [];

    let lowEnergySum = 0;
    let midEnergySum = 0;
    let presEnergySum = 0;
    let airEnergySum = 0;
    let activeFrames = 0;
    let energyTransitions = 0;
    let prevActive = false;

    for (let pos = 0; pos + frameLen < samples.length; pos += hop) {
      let rmsSq = 0;
      for (let i = 0; i < frameLen; i++) {
        rmsSq += samples[pos + i] * samples[pos + i];
      }
      const rms = Math.sqrt(rmsSq / frameLen);
      const isVoiced = rms >= 0.015;
      if (isVoiced && !prevActive) energyTransitions++;
      prevActive = isVoiced;

      if (!isVoiced) continue;
      activeFrames++;

      const f0 = estimateFramePitchHz(samples, pos, frameLen, sampleRate);
      if (f0 && f0 >= 75 && f0 <= 330) {
        pitches.push(f0);
      }

      if (activeFrames % 2 === 1) {
        lowEnergySum += goertzelBandEnergy(samples, pos, frameLen, sampleRate, 155);
        midEnergySum += goertzelBandEnergy(samples, pos, frameLen, sampleRate, 950);
        presEnergySum += goertzelBandEnergy(samples, pos, frameLen, sampleRate, 3100);
        airEnergySum += goertzelBandEnergy(samples, pos, frameLen, sampleRate, 6800);
      }
    }

    if (activeFrames < 4) {
      throw new Error('Sampel suara terlalu pelan atau pendek. Rekam minimal 3–5 detik dengan suara jelas.');
    }

    pitches.sort((a, b) => a - b);
    const medianF0 =
      pitches.length > 0
        ? Math.round(pitches[Math.floor(pitches.length / 2)])
        : 165;

    const genderProfile: 'male' | 'female' | 'neutral' =
      medianF0 < 155 ? 'male' : medianF0 > 188 ? 'female' : 'neutral';

    const totalBand = Math.max(1e-9, lowEnergySum + midEnergySum + presEnergySum + airEnergySum);
    const lowRatio = lowEnergySum / totalBand;
    const midRatio = midEnergySum / totalBand;
    const presRatio = presEnergySum / totalBand;
    const airRatio = airEnergySum / totalBand;

    // Derive acoustic EQ curve relative to standard neutral voice spectrum
    const formantEq: VoiceCloneEq = {
      lowGainDb: clampDb((lowRatio - 0.34) * 16),
      midFreqHz: genderProfile === 'male' ? 880 : 1120,
      midGainDb: clampDb((midRatio - 0.32) * 14),
      presenceGainDb: clampDb((presRatio - 0.2) * 18 + 1.1),
      airGainDb: clampDb((airRatio - 0.14) * 16),
    };

    const isEnglish = language.toLowerCase().includes('english');
    const baseEdgeVoice =
      genderProfile === 'male'
        ? isEnglish
          ? 'en-US-AndrewMultilingualNeural'
          : 'id-ID-ArdiNeural'
        : isEnglish
          ? 'en-US-AvaMultilingualNeural'
          : 'id-ID-GadisNeural';

    const baseGeminiVoice =
      genderProfile === 'male' ? (medianF0 < 128 ? 'Charon' : 'Orus') : medianF0 > 215 ? 'Zephyr' : 'Aoede';

    // Reference F0 of chosen Edge base voice
    const baseRefF0 = genderProfile === 'male' ? 124 : 208;
    const rawPitchFactor = medianF0 / baseRefF0;
    const pitchFactor = Math.round(Math.max(0.78, Math.min(1.24, rawPitchFactor)) * 100) / 100;

    // Estimate speaking pace from syllable bursts per active second
    const activeSec = Math.max(1, (activeFrames * hop) / sampleRate);
    const burstsPerSec = energyTransitions / activeSec;
    const rateFactor =
      Math.round(Math.max(0.92, Math.min(1.16, 0.96 + (burstsPerSec - 2.2) * 0.08)) * 100) / 100;

    const cleanName = name.trim().slice(0, 48) || `Kloning Suara (${medianF0} Hz)`;

    return {
      id: `clone-${Date.now()}`,
      name: cleanName,
      mode: 'local-neural',
      baseEdgeVoice,
      baseGeminiVoice,
      pitchFactor,
      rateFactor,
      f0Hz: medianF0,
      genderProfile,
      formantEq,
      sampleDurationSec: Math.round(decoded.duration * 10) / 10,
      createdAt: new Date().toISOString(),
    };
  } finally {
    await audioCtx.close().catch(() => undefined);
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx !== -1 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Gagal membaca sampel audio.'));
    reader.readAsDataURL(blob);
  });
}

export async function createElevenLabsVoiceClone(params: {
  apiKey?: string;
  name: string;
  blob: Blob;
  language?: string;
}): Promise<VoiceCloneProfile> {
  const localProfile = await analyzeAudioSampleForVoiceClone(
    params.blob,
    params.name,
    params.language
  );
  const cleanKey = (params.apiKey || '').trim();
  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

  if (isStaticHost) {
    if (!cleanKey) {
      throw new Error('Masukkan ElevenLabs API Key untuk kloning cloud di mode statis.');
    }
    const form = new FormData();
    form.append('name', localProfile.name);
    form.append('description', 'Cloned via Free AI Video Studio');
    form.append('files', params.blob, 'voice-sample.wav');
    const resp = await fetch('https://api.elevenlabs.io/v1/voices/add', {
      method: 'POST',
      headers: { 'xi-api-key': cleanKey },
      body: form,
    });
    if (!resp.ok) {
      throw new Error(`ElevenLabs Voice Clone HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { voice_id?: string };
    if (!data.voice_id) throw new Error('ElevenLabs tidak mengembalikan voice_id.');
    return {
      ...localProfile,
      mode: 'elevenlabs',
      elevenLabsVoiceId: data.voice_id,
    };
  }

  const audioBase64 = await blobToBase64(params.blob);
  const res = await fetch('/api/voice-clone/elevenlabs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cleanKey ? { 'x-elevenlabs-api-key': cleanKey } : {}),
    },
    body: JSON.stringify({
      name: localProfile.name,
      audioBase64,
      mimeType: params.blob.type || 'audio/wav',
    }),
  });
  const data = (await res.json()) as { voiceId?: string; error?: string };
  if (!res.ok || !data.voiceId) {
    throw new Error(data.error || `Gagal kloning suara di ElevenLabs (HTTP ${res.status}).`);
  }
  return {
    ...localProfile,
    mode: 'elevenlabs',
    elevenLabsVoiceId: data.voiceId,
  };
}
