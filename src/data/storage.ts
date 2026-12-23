import type { PlaylistBox, ShellColorId, TapeItem, TapeMediaKind } from '../types';

const DB_NAME = 'vienna-cassette-store-v1';
const DB_VERSION = 2;
const STORE_CUSTOM = 'customTapes';
const STORE_OVERRIDES = 'shelfOverrides';
const STORE_BOXES = 'playlistBoxes';

export interface StoredCustomTape {
  id: string;
  slug: string;
  title: string;
  artist: string;
  year?: string;
  shellColor: ShellColorId;
  mediaKind?: TapeMediaKind;
  youtubeId?: string;
  youtubeUrl?: string;
  audioBlob?: Blob;
  videoBlob?: Blob;
  posterBlob?: Blob;
  coverBlob?: Blob;
  lrcText?: string;
  vttText?: string;
  lyricOffset?: number;
  durationHint?: number;
  createdAt: number;
}

export interface ShelfOverride {
  tapeId: string;
  audioBlob?: Blob;
  posterBlob?: Blob;
  lrcText?: string;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CUSTOM)) {
        db.createObjectStore(STORE_CUSTOM, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_OVERRIDES)) {
        db.createObjectStore(STORE_OVERRIDES, { keyPath: 'tapeId' });
      }
      if (!db.objectStoreNames.contains(STORE_BOXES)) {
        db.createObjectStore(STORE_BOXES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function getAllCustomTapes(): Promise<TapeItem[]> {
  try {
    const db = await openDb();
    const records = await new Promise<StoredCustomTape[]>((resolve, reject) => {
      const tx = db.transaction(STORE_CUSTOM, 'readonly');
      const req = tx.objectStore(STORE_CUSTOM).getAll();
      req.onsuccess = () => resolve(req.result as StoredCustomTape[]);
      req.onerror = () => reject(req.error);
    });
    records.sort((a, b) => b.createdAt - a.createdAt);
    return records.map((r) => {
      const kind = r.mediaKind ?? 'audio';
      return {
        id: r.id,
        slug: r.slug,
        title: r.title,
        artist: r.artist || (kind === 'youtube' ? 'YouTube' : 'Custom Recording'),
        year: r.year,
        sideLabel: kind === 'audio' ? 'MY TAPE · SIDE A' : 'VIDEO TAPE · CRT',
        shellColor: r.shellColor,
        source: 'custom',
        mediaKind: kind,
        youtubeId: r.youtubeId,
        youtubeUrl: r.youtubeUrl,
        audioBlob: r.audioBlob,
        videoBlob: r.videoBlob,
        posterBlob: r.posterBlob,
        coverBlob: r.coverBlob,
        lrcText: r.lrcText,
        vttText: r.vttText,
        lyricOffset: r.lyricOffset ?? 0,
        durationHint: r.durationHint,
        createdAt: r.createdAt,
      };
    });
  } catch {
    return [];
  }
}

export async function saveCustomTape(record: StoredCustomTape): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CUSTOM, 'readwrite');
    tx.objectStore(STORE_CUSTOM).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteCustomTape(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CUSTOM, 'readwrite');
    tx.objectStore(STORE_CUSTOM).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllShelfOverrides(): Promise<Map<string, ShelfOverride>> {
  const map = new Map<string, ShelfOverride>();
  try {
    const db = await openDb();
    const list = await new Promise<ShelfOverride[]>((resolve, reject) => {
      const tx = db.transaction(STORE_OVERRIDES, 'readonly');
      const req = tx.objectStore(STORE_OVERRIDES).getAll();
      req.onsuccess = () => resolve(req.result as ShelfOverride[]);
      req.onerror = () => reject(req.error);
    });
    for (const item of list) {
      map.set(item.tapeId, item);
    }
  } catch {
    // ignore
  }
  return map;
}

export async function saveShelfOverride(
  tapeId: string,
  patch: Partial<Omit<ShelfOverride, 'tapeId' | 'updatedAt'>>
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OVERRIDES, 'readwrite');
    const store = tx.objectStore(STORE_OVERRIDES);
    const getReq = store.get(tapeId);
    getReq.onsuccess = () => {
      const existing = (getReq.result as ShelfOverride | undefined) ?? {
        tapeId,
        updatedAt: Date.now(),
      };
      store.put({
        ...existing,
        ...patch,
        tapeId,
        updatedAt: Date.now(),
      });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function updateCustomTapeLyrics(
  id: string,
  lrcText: string
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CUSTOM, 'readwrite');
    const store = tx.objectStore(STORE_CUSTOM);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredCustomTape | undefined;
      if (existing) {
        store.put({ ...existing, lrcText });
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function updateCustomTapePatch(
  id: string,
  patch: Partial<Omit<StoredCustomTape, 'id'>>
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CUSTOM, 'readwrite');
    const store = tx.objectStore(STORE_CUSTOM);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredCustomTape | undefined;
      if (existing) {
        store.put({ ...existing, ...patch, id });
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllPlaylistBoxes(): Promise<PlaylistBox[]> {
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(STORE_BOXES)) return [];
    const list = await new Promise<PlaylistBox[]>((resolve, reject) => {
      const tx = db.transaction(STORE_BOXES, 'readonly');
      const req = tx.objectStore(STORE_BOXES).getAll();
      req.onsuccess = () => resolve(req.result as PlaylistBox[]);
      req.onerror = () => reject(req.error);
    });
    list.sort((a, b) => a.createdAt - b.createdAt);
    return list;
  } catch {
    return [];
  }
}

export async function savePlaylistBox(box: PlaylistBox): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(STORE_BOXES)) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BOXES, 'readwrite');
    tx.objectStore(STORE_BOXES).put({ ...box, updatedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deletePlaylistBox(id: string): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(STORE_BOXES)) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BOXES, 'readwrite');
    tx.objectStore(STORE_BOXES).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
