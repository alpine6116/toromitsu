import {
  computeRomId,
  loadGlobalPrefs,
  saveGlobalPrefs,
  saveRomSlot,
  loadRomSlot,
  clearAllForRom,
  getCachedArt,
  setCachedArt
} from "./storage.js";
import { MapEngine } from "./map.js";

const MODEL = "gemini-3.5-flash-lite";
const ART_STYLE_VERSION = "v2-engraving-dusk";
const BROWSER_LANG = (navigator.languages && navigator.languages[0]) || navigator.language || "en";

const box = document.getElementById("chat-box");
const inp = document.getElementById("user-input");
const form = document.getElementById("input-bar");
const mp = document.getElementById("map-panel");

const settingsPanel = document.getElementById("settings-panel");
const closeSettingsBtn = document.getElementById("close-settings-btn");
const saveSettingsBtn = document.getElementById("save-settings-btn");

const optRaw = document.getElementById("opt-raw");
const optInv = document.getElementById("opt-inv");
const optItems = document.getElementById("opt-items");
const optArt = document.getElementById("opt-art");
const optMap = document.getElementById("opt-map");

const changeRomBtn = document.getElementById("change-rom-btn");
const saveBtn = document.getElementById("save-btn");
const loadBtn = document.getElementById("load-btn");
const resetBtn = document.getElementById("reset-btn");
const resetConfirm = document.getElementById("reset-confirm");
const resetYesBtn = document.getElementById("reset-yes-btn");
const resetNoBtn = document.getElementById("reset-no-btn");

const mapEngine = new MapEngine({
  canvasEl: document.getElementById("map-canvas"),
  svgEl: document.getElementById("map-lines"),
  statusEl: document.getElementById("map-status")
});

const prefs = loadGlobalPrefs() || {};
let apiKey = (prefs.geminiApiKey || localStorage.getItem("gemini_zork_api_key") || "").trim();
let langOverride = prefs.langOverride || null;
let autoArt = prefs.autoArt !== undefined ? prefs.autoArt : true;
let showRaw = prefs.showRaw !== undefined ? prefs.showRaw : true;
let showInv = Boolean(prefs.showInv);
let showItems = Boolean(prefs.showItems);

let romId = null;
let romName = "";
let roomId = "west-of-house";
let roomName = "West of House";
let scene = "";
let recentHistory = [];

let loaded = false;
let vm = null;
let gen = null;
let ended = false;
let wait = false;
let buf = "";

const getLang = () => langOverride || BROWSER_LANG;
const getLangFamily = () => {
  const l = String(getLang() || "").trim().toLowerCase();
  if (l === "ja" || l.startsWith("ja-") || l.startsWith("ja_") || l.includes("japanese")) return "ja";
  if (l === "ko" || l.startsWith("ko-") || l.startsWith("ko_") || l.includes("korean")) return "ko";
  if (l === "en" || l.startsWith("en-") || l.startsWith("en_") || l.includes("english")) return "en";
  return "other";
};
const isEnglishMode = () => getLangFamily() === "en";

const I18N = {
  ja: {
    placeholder: "例：ヘルプ / ジェミニ～ / 設定",
    settingsTitle: "設定",
    close: "閉じる",
    displaySection: "表示設定（一括変更）",
    romSection: "ROM・セーブ操作",
    optRaw: "【原文】を表示",
    optInv: "状況メモ：持ち物を表示",
    optItems: "状況メモ：目につく物を表示",
    optArt: "移動時・Look時の自動挿絵",
    optMap: "探索マップを表示",
    saveSettings: "設定を保存",
    changeRom: "ROMの変更",
    resetConfirm: "このROMの進行データを消去しますか？",
    settingsSaved: "設定を一括保存しました。",
    apiKeyLabel: "Gemini API キー",
    romFileLabel: "ROMファイル",
    chooseFile: "ファイルを選択",
    noFileSelected: "選択されていません",
    setupNotice: "APIキーとROMを選択してください。",
    enterApiKeyFirst: "先にAPIキーを入力してください。",
    jszmLoadFailed: "jszm.js読込失敗",
    apiKeyMissing: "Gemini APIキーが未設定です。",
    startingRom: (name) => `${name} を起動中...`,
    askingGemini: "Geminiに相談中...",
    running: "実行中...",
    drawingArt: "Workers AIで描画中...",
    artSkipped: (msg) => `挿絵スキップ: ${msg}`,
    noRom: "ROMが未読込です。",
    saveOk: (stamp) => `このROM枠にSAVEしました（${stamp}）`,
    saveFail: "SAVEに失敗しました。",
    noSaveData: "このROM枠のSAVEデータはありません。",
    loadOk: (savedAt) => `LOADしました（${savedAt}）。`,
    resetDone: "このROMの進行データをRESETしました。ROMを再選択してください。",
    changeRomNotice: "新しいROMを選択してください（他ROMのデータは保持されます）。",
    langChanged: (label) => `翻訳言語を変更しました（現在: ${label}）`,
    origHeader: "【原文】",
    transHeader: "【訳文】",
    memoHeader: "【状況メモ】",
    invLabel: "持ち物",
    itemsLabel: "目につく物"
  },
  ko: {
    placeholder: "예: 도움말 / 제미나이~ / 설정",
    settingsTitle: "설정",
    close: "닫기",
    displaySection: "표시 설정 (일괄 변경)",
    romSection: "ROM 및 저장",
    optRaw: "[원문] 표시",
    optInv: "상태 메모: 소지품 표시",
    optItems: "상태 메모: 보이는 물건 표시",
    optArt: "이동/Look 시 자동 삽화",
    optMap: "탐험 지도 표시",
    saveSettings: "설정 저장",
    changeRom: "ROM 변경",
    resetConfirm: "이 ROM의 진행 데이터를 삭제하시겠습니까?",
    settingsSaved: "설정을 저장했습니다.",
    apiKeyLabel: "Gemini API 키",
    romFileLabel: "ROM 파일",
    chooseFile: "파일 선택",
    noFileSelected: "선택된 파일 없음",
    setupNotice: "API 키와 ROM 파일을 선택하세요.",
    enterApiKeyFirst: "먼저 API 키를 입력하세요.",
    jszmLoadFailed: "jszm.js 로드 실패",
    apiKeyMissing: "Gemini API 키가 설정되지 않았습니다.",
    startingRom: (name) => `${name} 실행 중...`,
    askingGemini: "Gemini에 문의 중...",
    running: "실행 중...",
    drawingArt: "삽화 생성 중...",
    artSkipped: (msg) => `삽화 건너뜀: ${msg}`,
    noRom: "ROM이 로드되지 않았습니다.",
    saveOk: (stamp) => `이 ROM 슬롯에 저장했습니다 (${stamp})`,
    saveFail: "저장에 실패했습니다.",
    noSaveData: "이 ROM 슬롯의 저장 데이터가 없습니다.",
    loadOk: (savedAt) => `불러왔습니다 (${savedAt}).`,
    resetDone: "이 ROM의 진행 데이터를 초기화했습니다. ROM을 다시 선택하세요.",
    changeRomNotice: "새 ROM을 선택하세요 (다른 ROM 데이터는 유지됩니다).",
    langChanged: (label) => `번역 언어가 변경되었습니다 (현재: ${label})`,
    origHeader: "[원문]",
    transHeader: "[번역]",
    memoHeader: "[상태 메모]",
    invLabel: "소지품",
    itemsLabel: "보이는 물건"
  },
  en: {
    placeholder: "e.g. help / gemini~ / setting",
    settingsTitle: "Settings",
    close: "Close",
    displaySection: "Display Settings (Batch)",
    romSection: "ROM & Save",
    optRaw: "Show Original Text",
    optInv: "Memo: Show Inventory",
    optItems: "Memo: Show Visible Items",
    optArt: "Auto illustration on move / look",
    optMap: "Show Map",
    saveSettings: "Save Settings",
    changeRom: "Change ROM",
    resetConfirm: "Delete all progress for this ROM?",
    settingsSaved: "Settings saved.",
    apiKeyLabel: "Gemini API Key",
    romFileLabel: "ROM File",
    chooseFile: "Choose File",
    noFileSelected: "No file selected",
    setupNotice: "Enter your API key and select a ROM file.",
    enterApiKeyFirst: "Please enter your API key first.",
    jszmLoadFailed: "Failed to load jszm.js",
    apiKeyMissing: "Gemini API key is not set.",
    startingRom: (name) => `Starting ${name}...`,
    askingGemini: "Asking Gemini...",
    running: "Running...",
    drawingArt: "Generating illustration...",
    artSkipped: (msg) => `Art skipped: ${msg}`,
    noRom: "No ROM loaded.",
    saveOk: (stamp) => `Saved to this ROM slot (${stamp}).`,
    saveFail: "Save failed.",
    noSaveData: "No save data for this ROM slot.",
    loadOk: (savedAt) => `Loaded (${savedAt}).`,
    resetDone: "Progress for this ROM has been reset. Please select a ROM again.",
    changeRomNotice: "Select a new ROM file (other ROM data is preserved).",
    langChanged: (label) => `Language changed (current: ${label})`,
    origHeader: "[Original]",
    transHeader: "[Translation]",
    memoHeader: "[Status Memo]",
    invLabel: "Inventory",
    itemsLabel: "Visible items"
  }
};

function tUi() {
  const fam = getLangFamily();
  if (fam === "ja" || fam === "ko" || fam === "en") return I18N[fam];
  return I18N.en;
}

function getLangLabel() {
  const l = getLang();
  try {
    const n = new Intl.DisplayNames(["en"], { type: "language" }).of(l);
    return n ? `${n} (${l})` : l;
  } catch {
    return l;
  }
}

function syncLanguageUi() {
  const ui = tUi();
  const fam = getLangFamily();
  document.documentElement.lang = fam === "other" ? "en" : fam;

  if (inp) inp.placeholder = ui.placeholder;

  const headerStrong = settingsPanel?.querySelector(".settings-header strong");
  if (headerStrong) headerStrong.textContent = ui.settingsTitle;
  if (closeSettingsBtn) closeSettingsBtn.textContent = ui.close;

  const titles = settingsPanel?.querySelectorAll(".settings-title");
  if (titles?.[0]) titles[0].textContent = ui.displaySection;
  if (titles?.[1]) titles[1].textContent = ui.romSection;

  const setCheckLabel = (inputEl, text) => {
    const label = inputEl?.closest("label");
    if (!label) return;
    const textNode = [...label.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
    if (textNode) {
      textNode.textContent = ` ${text}`;
    } else {
      label.appendChild(document.createTextNode(` ${text}`));
    }
  };

  setCheckLabel(optRaw, ui.optRaw);
  setCheckLabel(optInv, ui.optInv);
  setCheckLabel(optItems, ui.optItems);
  setCheckLabel(optArt, ui.optArt);
  setCheckLabel(optMap, ui.optMap);

  if (saveSettingsBtn) saveSettingsBtn.textContent = ui.saveSettings;
  if (changeRomBtn) changeRomBtn.textContent = ui.changeRom;

  const resetSpan = resetConfirm?.querySelector("span");
  if (resetSpan) resetSpan.textContent = ui.resetConfirm;

  const sc = document.getElementById("sc");
  if (sc) {
    const labels = sc.querySelectorAll(".field label");
    if (labels[0]) labels[0].textContent = ui.apiKeyLabel;
    if (labels[1]) labels[1].textContent = ui.romFileLabel;
    const fileBtn = sc.querySelector("#f-btn");
    const fileName = sc.querySelector("#f-name");
    if (fileBtn) fileBtn.textContent = ui.chooseFile;
    if (fileName && !romName) fileName.textContent = ui.noFileSelected;
  }
}

function persistPrefs() {
  saveGlobalPrefs({
    geminiApiKey: apiKey,
    langOverride,
    autoArt,
    showRaw,
    showInv,
    showItems
  });
  if (apiKey) localStorage.setItem("gemini_zork_api_key", apiKey);
}

function syncSettingsUi() {
  syncLanguageUi();
  if (optRaw) optRaw.checked = showRaw;
  if (optInv) optInv.checked = showInv;
  if (optItems) optItems.checked = showItems;
  if (optArt) optArt.checked = autoArt;
  if (optMap && mp) optMap.checked = !mp.classList.contains("hidden");
  if (resetConfirm) resetConfirm.classList.add("hidden");
}

function setSettingsOpen(open) {
  if (!settingsPanel) return;
  if (open) {
    syncSettingsUi
