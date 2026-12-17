import { RenderResult, ScriptProject } from '../types/studio';

const DB_NAME = 'faivs_media_vault_v1';
const DB_VERSION = 1;
const STORE_PROJECT_MEDIA = 'projectMedia';
const STORE_RENDERED_VIDEOS = 'renderedVideos';

interface StoredSceneMedia {
  imageDataUrl?: string;
  audioDataUrl?: string;
  videoDataUrl?: string;
  videoBlob?: Blob;
}

interface StoredProjectMedia {
  projectId: string;
  thumbnailDataUrl?: string;
  customBgmDataUrl?: string;
  customBgmName?: string;
  scenesMedia: Record<string, StoredSceneMedia>;
  updatedAt: string;
}

interface StoredRenderedVideo {
  projectId: string;
  blob: Blob;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  createdAt?: string;
  updatedAt: string;
}

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PROJECT_MEDIA)) {
          db.createObjectStore(STORE_PROJECT_MEDIA, { keyPath: 'projectId' });
        }
        if (!db.objectStoreNames.contains(STORE_RENDERED_VIDEOS)) {
          db.createObjectStore(STORE_RENDERED_VIDEOS, { keyPath: 'projectId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function hasAnyMedia(project: ScriptProject): boolean {
  if (project.thumbnailDataUrl || project.customBgmDataUrl) return true;
  return project.scenes.some(
    (s) => Boolean(s.imageDataUrl || s.audioDataUrl || s.videoDataUrl)
  );
}

export async function saveProjectMediaToVault(project: ScriptProject): Promise<void> {
  if (!project.id || !hasAnyMedia(project)) return;
  const db = await openMediaDb();
  if (!db) return;

  const scenesMedia: Record<string, StoredSceneMedia> = {};
  for (const s of project.scenes) {
    if (s.imageDataUrl || s.audioDataUrl || s.videoDataUrl || s.videoBlob) {
      const safeVideoUrl =
        s.videoDataUrl && !s.videoDataUrl.startsWith('blob:') ? s.videoDataUrl : undefined;
      scenesMedia[s.id] = {
        ...(s.imageDataUrl ? { imageDataUrl: s.imageDataUrl } : {}),
        ...(s.audioDataUrl ? { audioDataUrl: s.audioDataUrl } : {}),
        ...(safeVideoUrl ? { videoDataUrl: safeVideoUrl } : {}),
        ...(s.videoBlob ? { videoBlob: s.videoBlob } : {}),
      };
    }
  }

  const record: StoredProjectMedia = {
    projectId: project.id,
    ...(project.thumbnailDataUrl ? { thumbnailDataUrl: project.thumbnailDataUrl } : {}),
    ...(project.customBgmDataUrl ? { customBgmDataUrl: project.customBgmDataUrl } : {}),
    ...(project.customBgmName ? { customBgmName: project.customBgmName } : {}),
    scenesMedia,
    updatedAt: new Date().toISOString(),
  };

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECT_MEDIA, 'readwrite');
      tx.objectStore(STORE_PROJECT_MEDIA).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  db.close();
}

export async function hydrateProjectMediaFromVault(
  project: ScriptProject
): Promise<ScriptProject> {
  if (!project.id) return project;
  const db = await openMediaDb();
  if (!db) return project;

  const stored = await new Promise<StoredProjectMedia | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECT_MEDIA, 'readonly');
      const req = tx.objectStore(STORE_PROJECT_MEDIA).get(project.id!);
      req.onsuccess = () => resolve((req.result as StoredProjectMedia | undefined) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  db.close();

  if (!stored) return project;

  return {
    ...project,
    thumbnailDataUrl: project.thumbnailDataUrl || stored.thumbnailDataUrl,
    customBgmDataUrl: project.customBgmDataUrl || stored.customBgmDataUrl,
    customBgmName: project.customBgmName || stored.customBgmName,
    scenes: project.scenes.map((s) => {
      const media = stored.scenesMedia?.[s.id];
      if (!media) return s;
      const hydratedVideoUrl =
        s.videoDataUrl && !s.videoDataUrl.startsWith('blob:')
          ? s.videoDataUrl
          : media.videoBlob
          ? URL.createObjectURL(media.videoBlob)
          : s.videoDataUrl || (media.videoDataUrl && !media.videoDataUrl.startsWith('blob:') ? media.videoDataUrl : undefined);
      return {
        ...s,
        imageDataUrl: s.imageDataUrl || media.imageDataUrl,
        audioDataUrl: s.audioDataUrl || media.audioDataUrl,
        videoDataUrl: hydratedVideoUrl,
        videoBlob: s.videoBlob || media.videoBlob,
      };
    }),
  };
}

export async function saveRenderedVideoToVault(
  projectId: string | undefined,
  renderResult: RenderResult | null
): Promise<void> {
  if (!projectId || !renderResult?.blob) return;
  const db = await openMediaDb();
  if (!db) return;

  const record: StoredRenderedVideo = {
    projectId,
    blob: renderResult.blob,
    mimeType: renderResult.mimeType,
    durationSec: renderResult.durationSec,
    sizeBytes: renderResult.sizeBytes,
    createdAt: renderResult.createdAt,
    updatedAt: new Date().toISOString(),
  };

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_RENDERED_VIDEOS, 'readwrite');
      tx.objectStore(STORE_RENDERED_VIDEOS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  db.close();
}

export async function loadRenderedVideoFromVault(
  projectId: string | undefined
): Promise<RenderResult | null> {
  if (!projectId) return null;
  const db = await openMediaDb();
  if (!db) return null;

  const stored = await new Promise<StoredRenderedVideo | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_RENDERED_VIDEOS, 'readonly');
      const req = tx.objectStore(STORE_RENDERED_VIDEOS).get(projectId);
      req.onsuccess = () => resolve((req.result as StoredRenderedVideo | undefined) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  db.close();

  if (!stored?.blob) return null;
  const url = URL.createObjectURL(stored.blob);
  return {
    blob: stored.blob,
    url,
    mimeType: stored.mimeType,
    durationSec: stored.durationSec,
    sizeBytes: stored.sizeBytes,
    createdAt: stored.createdAt || stored.updatedAt || new Date().toISOString(),
  };
}

export async function deleteProjectAssetsFromVault(projectId: string): Promise<void> {
  if (!projectId) return;
  const db = await openMediaDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_PROJECT_MEDIA, STORE_RENDERED_VIDEOS], 'readwrite');
      tx.objectStore(STORE_PROJECT_MEDIA).delete(projectId);
      tx.objectStore(STORE_RENDERED_VIDEOS).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  db.close();
}
