(function () {
  'use strict';

  const STORAGE_SESSION_KEY = 'faivs_user_session_v1';
  const STORAGE_CONFIG_KEY = 'faivs_config_v1';
  const STORAGE_PROJECT_KEY = 'faivs_project_v1';
  const STORAGE_HISTORY_KEY = 'faivs_projects_history_v1';
  const STORAGE_SAVED_ACCOUNTS_KEY = 'faivs_saved_accounts_v1';
  const STORAGE_KNOWN_GOOGLE_CLIENT_ID = 'faivs_known_google_client_id_v1';
  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const YOUTUBE_SCOPES =
    'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';

  const STARTER_TOPICS = [
    'Bagaimana komputer kuantum bekerja dan kenapa bisa memecahkan enkripsi modern',
    'Cara kerja teknologi CRISPR Cas9 dalam menyunting DNA manusia',
    '3 kesalahan kecil yang diam-diam bikin fokus kerja hancur di pagi hari',
  ];

  const DEFAULT_CONFIG = {
    geminiApiKey: '',
    geminiModel: 'gemini-4-hydrogen',
    googleClientId: '',
    ttsProvider: 'gemini-tts',
    elevenLabsApiKey: '',
    elevenLabsModel: 'eleven_multilingual_v2',
  };

  function normalizeFreeGeminiModel(model) {
    const clean = String(model || '').trim();
    if (!clean || clean === 'gemini-3.8-flash' || clean === 'gemini-3.6-flash') {
      return 'gemini-4-hydrogen';
    }
    return clean;
  }

  const DEFAULT_PROJECT = {
    id: '',
    seriesName: '',
    episodeNumber: 1,
    previousEpisodeSummary: '',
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
    thumbnailDataUrl: '',
    scenes: [],
  };

  function createProjectId() {
    return 'proj-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  }

  function createFreshProject(overrides) {
    return {
      ...DEFAULT_PROJECT,
      id: createProjectId(),
      scenes: [],
      titleOptions: [],
      ...(overrides || {}),
    };
  }

  function getConfigKey(email) {
    return email ? STORAGE_CONFIG_KEY + '::' + String(email).toLowerCase() : STORAGE_CONFIG_KEY;
  }

  function getProjectKey(email) {
    return email ? STORAGE_PROJECT_KEY + '::' + String(email).toLowerCase() : STORAGE_PROJECT_KEY;
  }

  function getHistoryKey(email) {
    return email ? STORAGE_HISTORY_KEY + '::' + String(email).toLowerCase() : STORAGE_HISTORY_KEY;
  }

  function loadKnownGoogleClientId() {
    try {
      const direct = localStorage.getItem(STORAGE_KNOWN_GOOGLE_CLIENT_ID);
      if (direct && direct.trim()) return direct.trim();
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(STORAGE_CONFIG_KEY) === 0) {
          const raw = localStorage.getItem(k);
          if (!raw) continue;
          const p = JSON.parse(raw);
          if (p && p.googleClientId && String(p.googleClientId).trim()) return String(p.googleClientId).trim();
        }
      }
    } catch {}
    return '';
  }

  function saveAccountDirectory(session) {
    try {
      const raw = localStorage.getItem(STORAGE_SAVED_ACCOUNTS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      const arr = Array.isArray(list) ? list : [];
      const filtered = arr.filter(function (a) {
        return a && a.email && a.email.toLowerCase() !== session.email.toLowerCase();
      });
      const next = [
        {
          email: session.email.toLowerCase(),
          name: session.name,
          provider: session.provider,
          lastLoginAt: session.loggedInAt,
        },
      ].concat(filtered).slice(0, 6);
      localStorage.setItem(STORAGE_SAVED_ACCOUNTS_KEY, JSON.stringify(next));
    } catch {}
  }

  function loadSession() {
    try {
      const raw = localStorage.getItem(STORAGE_SESSION_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw);
      if (!p || typeof p.email !== 'string' || !EMAIL_REGEX.test(p.email.trim().toLowerCase())) return null;
      return {
        email: p.email.trim().toLowerCase(),
        name: String(p.name || p.email.split('@')[0] || 'Kreator'),
        provider: p.provider === 'google' ? 'google' : 'email',
        loggedInAt: String(p.loggedInAt || new Date().toISOString()),
      };
    } catch {
      return null;
    }
  }

  const initialSession = loadSession();
  const initialProj = loadProject(initialSession && initialSession.email);

  const state = {
    session: initialSession,
    view: 'autopilot',
    editorTab: 1,
    config: loadConfig(initialSession && initialSession.email),
    project: initialProj,
    history: loadHistory(initialSession && initialSession.email, initialProj),
    seo: { title: '', description: '', timestampsText: '', tags: [], hashtags: [] },
    voices: [],
    voiceURI: '',
    geminiVoice: 'Kore',
    elevenLabsVoiceId: '21m00Tcm4TlvDq8ikWAM',
    rate: 1.0,
    isRunningAutopilot: false,
    abortFn: null,
    renderResult: null,
    youtubeToken: null,
    youtubeChannel: null,
    speakerEnabled: true,
    speakerLastSceneIdx: -1,
    previewAudio: null,
  };

  function loadConfig(email) {
    const knownCid = loadKnownGoogleClientId();
    try {
      const raw = localStorage.getItem(getConfigKey(email)) || (email ? localStorage.getItem(STORAGE_CONFIG_KEY) : null);
      if (!raw) return { ...DEFAULT_CONFIG, googleClientId: knownCid };
      const p = JSON.parse(raw);
      return {
        ...DEFAULT_CONFIG,
        ...p,
        geminiModel: normalizeFreeGeminiModel(p && p.geminiModel),
        googleClientId: (p && p.googleClientId) || knownCid,
      };
    } catch {
      return { ...DEFAULT_CONFIG, googleClientId: knownCid };
    }
  }

  function saveConfig() {
    localStorage.setItem(getConfigKey(state.session && state.session.email), JSON.stringify(state.config));
    if (state.config.googleClientId && state.config.googleClientId.trim()) {
      try {
        localStorage.setItem(STORAGE_KNOWN_GOOGLE_CLIENT_ID, state.config.googleClientId.trim());
      } catch {}
    }
  }

  function loadProject(email) {
    try {
      const raw = localStorage.getItem(getProjectKey(email)) || (email ? localStorage.getItem(STORAGE_PROJECT_KEY) : null);
      if (!raw) return createFreshProject();
      const p = JSON.parse(raw);
      return {
        ...DEFAULT_PROJECT,
        ...p,
        id: (p && p.id) || createProjectId(),
        scenes: Array.isArray(p.scenes) ? p.scenes : [],
      };
    } catch {
      return createFreshProject();
    }
  }

  function loadHistory(email, seedProject) {
    if (!email) return [];
    try {
      const raw = localStorage.getItem(getHistoryKey(email));
      let list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) list = [];
      if (!list.length && seedProject && (String(seedProject.topic || '').trim() || (seedProject.scenes && seedProject.scenes.length))) {
        const id = seedProject.id || createProjectId();
        list = [{
          id: id,
          seriesName: seedProject.seriesName || '',
          episodeNumber: seedProject.episodeNumber || 1,
          updatedAt: new Date().toISOString(),
          project: { ...seedProject, id: id },
        }];
      }
      return list;
    } catch {
      return [];
    }
  }

  function openVaultDbStatic() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise(function (resolve) {
      try {
        const req = indexedDB.open('faivs_media_vault_v1', 1);
        req.onupgradeneeded = function () {
          const db = req.result;
          if (!db.objectStoreNames.contains('projectMedia')) {
            db.createObjectStore('projectMedia', { keyPath: 'projectId' });
          }
          if (!db.objectStoreNames.contains('renderedVideos')) {
            db.createObjectStore('renderedVideos', { keyPath: 'projectId' });
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch {
        resolve(null);
      }
    });
  }

  async function saveMediaToVaultStatic(proj) {
    if (!proj || !proj.id) return;
    const hasAny = Boolean(proj.thumbnailDataUrl) || (proj.scenes || []).some(function (s) {
      return Boolean(s.imageDataUrl || s.audioDataUrl);
    });
    if (!hasAny) return;
    const db = await openVaultDbStatic();
    if (!db) return;
    const scenesMedia = {};
    (proj.scenes || []).forEach(function (s) {
      if (s.imageDataUrl || s.audioDataUrl) {
        scenesMedia[s.id] = {
          imageDataUrl: s.imageDataUrl || undefined,
          audioDataUrl: s.audioDataUrl || undefined,
        };
      }
    });
    await new Promise(function (res) {
      try {
        const tx = db.transaction('projectMedia', 'readwrite');
        tx.objectStore('projectMedia').put({
          projectId: proj.id,
          thumbnailDataUrl: proj.thumbnailDataUrl || undefined,
          scenesMedia: scenesMedia,
          updatedAt: new Date().toISOString(),
        });
        tx.oncomplete = res;
        tx.onerror = res;
      } catch {
        res();
      }
    });
    db.close();
  }

  async function hydrateMediaFromVaultStatic(proj) {
    if (!proj || !proj.id) return proj;
    const db = await openVaultDbStatic();
    if (!db) return proj;
    const rec = await new Promise(function (res) {
      try {
        const tx = db.transaction('projectMedia', 'readonly');
        const req = tx.objectStore('projectMedia').get(proj.id);
        req.onsuccess = function () { res(req.result || null); };
        req.onerror = function () { res(null); };
      } catch {
        res(null);
      }
    });
    db.close();
    if (!rec) return proj;
    return {
      ...proj,
      thumbnailDataUrl: proj.thumbnailDataUrl || rec.thumbnailDataUrl || '',
      scenes: (proj.scenes || []).map(function (s) {
        const m = rec.scenesMedia && rec.scenesMedia[s.id];
        return m ? { ...s, imageDataUrl: s.imageDataUrl || m.imageDataUrl, audioDataUrl: s.audioDataUrl || m.audioDataUrl } : s;
      }),
    };
  }

  async function saveRenderToVaultStatic(projId, resObj) {
    if (!projId || !resObj || !resObj.blob) return;
    const db = await openVaultDbStatic();
    if (!db) return;
    await new Promise(function (res) {
      try {
        const tx = db.transaction('renderedVideos', 'readwrite');
        tx.objectStore('renderedVideos').put({
          projectId: projId,
          blob: resObj.blob,
          mimeType: resObj.mimeType,
          durationSec: resObj.durationSec,
          sizeBytes: resObj.sizeBytes,
          hasBakedVoice: resObj.hasBakedVoice,
          updatedAt: new Date().toISOString(),
        });
        tx.oncomplete = res;
        tx.onerror = res;
      } catch {
        res();
      }
    });
    db.close();
  }

  async function loadRenderFromVaultStatic(projId) {
    if (!projId) return null;
    const db = await openVaultDbStatic();
    if (!db) return null;
    const rec = await new Promise(function (res) {
      try {
        const tx = db.transaction('renderedVideos', 'readonly');
        const req = tx.objectStore('renderedVideos').get(projId);
        req.onsuccess = function () { res(req.result || null); };
        req.onerror = function () { res(null); };
      } catch {
        res(null);
      }
    });
    db.close();
    if (!rec || !rec.blob) return null;
    return {
      blob: rec.blob,
      url: URL.createObjectURL(rec.blob),
      mimeType: rec.mimeType,
      durationSec: rec.durationSec,
      sizeBytes: rec.sizeBytes,
      hasBakedVoice: rec.hasBakedVoice,
    };
  }

  function saveProject() {
    if (!state.session || !state.session.email) return;
    try {
      const id = state.project.id || createProjectId();
      state.project.id = id;
      void saveMediaToVaultStatic(state.project);
      const compact = {
        ...state.project,
        id: id,
        thumbnailDataUrl: '',
        scenes: state.project.scenes.map(function (s) {
          return {
            id: s.id,
            role: s.role,
            title: s.title,
            narration: s.narration,
            durationSec: s.durationSec,
            visualPrompt: s.visualPrompt || '',
            audioDurationSec: s.audioDurationSec || undefined,
          };
        }),
      };
      localStorage.setItem(getProjectKey(state.session.email), JSON.stringify(compact));

      if (String(compact.topic || '').trim() || compact.scenes.length > 0) {
        const nowIso = new Date().toISOString();
        const prevMatch = state.history.find(function (x) { return x.id === id; });
        const entry = {
          id: id,
          seriesName: compact.seriesName || '',
          episodeNumber: compact.episodeNumber || 1,
          updatedAt: nowIso,
          project: compact,
          seo: (state.seo && (state.seo.title || state.seo.description)) ? state.seo : (prevMatch && prevMatch.seo),
        };
        state.history = [entry].concat(state.history.filter(function (x) { return x.id !== id; })).slice(0, 30);
        localStorage.setItem(getHistoryKey(state.session.email), JSON.stringify(state.history));
        renderRecentAutopilotStrip();
      }
    } catch {}
  }

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showNotice(type, msg) {
    const el = $('notice-banner');
    const cls = {
      info: 'border-sky-500/30 bg-sky-500/10 text-sky-100',
      success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100',
      warning: 'border-amber-500/30 bg-amber-500/10 text-amber-100',
      error: 'border-red-500/30 bg-red-500/10 text-red-100',
    };
    el.className = 'mb-6 rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-4 ' + (cls[type] || cls.info);
    el.innerHTML = '<span>' + escapeHtml(msg) + '</span><button type="button" id="btn-dismiss-notice" class="text-xs underline shrink-0">Tutup</button>';
    el.classList.remove('hidden');
    $('btn-dismiss-notice').onclick = function () {
      el.classList.add('hidden');
    };
  }

  function setView(viewName) {
    state.view = viewName;
    document.querySelectorAll('.view-panel').forEach(function (el) {
      el.classList.add('hidden');
    });
    const target = $('view-' + viewName);
    if (target) target.classList.remove('hidden');

    document.querySelectorAll('[data-view-nav]').forEach(function (btn) {
      if (btn.getAttribute('data-view-nav') === viewName) btn.classList.add('active');
      else btn.classList.remove('active');
    });

    if (viewName === 'autopilot') syncAutopilotInputs();
    if (viewName === 'history') renderHistoryView();
    if (viewName === 'editor') renderEditor();
    if (viewName === 'export') renderExportView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function extractJson(raw) {
    const t = String(raw || '').trim();
    const m = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (m && m[1]) return m[1].trim();
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    return a !== -1 && b > a ? t.slice(a, b + 1) : t;
  }

  async function fetchJsonSafe(url) {
    try {
      const ctrl = new AbortController();
      setTimeout(function () { ctrl.abort(); }, 5500);
      const r = await fetch(url, { signal: ctrl.signal });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  }

  async function researchKnowledge(topic, language) {
    const clean = String(topic || '')
      .replace(/^(cara kerja|cara|bagaimana|kenapa|mengapa|apa itu|sejarah|fakta|rahasia|penjelasan|tips|analisis|panduan)\s+/i, '')
      .replace(/\s+(dan\s+kenapa.*|yang\s+bikin.*|bekerja.*|berfungsi.*|secara\s+lengkap.*|untuk\s+pemula.*)$/i, '')
      .replace(/[?!.]+$/g, '')
      .trim() || topic;

    async function wiki(lang) {
      const s = await fetchJsonSafe(
        'https://' + lang + '.wikipedia.org/w/api.php?action=query&list=search&srlimit=2&srsearch=' + encodeURIComponent(clean) + '&format=json&origin=*'
      );
      const hits = (s && s.query && s.query.search) || [];
      if (!hits.length) return { facts: [], refs: [] };
      const titles = hits.map(function (h) { return h.title; }).filter(Boolean).join('|');
      const ex = await fetchJsonSafe(
        'https://' + lang + '.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=true&explaintext=true&exsentences=8&titles=' + encodeURIComponent(titles) + '&format=json&origin=*'
      );
      const pages = Object.values((ex && ex.query && ex.query.pages) || {});
      const facts = [];
      const refs = [];
      pages.forEach(function (p) {
        if (!p || !p.extract) return;
        String(p.extract).replace(/\[[0-9]+\]/g, '').split(/(?<=[.!?])\s+/).forEach(function (sent) {
          const t = sent.trim();
          if (t.length >= 28 && t.length <= 280 && facts.indexOf(t) === -1) facts.push(t);
        });
        if (p.title) {
          refs.push({
            title: p.title,
            source: lang === 'id' ? 'Wikipedia ID' : 'Wikipedia EN',
            url: 'https://' + lang + '.wikipedia.org/wiki/' + encodeURIComponent(String(p.title).replace(/\s+/g, '_')),
          });
        }
      });
      return { facts: facts.slice(0, 6), refs: refs };
    }

    const [idW, enW, ddg] = await Promise.all([
      wiki('id'),
      wiki('en'),
      fetchJsonSafe('https://api.duckduckgo.com/?q=' + encodeURIComponent(clean) + '&format=json&no_html=1&skip_disambig=1'),
    ]);
    const ddgFacts = [];
    if (ddg && ddg.AbstractText) {
      String(ddg.AbstractText).split(/(?<=[.!?])\s+/).forEach(function (s) {
        if (s.trim().length >= 28) ddgFacts.push(s.trim());
      });
    }
    const facts = [].concat(language === 'English' ? enW.facts : idW.facts, ddgFacts, language === 'English' ? idW.facts : enW.facts).slice(0, 6);
    const refs = [].concat(idW.refs, enW.refs, ddg && ddg.AbstractURL ? [{ title: ddg.Heading || clean, source: 'DuckDuckGo', url: ddg.AbstractURL }] : []).slice(0, 5);
    return { facts: facts, refs: refs };
  }

  async function fetchWikiRealImages(topic) {
    const clean = String(topic || '').trim();
    if (!clean) return [];
    const eps = [
      'https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(clean) + '&gsrlimit=6&prop=pageimages&piprop=thumbnail&pithumbsize=1280&format=json&origin=*',
      'https://id.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(clean) + '&gsrlimit=5&prop=pageimages&piprop=thumbnail&pithumbsize=1280&format=json&origin=*',
    ];
    const urls = [];
    for (let i = 0; i < eps.length && urls.length < 5; i++) {
      const data = await fetchJsonSafe(eps[i]);
      const pages = Object.values((data && data.query && data.query.pages) || {});
      pages.forEach(function (p) {
        const src = p && p.thumbnail && p.thumbnail.source;
        if (src && /\.(jpe?g|png|webp)(\?|$)/i.test(src) && urls.indexOf(src) === -1) urls.push(src);
      });
    }
    const out = [];
    await Promise.all(
      urls.slice(0, 5).map(async function (u) {
        try {
          const ctrl = new AbortController();
          setTimeout(function () { ctrl.abort(); }, 5500);
          const r = await fetch(u, { signal: ctrl.signal });
          if (r.ok) {
            const b = await r.blob();
            if (b.type.startsWith('image/')) {
              const d = await blobToDataUrl(b);
              if (d) out.push(d);
            }
          }
        } catch {}
      })
    );
    return out;
  }

  async function callGemini(prompt, useSearch) {
    const key = state.config.geminiApiKey.trim();
    if (!key) throw new Error('Gemini API Key belum diisi.');
    const primary = normalizeFreeGeminiModel(state.config.geminiModel);
    const candidates = Array.from(new Set([primary, 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-2.5-flash']));

    let res = null;
    for (let i = 0; i < candidates.length; i++) {
      const ep = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(candidates[i]) + ':generateContent?key=' + encodeURIComponent(key);

      const exec = function (withSearch) {
        const payload = {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: withSearch ? { temperature: 0.7 } : { temperature: 0.7, responseMimeType: 'application/json' },
        };
        if (withSearch) payload.tools = [{ google_search: {} }];
        return fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      };

      res = await exec(!!useSearch);
      if (useSearch && (res.status === 400 || res.status === 404)) {
        res = await exec(false);
      }
      if (res.ok || (res.status !== 404 && res.status !== 429)) {
        break;
      }
    }

    if (!res || !res.ok) {
      const status = res ? res.status : 500;
      let detail = 'HTTP ' + status;
      try {
        const err = res ? await res.json() : null;
        if (err && err.error && err.error.message) detail = err.error.message;
      } catch {}
      throw new Error(status === 429 ? 'Kuota Free Tier Gemini tercapai (HTTP 429): ' + detail : detail);
    }
    const data = await res.json();
    return (
      (data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        data.candidates[0].content.parts &&
        data.candidates[0].content.parts.map(function (p) {
          return p.text || '';
        }).join('')) ||
      ''
    );
  }

  function buildViralFallback(topic, ratio, durSec, knowledge) {
    const clean = topic.trim() || 'Rahasia Produktivitas';
    const per = Math.max(4, Math.round((durSec || 45) / 5));
    const facts = (knowledge && knowledge.facts) || [];
    const sName = String((state.project && state.project.seriesName) || '').trim();
    const epNum = (state.project && state.project.episodeNumber) || 1;
    const prevSum = String((state.project && state.project.previousEpisodeSummary) || '').trim();
    const epTag = sName ? ' (Episode ' + epNum + ')' : '';
    const epHook = sName
      ? (epNum > 1
          ? 'Melanjutkan episode sebelumnya di seri ' + sName + ', kali ini kita bahas: ' + clean + '.'
          : 'Selamat datang di Episode 1 seri ' + sName + '. Mari bedah: ' + clean + '.')
      : '';
    return {
      titleOptions: [
        (sName ? sName + ' Ep ' + epNum + ': ' : 'Penjelasan Lengkap & Fakta Penting ') + clean,
        'Mengapa ' + clean + ' Penting Dipahami?' + epTag,
        'Membedah ' + clean + ' Secara Jelas' + epTag,
      ],
      hookHeadline: sName ? ('EPISODE ' + epNum + ' · ' + sName.slice(0, 18)).toUpperCase() : 'FAKTA PENTING YANG JARANG DIBAHAS',
      thumbnailText: (sName ? 'EP ' + epNum + ' ' : '') + (clean.split(/\s+/).slice(0, 3).join(' ').toUpperCase() || 'BEDAH TUNTAS'),
      ctaText: sName ? 'Subscribe untuk Episode ' + (epNum + 1) : 'Subscribe & nyalakan loncengnya',
      scenes: [
        {
          id: 'sc-' + Date.now() + '-1',
          role: 'hook',
          title: 'Hook 3 Detik Pertama',
          narration: (epHook ? epHook + ' ' : '') + (facts[0] ? 'Tahukah Anda fakta penting soal ' + clean + '? ' + facts[0] : (prevSum ? 'Melanjutkan bahasan sebelumnya, ' : 'Banyak orang mendengar tentang ' + clean + ', tapi belum paham inti cara kerjanya.')),
          durationSec: Math.min(8, per),
          visualPrompt: 'Dramatic cinematic focal shot symbolizing ' + clean,
        },
        {
          id: 'sc-' + Date.now() + '-2',
          role: 'body',
          title: 'Definisi & Konteks',
          narration: facts[1] || ('Secara mendasar, ' + clean + ' bekerja berdasarkan prinsip utama yang saling terhubung.'),
          durationSec: per,
          visualPrompt: 'Editorial documentary visual illustrating ' + clean,
        },
        {
          id: 'sc-' + Date.now() + '-3',
          role: 'body',
          title: 'Mekanisme & Fakta Kunci',
          narration: facts[2] || ('Poin terpenting dalam ' + clean + ' menentukan dampak jangka panjangnya.'),
          durationSec: per,
          visualPrompt: 'Clean modern studio visual showing clear step-by-step precision for ' + clean,
        },
        {
          id: 'sc-' + Date.now() + '-4',
          role: 'body',
          title: 'Dampak Nyata',
          narration: facts[3] || ('Memahami ' + clean + ' membantu melihat gambaran besarnya secara akurat.'),
          durationSec: per,
          visualPrompt: 'Inspiring wide cinematic scene showing real-world impact of ' + clean,
        },
        {
          id: 'sc-' + Date.now() + '-5',
          role: 'cta',
          title: 'Ajakan Subscribe (CTA)',
          narration: 'Simpan video ini sebagai referensi, tulis topik sulit berikutnya di komentar, dan klik Subscribe.',
          durationSec: Math.min(8, per),
          visualPrompt: 'Minimalist dark studio closing background with warm crimson rim light',
        },
      ],
    };
  }

  function pcmToWavBlob(base64Pcm) {
    const bin = atob(base64Pcm);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const buf = new ArrayBuffer(44 + bytes.length);
    const v = new DataView(buf);
    function wr(off, str) {
      for (let i = 0; i < str.length; i++) v.setUint8(off + i, str.charCodeAt(i));
    }
    wr(0, 'RIFF');
    v.setUint32(4, 36 + bytes.length, true);
    wr(8, 'WAVE');
    wr(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, 24000, true);
    v.setUint32(28, 48000, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    wr(36, 'data');
    v.setUint32(40, bytes.length, true);
    new Uint8Array(buf, 44).set(bytes);
    return new Blob([buf], { type: 'audio/wav' });
  }

  async function tryFreeGeminiTts(text, voiceOverride) {
    const key = state.config.geminiApiKey.trim();
    if (!key || !text.trim()) return null;
    const models = ['gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];
    const chosenVoice = voiceOverride || state.geminiVoice || 'Kore';
    for (let i = 0; i < models.length; i++) {
      try {
        const res = await fetch(
          'https://generativelanguage.googleapis.com/v1beta/models/' + models[i] + ':generateContent?key=' + encodeURIComponent(key),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: text }] }],
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: chosenVoice } } },
              },
            }),
          }
        );
        if (!res.ok) continue;
        const data = await res.json();
        const inline = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].inlineData;
        if (inline && inline.data) return pcmToWavBlob(inline.data);
      } catch {}
    }
    return null;
  }

  async function tryBackendTtsStatic(text) {
    if (!text || !text.trim()) return null;
    if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) return null;
    const lang = state.project.language || 'Bahasa Indonesia';
    const endpoints = ['/api/tts/edge', '/api/tts'];
    for (let i = 0; i < endpoints.length; i++) {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(function () { ctrl.abort(); }, 14000);
        const res = await fetch(endpoints[i], {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: text.trim(),
            language: lang,
            voice: lang === 'English' ? 'en-US-AndrewNeural' : 'id-ID-GadisNeural',
            rate: 1.04,
            pitch: 1.0,
          }),
          signal: ctrl.signal,
        });
        clearTimeout(tid);
        if (res.ok && (res.headers.get('content-type') || '').includes('audio')) {
          const b = await res.blob();
          if (b.size > 300) return b;
        }
      } catch {}
    }
    return null;
  }

  async function tryElevenLabsTtsStatic(text, voiceOverride) {
    const key = String(state.config.elevenLabsApiKey || '').trim();
    if (!key || !text.trim()) return null;
    try {
      const voiceId = voiceOverride || state.elevenLabsVoiceId || '21m00Tcm4TlvDq8ikWAM';
      const res = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + voiceId, {
        method: 'POST',
        headers: {
          'xi-api-key': key,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text: text.trim(),
          model_id: state.config.elevenLabsModel || 'eleven_multilingual_v2',
          voice_settings: { stability: 0.45, similarity_boost: 0.78, style: 0.32, use_speaker_boost: true },
        }),
      });
      if (!res.ok) return null;
      const b = await res.blob();
      return b.size > 300 ? b : null;
    } catch {
      return null;
    }
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve) {
      const r = new FileReader();
      r.onload = function () {
        resolve(String(r.result));
      };
      r.readAsDataURL(blob);
    });
  }

  function wrapLines(ctx, text, maxW) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const nxt = cur + ' ' + words[i];
      if (ctx.measureText(nxt).width <= maxW) cur = nxt;
      else {
        lines.push(cur);
        cur = words[i];
      }
    }
    lines.push(cur);
    return lines;
  }

  function createOfflineCard(scene, idx, ratio) {
    const w = ratio === '16:9' ? 1280 : 720;
    const h = ratio === '16:9' ? 720 : 1280;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#0D111A');
    g.addColorStop(1, '#1A2234');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#E5484D';
    ctx.font = '600 ' + Math.round(Math.min(w, h) * 0.032) + 'px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('ADEGAN ' + String(idx + 1).padStart(2, '0'), w / 2, h * 0.36);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 ' + Math.round(Math.min(w, h) * 0.055) + 'px sans-serif';
    wrapLines(ctx, scene.title || 'Scene', w * 0.8).slice(0, 2).forEach(function (ln, i) {
      ctx.fillText(ln, w / 2, h * 0.44 + i * Math.round(Math.min(w, h) * 0.07));
    });
    return c.toDataURL('image/jpeg', 0.9);
  }

  async function buildHighCtrThumbnail() {
    const ratio = state.project.aspectRatio;
    const w = ratio === '16:9' ? 1280 : 720;
    const h = ratio === '16:9' ? 720 : 1280;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');

    const bgUrl = state.project.scenes[0] && state.project.scenes[0].imageDataUrl;
    if (bgUrl) {
      await new Promise(function (resolve) {
        const im = new Image();
        im.onload = function () {
          const ir = im.naturalWidth / Math.max(1, im.naturalHeight);
          const cr = w / h;
          const dw = ir > cr ? h * ir : w;
          const dh = ir > cr ? h : w / ir;
          ctx.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
          resolve();
        };
        im.onerror = resolve;
        im.src = bgUrl;
      });
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#0B0E14');
      g.addColorStop(1, '#1D2436');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    const scrim = ctx.createLinearGradient(0, h * 0.2, 0, h);
    scrim.addColorStop(0, 'rgba(11,14,20,0.25)');
    scrim.addColorStop(0.7, 'rgba(11,14,20,0.82)');
    scrim.addColorStop(1, 'rgba(11,14,20,0.95)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(229,72,77,0.7)';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    const headline = (state.project.thumbnailText || state.project.selectedTitle || 'WAJIB TONTON').toUpperCase();
    const sz = Math.round(Math.min(w, h) * 0.105);
    ctx.font = '700 ' + sz + 'px sans-serif';
    ctx.textAlign = 'left';
    const mx = Math.round(w * 0.065);
    const lines = wrapLines(ctx, headline, w * 0.86).slice(0, 3);
    const lh = sz * 1.12;
    const baseY = h - Math.round(h * 0.14) - (lines.length - 1) * lh;
    ctx.fillStyle = '#E5484D';
    ctx.fillRect(mx, baseY - sz - 18, Math.round(w * 0.14), 8);
    lines.forEach(function (l, i) {
      const y = baseY + i * lh;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillText(l, mx + 4, y + 4);
      ctx.fillStyle = i === lines.length - 1 ? '#FBBF24' : '#FFFFFF';
      ctx.fillText(l, mx, y);
    });
    return c.toDataURL('image/jpeg', 0.92);
  }

  function scheduleMusicBed(audioCtx, audioDest, mood, totalDur, hasVoice, sceneStarts) {
    if (mood === 'none' && hasVoice) return;
    const effMood = mood === 'none' ? 'ambient' : mood;
    const master = audioCtx.createGain();
    const lvl = hasVoice ? 0.1 : 0.28;
    master.gain.setValueAtTime(0.001, audioCtx.currentTime);
    master.gain.linearRampToValueAtTime(lvl, audioCtx.currentTime + 0.4);
    master.gain.setValueAtTime(lvl, Math.max(audioCtx.currentTime + 0.4, audioCtx.currentTime + totalDur - 0.6));
    master.gain.linearRampToValueAtTime(0.001, audioCtx.currentTime + totalDur);

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = effMood === 'upbeat' ? 2200 : 1550;
    master.connect(filter);
    filter.connect(audioDest);

    const chords = [
      [130.81, 196.0, 233.08, 311.13],
      [103.83, 155.56, 207.65, 261.63],
      [87.31, 130.81, 174.61, 207.65],
      [98.0, 146.83, 196.0, 233.08],
    ];
    const step = effMood === 'upbeat' ? 2.0 : 4.0;
    const orig = audioCtx.currentTime + 0.05;
    for (let t = 0, ci = 0; t < totalDur; t += step, ci++) {
      const ch = chords[ci % chords.length];
      const d = Math.min(step, totalDur - t);
      ch.forEach(function (f) {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = effMood === 'upbeat' ? 'triangle' : 'sine';
        osc.frequency.value = f;
        g.gain.setValueAtTime(0.001, orig + t);
        g.gain.linearRampToValueAtTime(0.24, orig + t + 0.15);
        g.gain.exponentialRampToValueAtTime(0.001, orig + t + d);
        osc.connect(g);
        g.connect(master);
        osc.start(orig + t);
        osc.stop(orig + t + d + 0.05);
      });
    }
    (sceneStarts || []).forEach(function (st, idx) {
      if (idx === 0) return;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, orig + st);
      osc.frequency.exponentialRampToValueAtTime(659.25, orig + st + 0.14);
      g.gain.setValueAtTime(0.001, orig + st);
      g.gain.linearRampToValueAtTime(hasVoice ? 0.08 : 0.18, orig + st + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, orig + st + 0.25);
      osc.connect(g);
      g.connect(master);
      osc.start(orig + st);
      osc.stop(orig + st + 0.28);
    });
  }

  function drawProceduralScene(ctx, scene, idx, w, h, prog) {
    const pals = [
      ['#10192D', '#243B6B', '#E5484D', '#F59E0B'],
      ['#18132B', '#31235E', '#38BDF8', '#A855F7'],
      ['#0E2228', '#164552', '#10B981', '#FBBF24'],
      ['#241118', '#4A1D2B', '#F97316', '#E5484D'],
    ];
    const p = pals[idx % pals.length];
    const g = ctx.createLinearGradient(0, 0, w * 0.85, h);
    g.addColorStop(0, p[0]);
    g.addColorStop(0.55, p[1]);
    g.addColorStop(1, '#090D16');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    const gx1 = w * (0.25 + prog * 0.45);
    const gy1 = h * (0.28 + Math.sin(prog * Math.PI) * 0.08);
    const rad1 = ctx.createRadialGradient(gx1, gy1, w * 0.03, gx1, gy1, w * 0.58);
    rad1.addColorStop(0, p[2] + '55');
    rad1.addColorStop(1, 'transparent');
    ctx.fillStyle = rad1;
    ctx.fillRect(0, 0, w, h);

    const gx2 = w * (0.78 - prog * 0.35);
    const rad2 = ctx.createRadialGradient(gx2, h * 0.62, w * 0.02, gx2, h * 0.62, w * 0.5);
    rad2.addColorStop(0, p[3] + '42');
    rad2.addColorStop(1, 'transparent');
    ctx.fillStyle = rad2;
    ctx.fillRect(0, 0, w, h);

    for (let wi = 0; wi < 4; wi++) {
      ctx.beginPath();
      const baseY = h * (0.48 + wi * 0.075);
      const amp = Math.min(w, h) * (0.035 + wi * 0.008);
      const phase = prog * Math.PI * 2 + wi * 1.1 + idx;
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += Math.max(16, Math.round(w / 32))) {
        ctx.lineTo(x, baseY + Math.sin((x / w) * Math.PI * 2.5 + phase) * amp);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = wi % 2 === 0 ? p[2] + '18' : p[3] + '14';
      ctx.fill();
      ctx.strokeStyle = wi === 0 ? p[2] + '66' : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = wi === 0 ? 2 : 1;
      ctx.stroke();
    }

    const cx = w * 0.5;
    const cy = h * 0.36;
    const br = Math.min(w, h) * 0.16;
    for (let ri = 0; ri < 3; ri++) {
      const r = br * (0.72 + ri * 0.42 + Math.sin(prog * Math.PI * 2 + ri) * 0.06);
      ctx.beginPath();
      ctx.arc(cx, cy, r, prog * 1.4 + ri, prog * 1.4 + ri + Math.PI * 1.45);
      ctx.strokeStyle = ri === 0 ? p[2] : ri === 1 ? p[3] : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 3 - ri * 0.6;
      ctx.stroke();
    }

    for (let pt = 0; pt < 16; pt++) {
      const px = (pt * 173 + idx * 89 + prog * 190) % w;
      const py = (pt * 241 + idx * 53 - prog * 140 + h * 2) % (h * 0.85);
      ctx.beginPath();
      ctx.arc(px, py, 2 + (pt % 4) * 1.4, 0, Math.PI * 2);
      ctx.fillStyle = pt % 2 === 0 ? 'rgba(255,255,255,0.38)' : p[3] + '77';
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    const ts = Math.round(Math.min(w, h) * 0.045);
    ctx.font = '700 ' + ts + 'px sans-serif';
    ctx.textAlign = 'center';
    wrapLines(ctx, (scene && scene.title) || 'Adegan ' + (idx + 1), w * 0.78).slice(0, 2).forEach(function (ln, i) {
      ctx.fillText(ln, w / 2, cy + i * (ts * 1.2));
    });
  }

  function computeWordTimingsStatic(narration, durationSec, audioBuffer) {
    const words = String(narration || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const safeDur = Math.max(0.4, durationSec);
    const spans = words.map(function (word) {
      const clean = word.toLowerCase().replace(/[^a-z0-9\u00C0-\u024F]/g, '').replace(/(ai|au|oi|ei|ou)/g, 'a');
      const vowels = clean.match(/[aeiouy\u00C0-\u024F]+/g);
      const syl = Math.max(1, vowels ? vowels.length : Math.ceil(clean.length / 3));
      const speakW = Math.max(0.8, syl * 0.9 + clean.length * 0.13);
      let pauseW = 0;
      let clauseBreak = false;
      if (/[,;:]$/.test(word)) { pauseW = 0.85; clauseBreak = true; }
      else if (/[.!?]$/.test(word)) { pauseW = 1.55; clauseBreak = true; }
      else if (/[-–—]$/.test(word)) { pauseW = 0.5; clauseBreak = true; }
      return { speakW: speakW, pauseW: pauseW, clauseBreak: clauseBreak };
    });

    if (audioBuffer && audioBuffer.duration > 0.25 && audioBuffer.numberOfChannels > 0) {
      const binsPerSec = 200;
      const totalBins = Math.max(16, Math.ceil(audioBuffer.duration * binsPerSec));
      const ch = audioBuffer.getChannelData(0);
      const step = Math.max(1, Math.floor(ch.length / totalBins));
      const rawEnv = [];
      for (let b = 0; b < totalBins; b++) {
        const s = b * step;
        const e = Math.min(ch.length, s + step);
        let sq = 0;
        for (let i = s; i < e; i++) sq += ch[i] * ch[i];
        rawEnv.push(Math.min(1, Math.sqrt(sq / Math.max(1, e - s)) * 3.8));
      }
      const env = rawEnv.map(function (val, i) {
        const p = i > 0 ? rawEnv[i - 1] : val;
        const n = i < rawEnv.length - 1 ? rawEnv[i + 1] : val;
        return p * 0.25 + val * 0.5 + n * 0.25;
      });
      const sorted = env.slice().sort(function (a, b) { return a - b; });
      const peak = sorted[Math.floor(sorted.length * 0.94)] || 0.2;
      const floor = sorted[Math.floor(sorted.length * 0.1)] || 0.01;
      const thresh = Math.max(0.022, floor + (peak - floor) * 0.1);

      const voiced = env.map(function (v) { return v >= thresh; });
      const minGap = Math.round(0.075 * binsPerSec);
      let gapStart = -1;
      for (let i = 0; i < voiced.length; i++) {
        if (!voiced[i] && gapStart === -1) gapStart = i;
        else if (voiced[i] && gapStart !== -1) {
          if (i - gapStart < minGap && gapStart > 0) {
            for (let k = gapStart; k < i; k++) voiced[k] = true;
          }
          gapStart = -1;
        }
      }
      const islands = [];
      let curSt = -1;
      for (let i = 0; i < voiced.length; i++) {
        if (voiced[i] && curSt === -1) curSt = i;
        else if ((!voiced[i] || i === voiced.length - 1) && curSt !== -1) {
          const enBin = voiced[i] ? i : i - 1;
          if (enBin - curSt >= 7) {
            islands.push({ startBin: Math.max(0, curSt - 2), endBin: Math.min(env.length - 1, enBin + 2) });
          }
          curSt = -1;
        }
      }
      if (!islands.length) islands.push({ startBin: 0, endBin: env.length - 1 });

      const binDur = safeDur / env.length;
      const mapRange = function (wIdxList, sb, eb) {
        const cdf = [0];
        let acc = 0;
        for (let b = sb; b <= eb; b++) {
          const onset = b > sb + 2 ? Math.max(0, env[b] - env[b - 3]) : 0;
          const bw = env[b] < thresh ? 0.002 : 0.2 + Math.pow(Math.min(1, env[b] / Math.max(0.08, peak)), 0.7) * 0.65 + onset * 1.35;
          acc += bw;
          cdf.push(acc);
        }
        if (acc <= 0) {
          const spanS = Math.max(0.15, (eb - sb + 1) * binDur);
          const tw = wIdxList.reduce(function (a, wi) { return a + spans[wi].speakW; }, 0) || wIdxList.length;
          let c = 0;
          return wIdxList.map(function (wi) {
            const st = sb * binDur + (c / tw) * spanS;
            c += spans[wi].speakW;
            return { word: words[wi], startSec: st, endSec: Math.max(st + 0.07, sb * binDur + (c / tw) * spanS) };
          });
        }
        const norm = cdf.map(function (v) { return v / acc; });
        const mapR = function (ratio) {
          const r = Math.max(0, Math.min(1, ratio));
          if (r <= 0) return sb * binDur;
          if (r >= 1) return (eb + 1) * binDur;
          let lo = 0;
          let hi = norm.length - 1;
          while (lo < hi - 1) {
            const mid = (lo + hi) >> 1;
            if (norm[mid] <= r) lo = mid;
            else hi = mid;
          }
          const sp = Math.max(1e-6, norm[hi] - norm[lo]);
          return (sb + lo + Math.max(0, Math.min(1, (r - norm[lo]) / sp))) * binDur;
        };
        const tw = wIdxList.reduce(function (a, wi, pos) {
          return a + spans[wi].speakW + (pos < wIdxList.length - 1 ? spans[wi].pauseW * 0.12 : 0);
        }, 0) || wIdxList.length;
        let cw = 0;
        return wIdxList.map(function (wi, pos) {
          const sr = cw / tw;
          cw += spans[wi].speakW;
          const er = cw / tw;
          if (pos < wIdxList.length - 1) cw += spans[wi].pauseW * 0.12;
          const st = mapR(sr);
          return { word: words[wi], startSec: st, endSec: Math.max(st + 0.07, mapR(er)) };
        });
      };

      const clauses = [[]];
      for (let i = 0; i < words.length; i++) {
        clauses[clauses.length - 1].push(i);
        if (spans[i].clauseBreak && i < words.length - 1) clauses.push([]);
      }
      if (clauses.length >= 2 && islands.length === clauses.length) {
        let out = [];
        for (let c = 0; c < clauses.length; c++) out = out.concat(mapRange(clauses[c], islands[c].startBin, islands[c].endBin));
        return out;
      }
      return mapRange(words.map(function (_, i) { return i; }), islands[0].startBin, islands[islands.length - 1].endBin);
    }

    const totalW = spans.reduce(function (a, s) { return a + s.speakW + s.pauseW; }, 0) || words.length;
    let curW = 0;
    return words.map(function (word, idx) {
      const st = (curW / totalW) * safeDur;
      curW += spans[idx].speakW;
      const en = Math.max(st + 0.08, (curW / totalW) * safeDur);
      curW += spans[idx].pauseW;
      return { word: word, startSec: st, endSec: en };
    });
  }

  function drawRoundedRectPathStatic(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  async function renderVideoCanvas(canvasEl, onProg, unlockedCtx) {
    const ratio = state.project.aspectRatio;
    const w = ratio === '16:9' ? 1280 : 720;
    const h = ratio === '16:9' ? 720 : 1280;
    canvasEl.width = w;
    canvasEl.height = h;
    const ctx = canvasEl.getContext('2d');

    const prevBuf = document.createElement('canvas');
    prevBuf.width = w;
    prevBuf.height = h;
    const prevCtx = prevBuf.getContext('2d');

    const currBuf = document.createElement('canvas');
    currBuf.width = w;
    currBuf.height = h;
    const currCtx = currBuf.getContext('2d');

    const audioCtx = unlockedCtx && unlockedCtx.state !== 'closed' ? unlockedCtx : new AudioContext();
    const audioDest = audioCtx.createMediaStreamDestination();
    const prepared = [];
    let cursor = 0;
    let hasVoice = false;

    for (let i = 0; i < state.project.scenes.length; i++) {
      const s = state.project.scenes[i];
      let img = null;
      if (s.imageDataUrl && s.imageSource !== 'canvas-card') {
        img = await new Promise(function (res) {
          const im = new Image();
          im.onload = function () { res(im); };
          im.onerror = function () { res(null); };
          im.src = s.imageDataUrl;
        });
      }
      let ab = null;
      if (s.audioDataUrl) {
        try {
          const r = await fetch(s.audioDataUrl);
          ab = await audioCtx.decodeAudioData(await r.arrayBuffer());
          hasVoice = true;
        } catch {}
      }
      const dur = ab ? Math.max(1.5, ab.duration) : Math.max(2, s.audioDurationSec || s.durationSec || 5);
      const wordTimings = computeWordTimingsStatic(s.narration, dur, ab);
      prepared.push({ scene: s, index: i, img: img, ab: ab, wordTimings: wordTimings, durationSec: dur, startSec: cursor, endSec: cursor + dur });
      cursor += dur;
    }

    const totalDur = cursor;
    const stream = new MediaStream([
      ...canvasEl.captureStream(30).getVideoTracks(),
      ...audioDest.stream.getAudioTracks(),
    ]);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus') ? 'video/webm;codecs=vp9,opus' : 'video/webm';
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2800000, audioBitsPerSecond: 128000 });
    const chunks = [];
    rec.ondataavailable = function (ev) {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const keepOsc = audioCtx.createOscillator();
    const keepGain = audioCtx.createGain();
    keepOsc.frequency.value = 180;
    keepGain.gain.value = 0.00001;
    keepOsc.connect(keepGain);
    keepGain.connect(audioDest);
    keepOsc.start();

    return await new Promise(function (resolve, reject) {
      let cancelled = false;
      let raf = 0;

      state.abortFn = function () {
        cancelled = true;
        if (rec.state !== 'inactive') rec.stop();
      };

      rec.onstop = function () {
        cancelAnimationFrame(raf);
        try { keepOsc.stop(); keepOsc.disconnect(); keepGain.disconnect(); } catch {}
        try { audioCtx.close(); } catch {}
        stream.getTracks().forEach(function (t) { t.stop(); });
        state.abortFn = null;
        if (cancelled) {
          reject(new Error('Proses dibatalkan oleh pengguna.'));
          return;
        }
        const blob = new Blob(chunks, { type: mime });
        if (state.renderResult && state.renderResult.url) URL.revokeObjectURL(state.renderResult.url);
        resolve({
          blob: blob,
          url: URL.createObjectURL(blob),
          mimeType: mime,
          durationSec: totalDur,
          sizeBytes: blob.size,
          hasBakedVoice: hasVoice,
        });
      };

      // Start recorder first before scheduling audio at orig so Opus muxer captures frame-0 voice cleanly
      rec.start(250);
      const orig = audioCtx.currentTime + 0.18;
      prepared.forEach(function (p) {
        if (p.ab) {
          const src = audioCtx.createBufferSource();
          src.buffer = p.ab;
          const vg = audioCtx.createGain();
          vg.gain.value = 1.18;
          src.connect(vg);
          vg.connect(audioDest);
          src.start(orig + p.startSec);
        }
      });
      scheduleMusicBed(
        audioCtx,
        audioDest,
        state.project.musicMood || 'ambient',
        totalDur,
        hasVoice,
        prepared.map(function (p) { return p.startSec; })
      );

      function drawItemTo(targetCtx, it, prog) {
        targetCtx.fillStyle = '#0B0E14';
        targetCtx.fillRect(0, 0, w, h);
        const punch = prog < 0.14 ? (1 - prog / 0.14) * 0.05 : 0;
        if (it.img) {
          const ir = it.img.naturalWidth / Math.max(1, it.img.naturalHeight);
          const cr = w / h;
          const bw = ir > cr ? h * ir : w;
          const bh = ir > cr ? h : w / ir;
          const sc = 1.02 + Math.min(1.2, prog) * 0.08 + punch;
          targetCtx.drawImage(it.img, (w - bw * sc) / 2, (h - bh * sc) / 2, bw * sc, bh * sc);
          const bs = targetCtx.createLinearGradient(0, h * 0.65, 0, h);
          bs.addColorStop(0, 'rgba(11,14,20,0)');
          bs.addColorStop(1, 'rgba(11,14,20,0.62)');
          targetCtx.fillStyle = bs;
          targetCtx.fillRect(0, h * 0.65, w, h * 0.35);
        } else {
          drawProceduralScene(targetCtx, it.scene, it.index, w, h, prog);
        }
      }

      function tick() {
        if (cancelled) return;
        const elapsed = Math.max(0, audioCtx.currentTime - orig);
        if (elapsed >= totalDur) {
          if (onProg) onProg(100, prepared.length - 1, prepared.length);
          if (rec.state !== 'inactive') rec.stop();
          return;
        }
        let idx = prepared.findIndex(function (p) { return elapsed >= p.startSec && elapsed < p.endSec; });
        if (idx === -1) idx = prepared.length - 1;
        const cur = prepared[idx];
        const prevSc = idx > 0 ? prepared[idx - 1] : null;
        const scElapsed = Math.max(0, elapsed - cur.startSec);
        const prog = Math.min(1, scElapsed / Math.max(0.1, cur.durationSec));
        const transSec = prevSc ? Math.min(0.6, Math.min(cur.durationSec, prevSc.durationSec) * 0.45) : 0;
        const isTrans = Boolean(prevSc) && scElapsed < transSec;
        let subAlpha = 1;

        ctx.fillStyle = '#0B0E14';
        ctx.fillRect(0, 0, w, h);

        if (isTrans && prevSc && prevCtx && currCtx && state.project.transitionStyle !== 'none') {
          const rawT = Math.min(1, Math.max(0, scElapsed / Math.max(0.01, transSec)));
          const smoothEase = rawT * rawT * rawT * (rawT * (rawT * 6 - 15) + 10);
          subAlpha = Math.min(1, smoothEase * 1.35);

          drawItemTo(prevCtx, prevSc, 1 + scElapsed / Math.max(2, prevSc.durationSec));
          drawItemTo(currCtx, cur, prog);

          const chosenStyle = state.project.transitionStyle || 'auto';
          const effStyle = chosenStyle === 'auto'
            ? (idx % 4 === 1 ? 'slide-left' : idx % 4 === 2 ? 'wipe' : idx % 4 === 3 ? 'slide-up' : 'fade')
            : chosenStyle;

          if (effStyle === 'slide-left') {
            ctx.drawImage(prevBuf, -w * 0.22 * smoothEase, 0);
            ctx.fillStyle = 'rgba(11,14,20,' + (0.32 * smoothEase).toFixed(3) + ')';
            ctx.fillRect(0, 0, w, h);
            ctx.save();
            ctx.globalAlpha = 0.28 + 0.72 * smoothEase;
            ctx.drawImage(currBuf, w * (1 - smoothEase), 0);
            ctx.restore();
          } else if (effStyle === 'slide-up') {
            ctx.drawImage(prevBuf, 0, -h * 0.18 * smoothEase);
            ctx.fillStyle = 'rgba(11,14,20,' + (0.32 * smoothEase).toFixed(3) + ')';
            ctx.fillRect(0, 0, w, h);
            ctx.save();
            ctx.globalAlpha = 0.28 + 0.72 * smoothEase;
            ctx.drawImage(currBuf, 0, h * (1 - smoothEase));
            ctx.restore();
          } else if (effStyle === 'wipe') {
            ctx.drawImage(prevBuf, 0, 0);
            const wx = w * smoothEase;
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, wx, h);
            ctx.clip();
            ctx.drawImage(currBuf, 0, 0);
            ctx.restore();
            const wg = ctx.createLinearGradient(wx - 24, 0, wx + 24, 0);
            wg.addColorStop(0, 'rgba(229,72,77,0)');
            wg.addColorStop(0.5, 'rgba(229,72,77,0.75)');
            wg.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = wg;
            ctx.fillRect(wx - 24, 0, 48, h);
          } else {
            ctx.drawImage(prevBuf, 0, 0);
            ctx.save();
            ctx.globalAlpha = smoothEase;
            ctx.drawImage(currBuf, 0, 0);
            ctx.restore();
          }
          // Anamorphic light-sweep flare during transition
          ctx.save();
          const sweepX = w * (-0.15 + smoothEase * 1.3);
          const fl = ctx.createLinearGradient(sweepX - w * 0.14, 0, sweepX + w * 0.14, h * 0.35);
          fl.addColorStop(0, 'rgba(229,72,77,0)');
          fl.addColorStop(0.5, 'rgba(251,191,36,' + (0.24 * Math.sin(rawT * Math.PI)).toFixed(3) + ')');
          fl.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = fl;
          ctx.fillRect(0, 0, w, h);
          ctx.restore();
        } else {
          drawItemTo(ctx, cur, prog);
        }

        // Bottom audio-reactive spectrum bars
        ctx.save();
        const specN = w < h ? 16 : 24;
        const specW = Math.min(w * 0.42, specN * 10);
        const sGap = 4;
        const sBarW = Math.max(2.5, (specW - (specN - 1) * sGap) / specN);
        const sStart = (w - specW) / 2;
        const sBaseY = h * 0.975;
        const sMaxH = Math.max(12, Math.round(Math.min(w, h) * 0.025));
        for (let bi = 0; bi < specN; bi++) {
          const wave = 0.35 + 0.65 * Math.abs(Math.sin(elapsed * 9.5 + bi * 0.72));
          const bh = Math.max(3, sMaxH * (hasVoice ? 0.75 : 0.45) * wave);
          ctx.fillStyle = bi % 3 === 0 ? 'rgba(251,191,36,0.7)' : 'rgba(229,72,77,0.75)';
          drawRoundedRectPathStatic(ctx, sStart + bi * (sBarW + sGap), sBaseY - bh, sBarW, bh, 2);
          ctx.fill();
        }
        ctx.restore();

        // Corner scene badge
        ctx.save();
        const tagFs = Math.max(12, Math.round(Math.min(w, h) * 0.022));
        ctx.font = '600 ' + tagFs + 'px monospace';
        const tagTxt = String(idx + 1).padStart(2, '0') + '/' + String(prepared.length).padStart(2, '0') + ' · ' + String(cur.scene.title || 'ADEGAN').slice(0, 22).toUpperCase();
        const tw = ctx.measureText(tagTxt).width;
        ctx.fillStyle = 'rgba(11,14,20,0.72)';
        drawRoundedRectPathStatic(ctx, w * 0.045, h * 0.032, Math.min(w * 0.7, tw + tagFs * 1.6), tagFs * 1.9, 8);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.textAlign = 'left';
        ctx.fillText(tagTxt, w * 0.045 + tagFs * 0.8, h * 0.032 + tagFs * 1.3);
        ctx.restore();

        // Hook 3 detik pertama
        if (elapsed <= 3.5 && state.project.hookHeadline) {
          const fs = Math.max(20, Math.round(Math.min(w, h) * 0.042));
          ctx.fillStyle = '#E5484D';
          drawRoundedRectPathStatic(ctx, w * 0.08, h * 0.08, w * 0.84, fs * 2.1, 10);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 ' + fs + 'px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(state.project.hookHeadline.toUpperCase().slice(0, 32), w / 2, h * 0.08 + fs * 1.35);
        }

        // Subscribe CTA pada segmen terakhir
        if (idx === prepared.length - 1 && state.project.ctaText) {
          ctx.save();
          const ctaPulse = 1 + Math.sin(elapsed * 5.2) * 0.024;
          const fs = Math.max(16, Math.round(Math.min(w, h) * 0.03));
          const cY = h * 0.12 + fs * 1.05;
          ctx.translate(w / 2, cY);
          ctx.scale(ctaPulse, ctaPulse);
          ctx.translate(-w / 2, -cY);
          ctx.fillStyle = 'rgba(11,14,20,0.9)';
          drawRoundedRectPathStatic(ctx, w * 0.08, h * 0.12, w * 0.84, fs * 2.1, 10);
          ctx.fill();
          ctx.strokeStyle = Math.sin(elapsed * 5.2) > 0 ? '#E5484D' : '#FBBF24';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '600 ' + fs + 'px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('SUBSCRIBE · ' + state.project.ctaText, w / 2, h * 0.12 + fs * 1.35);
          ctx.restore();
        }

        // Karaoke word-by-word captions synced to audio timing (holds on previous word during breath pauses)
        if (cur.scene.narration && subAlpha > 0.02) {
          const wt = cur.wordTimings || [];
          const allW = wt.length ? wt.map(function (t) { return t.word; }) : cur.scene.narration.trim().split(/\s+/);
          let activeIdx = 0;
          let activeProg = 0.5;
          let preSpeech = false;
          let gapHold = false;
          if (wt.length) {
            const tol = 0.025;
            if (scElapsed < wt[0].startSec - tol) {
              activeIdx = 0;
              activeProg = 0;
              preSpeech = true;
            } else {
              activeIdx = wt.length - 1;
              for (let wi = 0; wi < wt.length; wi++) {
                if (scElapsed < wt[wi].startSec - tol) {
                  activeIdx = Math.max(0, wi - 1);
                  gapHold = true;
                  break;
                }
                if (scElapsed <= wt[wi].endSec || wi === wt.length - 1) {
                  activeIdx = wi;
                  break;
                }
              }
              activeProg = gapHold ? 1 : Math.max(0, Math.min(1, (scElapsed - wt[activeIdx].startSec) / Math.max(0.08, wt[activeIdx].endSec - wt[activeIdx].startSec)));
            }
          } else {
            activeIdx = Math.min(allW.length - 1, Math.floor(prog * allW.length));
          }
          const cSize = w < h ? 4 : 7;
          const cStart = Math.floor(activeIdx / cSize) * cSize;
          const cWords = allW.slice(cStart, cStart + cSize);
          const fs = Math.max(20, Math.round(Math.min(w, h) * 0.04));
          ctx.save();
          ctx.globalAlpha = subAlpha;
          ctx.font = '800 ' + fs + 'px sans-serif';
          ctx.textBaseline = 'middle';
          const spW = ctx.measureText(' ').width + Math.round(fs * 0.08);
          const maxLineW = w * 0.84;
          const lines = [];
          let curLine = [];
          let curLW = 0;
          cWords.forEach(function (word, li) {
            const gIdx = cStart + li;
            const st = gIdx < activeIdx ? 'spoken' : gIdx === activeIdx ? (preSpeech ? 'upcoming' : gapHold ? 'spoken' : 'active') : 'upcoming';
            const ww = ctx.measureText(word).width;
            if (curLine.length && curLW + spW + ww > maxLineW) {
              lines.push(curLine);
              curLine = [{ word: word, state: st, ww: ww }];
              curLW = ww;
            } else {
              curLine.push({ word: word, state: st, ww: ww });
              curLW += (curLine.length > 1 ? spW : 0) + ww;
            }
          });
          if (curLine.length) lines.push(curLine);
          const disp = lines.slice(0, 2);
          const lh = fs * 1.4;
          let widest = 0;
          disp.forEach(function (ln) {
            let lw = 0;
            ln.forEach(function (t, i) { lw += t.ww + (i > 0 ? spW : 0); });
            widest = Math.max(widest, lw);
          });
          const boxW = Math.min(w * 0.92, widest + fs * 1.6);
          const boxH = disp.length * lh + fs * 0.9;
          const boxX = (w - boxW) / 2;
          const boxY = w < h ? h * 0.66 - boxH / 2 : h - boxH - h * 0.06;
          ctx.fillStyle = 'rgba(11,14,20,0.88)';
          drawRoundedRectPathStatic(ctx, boxX, boxY, boxW, boxH, 12);
          ctx.fill();

          disp.forEach(function (ln, li) {
            let lw = 0;
            ln.forEach(function (t, i) { lw += t.ww + (i > 0 ? spW : 0); });
            let cx = w / 2 - lw / 2;
            const ty = boxY + fs * 0.45 + lh * (li + 0.5);
            ln.forEach(function (tok, ti) {
              ctx.textAlign = 'left';
              if (tok.state === 'active') {
                const pw = tok.ww + 12;
                const ph = fs * 1.26;
                const px = cx - 6;
                const py = ty - fs * 0.63;
                ctx.fillStyle = 'rgba(229,72,77,0.34)';
                drawRoundedRectPathStatic(ctx, px, py, pw, ph, 7);
                ctx.fill();
                ctx.fillStyle = '#E5484D';
                drawRoundedRectPathStatic(ctx, px, py, Math.max(8, pw * (0.2 + 0.8 * activeProg)), ph, 7);
                ctx.fill();
                ctx.fillStyle = '#FFFFFF';
              } else {
                ctx.fillStyle = tok.state === 'spoken' ? '#FBBF24' : '#E2E8F0';
              }
              ctx.fillText(tok.word, cx, ty);
              cx += tok.ww + (ti < ln.length - 1 ? spW : 0);
            });
          });
          ctx.restore();
        }

        if (onProg) onProg(Math.min(99, Math.round((elapsed / totalDur) * 100)), idx, prepared.length);
        raf = requestAnimationFrame(tick);
      }
      raf = requestAnimationFrame(tick);
    });
  }

  function setStepBadge(key, status) {
    const el = document.querySelector('[data-step-badge="' + key + '"]');
    if (!el) return;
    if (status === 'running') {
      el.textContent = 'Memproses...';
      el.className = 'font-mono text-[#E5484D]';
    } else if (status === 'done') {
      el.textContent = 'Selesai';
      el.className = 'font-mono text-emerald-400';
    } else {
      el.textContent = 'Menunggu';
      el.className = 'font-mono text-[#6C7687]';
    }
  }

  function syncAutopilotInputs() {
    $('auto-topic').value = state.project.topic || '';
    $('auto-duration').value = String(state.project.targetDurationSec || 45);
    $('auto-style').value = state.project.visualStyle || 'Cinematic';
    $('auto-music').value = state.project.musicMood || 'ambient';
    $('auto-tone').value = state.project.tone || 'Edukatif & Jelas';
    $('auto-lang').value = state.project.language || 'Bahasa Indonesia';
    if ($('auto-transition')) $('auto-transition').value = state.project.transitionStyle || 'auto';
    if ($('auto-series-name')) $('auto-series-name').value = state.project.seriesName || '';
    if ($('auto-episode-num')) $('auto-episode-num').value = String(state.project.episodeNumber || 1);

    const seriesBanner = $('auto-series-banner');
    if (seriesBanner) {
      if (state.project.seriesName) {
        seriesBanner.classList.remove('hidden');
        seriesBanner.classList.add('flex');
        if ($('auto-series-title')) {
          $('auto-series-title').textContent = 'Mode Video Berseri · ' + state.project.seriesName + ' · Episode ' + (state.project.episodeNumber || 1);
        }
        if ($('auto-series-summary')) {
          $('auto-series-summary').textContent = state.project.previousEpisodeSummary
            ? 'Melanjutkan dari: ' + state.project.previousEpisodeSummary
            : 'Naskah episode ini otomatis disambungkan dengan seri Anda.';
        }
      } else {
        seriesBanner.classList.add('hidden');
        seriesBanner.classList.remove('flex');
      }
    }

    $('auto-mode-hint').textContent = state.config.geminiApiKey.trim()
      ? 'Terhubung Gemini Free Tier (' + state.config.geminiModel + ')'
      : 'Tanpa API Key? Tetap jalan otomatis dengan Template FYP Lokal';

    const p45 = $('auto-preset-shorts45');
    const p90 = $('auto-preset-yt90');
    const p30 = $('auto-preset-shorts30');
    const activeCls = 'rounded-lg border border-[#E5484D] bg-[#181E2C] p-3 text-left text-white';
    const idleCls = 'rounded-lg border border-white/10 bg-[#0B0E14] p-3 text-left text-[#9AA4B2] hover:text-white';
    if (p45 && p90 && p30) {
      p45.className = state.project.aspectRatio === '9:16' && state.project.targetDurationSec === 45 ? activeCls : idleCls;
      p90.className = state.project.aspectRatio === '16:9' && state.project.targetDurationSec === 90 ? activeCls : idleCls;
      p30.className = state.project.aspectRatio === '9:16' && state.project.targetDurationSec === 30 ? activeCls : idleCls;
    }

    if (state.project.aspectRatio === '9:16') {
      $('auto-canvas-box').className = 'relative w-full overflow-hidden rounded-lg border border-white/10 bg-[#0B0E14] aspect-[9/16] max-h-[340px] mx-auto';
    } else {
      $('auto-canvas-box').className = 'relative w-full overflow-hidden rounded-lg border border-white/10 bg-[#0B0E14] aspect-video';
    }
    renderRecentAutopilotStrip();
  }

  async function runAutopilot() {
    const topic = $('auto-topic').value.trim();
    if (!topic) {
      showNotice('warning', 'Masukkan topik atau ide video terlebih dahulu.');
      return;
    }
    let unlockedCtx = null;
    try {
      unlockedCtx = new AudioContext();
      if (unlockedCtx.state === 'suspended') unlockedCtx.resume();
    } catch {
      unlockedCtx = null;
    }

    state.project.topic = topic;
    state.isRunningAutopilot = true;
    $('btn-run-autopilot').classList.add('hidden');
    $('btn-cancel-autopilot').classList.remove('hidden');
    $('auto-log').classList.remove('hidden');
    setStepBadge('research', 'running');
    setStepBadge('script', 'idle');
    setStepBadge('voice', 'idle');
    setStepBadge('visual', 'idle');
    setStepBadge('render', 'idle');

    try {
      $('auto-log').textContent = '00. Meriset fakta, foto & referensi web...';
      const [knowledge, wikiPhotos] = await Promise.all([
        researchKnowledge(topic, state.project.language),
        fetchWikiRealImages(topic),
      ]);
      setStepBadge('research', 'done');
      setStepBadge('script', 'running');

      $('auto-log').textContent = '01. Menyusun naskah faktual, hook 3 detik & CTA Subscribe...';
      let scriptRes;
      if (state.config.geminiApiKey.trim()) {
        try {
          const factNote = knowledge.facts.length
            ? '\nReferensi Fakta:\n' + knowledge.facts.map(function (f, i) { return (i + 1) + '. ' + f; }).join('\n')
            : '';
          const seriesNote = state.project.seriesName
            ? '\nKonteks Seri: "' + state.project.seriesName + '", Episode ' + (state.project.episodeNumber || 1) +
              (state.project.previousEpisodeSummary ? ', ringkasan sebelumnya: ' + state.project.previousEpisodeSummary : '')
            : '';
          const raw = await callGemini(
            'Buat paket naskah video YouTube faktual & layak FYP (Hook 3 detik pertama, isi padat, CTA Subscribe) dalam JSON valid untuk topik: "' +
              topic +
              '", rasio ' +
              state.project.aspectRatio +
              ', durasi ' +
              state.project.targetDurationSec +
              ' detik, bahasa ' +
              state.project.language +
              factNote +
              seriesNote +
              '\nFormat JSON: {"titleOptions":["...","...","..."],"hookHeadline":"MAX 5 KATA","thumbnailText":"MAX 4 KATA","ctaText":"Subscribe untuk tips berikutnya","scenes":[{"role":"hook","title":"...","narration":"...","durationSec":6,"visualPrompt":"English prompt..."}]}',
            true
          );
          scriptRes = JSON.parse(extractJson(raw));
        } catch (err) {
          showNotice('warning', (err && err.message ? err.message : 'Gemini gagal') + ' — memakai riset web lokal gratis.');
          scriptRes = buildViralFallback(topic, state.project.aspectRatio, state.project.targetDurationSec, knowledge);
        }
      } else {
        scriptRes = buildViralFallback(topic, state.project.aspectRatio, state.project.targetDurationSec, knowledge);
      }

      state.project.titleOptions = scriptRes.titleOptions || [topic];
      state.project.selectedTitle = state.project.titleOptions[0] || topic;
      state.project.hookHeadline = scriptRes.hookHeadline || 'WAJIB TAHU INI!';
      state.project.thumbnailText = scriptRes.thumbnailText || 'RAHASIA LAYAK FYP';
      state.project.ctaText = scriptRes.ctaText || 'Subscribe & nyalakan loncengnya';
      state.project.scenes = (scriptRes.scenes || []).map(function (s, i) {
        return {
          id: 'sc-' + Date.now() + '-' + i,
          role: s.role || 'body',
          title: s.title || 'Scene ' + (i + 1),
          narration: s.narration || '',
          durationSec: Math.max(3, Math.round(Number(s.durationSec) || 7)),
          visualPrompt: s.visualPrompt || '',
        };
      });

      setStepBadge('script', 'done');
      setStepBadge('voice', 'running');
      $('auto-log').textContent = '02. Menyiapkan suara narasi gratis...';

      for (let i = 0; i < state.project.scenes.length; i++) {
        const sc = state.project.scenes[i];
        if (!sc.narration) continue;
        let audioBlob = null;
        if (state.config.ttsProvider === 'elevenlabs' && state.config.elevenLabsApiKey) {
          audioBlob = await tryElevenLabsTtsStatic(sc.narration);
        }
        if (!audioBlob) {
          audioBlob = await tryBackendTtsStatic(sc.narration);
        }
        if (!audioBlob && state.config.geminiApiKey.trim()) {
          audioBlob = await tryFreeGeminiTts(sc.narration);
        }
        if (!audioBlob && state.config.elevenLabsApiKey) {
          audioBlob = await tryElevenLabsTtsStatic(sc.narration);
        }
        if (audioBlob) {
          sc.audioDataUrl = await blobToDataUrl(audioBlob);
        }
      }

      setStepBadge('voice', 'done');
      setStepBadge('visual', 'running');
      $('auto-log').textContent = '03. Membuat visual adegan secara paralel & Thumbnail High-CTR...';

      await Promise.all(
        state.project.scenes.map(async function (sc, i) {
          const w = state.project.aspectRatio === '16:9' ? 1280 : 720;
          const h = state.project.aspectRatio === '16:9' ? 720 : 1280;
          const pTxt = String(sc.visualPrompt || state.project.visualStyle + ' cinematic scene representing ' + topic + ', ' + sc.title).slice(0, 220);
          const enc = encodeURIComponent(pTxt + ', ' + state.project.visualStyle + ', vivid lighting, no text');
          for (let att = 0; att < 2 && !sc.imageDataUrl; att++) {
            const seed = Math.floor(Math.random() * 999999) + att * 55;
            try {
              const ctrl = new AbortController();
              setTimeout(function () { ctrl.abort(); }, 22000);
              const imgRes = await fetch(
                'https://image.pollinations.ai/prompt/' + enc + '?width=' + w + '&height=' + h + '&seed=' + seed + '&nologo=true&enhance=true',
                { signal: ctrl.signal }
              );
              if (imgRes.ok) {
                const b = await imgRes.blob();
                if (b.type.startsWith('image/') && b.size > 1200) {
                  sc.imageDataUrl = await blobToDataUrl(b);
                  sc.imageSource = 'pollinations';
                }
              }
            } catch {}
          }
          if (!sc.imageDataUrl && wikiPhotos.length > 0) {
            sc.imageDataUrl = wikiPhotos[i % wikiPhotos.length];
            sc.imageSource = 'pollinations';
          }
          if (!sc.imageDataUrl) {
            sc.imageDataUrl = createOfflineCard(sc, i, state.project.aspectRatio);
            sc.imageSource = 'canvas-card';
          }
        })
      );

      state.project.thumbnailDataUrl = await buildHighCtrThumbnail();
      saveProject();

      // Prepare SEO
      let cursor = 0;
      const stamps = state.project.scenes
        .map(function (s) {
          const m = Math.floor(cursor / 60);
          const sec = Math.floor(cursor % 60);
          const line = String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0') + ' ' + s.title;
          cursor += s.durationSec;
          return line;
        })
        .join('\n');
      const refsBlock = knowledge && knowledge.refs && knowledge.refs.length
        ? '\n\nReferensi:\n' + knowledge.refs.map(function (r) { return '- ' + r.title + ' (' + r.source + '): ' + r.url; }).join('\n')
        : '';
      state.seo = {
        title: state.project.selectedTitle,
        description: (state.project.scenes[0] ? state.project.scenes[0].narration : topic) + '\n\nChapters:\n' + stamps + refsBlock,
        timestampsText: stamps,
        tags: [topic, 'tips youtube', state.project.aspectRatio === '9:16' ? 'youtube shorts' : 'video edukasi', 'fyp'],
        hashtags: state.project.aspectRatio === '9:16' ? ['#Shorts', '#FYP', '#YouTubeShorts'] : ['#FYP', '#Edukasi'],
      };

      setStepBadge('visual', 'done');
      setStepBadge('render', 'running');
      $('auto-log').textContent = '04. Merender video final...';

      state.renderResult = await renderVideoCanvas(
        $('auto-canvas'),
        function (pct, idx, tot) {
          $('auto-pct').textContent = pct + '%';
          $('auto-log').textContent = '04. Merender adegan ' + (idx + 1) + '/' + tot + ' (' + pct + '%)';
        },
        unlockedCtx
      );
      void saveRenderToVaultStatic(state.project.id, state.renderResult);

      setStepBadge('render', 'done');
      if (state.renderResult && state.renderResult.hasBakedVoice === false) {
        showNotice('warning', 'Video selesai dirender dengan musik latar & subtitle, namun suara berbicara belum tertanam. Masukkan Gemini/ElevenLabs Key di Settings atau unggah audio di Tahap 2 agar file unduhan bersuara.');
      } else {
        showNotice('success', 'Selesai! Video lengkap dengan suara narasi, efek visual & subtitle siap disimpan atau di-push ke YouTube.');
      }
      setView('export');
    } catch (err) {
      showNotice('error', err && err.message ? err.message : 'Autopilot gagal.');
    } finally {
      state.isRunningAutopilot = false;
      $('btn-run-autopilot').classList.remove('hidden');
      $('btn-cancel-autopilot').classList.add('hidden');
    }
  }

  function renderEditor() {
    $('scene-list-editor1').innerHTML = state.project.scenes
      .map(function (s, i) {
        return (
          '<div class="rounded-xl border border-white/10 bg-[#121722] p-4 space-y-3">' +
          '<div class="flex justify-between text-xs font-mono text-[#9AA4B2]"><span>Scene ' + (i + 1) + '</span><span>' + s.durationSec + 's</span></div>' +
          '<input type="text" data-ed-title="' + s.id + '" value="' + escapeHtml(s.title) + '" class="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white" />' +
          '<textarea rows="2" data-ed-nar="' + s.id + '" class="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-white">' + escapeHtml(s.narration) + '</textarea>' +
          '</div>'
        );
      })
      .join('');
    $('scene-list-editor1').querySelectorAll('[data-ed-title]').forEach(function (inp) {
      inp.oninput = function () {
        const sc = state.project.scenes.find(function (x) { return x.id === inp.getAttribute('data-ed-title'); });
        if (sc) { sc.title = inp.value; saveProject(); }
      };
    });
    $('scene-list-editor1').querySelectorAll('[data-ed-nar]').forEach(function (ta) {
      ta.oninput = function () {
        const sc = state.project.scenes.find(function (x) { return x.id === ta.getAttribute('data-ed-nar'); });
        if (sc) { sc.narration = ta.value; saveProject(); }
      };
    });

    $('scene-list-editor2').innerHTML = state.project.scenes
      .map(function (s, i) {
        return (
          '<div class="rounded-xl border border-white/10 bg-[#121722] p-4 space-y-2">' +
          '<div class="flex flex-wrap justify-between gap-2 text-xs"><span class="font-semibold text-white">Scene ' + (i + 1) + ': ' + escapeHtml(s.title) + '</span>' +
          '<label class="cursor-pointer rounded bg-[#181E2C] px-3 py-1.5 text-white">Upload Audio<input type="file" accept="audio/*" data-ed-audio="' + s.id + '" class="hidden" /></label></div>' +
          '<p class="text-xs text-[#9AA4B2]">' + escapeHtml(s.narration) + '</p>' +
          (s.audioDataUrl ? '<audio controls src="' + s.audioDataUrl + '" class="h-8 w-full"></audio>' : '') +
          '</div>'
        );
      })
      .join('');
    $('scene-list-editor2').querySelectorAll('[data-ed-audio]').forEach(function (inp) {
      inp.onchange = async function () {
        const file = inp.files && inp.files[0];
        if (!file) return;
        const sc = state.project.scenes.find(function (x) { return x.id === inp.getAttribute('data-ed-audio'); });
        if (sc) {
          sc.audioDataUrl = await blobToDataUrl(file);
          renderEditor();
        }
      };
    });

    $('scene-grid-editor3').className = state.project.aspectRatio === '9:16' ? 'grid gap-6 md:grid-cols-3' : 'grid gap-6 md:grid-cols-2';
    $('scene-grid-editor3').innerHTML = state.project.scenes
      .map(function (s, i) {
        return (
          '<div class="rounded-xl border border-white/10 bg-[#121722] p-4 space-y-3">' +
          '<div class="text-xs font-mono text-[#9AA4B2]">Scene ' + (i + 1) + '</div>' +
          (s.imageDataUrl ? '<img src="' + s.imageDataUrl + '" class="w-full rounded-lg object-cover aspect-video" />' : '') +
          '<label class="inline-block cursor-pointer rounded bg-[#181E2C] px-3 py-1.5 text-xs text-white">Upload Gambar Manual<input type="file" accept="image/*" data-ed-img="' + s.id + '" class="hidden" /></label>' +
          '</div>'
        );
      })
      .join('');
    $('scene-grid-editor3').querySelectorAll('[data-ed-img]').forEach(function (inp) {
      inp.onchange = async function () {
        const file = inp.files && inp.files[0];
        if (!file) return;
        const sc = state.project.scenes.find(function (x) { return x.id === inp.getAttribute('data-ed-img'); });
        if (sc) {
          sc.imageDataUrl = await blobToDataUrl(file);
          sc.imageSource = 'uploaded';
          saveProject();
          renderEditor();
        }
      };
    });
  }

  function attachExportSpeechSync() {
    const vid = $('export-video-player');
    if (!vid) return;
    vid.muted = false;
    vid.volume = 1;

    const hasBaked = (state.renderResult && typeof state.renderResult.hasBakedVoice === 'boolean')
      ? state.renderResult.hasBakedVoice
      : state.project.scenes.some(function (s) { return Boolean(s.audioDataUrl); });
    const bar = $('export-speaker-bar');
    const statusEl = $('export-speaker-status');
    const toggleBtn = $('btn-toggle-speaker');
    if (bar && statusEl && toggleBtn) {
      bar.classList.remove('hidden');
      bar.classList.add('flex');
      if (hasBaked) {
        statusEl.textContent = 'Audio narasi & BGM tertanam langsung di file video.';
        toggleBtn.classList.add('hidden');
      } else {
        toggleBtn.classList.remove('hidden');
        statusEl.textContent = state.speakerEnabled
          ? 'Speaker browser aktif saat pratinjau (file unduhan belum berisi suara orang — isi Gemini/ElevenLabs Key di Settings atau unggah audio di Tahap 2).'
          : 'Speaker narasi dibisukan (file unduhan hanya musik latar).';
        toggleBtn.textContent = state.speakerEnabled ? 'Speaker Aktif' : 'Nyalakan Speaker';
        toggleBtn.onclick = function () {
          state.speakerEnabled = !state.speakerEnabled;
          if (!state.speakerEnabled && 'speechSynthesis' in window) window.speechSynthesis.cancel();
          attachExportSpeechSync();
        };
      }
    }

    if (!('speechSynthesis' in window) || hasBaked) return;
    let cursor = 0;
    const tl = state.project.scenes.map(function (s, idx) {
      const dur = Math.max(2, s.audioDurationSec || s.durationSec || 5);
      const item = { idx: idx, start: cursor, end: cursor + dur, text: String(s.narration || '').trim() };
      cursor += dur;
      return item;
    });

    function speakIdx(i) {
      const item = tl[i];
      if (!item || !item.text || state.speakerLastSceneIdx === i) return;
      state.speakerLastSceneIdx = i;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(item.text);
      const isEn = state.project.language === 'English';
      u.lang = isEn ? 'en-US' : 'id-ID';
      const voices = window.speechSynthesis.getVoices();
      const match = voices.find(function (v) { return v.lang.toLowerCase().startsWith(isEn ? 'en' : 'id'); });
      if (match) u.voice = match;
      u.rate = 1.02;
      u.volume = 1.0;
      window.speechSynthesis.speak(u);
    }

    function idxAt(t) {
      const hit = tl.findIndex(function (x) { return t >= x.start && t < x.end; });
      return hit !== -1 ? hit : Math.max(0, tl.length - 1);
    }

    vid.onplay = function () {
      vid.muted = false;
      if (!state.speakerEnabled) return;
      state.speakerLastSceneIdx = -1;
      speakIdx(idxAt(vid.currentTime));
    };
    vid.ontimeupdate = function () {
      if (!state.speakerEnabled || vid.paused) return;
      const i = idxAt(vid.currentTime);
      if (i !== state.speakerLastSceneIdx) speakIdx(i);
    };
    vid.onseeked = function () {
      state.speakerLastSceneIdx = -1;
      if (!vid.paused && state.speakerEnabled) speakIdx(idxAt(vid.currentTime));
      else window.speechSynthesis.cancel();
    };
    vid.onpause = function () {
      state.speakerLastSceneIdx = -1;
      window.speechSynthesis.cancel();
    };
    vid.onended = vid.onpause;
  }

  function renderExportView() {
    if (state.renderResult) {
      $('export-video-player').src = state.renderResult.url;
      $('export-video-meta').textContent = Math.round(state.renderResult.durationSec) + 's · ' + (state.renderResult.sizeBytes / (1024 * 1024)).toFixed(2) + ' MB';
      attachExportSpeechSync();
    }
    $('export-video-box').className =
      'overflow-hidden rounded-lg border border-white/10 bg-black ' +
      (state.project.aspectRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16] max-h-[420px] mx-auto');

    if (state.project.thumbnailDataUrl) {
      $('export-thumb-preview').src = state.project.thumbnailDataUrl;
    }
    $('export-thumb-text').value = state.project.thumbnailText || '';
    $('seo-title').value = state.seo.title || state.project.selectedTitle || '';
    $('seo-description').value = state.seo.description || '';
    $('seo-tags').value = (state.seo.tags || []).join(', ');
    $('seo-hashtags').value = (state.seo.hashtags || []).join(' ');
    $('export-yt-status').textContent = state.youtubeChannel
      ? 'Siap unggah ke channel: ' + state.youtubeChannel.title
      : 'Hubungkan akun YouTube untuk langsung mengunggah.';
  }

  function updateHeaderYouTubeStatus() {
    const box = $('header-youtube-status');
    if (state.youtubeChannel) {
      box.innerHTML =
        '<span class="text-emerald-400 font-medium truncate max-w-[160px]">' +
        escapeHtml(state.youtubeChannel.title) +
        '</span><button type="button" id="btn-hdr-disc" class="rounded border border-white/10 px-2 py-1 text-xs">Disconnect</button>';
      $('btn-hdr-disc').onclick = function () {
        state.youtubeToken = null;
        state.youtubeChannel = null;
        updateHeaderYouTubeStatus();
        renderExportView();
      };
    } else {
      box.innerHTML = '<button type="button" id="btn-hdr-conn" class="rounded-lg border border-white/10 bg-[#121722] px-3 py-1.5 text-xs text-white">Connect YouTube</button>';
      $('btn-hdr-conn').onclick = connectYouTube;
    }
  }

  function connectYouTube() {
    const cid = state.config.googleClientId.trim();
    if (!cid) {
      openSettings();
      showNotice('warning', 'Masukkan Google OAuth 2.0 Client ID di Layanan & Key.');
      return;
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      showNotice('error', 'Skrip Google Identity Services belum siap.');
      return;
    }
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: cid,
      scope: YOUTUBE_SCOPES,
      callback: async function (resp) {
        if (resp.error || !resp.access_token) {
          showNotice('error', 'Login Google gagal.');
          return;
        }
        state.youtubeToken = resp.access_token;
        const r = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
          headers: { Authorization: 'Bearer ' + state.youtubeToken },
        });
        const j = await r.json();
        const item = j.items && j.items[0];
        state.youtubeChannel = { id: item ? item.id : 'mine', title: (item && item.snippet && item.snippet.title) || 'YouTube Channel' };
        updateHeaderYouTubeStatus();
        renderExportView();
        showNotice('success', 'Channel terhubung: ' + state.youtubeChannel.title);
      },
    });
    client.requestAccessToken({ prompt: 'consent' });
  }

  async function pushToYouTube() {
    if (!state.renderResult) {
      showNotice('warning', 'Render video terlebih dahulu.');
      return;
    }
    if (!state.youtubeToken) {
      connectYouTube();
      return;
    }
    const title = $('seo-title').value.trim() || state.project.selectedTitle || 'Free AI Video Studio';
    let hashtagsText = $('seo-hashtags').value.trim();
    if (state.project.aspectRatio === '9:16' && !/#shorts/i.test(title + ' ' + $('seo-description').value + ' ' + hashtagsText)) {
      hashtagsText = ('#Shorts ' + hashtagsText).trim();
    }
    const desc = ($('seo-description').value.trim() + '\n\n' + hashtagsText).trim();
    const tags = $('seo-tags').value.split(',').map(function (t) { return t.trim(); }).filter(Boolean);
    const privacy = $('select-privacy').value || 'private';

    $('yt-upload-progress-wrap').classList.remove('hidden');
    const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + state.youtubeToken,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(state.renderResult.blob.size),
        'X-Upload-Content-Type': state.renderResult.mimeType,
      },
      body: JSON.stringify({
        snippet: { title: title, description: desc, tags: tags, categoryId: $('select-category').value || '22' },
        status: { privacyStatus: privacy, selfDeclaredMadeForKids: false },
      }),
    });
    if (!init.ok) {
      showNotice('error', 'Gagal memulai upload YouTube (HTTP ' + init.status + ').');
      return;
    }
    const loc = init.headers.get('Location');
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', loc, true);
    xhr.setRequestHeader('Content-Type', state.renderResult.mimeType);
    xhr.upload.onprogress = function (ev) {
      if (ev.lengthComputable) {
        const pct = Math.round((ev.loaded / ev.total) * 100);
        $('yt-upload-pct').textContent = pct + '%';
        $('yt-upload-bar').style.width = pct + '%';
      }
    };
    xhr.onload = async function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        const out = JSON.parse(xhr.responseText);
        if (state.project.thumbnailDataUrl && out && out.id) {
          try {
            const thumbBlob = await (await fetch(state.project.thumbnailDataUrl)).blob();
            await fetch('https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=' + encodeURIComponent(out.id), {
              method: 'POST',
              headers: {
                Authorization: 'Bearer ' + state.youtubeToken,
                'Content-Type': thumbBlob.type || 'image/jpeg',
              },
              body: thumbBlob,
            });
          } catch {}
        }
        const resEl = $('yt-upload-result');
        resEl.innerHTML =
          '<p class="font-semibold text-emerald-200">Berhasil Tayang (' + escapeHtml(privacy) + ')</p>' +
          '<a href="https://youtu.be/' + encodeURIComponent(out.id) + '" target="_blank" rel="noopener noreferrer" class="underline text-white">Buka Video di YouTube</a>';
        resEl.classList.remove('hidden');
        showNotice('success', 'Video & metadata berhasil di-push ke YouTube!');
      } else {
        showNotice('error', 'Upload gagal: HTTP ' + xhr.status);
      }
    };
    xhr.send(state.renderResult.blob);
  }

  function openSettings() {
    $('cfg-gemini-key').value = state.config.geminiApiKey || '';
    $('cfg-gemini-model').value = normalizeFreeGeminiModel(state.config.geminiModel);
    $('cfg-google-client-id').value = state.config.googleClientId || '';
    if ($('cfg-eleven-key')) $('cfg-eleven-key').value = state.config.elevenLabsApiKey || '';
    if ($('cfg-tts-provider')) $('cfg-tts-provider').value = state.config.ttsProvider || 'gemini-tts';
    $('origin-display').textContent = window.location.origin;
    $('settings-modal').classList.remove('hidden');
    $('settings-modal').classList.add('flex');
  }

  function getSavedAccountsList() {
    const map = {};
    try {
      const raw = localStorage.getItem(STORAGE_SAVED_ACCOUNTS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        parsed.forEach(function (item) {
          const em = String((item && item.email) || '').trim().toLowerCase();
          if (EMAIL_REGEX.test(em)) {
            map[em] = {
              email: em,
              name: String(item.name || em.split('@')[0] || 'Kreator'),
              provider: item.provider === 'google' ? 'google' : 'email',
            };
          }
        });
      }
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(STORAGE_CONFIG_KEY + '::') === 0) {
          const em = k.slice((STORAGE_CONFIG_KEY + '::').length).trim().toLowerCase();
          if (EMAIL_REGEX.test(em) && !map[em]) {
            map[em] = { email: em, name: em.split('@')[0] || 'Kreator', provider: em.endsWith('@gmail.com') ? 'google' : 'email' };
          }
        }
      }
    } catch {}
    return Object.values(map).slice(0, 6);
  }

  function renderRecentEmails() {
    const wrap = $('login-recent-wrap');
    const list = $('login-recent-list');
    if (!wrap || !list) return;
    const found = getSavedAccountsList();
    if (!found.length) {
      wrap.classList.add('hidden');
      list.innerHTML = '';
      return;
    }
    wrap.classList.remove('hidden');
    list.innerHTML = found.map(function (acc) {
      return (
        '<div class="flex items-center justify-between gap-2 rounded-xl border border-white/15 bg-[#0B0E14] px-3 py-2 hover:border-[#E5484D]/60">' +
        '<button type="button" data-quick-email="' + escapeHtml(acc.email) + '" class="flex-1 min-w-0 text-left">' +
        '<p class="truncate text-xs font-semibold text-white">' + escapeHtml(acc.name) + '</p>' +
        '<p class="truncate text-[11px] text-[#9AA4B2]">' + escapeHtml(acc.email) + '</p>' +
        '</button>' +
        '<button type="button" data-remove-email="' + escapeHtml(acc.email) + '" class="text-xs text-[#6C7687] hover:text-white px-1">×</button>' +
        '</div>'
      );
    }).join('');
    list.querySelectorAll('[data-quick-email]').forEach(function (btn) {
      btn.onclick = function () {
        const em = btn.getAttribute('data-quick-email');
        if (!em) return;
        const hit = found.find(function (x) { return x.email === em; });
        completeLogin({
          email: em,
          name: (hit && hit.name) || em.split('@')[0] || 'Kreator',
          provider: (hit && hit.provider) || 'email',
          loggedInAt: new Date().toISOString(),
        });
      };
    });
    list.querySelectorAll('[data-remove-email]').forEach(function (btn) {
      btn.onclick = function () {
        const em = btn.getAttribute('data-remove-email');
        const next = found.filter(function (x) { return x.email !== em; });
        try {
          localStorage.setItem(STORAGE_SAVED_ACCOUNTS_KEY, JSON.stringify(next));
        } catch {}
        renderRecentEmails();
      };
    });
  }

  function renderRecentAutopilotStrip() {
    const strip = $('auto-recent-strip');
    const box = $('auto-recent-buttons');
    if (!strip || !box) return;
    if (!state.history || !state.history.length) {
      strip.classList.add('hidden');
      strip.classList.remove('flex');
      return;
    }
    strip.classList.remove('hidden');
    strip.classList.add('flex');
    box.innerHTML =
      '<span class="font-medium text-[#9AA4B2]">Lanjutkan proyek tersimpan:</span>' +
      state.history.slice(0, 3).map(function (rec) {
        const lbl = (rec.project && (rec.project.selectedTitle || rec.project.topic)) || 'Proyek Tanpa Judul';
        const prefix = rec.seriesName ? '[' + rec.seriesName + ' Ep ' + (rec.episodeNumber || 1) + '] ' : '';
        return (
          '<button type="button" data-resume-id="' + escapeHtml(rec.id) + '" class="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-1.5 text-left text-xs text-[#E6E9EF] hover:border-[#E5484D]/60 hover:text-white max-w-[240px] truncate">' +
          escapeHtml(prefix + lbl) +
          '</button>'
        );
      }).join('');
    box.querySelectorAll('[data-resume-id]').forEach(function (btn) {
      btn.onclick = function () {
        const rec = state.history.find(function (x) { return x.id === btn.getAttribute('data-resume-id'); });
        if (rec) resumeProjectRecord(rec);
      };
    });
  }

  function resumeProjectRecord(rec) {
    state.project = { ...DEFAULT_PROJECT, ...rec.project, id: rec.id };
    if (rec.seo) state.seo = { ...rec.seo };
    state.renderResult = null;
    saveProject();
    if (state.project.scenes && state.project.scenes.length) {
      setView('editor');
      showNotice('info', 'Melanjutkan edit "' + (state.project.selectedTitle || state.project.topic) + '".');
    } else {
      setView('autopilot');
      showNotice('info', 'Draf "' + state.project.topic + '" dimuat kembali.');
    }
    void Promise.all([
      hydrateMediaFromVaultStatic(state.project),
      loadRenderFromVaultStatic(rec.id),
    ]).then(function (pair) {
      if (pair[0]) state.project = pair[0];
      if (pair[1]) state.renderResult = pair[1];
      if (state.view === 'editor') renderEditor();
      if (state.view === 'export') renderExportView();
    });
  }

  function continueSeriesRecord(rec) {
    const base = rec.project || {};
    const sName = String(rec.seriesName || base.seriesName || base.selectedTitle || base.topic || 'Seri Video').trim();
    let maxEp = rec.episodeNumber || base.episodeNumber || 1;
    state.history.forEach(function (item) {
      const n = String(item.seriesName || (item.project && item.project.seriesName) || '').trim().toLowerCase();
      if (n === sName.toLowerCase()) {
        maxEp = Math.max(maxEp, item.episodeNumber || (item.project && item.project.episodeNumber) || 1);
      }
    });
    const nextEp = maxEp + 1;
    state.project = createFreshProject({
      seriesName: sName,
      episodeNumber: nextEp,
      previousEpisodeSummary: String(base.selectedTitle || base.topic || ''),
      aspectRatio: base.aspectRatio || '9:16',
      targetDurationSec: base.targetDurationSec || 45,
      tone: base.tone || 'Edukatif & Jelas',
      language: base.language || 'Bahasa Indonesia',
      musicMood: base.musicMood || 'ambient',
      visualStyle: base.visualStyle || 'Cinematic',
      ctaText: base.ctaText || 'Subscribe & nyalakan loncengnya',
    });
    state.seo = { title: '', description: '', timestampsText: '', tags: [], hashtags: [] };
    state.renderResult = null;
    setView('autopilot');
    showNotice('success', 'Menyiapkan Episode ' + nextEp + ' untuk seri "' + sName + '". Masukkan topik episode lanjutan.');
  }

  function startNewProject() {
    state.project = createFreshProject();
    state.seo = { title: '', description: '', timestampsText: '', tags: [], hashtags: [] };
    state.renderResult = null;
    setView('autopilot');
    showNotice('info', 'Kanvas proyek baru siap. Proyek sebelumnya tetap tersimpan di Riwayat & Seri.');
  }

  function renderHistoryView() {
    if ($('history-owner-label') && state.session) {
      $('history-owner-label').textContent = 'Riwayat Akun · ' + state.session.email;
    }
    const q = ($('history-search') ? $('history-search').value : '').trim().toLowerCase();
    const filterEl = $('history-series-filter');
    const seriesSet = [];
    state.history.forEach(function (it) {
      const s = String(it.seriesName || (it.project && it.project.seriesName) || '').trim();
      if (s && seriesSet.indexOf(s) === -1) seriesSet.push(s);
    });
    if (filterEl) {
      const prevVal = filterEl.value || 'all';
      if (seriesSet.length) {
        filterEl.classList.remove('hidden');
        filterEl.innerHTML = '<option value="all">Semua Proyek (' + state.history.length + ')</option>' +
          seriesSet.map(function (s) { return '<option value="' + escapeHtml(s) + '">Seri: ' + escapeHtml(s) + '</option>'; }).join('');
        filterEl.value = seriesSet.indexOf(prevVal) !== -1 ? prevVal : 'all';
      } else {
        filterEl.classList.add('hidden');
        filterEl.value = 'all';
      }
    }
    const selectedSeries = filterEl ? filterEl.value : 'all';
    const items = state.history.filter(function (it) {
      const p = it.project || {};
      const s = String(it.seriesName || p.seriesName || '').trim();
      if (selectedSeries !== 'all' && s !== selectedSeries) return false;
      if (!q) return true;
      return (String(p.selectedTitle || '') + ' ' + String(p.topic || '') + ' ' + s).toLowerCase().indexOf(q) !== -1;
    });
    const listEl = $('history-list');
    if (!items.length) {
      listEl.innerHTML = '<div class="rounded-xl border border-white/10 bg-[#121722] p-8 text-center text-sm text-[#9AA4B2]">Belum ada riwayat proyek di akun ini. Buat video pertama Anda lewat Autopilot FYP.</div>';
      return;
    }
    listEl.innerHTML = items.map(function (it) {
      const p = it.project || {};
      const s = String(it.seriesName || p.seriesName || '').trim();
      const ep = it.episodeNumber || p.episodeNumber || 1;
      const title = p.selectedTitle || p.topic || 'Proyek Tanpa Judul';
      const meta = (s ? '<span class="font-semibold text-[#E5484D]">Seri: ' + escapeHtml(s) + ' · Episode ' + ep + '</span> · ' : '') +
        escapeHtml(p.aspectRatio || '9:16') + ' · ' + (p.targetDurationSec || 45) + 's · ' + ((p.scenes && p.scenes.length) || 0) + ' segmen';
      return (
        '<article class="rounded-xl border border-white/10 bg-[#121722] p-5 flex flex-wrap items-start justify-between gap-4">' +
        '<div class="min-w-0 flex-1 space-y-1.5">' +
        '<div class="font-mono text-xs text-[#9AA4B2]">' + meta + '</div>' +
        '<h2 class="font-display text-lg font-semibold text-white">' + escapeHtml(title) + '</h2>' +
        '<p class="text-xs text-[#9AA4B2]">' + escapeHtml((p.scenes && p.scenes[0] && p.scenes[0].narration) || p.topic || '') + '</p>' +
        '</div>' +
        '<div class="flex flex-wrap gap-2 shrink-0">' +
        '<button type="button" data-hist-resume="' + escapeHtml(it.id) + '" class="rounded-lg border border-white/15 bg-[#181E2C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10">Lanjutkan Edit</button>' +
        '<button type="button" data-hist-series="' + escapeHtml(it.id) + '" class="rounded-lg bg-[#E5484D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#F2555A]">Buat Episode Lanjutan</button>' +
        '<button type="button" data-hist-del="' + escapeHtml(it.id) + '" class="rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-2 text-xs text-[#9AA4B2] hover:text-red-300">Hapus</button>' +
        '</div></article>'
      );
    }).join('');
    listEl.querySelectorAll('[data-hist-resume]').forEach(function (btn) {
      btn.onclick = function () {
        const hit = state.history.find(function (x) { return x.id === btn.getAttribute('data-hist-resume'); });
        if (hit) resumeProjectRecord(hit);
      };
    });
    listEl.querySelectorAll('[data-hist-series]').forEach(function (btn) {
      btn.onclick = function () {
        const hit = state.history.find(function (x) { return x.id === btn.getAttribute('data-hist-series'); });
        if (hit) continueSeriesRecord(hit);
      };
    });
    listEl.querySelectorAll('[data-hist-del]').forEach(function (btn) {
      btn.onclick = function () {
        const id = btn.getAttribute('data-hist-del');
        state.history = state.history.filter(function (x) { return x.id !== id; });
        try {
          localStorage.setItem(getHistoryKey(state.session.email), JSON.stringify(state.history));
        } catch {}
        renderHistoryView();
        renderRecentAutopilotStrip();
      };
    });
  }

  function focusOrSubmitLogin() {
    const email = $('login-email').value.trim().toLowerCase();
    if (EMAIL_REGEX.test(email)) {
      setLoginError('');
      const name = $('login-name').value.trim() || email.split('@')[0] || 'Kreator';
      completeLogin({
        email: email,
        name: name,
        provider: email.endsWith('@gmail.com') ? 'google' : 'email',
        loggedInAt: new Date().toISOString(),
      });
      return;
    }
    const saved = getSavedAccountsList();
    if (saved.length === 1) {
      completeLogin({
        email: saved[0].email,
        name: saved[0].name,
        provider: saved[0].provider,
        loggedInAt: new Date().toISOString(),
      });
      return;
    }
    const card = $('login-form-card');
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('border-[#E5484D]', 'ring-2', 'ring-[#E5484D]/35');
      setTimeout(function () {
        card.classList.remove('border-[#E5484D]', 'ring-2', 'ring-[#E5484D]/35');
      }, 1400);
    }
    setTimeout(function () {
      if ($('login-email')) $('login-email').focus();
    }, 180);
  }

  function renderAuthGate() {
    const loggedIn = !!(state.session && state.session.email);
    if (loggedIn) {
      $('login-gate').classList.add('hidden');
      $('studio-header').classList.remove('hidden');
      $('studio-main').classList.remove('hidden');
      $('header-user-email').textContent = state.session.email;
      renderRecentAutopilotStrip();
    } else {
      $('login-gate').classList.remove('hidden');
      $('studio-header').classList.add('hidden');
      $('studio-main').classList.add('hidden');
      $('header-user-email').textContent = '';
      renderRecentEmails();
    }
  }

  function completeLogin(session) {
    try {
      localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(session));
    } catch {}
    saveAccountDirectory(session);
    const nextCfg = loadConfig(session.email);
    if (!nextCfg.googleClientId && state.config.googleClientId) nextCfg.googleClientId = state.config.googleClientId;
    if (!nextCfg.geminiApiKey && state.config.geminiApiKey) nextCfg.geminiApiKey = state.config.geminiApiKey;
    state.session = session;
    state.config = nextCfg;
    state.project = loadProject(session.email);
    state.history = loadHistory(session.email, state.project);
    state.renderResult = null;
    renderAuthGate();
    syncAutopilotInputs();
    updateHeaderYouTubeStatus();
    setView('autopilot');
    if (state.project && state.project.id) {
      const targetId = state.project.id;
      void Promise.all([
        hydrateMediaFromVaultStatic(state.project),
        loadRenderFromVaultStatic(targetId),
      ]).then(function (pair) {
        if (!state.project || state.project.id !== targetId) return;
        if (pair[0]) state.project = pair[0];
        if (pair[1]) state.renderResult = pair[1];
        if (state.view === 'editor') renderEditor();
        if (state.view === 'export') renderExportView();
        renderRecentAutopilotStrip();
      });
    }
    showNotice(
      'success',
      state.history.length
        ? 'Selamat datang kembali, ' + session.email + '. ' + state.history.length + ' proyek tersimpan siap dilanjutkan.'
        : 'Selamat datang, ' + session.email + '. Ruang kerja lokal Anda siap digunakan.'
    );
  }

  function logoutSession() {
    try {
      localStorage.removeItem(STORAGE_SESSION_KEY);
    } catch {}
    state.session = null;
    state.youtubeToken = null;
    state.youtubeChannel = null;
    state.config = loadConfig(null);
    state.history = [];
    state.renderResult = null;
    renderAuthGate();
  }

  function setLoginError(msg) {
    const el = $('login-error');
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  function launchGoogleOAuth(cidOverride) {
    const cid = (cidOverride || state.config.googleClientId || '').trim();
    if (!cid) {
      if ($('login-google-setup')) $('login-google-setup').classList.remove('hidden');
      if ($('inline-google-client-id')) $('inline-google-client-id').value = state.config.googleClientId || '';
      return;
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      setLoginError('Skrip Google Identity Services belum siap. Gunakan daftar akun cepat di bawah atau muat ulang halaman.');
      return;
    }
    setLoginError('');
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: cid,
      scope: 'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
      callback: async function (resp) {
        if (resp.error || !resp.access_token) {
          setLoginError('Login Google Gmail dibatalkan atau gagal.');
          return;
        }
        try {
          const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: 'Bearer ' + resp.access_token },
          });
          const p = await r.json();
          if (!p || !p.email) throw new Error('Email Google tidak terbaca.');
          completeLogin({
            email: String(p.email).toLowerCase(),
            name: p.name || String(p.email).split('@')[0],
            provider: 'google',
            loggedInAt: new Date().toISOString(),
          });
        } catch (err) {
          setLoginError(err && err.message ? err.message : 'Gagal membaca profil Google.');
        }
      },
    });
    client.requestAccessToken({ prompt: 'select_account' });
  }

  function init() {
    const bgImg = $('login-backdrop-img');
    const bgFallback = $('login-backdrop-fallback');
    if (bgImg && bgFallback) {
      bgImg.onerror = function () {
        bgImg.classList.add('hidden');
        bgFallback.classList.remove('hidden');
        bgFallback.classList.add('flex');
      };
    }
    if ($('login-email')) {
      $('login-email').oninput = function () {
        const fBtn = $('btn-login-floating');
        if (fBtn) {
          fBtn.textContent = EMAIL_REGEX.test($('login-email').value.trim().toLowerCase())
            ? 'Masuk Sekarang'
            : 'Log In Studio';
        }
      };
    }
    $('login-form').onsubmit = function (e) {
      e.preventDefault();
      const email = $('login-email').value.trim().toLowerCase();
      if (!EMAIL_REGEX.test(email)) {
        setLoginError('Masukkan alamat email yang valid (contoh: nama@gmail.com).');
        return;
      }
      setLoginError('');
      const name = $('login-name').value.trim() || email.split('@')[0] || 'Kreator';
      completeLogin({
        email: email,
        name: name,
        provider: email.endsWith('@gmail.com') ? 'google' : 'email',
        loggedInAt: new Date().toISOString(),
      });
    };
    $('btn-login-open-settings').onclick = openSettings;
    if ($('btn-login-nav-settings')) $('btn-login-nav-settings').onclick = openSettings;
    if ($('btn-login-header')) $('btn-login-header').onclick = focusOrSubmitLogin;
    if ($('btn-login-hero-start')) $('btn-login-hero-start').onclick = focusOrSubmitLogin;
    if ($('btn-login-floating')) $('btn-login-floating').onclick = focusOrSubmitLogin;
    $('btn-login-google').onclick = function () { launchGoogleOAuth(); };
    if ($('btn-close-google-setup')) {
      $('btn-close-google-setup').onclick = function () {
        $('login-google-setup').classList.add('hidden');
      };
    }
    if ($('btn-google-setup-settings')) $('btn-google-setup-settings').onclick = openSettings;
    if ($('login-google-setup')) {
      $('login-google-setup').onsubmit = function (e) {
        e.preventDefault();
        const cid = ($('inline-google-client-id').value || '').trim();
        if (!cid) return;
        state.config.googleClientId = cid;
        saveConfig();
        $('login-google-setup').classList.add('hidden');
        launchGoogleOAuth(cid);
      };
    }
    $('btn-logout-email').onclick = logoutSession;

    document.querySelectorAll('[data-view-nav]').forEach(function (btn) {
      btn.onclick = function () { setView(btn.getAttribute('data-view-nav')); };
    });
    $('brand-home').onclick = function () { setView('autopilot'); };
    $('btn-goto-editor').onclick = function () { setView('editor'); };
    if ($('btn-new-project-top')) $('btn-new-project-top').onclick = startNewProject;
    if ($('btn-history-new-project')) $('btn-history-new-project').onclick = startNewProject;
    if ($('history-search')) $('history-search').oninput = renderHistoryView;
    if ($('history-series-filter')) $('history-series-filter').onchange = renderHistoryView;
    if ($('btn-detach-series')) {
      $('btn-detach-series').onclick = function () {
        state.project.seriesName = '';
        state.project.episodeNumber = 1;
        state.project.previousEpisodeSummary = '';
        saveProject();
        syncAutopilotInputs();
      };
    }
    if ($('auto-series-name')) {
      $('auto-series-name').oninput = function (e) {
        state.project.seriesName = e.target.value;
        saveProject();
        syncAutopilotInputs();
      };
    }
    if ($('auto-episode-num')) {
      $('auto-episode-num').oninput = function (e) {
        state.project.episodeNumber = Math.max(1, Number(e.target.value) || 1);
        saveProject();
        syncAutopilotInputs();
      };
    }
    $('btn-open-settings').onclick = openSettings;
    $('btn-close-settings').onclick = function () {
      $('settings-modal').classList.add('hidden');
      $('settings-modal').classList.remove('flex');
    };
    $('settings-form').onsubmit = function (e) {
      e.preventDefault();
      state.config.geminiApiKey = $('cfg-gemini-key').value.trim();
      state.config.geminiModel = $('cfg-gemini-model').value || 'gemini-4-hydrogen';
      state.config.googleClientId = $('cfg-google-client-id').value.trim();
      if ($('cfg-eleven-key')) state.config.elevenLabsApiKey = $('cfg-eleven-key').value.trim();
      if ($('cfg-tts-provider')) state.config.ttsProvider = $('cfg-tts-provider').value || 'gemini-tts';
      saveConfig();
      $('settings-modal').classList.add('hidden');
      $('settings-modal').classList.remove('flex');
      syncAutopilotInputs();
      showNotice('success', 'Pengaturan Layanan & Key disimpan ke browser.');
    };
    $('btn-export-config').onclick = function () {
      const b = new Blob([JSON.stringify({ app: 'Free AI Video Studio', config: state.config }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = 'free-ai-video-studio-config.json';
      a.click();
    };
    $('input-import-config').onchange = async function (e) {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const d = JSON.parse(await f.text());
        const merged = { ...DEFAULT_CONFIG, ...(d.config || d) };
        merged.geminiModel = normalizeFreeGeminiModel(merged.geminiModel);
        state.config = merged;
        saveConfig();
        openSettings();
      } catch {
        showNotice('error', 'File JSON tidak valid.');
      }
    };
    $('btn-reset-keys').onclick = function () {
      state.config = { ...DEFAULT_CONFIG };
      saveConfig();
      openSettings();
    };

    document.querySelectorAll('[data-sample-idx]').forEach(function (btn) {
      btn.onclick = function () {
        state.project.topic = STARTER_TOPICS[Number(btn.getAttribute('data-sample-idx'))] || '';
        $('auto-topic').value = state.project.topic;
        saveProject();
      };
    });

    $('auto-preset-shorts45').onclick = function () {
      state.project.aspectRatio = '9:16';
      state.project.targetDurationSec = 45;
      saveProject();
      syncAutopilotInputs();
    };
    $('auto-preset-yt90').onclick = function () {
      state.project.aspectRatio = '16:9';
      state.project.targetDurationSec = 90;
      saveProject();
      syncAutopilotInputs();
    };
    $('auto-preset-shorts30').onclick = function () {
      state.project.aspectRatio = '9:16';
      state.project.targetDurationSec = 30;
      saveProject();
      syncAutopilotInputs();
    };
    document.querySelectorAll('[data-quick-preset]').forEach(function (btn) {
      btn.onclick = function () {
        const parts = String(btn.getAttribute('data-quick-preset') || '9:16|60').split('|');
        state.project.aspectRatio = parts[0] === '16:9' ? '16:9' : '9:16';
        state.project.targetDurationSec = Number(parts[1]) || 60;
        if ($('static-format-pill')) {
          $('static-format-pill').textContent = state.project.aspectRatio + ' · ' + state.project.targetDurationSec + ' detik';
        }
        saveProject();
        syncAutopilotInputs();
      };
    });
    function syncThemeSwatchRings(activeTheme) {
      document.querySelectorAll('[data-theme-swatch]').forEach(function (el) {
        var isSel = el.getAttribute('data-theme-swatch') === activeTheme;
        el.setAttribute('aria-pressed', isSel ? 'true' : 'false');
        el.className = 'h-3.5 w-3.5 rounded-full ' + (isSel ? 'ring-2 ring-white scale-110' : 'opacity-65 hover:opacity-100');
        var id = el.getAttribute('data-theme-swatch');
        el.style.backgroundColor =
          id === 'crimson' ? '#E5484D' : id === 'emerald' ? '#10B981' : id === 'amber' ? '#F59E0B' : '#3B82F6';
      });
    }
    syncThemeSwatchRings(document.documentElement.getAttribute('data-studio-theme') || 'cobalt');
    document.querySelectorAll('[data-theme-swatch]').forEach(function (btn) {
      btn.onclick = function () {
        var t = btn.getAttribute('data-theme-swatch') || 'cobalt';
        document.documentElement.setAttribute('data-studio-theme', t);
        try { localStorage.setItem('faivs_studio_theme_v1', t); } catch {}
        syncThemeSwatchRings(t);
      };
    });
    document.querySelectorAll('[data-static-brain]').forEach(function (btn) {
      btn.onclick = function () {
        document.querySelectorAll('[data-static-brain]').forEach(function (other) {
          other.className = 'rounded-lg border border-white/10 bg-[#0B0E14] p-2.5 text-left text-xs text-[#9AA4B2] hover:text-white';
        });
        btn.className = 'rounded-lg border border-[#E5484D] bg-[#181E2C] p-2.5 text-left text-xs text-white';
      };
    });
    if ($('btn-static-fact-sync')) {
      $('btn-static-fact-sync').onclick = async function () {
        const topic = ($('auto-topic') && $('auto-topic').value || '').trim();
        if (!topic || topic.length < 2) {
          showNotice('warning', 'Masukkan topik terlebih dahulu untuk dicek faktanya.');
          return;
        }
        const logEl = $('auto-log');
        if (logEl) {
          logEl.classList.remove('hidden');
          logEl.textContent = 'Menyelaraskan fakta web (Standar Gemini · ChatGPT · Claude)...';
        }
        try {
          const res = await fetch('/api/search/multi', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: topic, originalTopic: topic, language: state.project.language || 'Bahasa Indonesia' }),
          });
          if (res.ok) {
            const data = await res.json();
            const box = $('static-fact-sync-box');
            const badge = $('static-fact-score-badge');
            const list = $('static-fact-list');
            if (box) box.classList.remove('hidden');
            if (badge) {
              const stdCount = Array.isArray(data.consensusStandardsPassed) ? data.consensusStandardsPassed.length : 0;
              badge.textContent = 'Sinkron ' + (data.strictSyncScore || 0) + '% · ' + stdCount + '/3 Standar';
            }
            if (list && Array.isArray(data.verifiedFacts) && data.verifiedFacts.length > 0) {
              list.innerHTML = data.verifiedFacts.slice(0, 3).map(function (vf) {
                const tags = vf.citationTags && vf.citationTags.length ? ' [' + vf.citationTags.join(', ') + ']' : '';
                return '<li class="leading-relaxed">• ' + escapeHtml(vf.text + tags) + '</li>';
              }).join('');
            } else if (list && Array.isArray(data.keyFacts)) {
              list.innerHTML = data.keyFacts.slice(0, 3).map(function (f) {
                return '<li class="leading-relaxed">• ' + escapeHtml(f) + '</li>';
              }).join('');
            }
            if (logEl) {
              logEl.textContent = 'Fakta sinkron (' + (data.strictSyncScore || 0) + '% · ' + (data.corroboratedFactCount || 0) + ' terkoroborasi): ' + ((data.keyFacts && data.keyFacts.length) || 0) + ' fakta terverifikasi.';
            }
          }
        } catch {
          showNotice('warning', 'Gunakan server penuh untuk riset multi-engine real-time.');
        }
      };
    }
    $('btn-toggle-advanced').onclick = function () {
      const panel = $('auto-advanced-panel');
      const hidden = panel.classList.toggle('hidden');
      $('btn-toggle-advanced').textContent = hidden
        ? '+ Pengaturan Lanjutan (Gaya Visual, Musik, Bahasa)'
        : '- Sembunyikan Pengaturan Lanjutan';
    };
    $('auto-duration').onchange = function (e) { state.project.targetDurationSec = Number(e.target.value); saveProject(); };
    $('auto-style').onchange = function (e) { state.project.visualStyle = e.target.value; saveProject(); };
    $('auto-music').onchange = function (e) { state.project.musicMood = e.target.value; saveProject(); };
    $('auto-tone').onchange = function (e) { state.project.tone = e.target.value; saveProject(); };
    $('auto-lang').onchange = function (e) { state.project.language = e.target.value; saveProject(); };
    if ($('auto-transition')) {
      $('auto-transition').onchange = function (e) { state.project.transitionStyle = e.target.value; saveProject(); };
    }

    $('btn-run-autopilot').onclick = runAutopilot;
    $('btn-cancel-autopilot').onclick = function () { if (state.abortFn) state.abortFn(); };

    document.querySelectorAll('[data-editor-tab]').forEach(function (btn) {
      btn.onclick = function () {
        const tab = Number(btn.getAttribute('data-editor-tab'));
        document.querySelectorAll('.editor-stage-panel').forEach(function (p) { p.classList.add('hidden'); });
        $('editor-stage-' + tab).classList.remove('hidden');
        document.querySelectorAll('.editor-tab-btn').forEach(function (b) {
          b.className = Number(b.getAttribute('data-editor-tab')) === tab
            ? 'editor-tab-btn rounded-lg bg-[#E5484D] px-3.5 py-2 text-xs font-medium text-white'
            : 'editor-tab-btn rounded-lg px-3.5 py-2 text-xs font-medium text-[#9AA4B2] hover:text-white';
        });
      };
    });

    $('btn-manual-template').onclick = function () {
      const fb = buildViralFallback(state.project.topic, state.project.aspectRatio, state.project.targetDurationSec);
      state.project.scenes = fb.scenes;
      state.project.hookHeadline = fb.hookHeadline;
      state.project.thumbnailText = fb.thumbnailText;
      state.project.ctaText = fb.ctaText;
      saveProject();
      renderEditor();
    };
    $('btn-add-scene').onclick = function () {
      state.project.scenes.push({ id: 'sc-' + Date.now(), role: 'body', title: 'Scene Baru', narration: '', durationSec: 6 });
      saveProject();
      renderEditor();
    };
    $('btn-rerender-manual').onclick = async function () {
      let unlockedCtx;
      try {
        unlockedCtx = new AudioContext();
        if (unlockedCtx.state === 'suspended') unlockedCtx.resume().catch(function () {});
      } catch {}
      state.project.thumbnailDataUrl = await buildHighCtrThumbnail();
      state.renderResult = await renderVideoCanvas($('manual-render-canvas'), undefined, unlockedCtx);
      void saveRenderToVaultStatic(state.project.id, state.renderResult);
      saveProject();
      setView('export');
    };

    $('btn-save-video').onclick = function () {
      if (!state.renderResult) return;
      const a = document.createElement('a');
      a.href = state.renderResult.url;
      a.download = 'free-ai-video-studio.webm';
      a.click();
    };
    $('btn-save-thumb').onclick = function () {
      if (!state.project.thumbnailDataUrl) return;
      const a = document.createElement('a');
      a.href = state.project.thumbnailDataUrl;
      a.download = 'youtube-thumbnail.jpg';
      a.click();
    };
    $('btn-regen-thumb').onclick = async function () {
      state.project.thumbnailText = $('export-thumb-text').value;
      state.project.thumbnailDataUrl = await buildHighCtrThumbnail();
      saveProject();
      renderExportView();
    };
    $('btn-push-youtube').onclick = pushToYouTube;

    const STATIC_VOICE_SAMPLES = {
      id: 'Selamat datang di studio video AI. Pratinjau suara multi-bahasa real-time siap diuji.',
      en: 'Welcome to the AI video studio. This real-time multilingual voice preview sounds crisp and natural.',
      ar: 'مرحباً بكم في استوديو الفيديو الذكي. هذه معاينة مباشرة للصوت بجودة واضحة.',
      ja: 'AIビデオスタジオへようこそ。リアルタイム音声プレビューで自然な発音を確認できます。',
      ko: 'AI 비디오 스튜디오에 오신 것을 환영합니다. 실시간 음성 미리듣기로 톤을 바로 확인해 보세요.',
      zh: '欢迎来到智能视频工作室。通过实时语音试听，您可以立即确认清晰自然的旁白效果。',
      es: 'Bienvenido al estudio de video con IA. Esta vista previa en tiempo real muestra la claridad de la voz.',
    };

    function populateStaticWebVoices() {
      if (!('speechSynthesis' in window) || !$('select-voice')) return;
      const list = window.speechSynthesis.getVoices() || [];
      state.voices = list;
      const sel = $('select-voice');
      sel.innerHTML = list.length
        ? list.map(function (v) {
            return '<option value="' + escapeHtml(v.voiceURI) + '">' + escapeHtml(v.name + ' (' + v.lang + ')') + '</option>';
          }).join('')
        : '<option value="">Suara default sistem</option>';
      if (!state.voiceURI && list[0]) state.voiceURI = list[0].voiceURI;
      if (state.voiceURI) sel.value = state.voiceURI;
    }

    function stopStaticPreview() {
      if (state.previewAudio) {
        try { state.previewAudio.pause(); } catch {}
        state.previewAudio = null;
      }
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      if ($('btn-stop-speech')) $('btn-stop-speech').classList.add('hidden');
      if ($('preview-voice-status')) $('preview-voice-status').textContent = 'Pratinjau dihentikan.';
    }

    populateStaticWebVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = populateStaticWebVoices;
    }
    if ($('select-gemini-voice')) {
      $('select-gemini-voice').value = state.geminiVoice;
      $('select-gemini-voice').onchange = function (e) { state.geminiVoice = e.target.value || 'Kore'; };
    }
    if ($('select-eleven-voice')) {
      $('select-eleven-voice').value = state.elevenLabsVoiceId;
      $('select-eleven-voice').onchange = function (e) { state.elevenLabsVoiceId = e.target.value; };
    }
    if ($('select-voice')) {
      $('select-voice').onchange = function (e) { state.voiceURI = e.target.value; };
    }
    if ($('range-rate')) {
      $('range-rate').oninput = function (e) {
        state.rate = Number(e.target.value) || 1;
        if ($('label-rate')) $('label-rate').textContent = state.rate.toFixed(2) + 'x';
      };
    }
    if ($('preview-voice-text') && !$('preview-voice-text').value) {
      $('preview-voice-text').value = STATIC_VOICE_SAMPLES.id;
    }
    document.querySelectorAll('[data-voice-sample]').forEach(function (btn) {
      btn.onclick = function () {
        const code = btn.getAttribute('data-voice-sample') || 'id';
        if ($('preview-voice-text')) $('preview-voice-text').value = STATIC_VOICE_SAMPLES[code] || STATIC_VOICE_SAMPLES.id;
      };
    });
    if ($('btn-preview-voice-realtime')) {
      $('btn-preview-voice-realtime').onclick = async function () {
        stopStaticPreview();
        const txt = (($('preview-voice-text') && $('preview-voice-text').value) || '').trim();
        if (!txt) return showNotice('warning', 'Masukkan teks pratinjau suara terlebih dahulu.');
        const statusEl = $('preview-voice-status');
        if ($('btn-stop-speech')) $('btn-stop-speech').classList.remove('hidden');
        try {
          let blob = null;
          let label = '';
          if (state.config.ttsProvider === 'elevenlabs' && state.config.elevenLabsApiKey) {
            if (statusEl) statusEl.textContent = 'Menyiapkan pratinjau ElevenLabs...';
            blob = await tryElevenLabsTtsStatic(txt.slice(0, 240), state.elevenLabsVoiceId);
            label = 'ElevenLabs Studio';
          } else if (state.config.geminiApiKey) {
            if (statusEl) statusEl.textContent = 'Menyiapkan pratinjau Gemini AI (' + state.geminiVoice + ')...';
            blob = await tryFreeGeminiTts(txt.slice(0, 240), state.geminiVoice);
            label = 'Gemini AI (' + state.geminiVoice + ')';
          }
          if (blob) {
            const url = URL.createObjectURL(blob);
            const aud = new Audio(url);
            state.previewAudio = aud;
            aud.onended = function () {
              URL.revokeObjectURL(url);
              if (statusEl) statusEl.textContent = 'Pratinjau selesai (' + label + ').';
              if ($('btn-stop-speech')) $('btn-stop-speech').classList.add('hidden');
            };
            if (statusEl) statusEl.textContent = 'Memutar real-time: ' + label;
            await aud.play();
            return;
          }
          if ('speechSynthesis' in window) {
            const u = new SpeechSynthesisUtterance(txt);
            const match = state.voices.find(function (v) { return v.voiceURI === state.voiceURI; });
            if (match) u.voice = match;
            u.rate = state.rate || 1;
            u.onend = function () {
              if (statusEl) statusEl.textContent = 'Pratinjau selesai (Web Speech).';
              if ($('btn-stop-speech')) $('btn-stop-speech').classList.add('hidden');
            };
            if (statusEl) statusEl.textContent = 'Memutar real-time: Web Speech Browser';
            window.speechSynthesis.speak(u);
          }
        } catch {
          if (statusEl) statusEl.textContent = 'Gagal memutar pratinjau suara.';
        }
      };
    }
    if ($('btn-preview-all-speech')) {
      $('btn-preview-all-speech').onclick = function () {
        stopStaticPreview();
        if (!('speechSynthesis' in window) || !state.project.scenes.length) return;
        if ($('btn-stop-speech')) $('btn-stop-speech').classList.remove('hidden');
        state.project.scenes.forEach(function (sc) {
          if (!sc.narration || !sc.narration.trim()) return;
          const u = new SpeechSynthesisUtterance(sc.narration);
          const match = state.voices.find(function (v) { return v.voiceURI === state.voiceURI; });
          if (match) u.voice = match;
          u.rate = state.rate || 1;
          window.speechSynthesis.speak(u);
        });
      };
    }
    if ($('btn-stop-speech')) {
      $('btn-stop-speech').onclick = stopStaticPreview;
    }

    renderAuthGate();
    updateHeaderYouTubeStatus();
    setView('autopilot');

    if (state.session && state.project && state.project.id) {
      void Promise.all([
        hydrateMediaFromVaultStatic(state.project),
        loadRenderFromVaultStatic(state.project.id),
      ]).then(function (pair) {
        if (pair[0]) state.project = pair[0];
        if (pair[1]) state.renderResult = pair[1];
        if (state.view === 'editor') renderEditor();
        if (state.view === 'export') renderExportView();
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
