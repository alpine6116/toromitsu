import {
  computeRomId,
  loadGlobalPrefs,
  saveGlobalPrefs,
  saveRomSlot,
  loadRomSlot,
  saveMapRun,
  clearAllForRom,
  deleteCloudSyncForRom,
  getCachedArt,
  setCachedArt
} from "./storage.js";
import { MapEngine } from "./map.js";

const MODEL = "gemini-3.5-flash-lite";
const ART_STYLE_VERSION = "v18-1bit-osr-darksky-512";
const ART_REVEAL_DELAY_MS = 300;
const DEMO_MAX_STEPS = 3;
const BROWSER_LANG = (navigator.languages && navigator.languages[0]) || navigator.language || "en";
const LAST_ROM_META_KEY = "z_translator_last_rom_meta_v1";
const SYNC_NAME_STORAGE = "z_translator_sync_name_v1";
const MANUAL_SLOTS = ["manual_save_1", "manual_save_2", "manual_save_3"];
const ART_PROMPT_STORAGE_PREFIX = "z_art_prompt_v1_";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRoomArtPromptKey(targetRomId, targetRoomId) {
  const rId = encodeURIComponent(targetRomId || "unknown");
  const rmId = encodeURIComponent(targetRoomId || "unknown");
  return `${ART_PROMPT_STORAGE_PREFIX}${rId}__${rmId}`;
}

function getSavedRoomArtPrompt(targetRomId, targetRoomId) {
  if (!targetRomId || !targetRoomId) return null;
  try {
    const val = localStorage.getItem(getRoomArtPromptKey(targetRomId, targetRoomId));
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function saveRoomArtPrompt(targetRomId, targetRoomId, promptText) {
  if (!targetRomId || !targetRoomId || !promptText) return;
  try {
    localStorage.setItem(getRoomArtPromptKey(targetRomId, targetRoomId), promptText.trim());
  } catch {
    // ignore storage quota errors
  }
}

function clearSavedRoomArtPrompt(targetRomId, targetRoomId) {
  if (!targetRomId || !targetRoomId) return;
  try {
    localStorage.removeItem(getRoomArtPromptKey(targetRomId, targetRoomId));
  } catch {
    // ignore
  }
}

const box = document.getElementById("chat-box");
const inp = document.getElementById("user-input");
const form = document.getElementById("input-bar");
const settingsBtn = document.getElementById("settings-btn");
const mp = document.getElementById("map-panel");

const settingsPanel = document.getElementById("settings-panel");
const closeSettingsBtn = document.getElementById("close-settings-btn");

const syncBtn = document.getElementById("sync-btn");
const syncPanel = document.getElementById("sync-panel");
const syncNameInput = document.getElementById("sync-name-input");
const syncSaveBtn = document.getElementById("sync-save-btn");
const syncClearBtn = document.getElementById("sync-clear-btn");
const syncDeleteBtn = document.getElementById("sync-delete-btn");
const syncDeleteConfirm = document.getElementById("sync-delete-confirm");
const syncDeleteYesBtn = document.getElementById("sync-delete-yes-btn");
const syncDeleteNoBtn = document.getElementById("sync-delete-no-btn");

const changeRomBtn = document.getElementById("change-rom-btn");
const resetBtn = document.getElementById("reset-btn");
const resetConfirm = document.getElementById("reset-confirm");
const resetYesBtn = document.getElementById("reset-yes-btn");
const resetNoBtn = document.getElementById("reset-no-btn");

let saveLoadBtn = document.getElementById("save-load-btn");
let saveLoadPanel = document.getElementById("save-load-panel");
let saveSlotSelect = document.getElementById("save-slot-select");
let saveSlotMeta = document.getElementById("save-slot-meta");
let manualSaveBtn = document.getElementById("manual-save-btn");
let manualLoadBtn = document.getElementById("manual-load-btn");

const mapEngine = new MapEngine({
  canvasEl: document.getElementById("map-canvas"),
  svgEl: document.getElementById("map-lines"),
  statusEl: document.getElementById("map-status")
});

/* --- マップの拡大縮小・パン（スマホ: ピンチ / PC: ホイール拡大縮小・ドラッグスクロール）＋右上リセットアイコン --- */
let mapZoom = 1;
const MAP_ZOOM_MIN = 0.4;
const MAP_ZOOM_MAX = 3.0;
let pinchStartDist = null;
let pinchStartZoom = 1;

function clampZoom(z) {
  return Math.min(MAP_ZOOM_MAX, Math.max(MAP_ZOOM_MIN, Math.round(z * 100) / 100));
}

function getMapViewport() {
  return document.getElementById("map-viewport") || mp;
}

function applyMapZoom(centerCurrent = true) {
  const stage = document.getElementById("map-stage");
  const t = `scale(${mapZoom.toFixed(2)})`;
  if (stage) {
    stage.style.transformOrigin = "top left";
    stage.style.transform = t;
  } else {
    const canvas = document.getElementById("map-canvas");
    const svg = document.getElementById("map-lines");
    if (canvas) {
      canvas.style.transformOrigin = "top left";
      canvas.style.transform = t;
    }
    if (svg) {
      svg.style.transformOrigin = "top left";
      svg.style.transform = t;
    }
  }
  mapEngine.zoom = mapZoom;

  const resetBtnIcon = document.getElementById("map-zoom-reset-btn");
  if (resetBtnIcon) {
    resetBtnIcon.title = `倍率リセット (${Math.round(mapZoom * 100)}%)`;
  }

  if (centerCurrent) {
    mapEngine.focusRoom(roomId, mapZoom);
  }
}

function resetMapZoom() {
  mapZoom = 1;
  applyMapZoom(true);
}

function getTouchDistance(t1, t2) {
  return Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
}

function ensureMapZoomControls() {
  if (!mp) return;

  document.getElementById("map-zoom-controls")?.remove();

  if (getComputedStyle(mp).position === "static") {
    mp.style.position = "relative";
  }

  if (!document.getElementById("map-zoom-reset-btn")) {
    const btn = document.createElement("button");
    btn.id = "map-zoom-reset-btn";
    btn.type = "button";
    btn.title = "倍率リセット (100%)";
    btn.setAttribute("aria-label", "マップ倍率をリセット");
    btn.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`;
    btn.style.cssText = [
      "position:absolute",
      "top:8px",
      "right:8px",
      "z-index:30",
      "width:34px",
      "height:34px",
      "display:flex",
      "align-items:center",
      "justify-content:center",
      "padding:0",
      "border-radius:8px",
      "border:1px solid rgba(255,255,255,0.3)",
      "background:rgba(15,15,15,0.85)",
      "color:#fff",
      "cursor:pointer",
      "backdrop-filter:blur(4px)"
    ].join(";");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      resetMapZoom();
    });
    mp.appendChild(btn);
  }

  const target = getMapViewport();
  if (!target || target.dataset.zoomBound === "1") return;
  target.dataset.zoomBound = "1";

  let isDragging = false;
  let dragMoved = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let startScrollLeft = 0;
  let startScrollTop = 0;
  let suppressClickOnce = false;

  target.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const prevZoom = mapZoom;
      const factor = Math.exp(-e.deltaY * 0.0025);
      const nextZoom = clampZoom(prevZoom * factor);
      if (nextZoom === prevZoom) return;

      const rect = target.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const ratio = nextZoom / prevZoom;

      mapZoom = nextZoom;
      applyMapZoom(false);

      target.scrollLeft = (target.scrollLeft + px) * ratio - px;
      target.scrollTop = (target.scrollTop + py) * ratio - py;
    },
    { passive: false }
  );

  target.style.cursor = "grab";

  target.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse") return;
    if (e.button !== 0 && e.button !== 1) return;
    if (e.target.closest("#map-zoom-reset-btn")) return;

    isDragging = true;
    dragMoved = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    startScrollLeft = target.scrollLeft;
    startScrollTop = target.scrollTop;
    target.setPointerCapture?.(e.pointerId);
    target.style.cursor = "grabbing";
    target.style.userSelect = "none";
  });

  target.addEventListener("pointermove", (e) => {
    if (!isDragging || e.pointerType !== "mouse") return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (!dragMoved && Math.hypot(dx, dy) > 4) {
      dragMoved = true;
    }
    if (dragMoved) {
      target.scrollLeft = startScrollLeft - dx;
      target.scrollTop = startScrollTop - dy;
    }
  });

  const finishDrag = (e) => {
    if (!isDragging) return;
    isDragging = false;
    target.style.cursor = "grab";
    target.style.userSelect = "";
    if (e && target.hasPointerCapture?.(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }
    if (dragMoved) {
      suppressClickOnce = true;
      setTimeout(() => {
        suppressClickOnce = false;
      }, 0);
    }
  };

  target.addEventListener("pointerup", finishDrag);
  target.addEventListener("pointercancel", finishDrag);

  target.addEventListener(
    "click",
    (e) => {
      if (suppressClickOnce) {
        e.preventDefault();
        e.stopPropagation();
        suppressClickOnce = false;
      }
    },
    true
  );

  let gestureStartZoom = 1;
  target.addEventListener(
    "gesturestart",
    (e) => {
      e.preventDefault();
      gestureStartZoom = mapZoom;
    },
    { passive: false }
  );
  target.addEventListener(
    "gesturechange",
    (e) => {
      e.preventDefault();
      if (typeof e.scale === "number") {
        mapZoom = clampZoom(gestureStartZoom * e.scale);
        applyMapZoom(true);
      }
    },
    { passive: false }
  );

  target.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length === 2) {
        pinchStartDist = getTouchDistance(e.touches[0], e.touches[1]);
        pinchStartZoom = mapZoom;
      }
    },
    { passive: true }
  );

  target.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length === 2 && pinchStartDist && pinchStartDist > 0) {
        e.preventDefault();
        const ratio = getTouchDistance(e.touches[0], e.touches[1]) / pinchStartDist;
        mapZoom = clampZoom(pinchStartZoom * ratio);
        applyMapZoom(true);
      }
    },
    { passive: false }
  );

  const endPinch = (e) => {
    if (!e.touches || e.touches.length < 2) {
      pinchStartDist = null;
    }
  };
  target.addEventListener("touchend", endPinch, { passive: true });
  target.addEventListener("touchcancel", endPinch, { passive: true });
}

const prefs = loadGlobalPrefs() || {};
let apiKey = (prefs.geminiApiKey || localStorage.getItem("gemini_zork_api_key") || "").trim();
let syncName = (localStorage.getItem(SYNC_NAME_STORAGE) || "").trim();
let langOverride = null;
let artMode = prefs.artMode || (prefs.autoArt === false ? "off" : "auto");
let autoLook = prefs.autoLook !== undefined ? Boolean(prefs.autoLook) : true;
let showRaw = prefs.showRaw !== undefined ? prefs.showRaw : true;
let fontScale = Number(prefs.fontScale) || 1;
let artScale = Number(prefs.artScale) || 1;

if (mp && prefs.showMap !== undefined) {
  mp.classList.toggle("hidden", !prefs.showMap);
}

saveGlobalPrefs({
  ...prefs,
  geminiApiKey: apiKey,
  langOverride: null,
  fontScale,
  artScale
});

let romId = null;
let romName = "";
let romBytes = null;
let roomId = "start";
let roomName = "Start";
let scene = "";
let lastCmd = "";
let recentHistory = [];

let loaded = false;
let vm = null;
let gen = null;
let ended = false;
let wait = false;
let buf = "";

let vmSaveBuffer = null;
let pendingRestoreData = null;
let silentSaveActive = false;
let resetJustDone = false;

const BUILTIN_UI = {
  ja: {
    introTitle: "Z-translator の -特徴-",
    introBullets: [
      "Zork などの「Z-machine」の ROM をAIに補助してもらいながらプレイ（自動翻訳対応）",
      "自然な言葉で操作・質問できるほか、「お手本でやってみて」で最大3手まで自動実行",
      "自動マッピング（正確では無いです参考程度に）",
      "同期名を使ってのセーブ＆別端末と連携（基本はオートセーブですが任意のポイントでセーブすることもできます）"
    ],
    placeholder: "やりたいこと / 相談 / ヘルプ",
    settingsTitle: "設定",
    close: "閉じる",
    rawSection: "原文",
    mapSection: "マップ",
    artSection: "挿絵",
    autoLookSection: "移動後自動Look",
    displaySizeSection: "表示サイズ",
    fontSizeLabel: "文字サイズ",
    artSizeLabel: "挿絵サイズ",
    optArtAuto: "AUTO",
    optArtOn: "ON",
    optArtOff: "OFF",
    saveLoadBtn: "SAVE & LOAD",
    saveBtn: "SAVE",
    loadBtn: "LOAD",
    manualSaveLabel: "手動セーブスロット",
    slotLabel: (n) => `Slot ${n}`,
    slotEmpty: (slot) => `${slot}: 空き`,
    saveSlotNeedSetup: "ROMと同期名（4文字以上）を設定してください。",
    savedToSlot: (slot, room, at) => `${slot} に保存しました（${room} / ${at}）。`,
    noSaveInSlot: (slot) => `${slot} にセーブデータがありません。`,
    loadedFromSlot: (slot) => `${slot} からロードしました。`,
    restoringLabel: (rom, label, at) => `${rom} の${label}（${at || "保存済"}）を復元中...`,
    manualSaveDefaultLabel: "手動セーブ",
    syncBtn: "同期",
    syncNamePanelLabel: "同期名（データ区別用・4文字以上）",
    syncSaveBtn: "名前を保存して同期",
    syncClearBtn: "解除",
    syncDeleteBtn: "KV削除",
    syncDeleteConfirm: "この同期名・ROMのKVデータを削除しますか？",
    syncDeleteYes: "削除する",
    syncDeleteNo: "キャンセル",
    syncCleared: "同期名を解除しました。",
    syncClearedWithHint: "同期名を解除しました（名前は4文字以上で入力してください）。",
    syncSet: (name) => `同期名を「${name}」に設定しました。データとマップをこの名前で読み込みます。`,
    syncNewSave: "この同期名には既存データがないため、現在の状態で新規保存しました。",
    syncDeleteNoRom: "ROMが未読込のため、削除対象のKVデータを特定できません。",
    syncDeleteNoName: "同期名が未設定のため、KVデータを削除できません。",
    syncDeleted: (name) => `同期名「${name}」のKVデータとローカル保存データを削除しました。`,
    changeRom: "ROMの変更",
    resetBtn: "RESET",
    resetConfirm: "このROMの進行データを消去しますか？",
    resetYes: "はい",
    resetNo: "キャンセル",
    apiKeyLabel: "Gemini API キー",
    syncNameLabel: "同期名（データ・マップ区別用 / 4文字以上）",
    syncNamePlaceholder: "例: explorer-zork1",
    romFileLabel: "ROMファイル",
    chooseFile: "ファイルを選択",
    noFileSelected: "選択されていません",
    setupNotice: "APIキー・同期名（4文字以上）・ROMを選択してください。",
    resumeNotice: (name, savedAt) =>
      `前回データあり（${name}${savedAt ? ` / ${savedAt}` : ""}）。同じ同期名とROMを選ぶと自動復元します。`,
    enterApiKeyFirst: "先にAPIキーを入力してください。",
    enterSyncNameFirst: "先に同期名を4文字以上で入力してください。",
    jszmLoadFailed: "jszm.js読込失敗",
    apiKeyMissing: "Gemini APIキーが未設定です。",
    startingRom: (name) => `${name} を起動中...`,
    resumingRom: (name, savedAt) => `${name} の前回状態（${savedAt || "自動保存"}）を自動復元中...`,
    askingGemini: "Geminiに相談中...",
    running: "実行中...",
    drawingArt: "Workers AIで描画中...",
    artSkipped: (msg) => `挿絵スキップ: ${msg}`,
    noRom: "ROMが未読込です。",
    resetDone: "進行データと同期名をRESETしました。名前とROMを再設定してください。",
    changeRomNotice: "新しいROMを選択してください（他ROMのデータは保持されます）。",
    langChanged: (label) => `翻訳言語を変更しました（現在: ${label}）`,
    origHeader: "【原文】",
    transHeader: "【訳文】",
    demoStart: (n) => `お手本として最大 ${n} 手まで実際に動かします...`
  },
  ko: {
    introTitle: "Z-translator -특징-",
    introBullets: [
      "Zork 등 \"Z-machine\" ROM을 AI의 도움을 받으며 플레이(자동 번역 지원)",
      "자연어로 조작/질문할 수 있으며, \"시범으로 해봐\"로 최대 3수까지 자동 실행",
      "자동 매핑(정확하지 않으므로 참고용으로만 확인하세요)",
      "동기화 이름으로 저장 및 다른 기기와 연동(기본은 자동 저장이며 원하는 시점에 수동 저장도 가능)"
    ],
    placeholder: "할 일 / 상담 / 도움말",
    settingsTitle: "설정",
    close: "닫기",
    rawSection: "원문",
    mapSection: "지도",
    artSection: "삽화",
    autoLookSection: "이동 후 자동 Look",
    displaySizeSection: "표시 크기",
    fontSizeLabel: "글자 크기",
    artSizeLabel: "삽화 크기",
    optArtAuto: "AUTO",
    optArtOn: "ON",
    optArtOff: "OFF",
    saveLoadBtn: "SAVE & LOAD",
    saveBtn: "SAVE",
    loadBtn: "LOAD",
    manualSaveLabel: "수동 저장 슬롯",
    slotLabel: (n) => `Slot ${n}`,
    slotEmpty: (slot) => `${slot}: 비어 있음`,
    saveSlotNeedSetup: "ROM과 동기화 이름(4자 이상)을 설정하세요.",
    savedToSlot: (slot, room, at) => `${slot}에 저장했습니다(${room} / ${at}).`,
    noSaveInSlot: (slot) => `${slot}에 저장 데이터가 없습니다.`,
    loadedFromSlot: (slot) => `${slot}에서 불러왔습니다.`,
    restoringLabel: (rom, label, at) => `${rom}의 ${label}(${at || "저장됨"}) 복원 중...`,
    manualSaveDefaultLabel: "수동 저장",
    syncBtn: "동기화",
    syncNamePanelLabel: "동기화 이름 (데이터 구분용·4자 이상)",
    syncSaveBtn: "저장 및 동기화",
    syncClearBtn: "해제",
    syncDeleteBtn: "KV 삭제",
    syncDeleteConfirm: "이 동기화 이름·ROM의 KV 데이터를 삭제할까요?",
    syncDeleteYes: "삭제",
    syncDeleteNo: "취소",
    syncCleared: "동기화 이름을 해제했습니다.",
    syncClearedWithHint: "동기화 이름을 해제했습니다(이름은 4자 이상 입력하세요).",
    syncSet: (name) => `동기화 이름을 "${name}"(으)로 설정했습니다. 이 이름으로 데이터와 지도를 불러옵니다.`,
    syncNewSave: "이 동기화 이름에 기존 데이터가 없어 현재 상태로 새로 저장했습니다.",
    syncDeleteNoRom: "ROM이 로드되지 않아 삭제할 KV 데이터를 확인할 수 없습니다.",
    syncDeleteNoName: "동기화 이름이 설정되지 않아 KV 데이터를 삭제할 수 없습니다.",
    syncDeleted: (name) => `동기화 이름 "${name}"의 KV 데이터와 로컬 저장 데이터를 삭제했습니다.`,
    changeRom: "ROM 변경",
    resetBtn: "RESET",
    resetConfirm: "이 ROM의 진행 데이터를 삭제하시겠습니까?",
    resetYes: "예",
    resetNo: "취소",
    apiKeyLabel: "Gemini API 키",
    syncNameLabel: "동기화 이름 (데이터/지도 구분용 / 4자 이상)",
    syncNamePlaceholder: "예: explorer-zork1",
    romFileLabel: "ROM 파일",
    chooseFile: "파일 선택",
    noFileSelected: "선택된 파일 없음",
    setupNotice: "API 키, 동기화 이름(4자 이상), ROM 파일을 선택하세요.",
    resumeNotice: (name, savedAt) =>
      `이전 저장 데이터 있음 (${name}${savedAt ? ` / ${savedAt}` : ""}). 같은 이름과 ROM을 선택하면 자동 복원됩니다.`,
    enterApiKeyFirst: "먼저 API 키를 입력하세요.",
    enterSyncNameFirst: "먼저 동기화 이름을 4자 이상 입력하세요.",
    jszmLoadFailed: "jszm.js 로드 실패",
    apiKeyMissing: "Gemini API 키가 설정되지 않았습니다.",
    startingRom: (name) => `${name} 실행 중...`,
    resumingRom: (name, savedAt) => `${name} 이전 상태 (${savedAt || "자동 저장"}) 자동 복원 중...`,
    askingGemini: "Gemini에 문의 중...",
    running: "실행 중...",
    drawingArt: "삽화 생성 중...",
    artSkipped: (msg) => `삽화 건너뜀: ${msg}`,
    noRom: "ROM이 로드되지 않았습니다.",
    resetDone: "진행 데이터와 동기화 이름을 초기화했습니다. 이름과 ROM을 다시 설정하세요.",
    changeRomNotice: "새 ROM을 선택하세요 (다른 ROM 데이터는 유지됩니다).",
    langChanged: (label) => `번역 언어가 변경되었습니다 (현재: ${label})`,
    origHeader: "[원문]",
    transHeader: "[번역]",
    demoStart: (n) => `시범으로 최대 ${n}수까지 실제로 실행합니다...`
  },
  zh: {
    introTitle: "Z-translator 的 -特点-",
    introBullets: [
      "在 AI 辅助下畅玩 Zork 等“Z-machine”ROM（支持自动翻译）",
      "可用自然语言操作和提问，说“示范一下”最多自动执行 3 步",
      "自动绘制地图（并非完全准确，仅供参考）",
      "使用同步名存档并跨设备同步（默认自动存档，也可随时手动存档）"
    ],
    placeholder: "想做的事 / 咨询 / 帮助",
    settingsTitle: "设置",
    close: "关闭",
    rawSection: "原文",
    mapSection: "地图",
    artSection: "插图",
    autoLookSection: "移动后自动 Look",
    displaySizeSection: "显示大小",
    fontSizeLabel: "文字大小",
    artSizeLabel: "插图大小",
    optArtAuto: "AUTO",
    optArtOn: "ON",
    optArtOff: "OFF",
    saveLoadBtn: "SAVE & LOAD",
    saveBtn: "SAVE",
    loadBtn: "LOAD",
    manualSaveLabel: "手动存档槽",
    slotLabel: (n) => `Slot ${n}`,
    slotEmpty: (slot) => `${slot}: 空`,
    saveSlotNeedSetup: "请设置 ROM 和同步名（4个字符以上）。",
    savedToSlot: (slot, room, at) => `已保存到 ${slot}（${room} / ${at}）。`,
    noSaveInSlot: (slot) => `${slot} 没有存档数据。`,
    loadedFromSlot: (slot) => `已从 ${slot} 读取。`,
    restoringLabel: (rom, label, at) => `正在恢复 ${rom} 的${label}（${at || "已保存"}）...`,
    manualSaveDefaultLabel: "手动存档",
    syncBtn: "同步",
    syncNamePanelLabel: "同步名（区分数据·4个字符以上）",
    syncSaveBtn: "保存并同步",
    syncClearBtn: "解除",
    syncDeleteBtn: "删除KV",
    syncDeleteConfirm: "确定删除此同步名和ROM的KV数据吗？",
    syncDeleteYes: "删除",
    syncDeleteNo: "取消",
    syncCleared: "已解除同步名。",
    syncClearedWithHint: "已解除同步名（名称至少4个字符）。",
    syncSet: (name) => `已将同步名设为“${name}”，将使用此名称加载数据与地图。`,
    syncNewSave: "此同步名暂无旧数据，已按当前状态新建存档。",
    syncDeleteNoRom: "尚未加载 ROM，无法定位要删除的 KV 数据。",
    syncDeleteNoName: "未设置同步名，无法删除 KV 数据。",
    syncDeleted: (name) => `已删除同步名“${name}”的 KV 数据与本地存档。`,
    changeRom: "更换 ROM",
    resetBtn: "RESET",
    resetConfirm: "要清除此 ROM 的进度数据吗？",
    resetYes: "是",
    resetNo: "取消",
    apiKeyLabel: "Gemini API 密钥",
    syncNameLabel: "同步名称（区分数据与地图 / 至少4个字符）",
    syncNamePlaceholder: "例: explorer-zork1",
    romFileLabel: "ROM 文件",
    chooseFile: "选择文件",
    noFileSelected: "未选择文件",
    setupNotice: "请输入 API 密钥、同步名称（至少4个字符）并选择 ROM 文件。",
    resumeNotice: (name, savedAt) =>
      `发现上次存档（${name}${savedAt ? ` / ${savedAt}` : ""}）。选择同一名称与 ROM 即可自动恢复。`,
    enterApiKeyFirst: "请先输入 API 密钥。",
    enterSyncNameFirst: "请先输入至少4个字符的同步名称。",
    jszmLoadFailed: "jszm.js 加载失败",
    apiKeyMissing: "未设置 Gemini API 密钥。",
    startingRom: (name) => `正在启动 ${name}...`,
    resumingRom: (name, savedAt) => `正在自动恢复 ${name} 的上次状态（${savedAt || "自动存档"}）...`,
    askingGemini: "正在咨询 Gemini...",
    running: "运行中...",
    drawingArt: "正在生成插图...",
    artSkipped: (msg) => `跳过插图: ${msg}`,
    noRom: "尚未加载 ROM。",
    resetDone: "已重置进度数据与同步名称，请重新输入名称并选择 ROM。",
    changeRomNotice: "请选择新的 ROM 文件（其他 ROM 数据将保留）。",
    langChanged: (label) => `语言已更改（当前: ${label}）`,
    origHeader: "[原文]",
    transHeader: "[译文]",
    demoStart: (n) => `正在作为示范自动执行最多 ${n} 步...`
  },
  en: {
    introTitle: "Z-translator -Features-",
    introBullets: [
      "Play Zork and other \"Z-machine\" ROMs with AI assistance and auto-translation",
      "Act or ask questions in natural language, or ask for a demo (up to 3 auto steps)",
      "Auto-mapping (not always exact—use as a rough reference)",
      "Cloud save & cross-device sync via sync name (auto-save by default, plus manual saves anytime)"
    ],
    placeholder: "Action / Ask / Help",
    settingsTitle: "Settings",
    close: "Close",
    rawSection: "Original Text",
    mapSection: "Map",
    artSection: "Illustration",
    autoLookSection: "Auto Look after Move",
    displaySizeSection: "Display Size",
    fontSizeLabel: "Text Size",
    artSizeLabel: "Image Size",
    optArtAuto: "AUTO",
    optArtOn: "ON",
    optArtOff: "OFF",
    saveLoadBtn: "SAVE & LOAD",
    saveBtn: "SAVE",
    loadBtn: "LOAD",
    manualSaveLabel: "Manual Save Slot",
    slotLabel: (n) => `Slot ${n}`,
    slotEmpty: (slot) => `${slot}: Empty`,
    saveSlotNeedSetup: "Please set a ROM and sync name (4+ chars).",
    savedToSlot: (slot, room, at) => `Saved to ${slot} (${room} / ${at}).`,
    noSaveInSlot: (slot) => `No save data in ${slot}.`,
    loadedFromSlot: (slot) => `Loaded from ${slot}.`,
    restoringLabel: (rom, label, at) => `Restoring ${rom} ${label} (${at || "saved"})...`,
    manualSaveDefaultLabel: "manual save",
    syncBtn: "Sync",
    syncNamePanelLabel: "Sync Name (4+ chars)",
    syncSaveBtn: "Save & Sync",
    syncClearBtn: "Clear",
    syncDeleteBtn: "Delete KV",
    syncDeleteConfirm: "Delete KV data for this sync name & ROM?",
    syncDeleteYes: "Delete",
    syncDeleteNo: "Cancel",
    syncCleared: "Sync name cleared.",
    syncClearedWithHint: "Sync name cleared (must be at least 4 characters).",
    syncSet: (name) => `Sync name set to "${name}". Loading data and map under this name.`,
    syncNewSave: "No existing save for this sync name; saved current state as new.",
    syncDeleteNoRom: "No ROM loaded; cannot identify KV data to delete.",
    syncDeleteNoName: "No sync name set; cannot delete KV data.",
    syncDeleted: (name) => `Deleted KV and local save data for sync name "${name}".`,
    changeRom: "Change ROM",
    resetBtn: "RESET",
    resetConfirm: "Delete all progress for this ROM?",
    resetYes: "Yes",
    resetNo: "Cancel",
    apiKeyLabel: "Gemini API Key",
    syncNameLabel: "Sync Name (separates save & map / 4+ chars)",
    syncNamePlaceholder: "e.g. explorer-zork1",
    romFileLabel: "ROM File",
    chooseFile: "Choose File",
    noFileSelected: "No file selected",
    setupNotice: "Enter your API key, a sync name (4+ chars), and select a ROM file.",
    resumeNotice: (name, savedAt) =>
      `Previous save found (${name}${savedAt ? ` / ${savedAt}` : ""}). Auto-restores with the same name & ROM.`,
    enterApiKeyFirst: "Please enter your API key first.",
    enterSyncNameFirst: "Please enter a sync name (at least 4 characters).",
    jszmLoadFailed: "Failed to load jszm.js",
    apiKeyMissing: "Gemini API key is not set.",
    startingRom: (name) => `Starting ${name}...`,
    resumingRom: (name, savedAt) => `Auto-restoring ${name} (${savedAt || "auto save"})...`,
    askingGemini: "Asking Gemini...",
    running: "Running...",
    drawingArt: "Generating illustration...",
    artSkipped: (msg) => `Art skipped: ${msg}`,
    noRom: "No ROM loaded.",
    resetDone: "Progress and sync name reset. Please enter a name and select a ROM again.",
    changeRomNotice: "Select a new ROM file (other ROM data is preserved).",
    langChanged: (label) => `Language changed (current: ${label})`,
    origHeader: "[Original]",
    transHeader: "[Translation]",
    demoStart: (n) => `Running up to ${n} demo steps...`
  }
};

const dynamicUiCache = new Map();
let dynamicUiPending = null;
let currentSetupNotice = null;

function resolveMapConfig(name, id) {
  if (/zork\s*2|zork2/i.test(name)) {
    return { path: "./data/zork2-map.json", enable: true };
  }
  if (/zork\s*3|zork3/i.test(name)) {
    return { path: "./data/zork3-map.json", enable: true };
  }
  const isZork1 = /zork\s*1|zork1/i.test(name) || String(id || "").includes("840726");
  return { path: "./data/zork1-map.json", enable: isZork1 };
}

function normalizeLangInput(raw) {
  const v = String(raw || "").trim();
  const low = v.toLowerCase();
  if (!low || /^(auto|自動|default|자동|ブラウザ|browser)$/.test(low)) return null;
  if (/^(日本語|ja|jp|jpn|japanese|일본어|ja-jp)$/.test(low)) return "ja-JP";
  if (/^(英語|en|eng|english|영어|en-us|en-gb)$/.test(low)) return "en-US";
  if (/^(韓国語|ko|kor|korean|한국어|ko-kr)$/.test(low)) return "ko-KR";
  if (/^(中国語|簡体字|zh|zh-cn|chs|chinese|중국어|ch|cn)$/.test(low)) return "zh-CN";
  if (/^(繁体字|zh-tw|cht|taiwan)$/.test(low)) return "zh-TW";
  if (/^(フランス語|fr|fra|fre|french|프랑스어)$/.test(low)) return "fr-FR";
  if (/^(ドイツ語|de|deu|ger|german|독일어|ge)$/.test(low)) return "de-DE";
  if (/^(スペイン語|es|spa|spanish|스페인어)$/.test(low)) return "es-ES";
  return v;
}

const getLang = () => normalizeLangInput(langOverride) || BROWSER_LANG;
const getLangKey = () => String(getLang() || "").trim().toLowerCase();

function getLangFamily() {
  const l = getLangKey();
  if (l === "ja" || l.startsWith("ja-") || l.startsWith("ja_")) return "ja";
  if (l === "ko" || l.startsWith("ko-") || l.startsWith("ko_")) return "ko";
  if (l === "zh" || l.startsWith("zh-") || l.startsWith("zh_")) return "zh";
  if (l === "en" || l.startsWith("en-") || l.startsWith("en_")) return "en";
  return "other";
}

const isEnglishMode = () => getLangFamily() === "en";

function getLangLabel() {
  const l = getLang();
  try {
    const n = new Intl.DisplayNames(["en"], { type: "language" }).of(l);
    return n ? `${n} (${l})` : l;
  } catch {
    return l;
  }
}

function getActiveUi() {
  const fam = getLangFamily();
  if (fam === "ja" || fam === "ko" || fam === "zh" || fam === "en") return BUILTIN_UI[fam];
  const key = getLangKey();
  if (dynamicUiCache.has(key)) return dynamicUiCache.get(key);
  return BUILTIN_UI.ja;
}

function persistPrefs() {
  saveGlobalPrefs({
    geminiApiKey: apiKey,
    langOverride,
    artMode,
    autoArt: artMode !== "off",
    autoLook,
    showRaw,
    fontScale,
    artScale,
    showMap: mp ? !mp.classList.contains("hidden") : true
  });
  if (apiKey) localStorage.setItem("gemini_zork_api_key", apiKey);
}

function applyMediaScales() {
  fontScale = Math.min(1.5, Math.max(0.8, Number(fontScale) || 1));
  artScale = Math.min(1.4, Math.max(0.5, Number(artScale) || 1));

  document.documentElement.style.setProperty("--chat-font-scale", String(fontScale));
  document.documentElement.style.setProperty("--art-scale", String(artScale));

  const fontSlider = document.getElementById("font-scale-slider");
  const artSlider = document.getElementById("art-scale-slider");
  const fontVal = document.getElementById("font-scale-value");
  const artVal = document.getElementById("art-scale-value");

  const fontPct = Math.round(fontScale * 100);
  const artPct = Math.round(artScale * 100);

  if (fontSlider) fontSlider.value = String(fontPct);
  if (artSlider) artSlider.value = String(artPct);
  if (fontVal) fontVal.textContent = `${fontPct}%`;
  if (artVal) artVal.textContent = `${artPct}%`;
}

function bindScaleSliders() {
  const fontSlider = document.getElementById("font-scale-slider");
  const artSlider = document.getElementById("art-scale-slider");

  fontSlider?.addEventListener("input", () => {
    fontScale = Number(fontSlider.value) / 100;
    applyMediaScales();
    persistPrefs();
  });

  artSlider?.addEventListener("input", () => {
    artScale = Number(artSlider.value) / 100;
    applyMediaScales();
    persistPrefs();
  });
}

function setRadioValue(name, value) {
  document.querySelectorAll(`input[type="radio"][name="${name}"]`).forEach((el) => {
    el.checked = el.value === value;
  });
}

function getRadioValue(name, fallback) {
  const checked = document.querySelector(`input[type="radio"][name="${name}"]:checked`);
  return checked ? checked.value : fallback;
}

function setRadioLabelText(inputEl, text) {
  const label = inputEl?.closest("label");
  if (!label) return;
  for (const node of [...label.childNodes]) {
    if (node === inputEl) continue;
    if (node.nodeType === Node.TEXT_NODE) {
      node.remove();
    } else if (node.nodeType === Node.ELEMENT_NODE && !node.classList.contains("i18n-label")) {
      node.remove();
    }
  }
  let span = label.querySelector(".i18n-label");
  if (!span) {
    span = document.createElement("span");
    span.className = "i18n-label";
    label.appendChild(span);
  }
  span.textContent = ` ${text}`;
}

function applyUiToDom() {
  const ui = getActiveUi();
  const fam = getLangFamily();
  document.documentElement.lang = fam === "other" ? getLangKey().slice(0, 2) || "ja" : fam;

  if (inp) {
    const nextPh = ui.placeholder || BUILTIN_UI.ja.placeholder;
    inp.placeholder = nextPh;
    inp.setAttribute("placeholder", nextPh);
    inp.setAttribute("aria-label", nextPh);
  }
  if (settingsBtn) {
    settingsBtn.title = ui.settingsTitle;
    settingsBtn.setAttribute("aria-label", ui.settingsTitle);
  }

  const headerStrong = settingsPanel?.querySelector(".settings-header strong");
  if (headerStrong) headerStrong.textContent = ui.settingsTitle;
  if (closeSettingsBtn) closeSettingsBtn.textContent = ui.close;

  const titles = settingsPanel?.querySelectorAll(".settings-title");
  if (titles?.[0]) titles[0].textContent = ui.rawSection;
  if (titles?.[1]) titles[1].textContent = ui.mapSection;
  if (titles?.[2]) titles[2].textContent = ui.artSection;
  if (titles?.[3]) titles[3].textContent = ui.autoLookSection;
  if (titles?.[4]) titles[4].textContent = ui.displaySizeSection;

  const fontLabel = settingsPanel?.querySelector('label[for="font-scale-slider"]');
  const artLabel = settingsPanel?.querySelector('label[for="art-scale-slider"]');
  if (fontLabel) fontLabel.textContent = ui.fontSizeLabel;
  if (artLabel) artLabel.textContent = ui.artSizeLabel;

  const artAutoEl = document.querySelector('input[type="radio"][name="opt-art"][value="auto"]');
  const artOnEl = document.querySelector('input[type="radio"][name="opt-art"][value="on"]');
  const artOffEl = document.querySelector('input[type="radio"][name="opt-art"][value="off"]');
  setRadioLabelText(artAutoEl, "AUTO");
  setRadioLabelText(artOnEl, "ON");
  setRadioLabelText(artOffEl, "OFF");

  if (saveLoadBtn) saveLoadBtn.textContent = ui.saveLoadBtn;
  if (manualSaveBtn) manualSaveBtn.textContent = ui.saveBtn;
  if (manualLoadBtn) manualLoadBtn.textContent = ui.loadBtn;

  const saveSlotLabel = saveLoadPanel?.querySelector('label[for="save-slot-select"]');
  if (saveSlotLabel) saveSlotLabel.textContent = ui.manualSaveLabel;

  if (saveSlotSelect) {
    const opts = saveSlotSelect.querySelectorAll("option");
    opts.forEach((opt, idx) => {
      opt.textContent = typeof ui.slotLabel === "function" ? ui.slotLabel(idx + 1) : `Slot ${idx + 1}`;
    });
  }

  if (syncBtn) syncBtn.textContent = ui.syncBtn;

  const syncPanelLabel = syncPanel?.querySelector('label[for="sync-name-input"]');
  if (syncPanelLabel) syncPanelLabel.textContent = ui.syncNamePanelLabel;
  if (syncNameInput) syncNameInput.placeholder = ui.syncNamePlaceholder;
  if (syncSaveBtn) syncSaveBtn.textContent = ui.syncSaveBtn;
  if (syncClearBtn) syncClearBtn.textContent = ui.syncClearBtn;
  if (syncDeleteBtn) syncDeleteBtn.textContent = ui.syncDeleteBtn;

  const syncDelSpan = syncDeleteConfirm?.querySelector("span");
  if (syncDelSpan) syncDelSpan.textContent = ui.syncDeleteConfirm;
  if (syncDeleteYesBtn) syncDeleteYesBtn.textContent = ui.syncDeleteYes;
  if (syncDeleteNoBtn) syncDeleteNoBtn.textContent = ui.syncDeleteNo;

  if (changeRomBtn) changeRomBtn.textContent = ui.changeRom;
  if (resetBtn) resetBtn.textContent = ui.resetBtn;

  const resetSpan = resetConfirm?.querySelector("span");
  if (resetSpan) resetSpan.textContent = ui.resetConfirm;
  if (resetYesBtn) resetYesBtn.textContent = ui.resetYes;
  if (resetNoBtn) resetNoBtn.textContent = ui.resetNo;

  const sc = document.getElementById("sc");
  if (sc) {
    const introTitleEl = sc.querySelector("#intro-title");
    const introListEl = sc.querySelector("#intro-list");
    if (introTitleEl) introTitleEl.textContent = ui.introTitle || BUILTIN_UI.ja.introTitle;
    if (introListEl) {
      const list = Array.isArray(ui.introBullets) ? ui.introBullets : BUILTIN_UI.ja.introBullets;
      introListEl.innerHTML = "";
      list.forEach((item) => {
        const li = document.createElement("li");
        li.textContent = item;
        introListEl.appendChild(li);
      });
    }

    const labels = sc.querySelectorAll(".field label");
    if (labels[0]) labels[0].textContent = ui.apiKeyLabel;
    if (labels[1]) labels[1].textContent = ui.syncNameLabel;
    if (labels[2]) labels[2].textContent = ui.romFileLabel;
    const snInput = sc.querySelector("#sn");
    if (snInput) snInput.placeholder = ui.syncNamePlaceholder;
    const fileBtn = sc.querySelector("#f-btn");
    const fileName = sc.querySelector("#f-name");
    const noticeEl = sc.querySelector("#h");
    if (fileBtn) fileBtn.textContent = ui.chooseFile;
    if (fileName && !romName) fileName.textContent = ui.noFileSelected;
    if (noticeEl) noticeEl.textContent = currentSetupNotice || ui.setupNotice;
  }

  refreshSaveSlotMeta();
}

function buildEnglishHelpBase() {
  return [
    "[Commands]",
    "- Gear button / setting (settings / config): Open Settings panel",
    "- help (?): Show this help",
    "- sync [name] / sync off: Set or disable sync name",
    "- gemini [question]: Chat with Gemini without advancing the game",
    "- lang [code/auto]: Change translation language (current: {lang})",
    "- map / hide map: Toggle map panel",
    "- art: Show scene illustration",
    "- regen art: Edit prompt and regenerate scene illustration",
    "- map analysis: Show graph vs reference map report",
    "",
    "[Basic Zork Commands]",
    "- n / s / e / w / ne / nw / se / sw / u / d: Move",
    "- look (l): Examine the current room",
    "- inventory (i): Check your items",
    "- score: Check current score and moves",
    "- open / close / read / examine (x) / take / drop [item]"
  ].join("\n");
}

async function ensureDynamicUi() {
  const fam = getLangFamily();
  if (fam !== "other" || !apiKey) return;
  const key = getLangKey();
  if (dynamicUiCache.has(key)) {
    applyUiToDom();
    return;
  }
  if (dynamicUiPending) return dynamicUiPending;

  dynamicUiPending = (async () => {
    try {
      const base = {
        introTitle: BUILTIN_UI.ja.introTitle,
        introBullets: BUILTIN_UI.ja.introBullets,
        placeholder: BUILTIN_UI.ja.placeholder,
        settingsTitle: BUILTIN_UI.en.settingsTitle,
        close: BUILTIN_UI.en.close,
        rawSection: BUILTIN_UI.en.rawSection,
        mapSection: BUILTIN_UI.en.mapSection,
        artSection: BUILTIN_UI.en.artSection,
        autoLookSection: BUILTIN_UI.en.autoLookSection,
        displaySizeSection: BUILTIN_UI.en.displaySizeSection,
        fontSizeLabel: BUILTIN_UI.en.fontSizeLabel,
        artSizeLabel: BUILTIN_UI.en.artSizeLabel,
        saveLoadBtn: BUILTIN_UI.en.saveLoadBtn,
        saveBtn: BUILTIN_UI.en.saveBtn,
        loadBtn: BUILTIN_UI.en.loadBtn,
        manualSaveLabel: BUILTIN_UI.en.manualSaveLabel,
        slotEmptyTemplate: "{slot}: Empty",
        saveSlotNeedSetup: BUILTIN_UI.en.saveSlotNeedSetup,
        savedToSlotTemplate: "Saved to {slot} ({room} / {at}).",
        noSaveInSlotTemplate: "No save data in {slot}.",
        loadedFromSlotTemplate: "Loaded from {slot}.",
        restoringLabelTemplate: "Restoring {rom} {label} ({at})...",
        manualSaveDefaultLabel: BUILTIN_UI.en.manualSaveDefaultLabel,
        syncBtn: BUILTIN_UI.en.syncBtn,
        syncNamePanelLabel: BUILTIN_UI.en.syncNamePanelLabel,
        syncSaveBtn: BUILTIN_UI.en.syncSaveBtn,
        syncClearBtn: BUILTIN_UI.en.syncClearBtn,
        syncDeleteBtn: BUILTIN_UI.en.syncDeleteBtn,
        syncDeleteConfirm: BUILTIN_UI.en.syncDeleteConfirm,
        syncDeleteYes: BUILTIN_UI.en.syncDeleteYes,
        syncDeleteNo: BUILTIN_UI.en.syncDeleteNo,
        syncCleared: BUILTIN_UI.en.syncCleared,
        syncClearedWithHint: BUILTIN_UI.en.syncClearedWithHint,
        syncSetTemplate: 'Sync name set to "{name}". Loading data and map under this name.',
        syncNewSave: "No existing save for this sync name; saved current state as new.",
        syncDeleteNoRom: "No ROM loaded; cannot identify KV data to delete.",
        syncDeleteNoName: "No sync name set; cannot delete KV data.",
        syncDeletedTemplate: 'Deleted KV and local save data for sync name "{name}".',
        changeRom: BUILTIN_UI.en.changeRom,
        resetBtn: BUILTIN_UI.en.resetBtn,
        resetConfirm: BUILTIN_UI.en.resetConfirm,
        resetYes: BUILTIN_UI.en.resetYes,
        resetNo: BUILTIN_UI.en.resetNo,
        apiKeyLabel: BUILTIN_UI.en.apiKeyLabel,
        syncNameLabel: BUILTIN_UI.en.syncNameLabel,
        syncNamePlaceholder: BUILTIN_UI.en.syncNamePlaceholder,
        romFileLabel: BUILTIN_UI.en.romFileLabel,
        chooseFile: BUILTIN_UI.en.chooseFile,
        noFileSelected: BUILTIN_UI.en.noFileSelected,
        setupNotice: BUILTIN_UI.en.setupNotice,
        langChangedTemplate: "Language changed (current: {lang})",
        origHeader: BUILTIN_UI.en.origHeader,
        transHeader: BUILTIN_UI.en.transHeader,
        demoStartTemplate: "Running up to {n} demo steps...",
        helpTemplate: buildEnglishHelpBase()
      };

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: `Translate ALL JSON string values naturally and strictly into ${getLangLabel()}. Keep JSON keys and {placeholders} intact. Return ONLY a valid JSON object.`
            }]
          },
          contents: [{ role: "user", parts: [{ text: JSON.stringify(base) }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 4096,
            responseMimeType: "application/json"
          }
        })
      });
      const j = await res.json();
      if (!res.ok) throw new Error((j.error && j.error.message) || `API ${res.status}`);
      const raw = (j.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
      const match = raw.match(/\{[\s\S]*\}/);
      if (!match) throw new Error("UI JSON parse failed");
      const parsed = JSON.parse(match[0]);

      const fill = (tpl, vars) =>
        String(tpl || "").replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ""));

      const merged = {
        ...BUILTIN_UI.en,
        ...parsed,
        optArtAuto: "AUTO",
        optArtOn: "ON",
        optArtOff: "OFF",
        placeholder: parsed.placeholder || BUILTIN_UI.en.placeholder,
        introTitle: parsed.introTitle || BUILTIN_UI.en.introTitle,
        introBullets: Array.isArray(parsed.introBullets) ? parsed.introBullets : BUILTIN_UI.en.introBullets,
        slotLabel: (n) => `Slot ${n}`,
        slotEmpty: (slot) => fill(parsed.slotEmptyTemplate || "{slot}: Empty", { slot }),
        savedToSlot: (slot, room, at) =>
          fill(parsed.savedToSlotTemplate || "Saved to {slot} ({room} / {at}).", { slot, room, at }),
        noSaveInSlot: (slot) => fill(parsed.noSaveInSlotTemplate || "No save data in {slot}.", { slot }),
        loadedFromSlot: (slot) => fill(parsed.loadedFromSlotTemplate || "Loaded from {slot}.", { slot }),
        restoringLabel: (rom, label, at) =>
          fill(parsed.restoringLabelTemplate || "Restoring {rom} {label} ({at})...", {
            rom,
            label,
            at: at || "saved"
          }),
        syncSet: (name) => fill(parsed.syncSetTemplate || 'Sync name set to "{name}".', { name }),
        syncDeleted: (name) => fill(parsed.syncDeletedTemplate || 'Deleted KV data for "{name}".', { name }),
        langChanged: (label) =>
          fill(parsed.langChangedTemplate || "Language changed (current: {lang})", { lang: label }),
        demoStart: (n) => fill(parsed.demoStartTemplate || "Running up to {n} demo steps...", { n }),
        helpTemplate: parsed.helpTemplate || buildEnglishHelpBase()
      };
      dynamicUiCache.set(key, merged);
      applyUiToDom();
    } catch (err) {
      console.warn("ensureDynamicUi failed:", err);
    } finally {
      dynamicUiPending = null;
    }
  })();
  return dynamicUiPending;
}

function syncSettingsUi() {
  applyUiToDom();
  setRadioValue("opt-raw", showRaw ? "on" : "off");
  setRadioValue("opt-map", mp && !mp.classList.contains("hidden") ? "on" : "off");
  setRadioValue("opt-art", artMode);
  setRadioValue("opt-auto-look", autoLook ? "on" : "off");
  applyMediaScales();
  if (resetConfirm) resetConfirm.classList.add("hidden");
  if (syncDeleteConfirm) syncDeleteConfirm.classList.add("hidden");
  if (saveLoadPanel) saveLoadPanel.classList.add("hidden");
  if (syncNameInput) syncNameInput.value = syncName || "";
  refreshSaveSlotMeta();
  ensureDynamicUi();
}

function bindInstantSettingsRadios() {
  document.querySelectorAll('input[type="radio"][name="opt-raw"]').forEach((el) => {
    el.addEventListener("change", () => {
      showRaw = getRadioValue("opt-raw", "on") === "on";
      persistPrefs();
    });
  });

  document.querySelectorAll('input[type="radio"][name="opt-map"]').forEach((el) => {
    el.addEventListener("change", () => {
      const visible = getRadioValue("opt-map", "off") === "on";
      if (mp) {
        mp.classList.toggle("hidden", !visible);
        if (visible) {
          mapEngine.render();
          applyMapZoom(true);
        }
      }
      persistPrefs();
    });
  });

  document.querySelectorAll('input[type="radio"][name="opt-art"]').forEach((el) => {
    el.addEventListener("change", () => {
      artMode = getRadioValue("opt-art", "auto");
      persistPrefs();
    });
  });

  document.querySelectorAll('input[type="radio"][name="opt-auto-look"]').forEach((el) => {
    el.addEventListener("change", () => {
      autoLook = getRadioValue("opt-auto-look", "on") === "on";
      persistPrefs();
    });
  });
}

function setSettingsOpen(open) {
  if (!settingsPanel) return;
  if (open) {
    syncSettingsUi();
    settingsPanel.classList.remove("hidden");
  } else {
    if (resetConfirm) resetConfirm.classList.add("hidden");
    if (syncDeleteConfirm) syncDeleteConfirm.classList.add("hidden");
    if (syncPanel) syncPanel.classList.add("hidden");
    if (saveLoadPanel) saveLoadPanel.classList.add("hidden");
    settingsPanel.classList.add("hidden");
  }
}

async function buildHelpText() {
  const fam = getLangFamily();
  const langLabel = getLangLabel();
  if (fam === "ko") {
    return [
      "[명령어]",
      "- 톱니바퀴 버튼 / 설정 (setting / settings / config): 설정 패널 열기",
      "- 도움말 (help / ?): 이 안내 표시",
      "- sync [이름] / sync off: 동기화 이름 설정/해제",
      "- 제미나이 [질문] (gemini [질문]): 턴을 진행하지 않고 Gemini와 대화 (일반 질문도 자동 판별)",
      "- 언어 [언어/auto] (lang [code/auto]): 번역 언어 변경 (현재: " + langLabel + ")",
      "- 지도 / 지도 숨기기 (map / hide map): 지도 표시 전환",
      "- 그림 (art): 삽화 표시",
      "- 그림 재생성 (regen art): 프롬프트 편집 후 삽화 재생성",
      "- 맵 분석 (map analysis): 그래프와 참조 맵 비교",
      "",
      "[기본 영어 명령]",
      "- n / s / e / w / ne / nw / se / sw / u / d: 이동",
      "- look (l): 주변 둘러보기 / inventory (i): 소지품 확인 / score: 점수 확인",
      "- open / close / read / examine (x) / take / drop [item]"
    ].join("\n");
  }
  if (fam === "zh") {
    return [
      "[命令]",
      "- 右下齿轮按钮 / 设置 (setting / settings / config): 打开设置面板",
      "- 帮助 (help / ?): 显示此说明",
      "- sync [名称] / sync off: 设置或关闭同步名称",
      "- Gemini [问题]: 不推进回合直接咨询 Gemini（普通提问也会自动识别）",
      "- 语言 [语言/auto] (lang [code/auto]): 切换翻译语言（当前: " + langLabel + "）",
      "- 地图 / 隐藏地图 (map / hide map): 切换地图显示",
      "- 插图 (art): 显示插图",
      "- 重新生成插图 (regen art): 编辑提示词后重新生成插图",
      "- 地图分析 (map analysis): 显示图谱与参考地图对比",
      "",
      "[基础 Zork 命令]",
      "- n / s / e / w / ne / nw / se / sw / u / d: 移动",
      "- look (l): 观察当前房间 / inventory (i): 查看物品栏 / score: 查看分数",
      "- open / close / read / examine (x) / take / drop [物品]"
    ].join("\n");
  }
  if (fam === "en") {
    return buildEnglishHelpBase().replace("{lang}", langLabel);
  }
  if (fam === "other") {
    await ensureDynamicUi();
    const ui = dynamicUiCache.get(getLangKey());
    if (ui?.helpTemplate) {
      return String(ui.helpTemplate).replace("{lang}", langLabel);
    }
    return buildEnglishHelpBase().replace("{lang}", langLabel);
  }
  return [
    "【表示・操作コマンド】",
    "・右下の歯車ボタン / 設定（setting / settings / config）：設定パネルを開く",
    "・ヘルプ（help / ?）：この案内を表示",
    "・同期 [名前] / 同期 解除（sync [name] / sync off）：同期名の設定・解除（データとマップを完全分離）",
    "・ジェミニ [質問]：VMを進めずにGeminiへ相談・雑談（呼びかけなしでも質問・雑談は自動判別）",
    "・言語 [言語名/auto]：翻訳言語を変更（現在: " + langLabel + "）",
    "・地図 / 地図を隠す（map / hide map）：探索マップの表示切替",
    "・絵を見る（art）：現在の場面の挿絵を表示",
    "・絵を再生成（regen art）：プロンプトを編集して挿絵を再生成（部屋ごとに記憶）",
    "・マップ解析（map analysis）：実測グラフと参照マップの差分を表示",
    "",
    "【基本的な英語コマンド（そのまま入力OK）】",
    "・n / s / e / w / ne / nw / se / sw / u / d ：移動",
    "・look（l）：現在の場所を詳しく見る / inventory（i）：持ち物を確認する / score：スコアと手数を確認する",
    "・open / close / read / examine（x）/ take / drop [物]"
  ].join("\n");
}

function add(role, text) {
  if (role === "image") {
    const img = document.createElement("img");
    img.className = "scene-art";
    img.src = text;
    const ready = new Promise((resolve) => {
      if (img.complete) {
        box.scrollTop = box.scrollHeight;
        resolve(img);
        return;
      }
      const done = () => {
        box.scrollTop = box.scrollHeight;
        resolve(img);
      };
      img.addEventListener("load", done, { once: true });
      img.addEventListener("error", done, { once: true });
    });
    box.appendChild(img);
    box.scrollTop = box.scrollHeight;
    img.ready = ready;
    return img;
  }
  const d = document.createElement("div");
  d.className = `msg ${role}`;
  d.textContent = text;
  box.appendChild(d);
  box.scrollTop = box.scrollHeight;
  return d;
}

async function showArtWithPause(s, targetRoomId, targetRoomName, opts = {}) {
  if (isPitchBlackOutput(s) || targetRoomId === "pitch-black") return;
  const beforeCount = box.querySelectorAll("img.scene-art").length;
  await art(s, targetRoomId, targetRoomName, opts);
  const imgs = box.querySelectorAll("img.scene-art");
  const latestImg = imgs.length > beforeCount ? imgs[imgs.length - 1] : null;
  if (latestImg) {
    if (latestImg.ready) await latestImg.ready;
    await sleep(ART_REVEAL_DELAY_MS);
  }
}

function isConfirmPrompt(text) {
  return /\b(?:do you wish to|are you sure|affirmative)\b|\(Y\s+is\s+affirmative\)|再起動しますか|再挑戦しますか/i.test(
    String(text || "")
  );
}

function isPitchBlackOutput(text) {
  return /\bit is pitch black\b|\bmoved into a dark place\b/i.test(String(text || ""));
}

function isMovementCmd(cmd) {
  return /^(?:n|s|e|w|ne|nw|se|sw|u|d|in|out|north|south|east|west|northeast|northwest|southeast|southwest|up|down|enter(?:\s+.+)?|exit(?:\s+.+)?|go\s+(?:n|s|e|w|ne|nw|se|sw|u|d|in|out|north|south|east|west|up|down|through\s+.+)|climb\s+.+)$/i.test(
    (cmd || "").trim()
  );
}

function isLookCmd(cmd) {
  return /^(?:look|l|look\s+around)$/i.test((cmd || "").trim());
}

function extractRoomFromVmOutput(raw, cmd, fallbackRoom) {
  if (isPitchBlackOutput(raw)) return "Pitch Black";
  if (!isMovementCmd(cmd) && !isLookCmd(cmd)) return fallbackRoom;
  const firstLine = (raw || "")
    .replace(/^\>\s*/gm, "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean);
  if (!firstLine) return fallbackRoom;
  if (
    firstLine.length > 40 ||
    /[.!?]$/.test(firstLine) ||
    /^(?:you are|taken|dropped|opened|closed|i don't|there is|it is|what do you|that's not|the door|locked|nothing|score|time)/i.test(firstLine)
  ) {
    return fallbackRoom;
  }
  return firstLine;
}

function extractInitialRoomName(raw, fallback = "Start") {
  const lines = String(raw || "")
    .replace(/^\>\s*/gm, "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (
      line.length <= 40 &&
      !/[.!?]$/.test(line) &&
      !/^(?:zork|copyright|revision|release|serial|infocom|all rights|interactive)/i.test(line)
    ) {
      return line;
    }
  }
  return fallback;
}

async function gem(sys, prompt, { temperature = 0.25, maxOutputTokens = 1024, json = false } = {}) {
  const ui = getActiveUi();
  if (!apiKey) throw new Error(ui.apiKeyMissing);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const generationConfig = { temperature, maxOutputTokens };
  if (json) generationConfig.responseMimeType = "application/json";

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: sys }] },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig
  });

  const maxRetries = 2;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body
      });
      const j = await res.json();
      if (!res.ok) {
        const msg = (j.error && j.error.message) || `API ${res.status}`;
        if (attempt < maxRetries && (res.status === 429 || res.status >= 500)) {
          await sleep(500 * (attempt + 1));
          continue;
        }
        throw new Error(msg);
      }
      return (j.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
    } catch (err) {
      const isNetworkErr =
        err instanceof TypeError ||
        /ERR_CONNECTION_CLOSED|Failed to fetch|NetworkError/i.test(String(err?.message || ""));
      if (attempt < maxRetries && isNetworkErr) {
        await sleep(500 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

function buildCompactTurnContext() {
  const turns = recentHistory
    .filter((h) => h && (h.role === "user" || h.role === "cmd"))
    .slice(-6)
    .map((h) => `${h.role === "cmd" ? "CMD" : "USER"}: ${h.text}`);
  return turns.join("\n");
}

async function askGeminiFreeChat(question) {
  const ctx = buildCompactTurnContext();
  const sys = [
    "You are a knowledgeable, concise guide for Infocom text adventures (Zork I / II / III).",
    "This is free-chat mode: do NOT execute or pretend to execute game turns.",
    `Respond strictly in ${getLangLabel()}.`,
    "Use the current room name, last command, and raw scene description accurately. If something is unknown from the scene, say so rather than guessing.",
    `ROM: ${romName || "None"} / Room: ${roomName}`,
    lastCmd ? `Last command: ${lastCmd}` : "",
    scene ? `Current raw scene:\n${scene.slice(0, 600)}` : ""
  ].filter(Boolean).join("\n");
  const prompt = ctx ? `Recent player turns:\n${ctx}\n\nQuestion: ${question}` : question;
  return gem(sys, prompt, { temperature: 0.3, maxOutputTokens: 1024 });
}

function parseJsonLoose(raw) {
  const trimmed = String(raw || "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

async function routeUserInput(userInput, waitingConfirm) {
  const ctx = buildCompactTurnContext();
  const sys = [
    "You are a strict intent router for an Infocom Zork text adventure client.",
    "Classify the user's input into ONE mode and return ONLY valid JSON:",
    '  {"mode":"chat","reply":"..."}',
    '  {"mode":"cmd","cmd":"..."}',
    '  {"mode":"demo","cmds":["..."]}',
    "",
    "Strict rules:",
    "- Use mode='chat' for questions, explanations, asking how/whether something works, opinions, confusion, or hypotheticals (e.g., '消せる？', 'どうやって〜', '〜って何', 'おすすめは？', 'できるかな'). Do NOT advance the game in 'chat' mode.",
    "- Use mode='cmd' ONLY when the user explicitly orders an immediate game action (e.g., '北へ行く', 'ランタンを消して', '窓を開ける', '持ち物を見る', 'look').",
    `- Use mode='demo' ONLY when the user explicitly asks to demonstrate/play commands as an example (max ${DEMO_MAX_STEPS} cmds).`,
    "- For Zork parser commands, use lowercase English (e.g., 'turn off lamp', 'examine mailbox', 'n', 'open window'). Never use 'look <obj>' (use 'examine <obj>' or 'look at <obj>').",
    `- Write 'reply' strictly in ${getLangLabel()}.`,
    `Context: ROM=${romName || "None"}, Room=${roomName}, LastCmd=${lastCmd || "none"}, ConfirmPrompt=${waitingConfirm}`
  ].join("\n");

  const prompt = [
    scene ? `Current raw scene:\n${scene.slice(0, 600)}` : "",
    ctx ? `Recent player turns:\n${ctx}` : "",
    `User input: ${userInput}`
  ].filter(Boolean).join("\n\n");

  const raw = await gem(sys, prompt, { temperature: 0.1, maxOutputTokens: 1024, json: true });
  const parsed = parseJsonLoose(raw);
  if (parsed && (parsed.mode === "chat" || parsed.mode === "cmd" || parsed.mode === "demo")) {
    return parsed;
  }

  if (/^DEMO:\s*/i.test(raw)) {
    return {
      mode: "demo",
      cmds: raw.replace(/^DEMO:\s*/i, "").split("|").map((s) => s.trim()).filter(Boolean)
    };
  }
  if (/^CHAT:\s*/i.test(raw)) {
    return { mode: "chat", reply: raw.replace(/^CHAT:\s*/i, "").trim() };
  }
  return { mode: "cmd", cmd: raw.replace(/^CMD:\s*/i, "").replace(/["'`]/g, "").trim() };
}

function binarizeTo1Bit(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const srcW = img.width;
      const srcH = img.height;
      if (!srcW || !srcH) {
        resolve(dataUrl);
        return;
      }
      const maxDim = 512;
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);

      const imageData = ctx.getImageData(0, 0, w, h);
      const d = imageData.data;
      const gray = new Float32Array(w * h);

      const darknessScale = 0.76;
      const threshold = 132;

      for (let i = 0; i < w * h; i++) {
        const idx = i * 4;
        gray[i] = (0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]) * darknessScale;
      }

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const oldVal = gray[i];
          const newVal = oldVal < threshold ? 0 : 255;
          const err = (oldVal - newVal) / 8;

          gray[i] = newVal;
          if (x + 1 < w) gray[i + 1] += err;
          if (x + 2 < w) gray[i + 2] += err;
          if (y + 1 < h) {
            if (x - 1 >= 0) gray[i + w - 1] += err;
            gray[i + w] += err;
            if (x + 1 < w) gray[i + w + 1] += err;
          }
          if (y + 2 < h) gray[i + w * 2] += err;
        }
      }

      for (let i = 0; i < w * h; i++) {
        const v = gray[i] < threshold ? 0 : 255;
        const idx = i * 4;
        d[idx] = v;
        d[idx + 1] = v;
        d[idx + 2] = v;
        d[idx + 3] = 255;
      }

      ctx.putImageData(imageData, 0, 0);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function sanitizeArtSubject(rawSubject) {
  return String(rawSubject || "")
    .replace(/\b(?:forbidding|decaying|abandoned|ruined|corpse|blood|gore|nude|naked|erotic|nsfw)\b/gi, "ancient")
    .replace(
      /\b(?:people|person|humans?|adventurers?|travelers?|explorers?|figures?|characters?|silhouettes? of (?:people|men|women|humans?)|thief|wizard|npc|portrait)\b/gi,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();
}

function buildArtPrompt(s, targetRoomName) {
  const desc = (s || "").replace(/\s+/g, " ").trim();
  const hint = mapEngine.getArtHint(roomId === "pitch-black" ? null : roomId);
  const rawSubj = hint?.subject || `${targetRoomName}. ${desc}`;
  const subj = sanitizeArtSubject(rawSubj);

  const isOutdoor =
    /\b(?:west of house|north of house|south of house|behind house|barrow|gazebo|garden|lawn|meadow|forest|clearing|woods|trees|path|trail|canyon|cliff|ledge|ridge|volcano|crater|ocean|sea|shore|beach|coast|lake|river|stream|waterfall|bridge|chasm|vista|sky|sunlight|moonlight|outdoor)\b/i.test(
      `${targetRoomName} ${desc}`
    );

  const noPeopleClause =
    "Uninhabited scene, strictly no people, no humans, no figures, no silhouettes of people, no adventurer, empty environment.";

  const stylePrompt = isOutdoor
    ? [
        "OSR tabletop RPG ink illustration, heavy 1-bit woodcut engraving, pure black and white, dense black shadows, bold crosshatching, high-contrast chiaroscuro, stark ink on aged paper.",
        "Outdoor nighttime scene, pitch-black sky filled with dense dark crosshatching and heavy black storm clouds, no bright white sky, dense black tree silhouettes framing the edges, deep cast shadows on the ground, rough hand-inked textures.",
        noPeopleClause
      ].join(" ")
    : [
        "OSR tabletop RPG ink illustration, heavy 1-bit woodcut engraving, pure black and white, dense black shadows, bold crosshatching, high-contrast chiaroscuro, stark ink on aged paper.",
        "Enclosed subterranean indoor scene, solid pitch-black background shadows, dramatic contrast, rough hand-inked textures.",
        noPeopleClause
      ].join(" ");

  return `${stylePrompt} Scene: ${subj}`;
}

function promptArtEditModal(initialPrompt, { defaultPrompt = "", hasSaved = false } = {}) {
  return new Promise((resolve) => {
    document.getElementById("art-prompt-modal")?.remove();

    const overlay = document.createElement("div");
    overlay.id = "art-prompt-modal";
    overlay.style.cssText = [
      "position:fixed",
      "inset:0",
      "z-index:9999",
      "display:flex",
      "align-items:center",
      "justify-content:center",
      "padding:16px",
      "background:rgba(0,0,0,0.72)"
    ].join(";");

    const card = document.createElement("div");
    card.style.cssText = [
      "width:min(640px,100%)",
      "max-height:88vh",
      "background:#141414",
      "color:#f2f2f2",
      "border:1px solid rgba(255,255,255,0.2)",
      "border-radius:10px",
      "padding:14px",
      "display:flex",
      "flex-direction:column",
      "gap:10px"
    ].join(";");

    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <div style="font-weight:700;font-size:0.95rem;">再生成プロンプトの編集</div>
        ${hasSaved ? '<span style="font-size:0.75rem;color:#9ec5fe;">この部屋の前回の編集内容を復元しました</span>' : ""}
      </div>
      <textarea id="art-prompt-textarea" rows="14" style="width:100%;min-height:260px;max-height:65vh;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid rgba(255,255,255,0.25);background:#0c0c0c;color:#fff;font-size:0.88rem;line-height:1.45;resize:vertical;"></textarea>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <button type="button" id="art-prompt-default" style="padding:8px 12px;border-radius:8px;border:1px solid rgba(255,255,255,0.25);background:#1f1f1f;color:#ddd;font-size:0.82rem;cursor:pointer;">自動生成に戻す</button>
        <div style="display:flex;gap:8px;">
          <button type="button" id="art-prompt-cancel" style="padding:8px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.25);background:#222;color:#fff;cursor:pointer;">キャンセル</button>
          <button type="button" id="art-prompt-run" style="padding:8px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.35);background:#2b59c3;color:#fff;font-weight:700;cursor:pointer;">この内容で再生成</button>
        </div>
      </div>
    `;

    overlay.appendChild(card);
    (document.getElementById("app") || document.body).appendChild(overlay);

    const ta = card.querySelector("#art-prompt-textarea");
    const defaultBtn = card.querySelector("#art-prompt-default");
    const cancelBtn = card.querySelector("#art-prompt-cancel");
    const runBtn = card.querySelector("#art-prompt-run");
    ta.value = initialPrompt;
    ta.focus();

    let resetToDefault = false;

    const finish = (val) => {
      overlay.remove();
      resolve(val);
    };

    defaultBtn.addEventListener("click", () => {
      ta.value = defaultPrompt || initialPrompt;
      resetToDefault = true;
      ta.focus();
    });
    cancelBtn.addEventListener("click", () => finish(null));
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) finish(null);
    });
    runBtn.addEventListener("click", () => {
      const next = ta.value.trim();
      if (!next) {
        finish(null);
        return;
      }
      finish({ prompt: next, resetToDefault });
    });
  });
}

async function requestArtDataUrl(prompt, meta = {}) {
  const res = await fetch("/api/art", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      romId: meta.romId || romId || "unknown",
      roomId: meta.roomId || roomId || "unknown",
      styleVersion: ART_STYLE_VERSION,
      bypassCache: Boolean(meta.forceRegen || meta.skipCache)
    })
  });
  const j = await res.json();
  if (!res.ok || !j.dataUrl) {
    throw new Error(j.error || `HTTP ${res.status}`);
  }
  return { dataUrl: j.dataUrl, is1Bit: Boolean(j.is1Bit) };
}

async function saveArtToR2(dataUrl, meta = {}) {
  try {
    await fetch("/api/art", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        saveDataUrl: dataUrl,
        romId: meta.romId || romId || "unknown",
        roomId: meta.roomId || roomId || "unknown",
        styleVersion: ART_STYLE_VERSION
      })
    });
  } catch {
    // キャッシュ保存失敗時は表示を優先
  }
}

async function art(
  s,
  targetRoomId,
  targetRoomName,
  { forceRegen = false, skipCache = false, customPrompt = null } = {}
) {
  if (isPitchBlackOutput(s) || targetRoomId === "pitch-black") return;

  const effectiveCacheBypass = forceRegen || skipCache;

  if (!effectiveCacheBypass && romId && targetRoomId) {
    const cached = await getCachedArt(romId, targetRoomId, ART_STYLE_VERSION);
    if (cached) {
      add("image", cached);
      return;
    }
  }

  const ui = getActiveUi();
  const ld = add("system", ui.drawingArt);
  try {
    const primaryPrompt = customPrompt || buildArtPrompt(s, targetRoomName);
    const artMeta = { romId, roomId: targetRoomId, forceRegen, skipCache: effectiveCacheBypass };

    let artResult;
    try {
      artResult = await requestArtDataUrl(primaryPrompt, artMeta);
    } catch (firstErr) {
      const msg = String(firstErr?.message || "");
      if (!/8007|NSFW/i.test(msg)) throw firstErr;
      const fallbackPrompt = [
        "OSR tabletop RPG ink illustration, heavy 1-bit woodcut engraving, pure black and white, dense black shadows.",
        "Uninhabited scene, strictly no people, no humans, no figures, no silhouettes of people, no adventurer, empty environment.",
        targetRoomName
      ].join(" ");
      artResult = await requestArtDataUrl(fallbackPrompt, artMeta);
    }

    ld.remove();

    const bwDataUrl = artResult.is1Bit
      ? artResult.dataUrl
      : await binarizeTo1Bit(artResult.dataUrl);

    if (!artResult.is1Bit && romId && targetRoomId) {
      await saveArtToR2(bwDataUrl, artMeta);
    }
    if (romId && targetRoomId) {
      await setCachedArt(romId, targetRoomId, bwDataUrl, ART_STYLE_VERSION);
    }
    add("image", bwDataUrl);
  } catch (e) {
    ld.remove();
    add("system", ui.artSkipped(e.message));
  }
}

async function formatVmMessage(raw, targetRoomName, showRoomHeader) {
  await ensureDynamicUi();
  const cleanRaw = String(raw || "").replace(/^\>\s*/gm, "").trim();
  const ui = getActiveUi();

  if (isEnglishMode()) {
    return cleanRaw;
  }

  const sys = [
    `Translate the Z-machine output strictly into ${getLangLabel()}.`,
    showRoomHeader
      ? `Start the translation with the translated room name followed by (${targetRoomName}).`
      : "Do not add a room title line if it is just an action result.",
    "Do NOT output CMD: or > lines.",
    "Output ONLY the translated text."
  ].join("\n");

  const translated = (await gem(sys, cleanRaw, { temperature: 0.2, maxOutputTokens: 1024 })).trim();
  const parts = [];
  if (showRaw) {
    parts.push(`${ui.origHeader}\n${cleanRaw}`);
  }
  parts.push(`${ui.transHeader}\n${translated}`);
  return parts.join("\n\n").trim();
}

function getSyncScopeKey(targetRomId, targetSyncName = syncName) {
  const safeName = encodeURIComponent(targetSyncName || "default");
  return `${targetRomId}__name_${safeName}`;
}

function captureMapSnapshot() {
  return {
    visited: structuredClone(mapEngine.visited || {}),
    edges: structuredClone(mapEngine.edges || []),
    mismatches: structuredClone(mapEngine.mismatches || []),
    currentRoomId: mapEngine.currentRoomId || null
  };
}

function mergeMapSnapshots(a, b) {
  const snapA = a && typeof a === "object" ? a : null;
  const snapB = b && typeof b === "object" ? b : null;
  if (!snapA) return snapB;
  if (!snapB) return snapA;

  const countA = Object.keys(snapA.visited || {}).length;
  const countB = Object.keys(snapB.visited || {}).length;
  const primary = countB > countA ? snapB : snapA;
  const secondary = primary === snapA ? snapB : snapA;

  const visited = { ...(secondary.visited || {}), ...(primary.visited || {}) };
  for (const [id, room] of Object.entries(secondary.visited || {})) {
    if (!visited[id]) {
      visited[id] = room;
    } else {
      visited[id] = {
        ...room,
        ...visited[id],
        visitCount: Math.max(room?.visitCount || 0, visited[id]?.visitCount || 0)
      };
    }
  }

  const edgeMap = new Map();
  for (const e of [...(secondary.edges || []), ...(primary.edges || [])]) {
    if (e && e.from && e.to) edgeMap.set(`${e.from}::${e.dir}::${e.to}`, e);
  }

  const mismatchMap = new Map();
  for (const m of [...(secondary.mismatches || []), ...(primary.mismatches || [])]) {
    if (m) mismatchMap.set(`${m.from}::${m.dir}::${m.expectedTo}::${m.actualTo}`, m);
  }

  return {
    visited,
    edges: [...edgeMap.values()],
    mismatches: [...mismatchMap.values()],
    currentRoomId: primary.currentRoomId || secondary.currentRoomId || null
  };
}

async function applyMapSnapshot(snap) {
  if (!snap || !snap.visited) return;
  mapEngine.visited = snap.visited;
  mapEngine.edges = Array.isArray(snap.edges) ? snap.edges : [];
  mapEngine.mismatches = Array.isArray(snap.mismatches) ? snap.mismatches : [];
  mapEngine.currentRoomId = snap.currentRoomId || null;
  if (romId) {
    await saveMapRun(getSyncScopeKey(romId), {
      visited: mapEngine.visited,
      edges: mapEngine.edges,
      mismatches: mapEngine.mismatches,
      currentRoomId: mapEngine.currentRoomId
    });
  }
  mapEngine.render();
  applyMapZoom(true);
}

async function cloudPushSlot(targetRomId, slotName, payload) {
  if (!syncName || !targetRomId) return false;
  try {
    const qs = new URLSearchParams({
      key: syncName,
      name: syncName,
      romId: targetRomId,
      slot: slotName
    });
    const res = await fetch(`/api/sync?${qs}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, syncName })
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function cloudPullSlot(targetRomId, slotName) {
  if (!syncName || !targetRomId) return null;
  try {
    const qs = new URLSearchParams({
      key: syncName,
      name: syncName,
      romId: targetRomId,
      slot: slotName
    });
    const res = await fetch(`/api/sync?${qs}`, { cache: "no-store" });
    if (!res.ok) return null;
    const j = await res.json();
    return j?.data || null;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes) {
  if (!bytes) return null;
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    bin += String.fromCharCode.apply(null, arr.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  if (!b64 || typeof b64 !== "string") return null;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function captureVmSnapshot() {
  if (vmSaveBuffer instanceof Uint8Array && vmSaveBuffer.length > 0) {
    return { kind: "zorkSave", payload: bytesToBase64(vmSaveBuffer) };
  }
  return null;
}

function createAndWireVm(bytes) {
  const instance = new JSZM(bytes);
  instance.print = function* (x) { buf += x; };
  instance.highlight = function* () {};
  instance.read = function* () { return yield { __jszm_need_input: true }; };
  instance.save = function* (data) {
    try {
      if (data instanceof Uint8Array) {
        vmSaveBuffer = new Uint8Array(data);
        if (romId && !silentSaveActive) {
          persistRomSlotAsync(romId, "auto_save", {
            romName,
            roomId,
            roomName,
            scene,
            lastCmd,
            recentHistory: recentHistory.slice(-20),
            vmSnapshot: { kind: "zorkSave", payload: bytesToBase64(vmSaveBuffer) },
            mapSnapshot: captureMapSnapshot(),
            savedAt: new Date().toLocaleString()
          });
        }
      }
      return true;
    } catch {
      return false;
    }
  };
  instance.restore = function* () {
    if (pendingRestoreData) {
      const d = pendingRestoreData;
      pendingRestoreData = null;
      return d;
    }
    if (vmSaveBuffer) return vmSaveBuffer;
    return null;
  };
  return instance;
}

function normalizeSlotData(raw) {
  if (!raw) return null;
  if (raw.reset || raw.deleted || raw.data === null) return null;
  if (raw.data && typeof raw.data === "object") return raw.data;
  return raw;
}

async function persistRomSlotAsync(targetRomId, slotName, payload) {
  if (!targetRomId || !syncName) return false;
  const scopeKey = getSyncScopeKey(targetRomId);
  const enriched = { ...payload, syncName, updatedAt: Date.now() };
  try {
    const res = await saveRomSlot(scopeKey, slotName, enriched);
    try {
      localStorage.setItem(`z_slot_${scopeKey}_${slotName}`, JSON.stringify(enriched));
    } catch {}
    await cloudPushSlot(targetRomId, slotName, enriched);
    return res;
  } catch {
    try {
      localStorage.setItem(`z_slot_${scopeKey}_${slotName}`, JSON.stringify(enriched));
      await cloudPushSlot(targetRomId, slotName, enriched);
      return enriched.savedAt || true;
    } catch {
      return false;
    }
  }
}

async function loadRomSlotAsync(targetRomId, slotName) {
  if (!targetRomId || !syncName) return null;
  const scopeKey = getSyncScopeKey(targetRomId);
  let localData = null;
  try {
    localData = await loadRomSlot(scopeKey, slotName);
  } catch {}
  if (!localData) {
    try {
      const raw = localStorage.getItem(`z_slot_${scopeKey}_${slotName}`);
      localData = raw ? JSON.parse(raw) : null;
    } catch {}
  }

  const cloudData = await cloudPullSlot(targetRomId, slotName);
  const localNorm = normalizeSlotData(localData);
  const cloudNorm = normalizeSlotData(cloudData);

  if (!localNorm && !cloudNorm) return null;

  const mergedMapSnapshot = mergeMapSnapshots(localNorm?.mapSnapshot, cloudNorm?.mapSnapshot);

  if (cloudNorm && (!localNorm || (cloudNorm.updatedAt || 0) >= (localNorm.updatedAt || 0))) {
    return { ...cloudNorm, mergedMapSnapshot };
  }
  if (localNorm) {
    return { ...localNorm, mergedMapSnapshot };
  }
  return null;
}

function saveLastRomMeta(meta) {
  try {
    localStorage.setItem(LAST_ROM_META_KEY, JSON.stringify({ ...meta, syncName: syncName || null }));
  } catch {}
}

function loadLastRomMeta() {
  try {
    const raw = localStorage.getItem(LAST_ROM_META_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function advanceVm(cmd) {
  buf = "";
  let s = cmd !== undefined ? gen.next(cmd) : gen.next();
  while (!s.done) {
    if (s.value && s.value.__jszm_need_input) {
      wait = true;
      const out = buf;
      buf = "";
      return { done: false, output: out };
    }
    s = gen.next(s.value);
  }
  ended = true;
  return { done: true, output: buf };
}

function removeSetupCard() {
  document.getElementById("sc")?.remove();
}

function resetSessionState({ keepBox = false } = {}) {
  removeSetupCard();
  vm = null;
  gen = null;
  romBytes = null;
  loaded = false;
  ended = false;
  wait = false;
  buf = "";
  vmSaveBuffer = null;
  pendingRestoreData = null;
  silentSaveActive = false;
  roomId = "start";
  roomName = "Start";
  scene = "";
  lastCmd = "";
  recentHistory = [];
  inp.disabled = true;
  if (!keepBox) box.innerHTML = "";
}

function triggerSilentVmSave() {
  if (!vm || !gen || !wait || ended) return;
  if (isConfirmPrompt(scene)) return;
  try {
    silentSaveActive = true;
    wait = false;
    advanceVm("save");
  } catch {
    // ignore
  } finally {
    silentSaveActive = false;
  }
}

async function autoPersistCurrentState({ captureVm = true } = {}) {
  if (!romId || !syncName) return;
  if (captureVm) {
    triggerSilentVmSave();
  }
  const savedAt = new Date().toLocaleString();
  const payload = {
    romName,
    roomId,
    roomName,
    scene,
    lastCmd,
    recentHistory: recentHistory.slice(-20),
    vmSnapshot: captureVmSnapshot(),
    mapSnapshot: captureMapSnapshot(),
    savedAt
  };
  await persistRomSlotAsync(romId, "auto_save", payload);
  saveLastRomMeta({ romId, romName, savedAt });
}

/* --- 共通VMコマンド実行パイプライン（通常入力・お手本実行の共用） --- */
async function executeGameCommand(cmd, { userText = null, waitingConfirm = false, isDemo = false, loadingEl = null } = {}) {
  const cleanCmd = String(cmd || "").replace(/["'`]/g, "").trim();
  if (!cleanCmd || !loaded || !wait || ended) return { executed: false, raw: "", restarted: false };

  add("cmd", isDemo ? `> (demo) ${cleanCmd}` : `> ${cleanCmd}`);
  lastCmd = cleanCmd;

  wait = false;
  const tr = advanceVm(cleanCmd);
  const raw = (tr.output || "(No output)").trim();

  const restartedNow =
    waitingConfirm &&
    cleanCmd === "y" &&
    /\b(?:ZORK|Copyright|Infocom)\b/i.test(raw);

  if (restartedNow) {
    scene = raw;
    recentHistory = [];
    const startRoomName = extractInitialRoomName(raw, "Start");
    const initialMove = await mapEngine.recordMove({
      rawRoomName: startRoomName,
      prevRoomId: null,
      cmd: null
    });
    roomId = initialMove.roomId || startRoomName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    roomName = initialMove.roomName || startRoomName;

    const formatted = await formatVmMessage(raw, roomName, true);
    if (loadingEl) loadingEl.remove();
    if (artMode !== "off") await showArtWithPause(raw, roomId, roomName);
    add("ai", formatted);
    recentHistory.push({ role: "cmd", text: cleanCmd }, { role: "ai", text: formatted });
    await autoPersistCurrentState({ captureVm: true });
    return { executed: true, raw, restarted: true };
  }

  const prevRoomId = roomId;
  const pitchBlack = isPitchBlackOutput(raw);
  const candidateRoom = extractRoomFromVmOutput(raw, cleanCmd, roomName);
  const prevVisitCount = mapEngine.visited?.[candidateRoom?.toLowerCase().replace(/[^a-z0-9]+/g, "-")]?.visitCount || 0;
  const wasVisitedBefore = Boolean(mapEngine.visited) && Object.values(mapEngine.visited).some(
    (r) => r && r.name && r.name.toLowerCase() === String(candidateRoom || "").toLowerCase() && (r.visitCount || 0) >= 1
  );

  const moveRes = pitchBlack
    ? { roomId: "pitch-black", roomName: "Pitch Black", moved: false }
    : await mapEngine.recordMove({ rawRoomName: candidateRoom, prevRoomId, cmd: cleanCmd });

  if (moveRes.roomId) {
    roomId = moveRes.roomId;
    roomName = moveRes.roomName || roomName;
  }
  scene = raw;

  const currentVisitCount = mapEngine.visited?.[roomId]?.visitCount || prevVisitCount;
  const isFirstVisit = !pitchBlack && !wasVisitedBefore && currentVisitCount <= 1;

  const movedRoom = !pitchBlack && (Boolean(moveRes.moved) || (isMovementCmd(cleanCmd) && roomId !== prevRoomId));
  const showRoomHeader = movedRoom || isLookCmd(cleanCmd);
  const formatted = await formatVmMessage(raw, roomName, showRoomHeader);
  if (loadingEl) loadingEl.remove();

  const shouldShowArt =
    !pitchBlack &&
    (artMode === "on" ||
      (artMode === "auto" && (isLookCmd(cleanCmd) || (movedRoom && isFirstVisit))));
  if (shouldShowArt) {
    await showArtWithPause(raw, roomId, roomName, { skipCache: false });
  }

  add("ai", formatted);
  if (userText) recentHistory.push({ role: "user", text: userText });
  recentHistory.push({ role: "cmd", text: isDemo ? `(demo) ${cleanCmd}` : cleanCmd });
  recentHistory.push({ role: "ai", text: formatted });

  if (autoLook && movedRoom && !isFirstVisit && !ended && wait && !isConfirmPrompt(scene)) {
    const lookTr = advanceVm("look");
    const lookRaw = (lookTr.output || "").trim();
    const normalizeForCompare = (s) =>
      String(s || "")
        .replace(/^\>\s*/gm, "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();

    if (lookRaw && normalizeForCompare(lookRaw) !== normalizeForCompare(raw)) {
      scene = lookRaw;
      const lookFormatted = await formatVmMessage(lookRaw, roomName, true);
      add("cmd", "> look");
      add("ai", lookFormatted);
      recentHistory.push({ role: "cmd", text: "look" }, { role: "ai", text: lookFormatted });
    }
  }

  await autoPersistCurrentState({ captureVm: true });
  return { executed: true, raw, restarted: false };
}

async function runDemoSequence(cmds, originalUserRequest, initialLoadingEl = null) {
  const ui = getActiveUi();
  const safeCmds = (Array.isArray(cmds) ? cmds : [])
    .map((c) => String(c || "").replace(/["'`]/g, "").trim())
    .filter(Boolean)
    .slice(0, DEMO_MAX_STEPS);

  if (initialLoadingEl) initialLoadingEl.remove();
  if (safeCmds.length === 0) return;

  add("system", ui.demoStart(safeCmds.length));

  const transcript = [];
  for (let i = 0; i < safeCmds.length; i++) {
    if (!loaded || !wait || ended || isConfirmPrompt(scene)) break;
    const stepCmd = safeCmds[i];
    const res = await executeGameCommand(stepCmd, {
      userText: i === 0 ? originalUserRequest : null,
      waitingConfirm: false,
      isDemo: true
    });
    if (!res.executed) break;
    transcript.push(`> ${stepCmd}\n${res.raw.slice(0, 300)}`);
    if (res.restarted || ended || !wait || isConfirmPrompt(scene)) break;
    await sleep(350);
  }

  if (transcript.length > 0) {
    try {
      const wrap = await gem(
        [
          "You just demonstrated how to play a Zork text adventure by actually executing commands.",
          `Briefly explain what happened and suggest 1 next step for the player, strictly in ${getLangLabel()}.`,
          "Do NOT output CMD: or DEMO: lines."
        ].join("\n"),
        `User asked: ${originalUserRequest}\n\nExecuted demo steps:\n${transcript.join("\n\n")}`,
        { temperature: 0.3, maxOutputTokens: 1024 }
      );
      if (wrap) {
        add("ai", wrap);
        recentHistory.push({ role: "ai", text: wrap });
        await autoPersistCurrentState({ captureVm: false });
      }
    } catch {
      // ignore wrap-up error
    }
  }
}

async function restoreFromSlotData(bytes, slotData, label = null) {
  if (!slotData || !Array.isArray(slotData.recentHistory) || slotData.recentHistory.length === 0) {
    return false;
  }

  const uiNow = getActiveUi();
  const resolvedLabel = label || uiNow.manualSaveDefaultLabel;

  removeSetupCard();
  box.innerHTML = "";
  add("system", uiNow.restoringLabel(romName, resolvedLabel, slotData.savedAt));

  roomId = slotData.roomId || "start";
  roomName = slotData.roomName || "Start";
  scene = slotData.scene || "";
  lastCmd = slotData.lastCmd || "";
  recentHistory = slotData.recentHistory.slice(-20);

  const mapSnap = slotData.mergedMapSnapshot || slotData.mapSnapshot;
  if (mapSnap) {
    await applyMapSnapshot(mapSnap);
  }
  if (!mapEngine.visited[roomId]) {
    await mapEngine.recordMove({ rawRoomName: roomName, prevRoomId: roomId, cmd: null });
  }

  vm = createAndWireVm(bytes);
  gen = vm.run();
  let b = advanceVm();

  if (slotData.vmSnapshot?.kind === "zorkSave" && slotData.vmSnapshot.payload) {
    pendingRestoreData = base64ToBytes(slotData.vmSnapshot.payload);
    vmSaveBuffer = pendingRestoreData;
    wait = false;
    b = advanceVm("restore");
  }

  const lastAiIndex = recentHistory.findLastIndex(
    (hItem) => hItem && hItem.text && hItem.role !== "user" && hItem.role !== "cmd"
  );
  const canShowRestoreArt =
    artMode !== "off" && roomId && roomId !== "pitch-black" && !isPitchBlackOutput(scene);

  for (let i = 0; i < recentHistory.length; i++) {
    const hItem = recentHistory[i];
    if (!hItem || !hItem.text) continue;
    if (i === lastAiIndex && canShowRestoreArt) {
      await showArtWithPause(scene || roomName, roomId, roomName);
    }
    add(hItem.role === "user" ? "user" : hItem.role === "cmd" ? "cmd" : "ai", hItem.text);
  }

  if (lastAiIndex === -1 && canShowRestoreArt) {
    await showArtWithPause(scene || roomName, roomId, roomName);
  }

  mapEngine.render();
  applyMapZoom(true);

  loaded = true;
  ended = Boolean(b.done);
  if (!b.done) {
    inp.disabled = false;
    inp.focus();
  }
  return true;
}

async function autoRestoreFromLatest(bytes) {
  const resumeData = await loadRomSlotAsync(romId, "auto_save");
  if (!resumeData || !Array.isArray(resumeData.recentHistory) || resumeData.recentHistory.length === 0) {
    return false;
  }

  const uiNow = getActiveUi();
  removeSetupCard();
  add("system", uiNow.resumingRom(romName, resumeData.savedAt));

  roomId = resumeData.roomId || "start";
  roomName = resumeData.roomName || "Start";
  scene = resumeData.scene || "";
  lastCmd = resumeData.lastCmd || "";
  recentHistory = resumeData.recentHistory.slice(-20);

  const mapSnap = resumeData.mergedMapSnapshot || resumeData.mapSnapshot;
  if (mapSnap) {
    await applyMapSnapshot(mapSnap);
  }
  if (!mapEngine.visited[roomId]) {
    await mapEngine.recordMove({ rawRoomName: roomName, prevRoomId: roomId, cmd: null });
  }

  vm = createAndWireVm(bytes);
  gen = vm.run();
  let b = advanceVm();

  if (resumeData.vmSnapshot?.kind === "zorkSave" && resumeData.vmSnapshot.payload) {
    pendingRestoreData = base64ToBytes(resumeData.vmSnapshot.payload);
    vmSaveBuffer = pendingRestoreData;
    wait = false;
    b = advanceVm("restore");
  }

  const lastAiIndex = recentHistory.findLastIndex(
    (hItem) => hItem && hItem.text && hItem.role !== "user" && hItem.role !== "cmd"
  );
  const canShowRestoreArt =
    artMode !== "off" && roomId && roomId !== "pitch-black" && !isPitchBlackOutput(scene);

  for (let i = 0; i < recentHistory.length; i++) {
    const hItem = recentHistory[i];
    if (!hItem || !hItem.text) continue;
    if (i === lastAiIndex && canShowRestoreArt) {
      await showArtWithPause(scene || roomName, roomId, roomName);
    }
    add(hItem.role === "user" ? "user" : hItem.role === "cmd" ? "cmd" : "ai", hItem.text);
  }

  if (lastAiIndex === -1 && canShowRestoreArt) {
    await showArtWithPause(scene || roomName, roomId, roomName);
  }

  mapEngine.render();
  applyMapZoom(true);

  if (!b.done) {
    inp.disabled = false;
    inp.focus();
  }
  return true;
}

async function refreshSaveSlotMeta() {
  if (!saveSlotMeta) return;
  const ui = getActiveUi();
  const slotName = saveSlotSelect?.value || MANUAL_SLOTS[0];
  const slotDisplay = slotName.replace("manual_save_", "Slot ");
  if (!romId || !syncName) {
    saveSlotMeta.textContent = ui.saveSlotNeedSetup;
    return;
  }
  const data = await loadRomSlotAsync(romId, slotName);
  if (!data) {
    saveSlotMeta.textContent = ui.slotEmpty(slotDisplay);
    return;
  }
  saveSlotMeta.textContent = `${data.roomName || "Unknown"} / ${data.savedAt || "Saved"}`;
}

async function handleManualSave() {
  const ui = getActiveUi();
  if (!loaded || !romId || !romBytes) {
    add("system", ui.noRom);
    return;
  }
  if (!syncName || syncName.length < 4) {
    add("system", ui.enterSyncNameFirst);
    return;
  }
  const slotName = saveSlotSelect?.value || MANUAL_SLOTS[0];
  const slotDisplay = slotName.replace("manual_save_", "Slot ");
  triggerSilentVmSave();
  const savedAt = new Date().toLocaleString();
  const payload = {
    romName,
    roomId,
    roomName,
    scene,
    lastCmd,
    recentHistory: recentHistory.slice(-20),
    vmSnapshot: captureVmSnapshot(),
    mapSnapshot: captureMapSnapshot(),
    savedAt
  };
  await persistRomSlotAsync(romId, slotName, payload);
  await refreshSaveSlotMeta();
  setSettingsOpen(false);
  add("system", ui.savedToSlot(slotDisplay, roomName, savedAt));
}

async function handleManualLoad() {
  const ui = getActiveUi();
  if (!romId || !romBytes) {
    add("system", ui.noRom);
    return;
  }
  if (!syncName || syncName.length < 4) {
    add("system", ui.enterSyncNameFirst);
    return;
  }
  const slotName = saveSlotSelect?.value || MANUAL_SLOTS[0];
  const slotDisplay = slotName.replace("manual_save_", "Slot ");
  const slotData = await loadRomSlotAsync(romId, slotName);
  if (!slotData) {
    add("system", ui.noSaveInSlot(slotDisplay));
    return;
  }
  setSettingsOpen(false);
  const ok = await restoreFromSlotData(romBytes, slotData, slotDisplay);
  if (ok) {
    await autoPersistCurrentState({ captureVm: false });
    add("system", ui.loadedFromSlot(slotDisplay));
  }
}

function ensureSaveLoadControls() {
  if (!settingsPanel || !syncBtn) return;

  if (!saveLoadBtn) {
    saveLoadBtn = document.createElement("button");
    saveLoadBtn.id = "save-load-btn";
    saveLoadBtn.type = "button";
    saveLoadBtn.className = syncBtn.className || "";
    saveLoadBtn.textContent = "SAVE & LOAD";
    const wrap = document.createElement("div");
    wrap.className = "settings-actions settings-actions-3";
    wrap.appendChild(saveLoadBtn);
    syncBtn.parentNode.insertBefore(wrap, syncBtn);
  }

  if (!saveLoadPanel) {
    saveLoadPanel = document.createElement("div");
    saveLoadPanel.id = "save-load-panel";
    saveLoadPanel.className = "sync-panel hidden";
    saveLoadPanel.innerHTML = `
      <label for="save-slot-select">手動セーブスロット</label>
      <select id="save-slot-select">
        <option value="manual_save_1">Slot 1</option>
        <option value="manual_save_2">Slot 2</option>
        <option value="manual_save_3">Slot 3</option>
      </select>
      <div id="save-slot-meta" class="sync-meta"></div>
      <div class="sync-actions">
        <button type="button" id="manual-save-btn">SAVE</button>
        <button type="button" id="manual-load-btn">LOAD</button>
      </div>
    `;
    syncBtn.parentNode.insertBefore(saveLoadPanel, syncBtn);
  }

  saveSlotSelect = document.getElementById("save-slot-select");
  saveSlotMeta = document.getElementById("save-slot-meta");
  manualSaveBtn = document.getElementById("manual-save-btn");
  manualLoadBtn = document.getElementById("manual-load-btn");

  if (!saveLoadBtn.dataset.bound) {
    saveLoadBtn.dataset.bound = "1";
    saveLoadBtn.addEventListener("click", async () => {
      resetConfirm?.classList.add("hidden");
      syncDeleteConfirm?.classList.add("hidden");
      syncPanel?.classList.add("hidden");
      const willOpen = saveLoadPanel.classList.contains("hidden");
      if (willOpen) {
        saveLoadPanel.classList.remove("hidden");
        await refreshSaveSlotMeta();
      } else {
        saveLoadPanel.classList.add("hidden");
      }
    });
  }

  if (saveSlotSelect && !saveSlotSelect.dataset.bound) {
    saveSlotSelect.dataset.bound = "1";
    saveSlotSelect.addEventListener("change", () => {
      refreshSaveSlotMeta();
    });
  }

  if (manualSaveBtn && !manualSaveBtn.dataset.bound) {
    manualSaveBtn.dataset.bound = "1";
    manualSaveBtn.addEventListener("click", handleManualSave);
  }

  if (manualLoadBtn && !manualLoadBtn.dataset.bound) {
    manualLoadBtn.dataset.bound = "1";
    manualLoadBtn.addEventListener("click", handleManualLoad);
  }
}

function showSetupCard(notice) {
  currentSetupNotice = notice || null;
  if (document.getElementById("sc")) {
    applyUiToDom();
    return;
  }
  const ui = getActiveUi();
  const lastMeta = !currentSetupNotice && syncName ? loadLastRomMeta() : null;
  const msg = currentSetupNotice
    || (lastMeta?.romName ? ui.resumeNotice(lastMeta.romName, lastMeta.savedAt) : ui.setupNotice);

  const c = document.createElement("div");
  c.id = "sc";
  c.className = "setup-card setup-overlay";
  c.innerHTML = `
    <div class="setup-intro" style="margin-bottom:14px;padding:12px 14px;border:1px solid rgba(255,255,255,0.18);border-radius:8px;background:rgba(255,255,255,0.04);">
      <div id="intro-title" style="font-weight:700;margin-bottom:8px;"></div>
      <ul id="intro-list" style="margin:0;padding-left:1.2em;line-height:1.6;font-size:0.88rem;"></ul>
    </div>
    <div class="field">
      <label>${ui.apiKeyLabel}</label>
      <input id="k" type="password" autocomplete="new-password" placeholder="AIza...">
    </div>
    <div class="field">
      <label>${ui.syncNameLabel}</label>
      <input id="sn" type="text" autocomplete="off" placeholder="${ui.syncNamePlaceholder}">
    </div>
    <div class="field">
      <label>${ui.romFileLabel}</label>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <button type="button" id="f-btn">${ui.chooseFile}</button>
        <span id="f-name" style="color:var(--muted);font-size:0.84rem;">${romName || lastMeta?.romName || ui.noFileSelected}</span>
      </div>
      <input id="f" type="file" accept=".dat,.z1,.z2,.z3,.z4,.z5,.z6,.z8" style="display:none;">
    </div>
    <div class="msg system" id="h">${msg}</div>
  `;
  (document.getElementById("app") || document.body).appendChild(c);

  applyUiToDom();

  const k = c.querySelector("#k");
  const sn = c.querySelector("#sn");
  const f = c.querySelector("#f");
  const fBtn = c.querySelector("#f-btn");
  const fName = c.querySelector("#f-name");
  const h = c.querySelector("#h");

  k.value = apiKey;
  sn.value = syncName;

  k.addEventListener("input", () => {
    apiKey = k.value.trim();
    persistPrefs();
    ensureDynamicUi();
  });

  sn.addEventListener("input", () => {
    const val = sn.value.trim();
    syncName = val;
    if (val.length >= 4) {
      localStorage.setItem(SYNC_NAME_STORAGE, val);
    } else {
      localStorage.removeItem(SYNC_NAME_STORAGE);
    }
  });

  fBtn.addEventListener("click", () => {
    apiKey = k.value.trim();
    const nextName = sn.value.trim();
    if (!apiKey) {
      h.textContent = getActiveUi().enterApiKeyFirst;
      k.focus();
      return;
    }
    if (nextName.length < 4) {
      h.textContent = getActiveUi().enterSyncNameFirst;
      sn.focus();
      return;
    }
    syncName = nextName;
    localStorage.setItem(SYNC_NAME_STORAGE, syncName);
    f.click();
  });

  f.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    fName.textContent = file.name;
    apiKey = k.value.trim();
    const nextName = sn.value.trim();
    persistPrefs();
    if (!apiKey) {
      h.textContent = getActiveUi().enterApiKeyFirst;
      return;
    }
    if (nextName.length < 4) {
      h.textContent = getActiveUi().enterSyncNameFirst;
      return;
    }
    syncName = nextName;
    localStorage.setItem(SYNC_NAME_STORAGE, syncName);

    if (typeof JSZM === "undefined") {
      h.textContent = getActiveUi().jszmLoadFailed;
      return;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const nextRomId = await computeRomId(bytes);

    resetSessionState({ keepBox: false });
    romId = nextRomId;
    romName = file.name;
    romBytes = bytes;

    const mapCfg = resolveMapConfig(romName, romId);
    await mapEngine.initForRom(getSyncScopeKey(romId), mapCfg.path, mapCfg.enable);

    loaded = true;
    if (resetJustDone) {
      resetJustDone = false;
    } else {
      const restored = await autoRestoreFromLatest(bytes);
      if (restored) return;
    }

    removeSetupCard();
    add("system", getActiveUi().startingRom(romName));

    vm = createAndWireVm(bytes);
    gen = vm.run();

    const b = advanceVm();
    const raw = (b.output || "Start").trim();
    scene = raw;

    const startRoomName = extractInitialRoomName(raw, "Start");
    const initialMove = await mapEngine.recordMove({
      rawRoomName: startRoomName,
      prevRoomId: null,
      cmd: null
    });
    roomId = initialMove.roomId || startRoomName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    roomName = initialMove.roomName || startRoomName;

    const formatted = await formatVmMessage(raw, roomName, true);
    if (artMode !== "off") await showArtWithPause(raw, roomId, roomName);
    add("ai", formatted);
    recentHistory.push({ role: "ai", text: formatted });

    await autoPersistCurrentState({ captureVm: true });

    if (!b.done) {
      inp.disabled = false;
      inp.focus();
    }
  });
}

async function handleResetConfirmed() {
  const ui = getActiveUi();
  setSettingsOpen(false);

  const prevRomId = romId;
  const prevSyncName = syncName;
  const scopeKey = prevRomId ? getSyncScopeKey(prevRomId, prevSyncName) : null;

  if (prevRomId && prevSyncName) {
    await deleteCloudSyncForRom(prevRomId, prevSyncName);
  }

  if (scopeKey) {
    await clearAllForRom(scopeKey);
  }
  if (prevRomId && prevRomId !== scopeKey) {
    await clearAllForRom(prevRomId);
  }

  try {
    localStorage.removeItem(LAST_ROM_META_KEY);
    localStorage.removeItem(SYNC_NAME_STORAGE);
  } catch {}

  syncName = "";
  resetJustDone = true;
  resetSessionState({ keepBox: false });
  romId = null;
  romName = "";
  showSetupCard(ui.resetDone);
}

async function handleDeleteSyncKvConfirmed() {
  const ui = getActiveUi();
  const targetSyncName = (syncName || syncNameInput?.value || "").trim();
  if (!romId) {
    add("system", ui.syncDeleteNoRom);
    return;
  }
  if (!targetSyncName) {
    add("system", ui.syncDeleteNoName);
    return;
  }

  const scopeKey = getSyncScopeKey(romId, targetSyncName);

  setSettingsOpen(false);

  await deleteCloudSyncForRom(romId, targetSyncName);
  await clearAllForRom(scopeKey);

  try {
    localStorage.removeItem(`z_slot_${scopeKey}_auto_save`);
    for (const s of MANUAL_SLOTS) {
      localStorage.removeItem(`z_slot_${scopeKey}_${s}`);
    }
    const lastMetaRaw = localStorage.getItem(LAST_ROM_META_KEY);
    if (lastMetaRaw) {
      const lastMeta = JSON.parse(lastMetaRaw);
      if (lastMeta?.romId === romId && lastMeta?.syncName === targetSyncName) {
        localStorage.removeItem(LAST_ROM_META_KEY);
      }
    }
  } catch {}

  if (syncName === targetSyncName) {
    syncName = "";
    if (syncNameInput) syncNameInput.value = "";
    localStorage.removeItem(SYNC_NAME_STORAGE);
  }

  add("system", ui.syncDeleted(targetSyncName));
}

settingsBtn?.addEventListener("click", () => {
  const isOpen = settingsPanel && !settingsPanel.classList.contains("hidden");
  setSettingsOpen(!isOpen);
});

closeSettingsBtn?.addEventListener("click", () => setSettingsOpen(false));

syncBtn?.addEventListener("click", () => {
  if (!syncPanel || !syncNameInput) return;
  resetConfirm?.classList.add("hidden");
  syncDeleteConfirm?.classList.add("hidden");
  saveLoadPanel?.classList.add("hidden");
  const willOpen = syncPanel.classList.contains("hidden");
  if (willOpen) {
    syncNameInput.value = syncName || "";
    syncPanel.classList.remove("hidden");
    syncNameInput.focus();
  } else {
    syncPanel.classList.add("hidden");
  }
});

syncSaveBtn?.addEventListener("click", async () => {
  const ui = getActiveUi();
  const nextName = (syncNameInput?.value || "").trim();
  if (nextName.length < 4 || /^(off|なし|解除)$/i.test(nextName)) {
    syncName = "";
    localStorage.removeItem(SYNC_NAME_STORAGE);
    add("system", ui.syncClearedWithHint);
    setSettingsOpen(false);
    return;
  }
  syncName = nextName;
  localStorage.setItem(SYNC_NAME_STORAGE, syncName);
  add("system", ui.syncSet(syncName));
  if (romId && romBytes) {
    const mapCfg = resolveMapConfig(romName, romId);
    await mapEngine.initForRom(getSyncScopeKey(romId), mapCfg.path, mapCfg.enable);
    box.innerHTML = "";
    const restored = await autoRestoreFromLatest(romBytes);
    if (!restored) {
      await autoPersistCurrentState({ captureVm: true });
      add("system", ui.syncNewSave);
    }
  }
  setSettingsOpen(false);
});

syncClearBtn?.addEventListener("click", () => {
  const ui = getActiveUi();
  syncName = "";
  if (syncNameInput) syncNameInput.value = "";
  localStorage.removeItem(SYNC_NAME_STORAGE);
  add("system", ui.syncCleared);
  setSettingsOpen(false);
});

syncDeleteBtn?.addEventListener("click", () => {
  resetConfirm?.classList.add("hidden");
  saveLoadPanel?.classList.add("hidden");
  const isNowOpen = !syncDeleteConfirm?.classList.toggle("hidden");
  if (isNowOpen && syncDeleteNoBtn) {
    requestAnimationFrame(() => {
      syncDeleteNoBtn.scrollIntoView({ behavior: "smooth", block: "nearest" });
      syncDeleteNoBtn.focus({ preventScroll: true });
    });
  }
});

syncDeleteYesBtn?.addEventListener("click", () => {
  handleDeleteSyncKvConfirmed();
});

syncDeleteNoBtn?.addEventListener("click", () => {
  syncDeleteConfirm?.classList.add("hidden");
});

changeRomBtn?.addEventListener("click", () => {
  setSettingsOpen(false);
  resetSessionState({ keepBox: false });
  romId = null;
  romName = "";
  showSetupCard(getActiveUi().changeRomNotice);
});

resetBtn?.addEventListener("click", () => {
  syncPanel?.classList.add("hidden");
  syncDeleteConfirm?.classList.add("hidden");
  saveLoadPanel?.classList.add("hidden");
  const isNowOpen = !resetConfirm?.classList.toggle("hidden");
  if (isNowOpen && resetNoBtn) {
    requestAnimationFrame(() => {
      resetNoBtn.scrollIntoView({ behavior: "smooth", block: "nearest" });
      resetNoBtn.focus({ preventScroll: true });
    });
  }
});

resetYesBtn?.addEventListener("click", () => {
  handleResetConfirmed();
});

resetNoBtn?.addEventListener("click", () => {
  resetConfirm?.classList.add("hidden");
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const t = inp.value.trim();
  if (!t) return;
  inp.value = "";
  setSettingsOpen(false);
  const l = t.toLowerCase();

  const sm = t.match(/^(?:同期|sync)(?:\s+|[:：]\s*)(.+)$/i);
  if (sm) {
    add("user", t);
    const ui = getActiveUi();
    const nextName = sm[1].trim();
    if (nextName.length < 4 || /^(off|なし|解除)$/i.test(nextName)) {
      syncName = "";
      localStorage.removeItem(SYNC_NAME_STORAGE);
      add("system", ui.syncCleared);
    } else {
      syncName = nextName;
      localStorage.setItem(SYNC_NAME_STORAGE, syncName);
      add("system", ui.syncSet(syncName));
      if (romId && romBytes) {
        const mapCfg = resolveMapConfig(romName, romId);
        await mapEngine.initForRom(getSyncScopeKey(romId), mapCfg.path, mapCfg.enable);
        box.innerHTML = "";
        const restored = await autoRestoreFromLatest(romBytes);
        if (!restored) {
          await autoPersistCurrentState({ captureVm: true });
          add("system", ui.syncNewSave);
        }
      }
    }
    return;
  }

  if (t === "設定" || t === "설정" || /^(?:settings?|config|options?|preferences?)$/i.test(l)) {
    add("user", t);
    setSettingsOpen(true);
    return;
  }

  const geminiMatch = t.match(/^(?:ジェミニ|제미나이|gemini)[、,\s:：～~ー-]*\s*(.+)$/i);
  if (geminiMatch) {
    const q = geminiMatch[1].trim();
    add("user", t);
    const ld = add("system", getActiveUi().askingGemini);
    try {
      const ans = await askGeminiFreeChat(q);
      ld.remove();
      add("ai", ans);
      recentHistory.push({ role: "user", text: q }, { role: "ai", text: ans });
      await autoPersistCurrentState({ captureVm: false });
    } catch (err) {
      ld.remove();
      add("system", `Error: ${err.message}`);
    }
    return;
  }

  const lm = t.match(/^(?:言語|언어|lang|language)(?:\s+|[:：]\s*)(.+)$/i);
  if (lm) {
    add("user", t);
    langOverride = normalizeLangInput(lm[1]);
    dynamicUiCache.delete(getLangKey());
    persistPrefs();
    applyUiToDom();
    await ensureDynamicUi();
    if (settingsPanel && !settingsPanel.classList.contains("hidden")) {
      syncSettingsUi();
    }
    add("system", getActiveUi().langChanged(getLangLabel()));
    return;
  }

  if (t === "ヘルプ" || t === "도움말" || l === "help" || t === "?" || t === "？") {
    add("user", t);
    add("help", await buildHelpText());
    return;
  }
  if (t === "マップ解析" || t === "맵 분석" || l === "map analysis") {
    add("user", t);
    add("help", mapEngine.getAnalysisReport());
    return;
  }
  if (t === "地図" || t === "地図を見る" || t === "지도" || l === "map") {
    add("user", t);
    mp?.classList.remove("hidden");
    persistPrefs();
    mapEngine.render();
    applyMapZoom(true);
    return;
  }
  if (t === "地図を隠す" || t === "지도 숨기기" || l === "hide map") {
    add("user", t);
    mp?.classList.add("hidden");
    persistPrefs();
    return;
  }
  if (t === "絵を見る" || t === "그림" || l === "art") {
    add("user", t);
    if (roomId === "pitch-black" || isPitchBlackOutput(scene)) return;
    await showArtWithPause(scene, roomId, roomName, { forceRegen: false });
    return;
  }
  if (t === "絵を再生成" || t === "그림 재생성" || l === "regen art") {
    add("user", t);
    if (roomId === "pitch-black" || isPitchBlackOutput(scene)) return;
    const defaultPrompt = buildArtPrompt(scene, roomName);
    const savedPrompt = getSavedRoomArtPrompt(romId, roomId);
    const initialPrompt = savedPrompt || defaultPrompt;
    const result = await promptArtEditModal(initialPrompt, {
      defaultPrompt,
      hasSaved: Boolean(savedPrompt)
    });
    if (!result) return;
    if (result.resetToDefault && result.prompt === defaultPrompt) {
      clearSavedRoomArtPrompt(romId, roomId);
    } else {
      saveRoomArtPrompt(romId, roomId, result.prompt);
    }
    await showArtWithPause(scene, roomId, roomName, {
      forceRegen: true,
      skipCache: true,
      customPrompt: result.prompt
    });
    return;
  }
  if (t === "最初から" || t === "초기화" || l === "reset") {
    setSettingsOpen(true);
    resetConfirm?.classList.remove("hidden");
    requestAnimationFrame(() => {
      resetNoBtn?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      resetNoBtn?.focus({ preventScroll: true });
    });
    return;
  }

  if (!loaded || !wait || ended) return;

  inp.disabled = true;
  add("user", t);
  const ld = add("system", getActiveUi().running);
  try {
    const waitingConfirm = isConfirmPrompt(scene);
    const isDirectEnglishCmd =
      /^[a-zA-Z0-9\s,'".!?-]{1,24}$/.test(t) &&
      !/[ぁ-んァ-ヶ一-龠가-힣]/.test(t) &&
      !/[?？]$/.test(t);

    if (waitingConfirm && /^(?:y|yes|n|no|はい|いいえ)$/i.test(t)) {
      const cmd = /^(?:n|no|いいえ)$/i.test(t) ? "n" : "y";
      await executeGameCommand(cmd, { userText: t, waitingConfirm, isDemo: false, loadingEl: ld });
      return;
    }

    if (isDirectEnglishCmd) {
      await executeGameCommand(t, { userText: t, waitingConfirm, isDemo: false, loadingEl: ld });
      return;
    }

    const decision = await routeUserInput(t, waitingConfirm);

    if (decision.mode === "demo") {
      await runDemoSequence(decision.cmds, t, ld);
      return;
    }

    if (decision.mode === "chat") {
      const ans = String(decision.reply || "").trim() || (await askGeminiFreeChat(t));
      ld.remove();
      add("ai", ans);
      recentHistory.push({ role: "user", text: t }, { role: "ai", text: ans });
      await autoPersistCurrentState({ captureVm: false });
      return;
    }

    const cmd = String(decision.cmd || "").replace(/["'`]/g, "").trim();
    await executeGameCommand(cmd, {
      userText: t,
      waitingConfirm,
      isDemo: false,
      loadingEl: ld
    });
  } catch (err) {
    ld.remove();
    add("system", `Error: ${err.message}`);
  } finally {
    if (loaded && !ended) {
      inp.disabled = false;
      inp.focus();
    }
  }
});

ensureSaveLoadControls();
ensureMapZoomControls();
bindInstantSettingsRadios();
applyMediaScales();
bindScaleSliders();
applyUiToDom();
showSetupCard();
ensureDynamicUi();
