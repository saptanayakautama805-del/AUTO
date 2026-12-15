# Free AI Video Studio

Aplikasi web statis **100% client-side** (tanpa backend berbayar) untuk membuat video YouTube/Shorts dari ide hingga publikasi langsung menggunakan **Gemini Free Tier**, **Web Speech API**, **HTML5 Canvas + MediaRecorder**, dan **YouTube Data API v3**.

---

## Struktur File Siap GitHub Pages

Gunakan isi folder `github-pages/` (atau letakkan langsung di root repository GitHub Anda) yang memakai path relatif `./`:

- `index.html` — Antarmuka 5 tahap berbasis Dark Mode + Tailwind CSS CDN + Google Identity Services.
- `style.css` — Token tema gelap, gaya navigasi aktif, dan scrollbar studio.
- `app.js` — Seluruh logika 5 tahap (Ideation, Voiceover, Storyboard Visuals, Canvas Video Assembly, YouTube SEO & Resumable Upload) + penyimpanan aman di `localStorage`.
- `README.md` — Panduan setup OAuth 2.0 gratis, deploy GitHub Pages, dan batas kuota gratis.

> **Keamanan Zero Hardcoded Secrets:** Aplikasi ini tidak menyimpan API Key atau OAuth Client ID di dalam kode sumber. Seluruh kredensial dimasukkan melalui tombol **Settings (Free Mode)** dan hanya disimpan di `localStorage` browser Anda (tersedia fitur **Export/Import Config (.json)** dan **Reset/Clear Keys**).

---

## Cara Deploy Gratis ke GitHub Pages

1. Ubah nama repository `AUTO` Anda (atau buat repository baru) di GitHub menjadi **`Aivideo.github.io`**.
2. Salin `index.html`, `style.css`, `app.js`, dan `README.md` ke root repository tersebut, lalu `git push` ke branch `main`.
3. Buka **Settings → Pages** pada repository GitHub Anda.
4. Di bagian **Build and deployment**, pilih **Source: Deploy from a branch**, lalu pilih branch `main` dan folder `/ (root)`, klik **Save**.
5. Tunggu ~1 menit hingga URL GitHub Pages aktif di:
   `https://saptanayakautama805-del.github.io/Aivideo.github.io/`
   *(Catatan: apabila Anda ingin domain root `https://Aivideo.github.io/`, buat GitHub Organization bernama `Aivideo` dan tempatkan repository `Aivideo.github.io` di dalamnya).*

---

## Cara Membuat OAuth 2.0 Client ID Gratis di Google Cloud Console

Agar aplikasi dapat login ke akun Google Anda dan mengunggah video langsung ke YouTube tanpa server:

1. Buka [Google Cloud Console](https://console.cloud.google.com/) menggunakan akun Google Anda.
   > **Penting (Anti-Billing):** Jangan mengaktifkan **Cloud Billing** atau memasukkan kartu kredit jika hanya ingin memakai kuota gratis YouTube Data API & Gemini Free Tier.
2. Buat proyek baru (misal: `Free AI Video Studio`).
3. Aktifkan API:
   - Buka menu **APIs & Services → Library**.
   - Cari **YouTube Data API v3**, lalu klik **Enable**.
4. Konfigurasi **OAuth consent screen**:
   - Buka **APIs & Services → OAuth consent screen**.
   - Pilih **External**, klik **Create**.
   - Isi **App name** (`Free AI Video Studio`), **User support email**, dan **Developer contact email**.
   - Di langkah **Scopes**, tambahkan 2 scope berikut:
     - `https://www.googleapis.com/auth/youtube.upload`
     - `https://www.googleapis.com/auth/youtube.readonly`
   - Di langkah **Test users**, tambahkan alamat email Gmail / akun YouTube Anda sendiri (wajib selama aplikasi berstatus *Testing* agar bisa login tanpa verifikasi publik berbayar).
5. Buat **OAuth 2.0 Client ID**:
   - Buka **APIs & Services → Credentials → + CREATE CREDENTIALS → OAuth client ID**.
   - Pilih **Application type: Web application**.
   - Pada bagian **Authorized JavaScript origins**, daftarkan URL tempat aplikasi berjalan **tanpa trailing slash `/`**, misalnya:
     - Untuk GitHub Pages Anda: `https://saptanayakautama805-del.github.io`
     - Untuk testing lokal: `http://localhost:3000` atau `http://127.0.0.1:5500`
   - Kosongkan *Authorized redirect URIs* (karena alur Google Identity Services menggunakan token popup sisi klien).
   - Klik **Create**, lalu salin **Client ID** (`...apps.googleusercontent.com`) dan tempel ke menu **Settings (Free Mode)** di aplikasi.

---

## Cara Mendapatkan Gemini API Key Gratis (Tanpa Billing)

1. Buka [Google AI Studio](https://aistudio.google.com/apikey).
2. Klik **Create API Key** pada proyek tanpa Cloud Billing.
3. Salin API Key dan masukkan ke menu **Settings (Free Mode)** di aplikasi.
4. Aplikasi memprioritaskan model free-tier seperti `gemini-3.8-flash` dan `gemini-3.6-flash`.

---

## Batas Kuota Gratis (Free Tier Limits)

1. **Gemini API (Free Tier Google AI Studio)**
   - Memiliki batas permintaan per menit (RPM) dan per hari (RPD) yang dapat berubah mengikuti kebijakan Google AI Studio.
   - Jika muncul error **HTTP 429 (Resource Exhausted)**:
     - Tunggu 30–60 detik sebelum mencoba kembali, atau
     - Pindah ke model free-tier alternatif di menu **Settings (Free Mode)**, atau
     - Gunakan tombol **Buat Template Manual** dan fitur edit/upload manual di setiap tahap agar produksi video tetap berjalan tanpa kuota API.
   - *Catatan privasi Free Tier:* Pada tier gratis Google AI Studio, prompt dapat ditinjau sesuai ketentuan layanan Google—jangan masukkan data rahasia atau sensitif.

2. **YouTube Data API v3**
   - Kuota gratis default: **10.000 unit per hari** per proyek Google Cloud.
   - Operasi `videos.insert` (upload 1 video) menghabiskan sekitar **1.600 unit** (sekitar **6 kali upload video per hari** pada kuota gratis).
   - Operasi `channels.list` (membaca profil channel) menghabiskan **1 unit**.
   - Selama aplikasi OAuth berada di status **Testing**, video yang diunggah tetap aman di mode **Private** (default) atau **Unlisted** untuk akun Test User Anda.

3. **Tahap Voiceover, Visual & Rendering**
   - **Web Speech API**, **Rekam Mikrofon**, **Upload Audio/Gambar Manual**, dan **HTML5 Canvas + MediaRecorder** berjalan 100% lokal di browser tanpa batas kuota harian.
