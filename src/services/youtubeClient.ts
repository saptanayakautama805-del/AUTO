import { PrivacyStatus, YouTubeChannel, YouTubeUploadResult } from '../types/studio';

const YOUTUBE_SCOPES =
  'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GoogleTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GoogleTokenClient;
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export function isGsiLoaded(): boolean {
  return Boolean(window.google?.accounts?.oauth2?.initTokenClient);
}

export async function waitForGsi(timeoutMs = 5000): Promise<boolean> {
  if (isGsiLoaded()) return true;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 150));
    if (isGsiLoaded()) return true;
  }
  return false;
}

export async function connectYouTubeAccount(clientId: string): Promise<{
  accessToken: string;
  expiresIn: number;
  channel: YouTubeChannel;
}> {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error(
      'Google OAuth 2.0 Client ID belum diisi. Buka "Settings (Free Mode)" dan masukkan Client ID Anda.'
    );
  }

  const ready = await waitForGsi(6000);
  if (!ready || !window.google?.accounts?.oauth2) {
    throw new Error(
      'Skrip Google Identity Services belum termuat. Pastikan koneksi internet aktif dan tidak diblokir ad-blocker.'
    );
  }

  const tokenData = await new Promise<{ accessToken: string; expiresIn: number }>((resolve, reject) => {
    const tokenClient = window.google!.accounts!.oauth2!.initTokenClient({
      client_id: cleanClientId,
      scope: YOUTUBE_SCOPES,
      callback: (resp: GoogleTokenResponse) => {
        if (resp.error) {
          reject(new Error(`OAuth gagal: ${resp.error_description || resp.error}`));
          return;
        }
        if (!resp.access_token) {
          reject(new Error('Token akses YouTube tidak diterima dari Google.'));
          return;
        }
        resolve({
          accessToken: resp.access_token,
          expiresIn: Number(resp.expires_in) || 3600,
        });
      },
      error_callback: (err) => {
        reject(
          new Error(
            err?.message ||
              'Popup login Google ditutup atau origin domain belum didaftarkan di Google Cloud Console (Authorized JavaScript origins).'
          )
        );
      },
    });

    tokenClient.requestAccessToken({ prompt: 'consent' });
  });

  const channel = await fetchMyYouTubeChannel(tokenData.accessToken);
  return {
    accessToken: tokenData.accessToken,
    expiresIn: tokenData.expiresIn,
    channel,
  };
}

export async function fetchMyYouTubeChannel(accessToken: string): Promise<YouTubeChannel> {
  const res = await fetch(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      msg = err?.error?.message || msg;
    } catch {
      // Ignore parse failure
    }
    throw new Error(`Gagal membaca profil channel YouTube: ${msg}`);
  }

  const data = await res.json();
  const item = data?.items?.[0];
  if (!item) {
    throw new Error(
      'Akun Google ini belum memiliki channel YouTube aktif. Buat channel di youtube.com terlebih dahulu.'
    );
  }

  return {
    id: String(item.id),
    title: String(item.snippet?.title || 'YouTube Channel'),
    customUrl: item.snippet?.customUrl ? String(item.snippet.customUrl) : undefined,
    thumbnailUrl: item.snippet?.thumbnails?.default?.url
      ? String(item.snippet.thumbnails.default.url)
      : undefined,
    subscriberCount: item.statistics?.subscriberCount
      ? String(item.statistics.subscriberCount)
      : undefined,
  };
}

export function disconnectYouTubeAccount(accessToken: string | null): void {
  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(accessToken, () => {});
    } catch {
      // Ignore revoke cleanup failure
    }
  }
}

export async function uploadVideoToYouTube(params: {
  accessToken: string;
  file: Blob;
  mimeType: string;
  title: string;
  description: string;
  tags: string[];
  privacyStatus: PrivacyStatus;
  categoryId?: string;
  onProgress?: (percent: number, loadedBytes: number, totalBytes: number) => void;
}): Promise<YouTubeUploadResult> {
  const token = params.accessToken.trim();
  if (!token) {
    throw new Error('Sesi YouTube belum terhubung. Klik "Connect YouTube" terlebih dahulu.');
  }

  const contentType = params.mimeType || 'video/webm';
  const metadata = {
    snippet: {
      title: params.title.trim().slice(0, 100) || 'Free AI Video Studio Export',
      description: params.description.trim(),
      tags: params.tags.slice(0, 30),
      categoryId: params.categoryId || '22',
    },
    status: {
      privacyStatus: params.privacyStatus,
      selfDeclaredMadeForKids: false,
    },
  };

  // Step 1: Initiate resumable upload session
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(params.file.size),
        'X-Upload-Content-Type': contentType,
      },
      body: JSON.stringify(metadata),
    }
  );

  if (!initRes.ok) {
    let errMsg = `HTTP ${initRes.status}`;
    try {
      const errBody = await initRes.json();
      errMsg = errBody?.error?.message || errMsg;
    } catch {
      // Ignore parse failure
    }

    if (initRes.status === 401) {
      throw new Error(
        'Token OAuth YouTube kedaluwarsa (401). Silakan Disconnect lalu Connect YouTube kembali.'
      );
    }
    if (initRes.status === 403) {
      throw new Error(
        `Akses upload ditolak atau kuota harian YouTube Data API habis (HTTP 403). Catatan: 1x upload memakai ~1.600 dari 10.000 unit gratis per hari. Detail: ${errMsg}`
      );
    }
    throw new Error(`Gagal memulai sesi upload YouTube: ${errMsg}`);
  }

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('Header Location untuk resumable upload tidak ditemukan dari respons YouTube.');
  }

  // Step 2: Upload binary file via XMLHttpRequest to track upload progress
  const uploaded = await new Promise<{ id: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', contentType);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && params.onProgress) {
        const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
        params.onProgress(pct, ev.loaded, ev.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const json = JSON.parse(xhr.responseText) as { id?: string };
          if (!json.id) {
            reject(new Error('Upload selesai tetapi ID video tidak diterima.'));
            return;
          }
          resolve({ id: json.id });
        } catch {
          reject(new Error('Respons sukses YouTube tidak dapat diparse sebagai JSON.'));
        }
      } else {
        reject(new Error(`Upload gagal dengan status HTTP ${xhr.status}: ${xhr.responseText}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Terjadi gangguan jaringan saat mengunggah berkas video ke YouTube.'));
    };

    xhr.send(params.file);
  });

  return {
    videoId: uploaded.id,
    watchUrl: `https://youtu.be/${uploaded.id}`,
    studioUrl: `https://studio.youtube.com/video/${uploaded.id}/edit`,
    privacyStatus: params.privacyStatus,
    title: metadata.snippet.title,
  };
}

export async function uploadThumbnailToYouTube(params: {
  accessToken: string;
  videoId: string;
  imageDataUrl: string;
}): Promise<boolean> {
  const token = params.accessToken.trim();
  if (!token || !params.videoId || !params.imageDataUrl.startsWith('data:image/')) {
    return false;
  }

  const blobRes = await fetch(params.imageDataUrl);
  const blob = await blobRes.blob();
  if (blob.size < 500 || blob.size > 2 * 1024 * 1024) {
    return false;
  }

  const res = await fetch(
    `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(
      params.videoId
    )}&uploadType=media`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': blob.type || 'image/jpeg',
      },
      body: blob,
    }
  );

  if (!res.ok) {
    return false;
  }
  return true;
}

