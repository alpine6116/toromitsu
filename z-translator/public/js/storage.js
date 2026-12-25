/**
 * ROM単位で設定・セーブ・マップ実測・挿絵キャッシュを完全分離するストレージ層
 */
const GLOBAL_PREFS_KEY = "zork_global_prefs";
const IDB_NAME = "z_translator_db";
const IDB_VERSION = 1;

function toHex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Z-machine ヘッダ情報 + SHA-256 短縮ハッシュから一意の romId を生成
 * ファイル名変更でも同一ROMを識別し、別ROM・別リビジョンは確実に分離する
 */
export async function computeRomId(bytes) {
  const version = bytes[0] ?? 0;
  const release = bytes.length >= 4 ? (bytes[2] << 8) | bytes[3] : 0;
  const serialBytes = bytes.length >= 24 ? bytes.slice(18, 24) : new Uint8Array();
  const serial = [...serialBytes]
    .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ""))
    .join("")
    .trim() || "000000";

  const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
  const shortHash = toHex(hashBuf).slice(0, 10);
  return `z${version}-r${release}-${serial}-${shortHash}`;
}

/** 共有設定（全ROM共通：APIキー、言語、表示トグルなど） */
export function loadGlobalPrefs() {
  try {
    const raw = localStorage.getItem(GLOBAL_PREFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveGlobalPrefs(partial) {
  const next = { ...loadGlobalPrefs(), ...partial };
  localStorage.setItem(GLOBAL_PREFS_KEY, JSON.stringify(next));
  return next;
}

/** ROM単位の localStorage キー生成 */
function romKey(romId, slot) {
  return `zork_rom:${romId}:${slot}`;
}

export function saveRomSlot(romId, slot, data) {
  if (!romId) return null;
  try {
    const savedAt = new Date().toISOString();
    localStorage.setItem(romKey(romId, slot), JSON.stringify({ ...data, savedAt }));
    return savedAt;
  } catch {
    return null;
  }
}

export function loadRomSlot(romId, slot) {
  if (!romId) return null;
  try {
    const raw = localStorage.getItem(romKey(romId, slot));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearRomSlot(romId, slot) {
  if (!romId) return;
  localStorage.removeItem(romKey(romId, slot));
}

/** IndexedDB 初期化（挿絵キャッシュ & 実測マップグラフ） */
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("art_cache")) {
        db.createObjectStore("art_cache", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("map_runs")) {
        db.createObjectStore("map_runs", { keyPath: "romId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** マップ実測データの保存・復元（ROM単位） */
export async function saveMapRun(romId, mapState) {
  if (!romId) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("map_runs", "readwrite");
    tx.objectStore("map_runs").put({ romId, ...mapState, updatedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadMapRun(romId) {
  if (!romId) return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("map_runs", "readonly");
    const req = tx.objectStore("map_runs").get(romId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/** 挿絵キャッシュ（[romId, roomId, styleVersion] 単位） */
export function buildArtKey(romId, roomId, styleVersion = "v1") {
  return `${romId}:${roomId}:${styleVersion}`;
}

export async function getCachedArt(romId, roomId, styleVersion = "v1") {
  if (!romId || !roomId) return null;
  const db = await openDb();
  const key = buildArtKey(romId, roomId, styleVersion);
  return new Promise((resolve, reject) => {
    const tx = db.transaction("art_cache", "readonly");
    const req = tx.objectStore("art_cache").get(key);
    req.onsuccess = () => resolve(req.result?.dataUrl || null);
    req.onerror = () => reject(req.error);
  });
}

export async function setCachedArt(romId, roomId, dataUrl, styleVersion = "v1") {
  if (!romId || !roomId || !dataUrl) return;
  const db = await openDb();
  const key = buildArtKey(romId, roomId, styleVersion);
  return new Promise((resolve, reject) => {
    const tx = db.transaction("art_cache", "readwrite");
    tx.objectStore("art_cache").put({ key, romId, roomId, styleVersion, dataUrl, createdAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** クラウド同期（/api/sync）側のリセット・削除（DELETE優先、未対応時は上書きクリア） */
export async function deleteCloudSyncForRom(romId, syncName, slots = ["auto_save", "manual_save"]) {
  if (!romId || !syncName) return false;
  let okAny = false;
  for (const slot of slots) {
    const qs = new URLSearchParams({
      key: syncName,
      name: syncName,
      romId,
      slot
    });
    try {
      const delRes = await fetch(`/api/sync?${qs}`, { method: "DELETE" });
      if (delRes.ok) {
        okAny = true;
        continue;
      }
    } catch {}

    try {
      const postRes = await fetch(`/api/sync?${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          syncName,
          reset: true,
          deleted: true,
          updatedAt: Date.now(),
          data: null
        })
      });
      if (postRes.ok) okAny = true;
    } catch {}
  }
  return okAny;
}

/** 特定ROM/スコープのローカルデータを完全消去（「最初から」用。他ROMには影響しない） */
export async function clearAllForRom(scopeOrRomId) {
  if (!scopeOrRomId) return;
  clearRomSlot(scopeOrRomId, "auto_save");
  clearRomSlot(scopeOrRomId, "manual_save");

  const baseRomId = String(scopeOrRomId).split("__name_")[0];
  if (baseRomId && baseRomId !== scopeOrRomId) {
    clearRomSlot(baseRomId, "auto_save");
    clearRomSlot(baseRomId, "manual_save");
  }

  try {
    const prefix1 = `z_slot_${scopeOrRomId}_`;
    const prefix2 = `zork_rom:${scopeOrRomId}:`;
    const toRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k.startsWith(prefix1) || k.startsWith(prefix2)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch {}

  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(["map_runs", "art_cache"], "readwrite");
    tx.objectStore("map_runs").delete(scopeOrRomId);
    if (baseRomId && baseRomId !== scopeOrRomId) {
      tx.objectStore("map_runs").delete(baseRomId);
    }

    const artStore = tx.objectStore("art_cache");
    const cursorReq = artStore.openCursor();
    cursorReq.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        const valRomId = cursor.value?.romId || "";
        if (valRomId === scopeOrRomId || (baseRomId && valRomId === baseRomId)) {
          cursor.delete();
        }
        cursor.continue();
      }
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
