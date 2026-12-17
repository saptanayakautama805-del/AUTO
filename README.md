# Free AI Video Studio

Suite produksi video AI & Auto-Clipper **100% BYOK (Bring Your Own Key)** tanpa database atau kunci pengembang tertanam. Tersedia dalam dua mode deploy: **Mode Server Full-Stack (Node.js + Express + FFmpeg)** untuk Edge Neural TTS tanpa key & transcode format video eksotis, serta **Mode Statis 100% Client-Side** untuk hosting gratis di GitHub Pages, Vercel, atau Netlify.

---

## Fitur Utama (Edisi 2026)

1. **Autopilot FYP 1-Klik & Editor 5 Tahap**:
   - **Tahap 1 — Ide, Riset & Naskah**: Integrasi Gemini 2026 (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemini-2.5-flash`), riset referensi Web/Wikipedia, serta generator template lokal 0 kuota.
   - **Tahap 2 — Studio Voiceover Multi-Bahasa**: Edge Neural TTS (0 API Key di mode server), ElevenLabs Ultra-Natural Studio, Gemini 3.8 / 2.5 Flash TTS (24+ bahasa), Rekam Mikrofon, VoiceRSS, Hugging Face, dan Web Speech + **Audio FX Mastering** (Reverb, Studio EQ, Auto-Ducking BGM).
   - **Tahap 3 — Visual, Video B-Roll & Transisi**: Gambar AI + proxy anti-CORS, upload gambar/video lokal persisten di IndexedDB, Ken Burns motion, serta transisi antar-adegan (*Smooth Fade*, *Slide*, *Wipe*, *Zoom Punch*).
   - **Tahap 4 — Assembly Canvas + MediaRecorder**: Subtitle Karaoke & Hormozi Word-Pop presisi waktu audio, Color Grading sinematik, pratinjau **Safe-Zone Shorts/Reels/16:9**, watermark channel, dan ekspor `.srt`.
   - **Tahap 5 — SEO & Direct Upload YouTube**: Generator judul/deskripsi/chapters otomatis + Upload Resumable langsung ke YouTube Data API v3 + Thumbnail High-CTR.
2. **AI Auto-Clipper Studio**:
   - Mendukung file video besar (hingga 2–4 GB lokal di browser) + auto-transcode MKV/AVI/FLV/MOV via FFmpeg di mode server.
   - Deteksi momen viral 4-dimensi (*Hook, Flow, Engagement, Trend*), Auto-Reframe wajah 9:16 (*Auto-Track, Fit+Blur, Split Screen*), efek viral, dan subtitle Hormozi.
3. **White-Label & Siap Jual Putus**:
   - Tanpa kunci rahasia tertanam (*Zero Hardcoded Secrets*), kredensial tersimpan lokal di `localStorage` pengguna akhir, mendukung multi-tema aksen studio, serta ekspor langsung paket statis 4 file (`index.html`, `style.css`, `app.js`, `README.md`).

---

## Cara Deploy Gratis ke GitHub Pages (Mode Statis)

1. Gunakan isi folder `public/github-pages/` (atau gunakan tombol **Export Paket GitHub Pages** di footer aplikasi untuk push otomatis ke akun GitHub Anda).
2. Buka **Settings → Pages** pada repository GitHub Anda.
3. Pada **Build and deployment**, pilih **Source: Deploy from a branch**, pilih branch `main` dan folder `/ (root)`, lalu klik **Save**.
4. Tunggu ~1 menit hingga URL GitHub Pages aktif.

---

## Cara Menjalankan Mode Full-Stack (Node.js + FFmpeg)

```bash
npm install
npm run build
npm start
```

Mode server mengaktifkan:
- `/api/tts` & `/api/tts/edge` — Edge Neural TTS gratis tanpa API Key.
- `/api/tts/elevenlabs` & `/api/tts/elevenlabs/voices` — Proxy ElevenLabs Studio dengan API Key milik pengguna dari header.
- `/api/video/transcode` — Konversi MKV/AVI/FLV/WMV ke MP4 lewat FFmpeg lokal.
- `/api/image-proxy` — Proxy gambar eksternal agar bebas blokir CORS saat render Canvas.

---

## Setup OAuth 2.0 & Gemini API Key Gratis (Tanpa Billing)

1. **Gemini API Key**: Buat gratis di [Google AI Studio](https://aistudio.google.com/apikey) pada proyek tanpa Cloud Billing, lalu tempel ke menu **Settings**.
2. **YouTube Upload (OAuth 2.0)**:
   - Buka [Google Cloud Console](https://console.cloud.google.com/) → Aktifkan **YouTube Data API v3**.
   - Konfigurasi **OAuth consent screen** (*External*) dengan scope `youtube.upload` dan `youtube.readonly`, lalu tambahkan email akun Anda di **Test users**.
   - Buat **OAuth client ID** bertipe **Web application**, masukkan domain aplikasi Anda di **Authorized JavaScript origins** (tanpa trailing slash `/`), lalu tempel Client ID ke **Settings**.
