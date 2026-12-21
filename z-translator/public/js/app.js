import {
  computeRomId,
  loadGlobalPrefs,
  saveGlobalPrefs,
  saveRomSlot,
  loadRomSlot,
  saveMapRun,
  clearAllForRom,
  getCachedArt,
  setCachedArt
} from "./storage.js";
import { MapEngine } from "./map.js";

const MODEL = "gemini-3.5-flash-lite";
const ART_STYLE_VERSION = "v9-1bit-dark-512-nohuman";
const BROWSER_LANG = (navigator.languages && navigator.languages[0]) || navigator.language || "en";
const LAST_ROM_META_KEY = "z_translator_last_rom_meta_v1";
const SYNC_KEY_STORAGE = "z_translator_sync_key_v1";

const box = document.getElementById("chat-box");
const inp = document.getElementById("user-input");
const form = document.getElementById("input-bar");
const settingsBtn = document.getElementById("settings-btn");
const mp = document.getElementById("map-panel");

const settingsPanel = document.getElementById("settings-panel");
const closeSettingsBtn = document.getElementById("close-settings-btn");
const saveSettingsBtn = document.getElementById("save-settings-btn");

const optRaw = document.getElementById("opt-raw");
const optArt = document.getElementById("opt-art");
const optMap = document.getElementById("opt-map");

const changeRomBtn = document.getElementById("change-rom-btn");
const syncBtn = document.getElementById("sync-btn");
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
let syncKey = (localStorage.getItem(SYNC_KEY_STORAGE) || "").trim();
let langOverride = null;
let autoArt = prefs.autoArt !== undefined ? prefs.autoArt : true;
let showRaw = prefs.showRaw !== undefined ? prefs.showRaw : true;

saveGlobalPrefs({
  ...prefs,
  geminiApiKey: apiKey,
  langOverride: null
});

let romId = null;
let romName = "";
let romBytes = null;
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
let lastSettingsNoticeAt = 0;

let vmSaveBuffer = null;
let pendingRestoreData = null;

const BUILTIN_UI = {
  ja: {
    placeholder: "例：ヘルプ / ジェミニ～ / 設定",
    settingsTitle: "設定",
    close: "閉じる",
    displaySection: "表示設定（一括変更）",
    romSection: "ROM・セーブ操作",
    optRaw: "【原文】を表示",
    optArt: "移動時・Look時の自動挿絵",
    optMap: "探索マップを表示",
    saveSettings: "設定を保存",
    changeRom: "ROMの変更",
    resetConfirm: "このROMの進行データを消去しますか？",
    resetYes: "はい",
    resetNo: "キャンセル",
    settingsSaved: "設定を一括保存しました。",
    apiKeyLabel: "Gemini API キー",
    romFileLabel: "ROMファイル",
    chooseFile: "ファイルを選択",
    noFileSelected: "選択されていません",
    setupNotice: "APIキーとROMを選択してください。",
    resumeNotice: (name, savedAt) =>
      `前回データあり（${name}${savedAt ? ` / ${savedAt}` : ""}）。同じROMを選ぶとZorkの進行状態から再開します。`,
    enterApiKeyFirst: "先にAPIキーを入力してください。",
    jszmLoadFailed: "jszm.js読込失敗",
    apiKeyMissing: "Gemini APIキーが未設定です。",
    startingRom: (name) => `${name} を起動中...`,
    resumingRom: (name, savedAt) => `${name} の前回状態（${savedAt || "自動保存"}）を復元中...`,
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
    transHeader: "【訳文】"
  },
  ko: {
    placeholder: "예: 도움말 / 제미나이~ / 설정",
    settingsTitle: "설정",
    close: "닫기",
    displaySection: "표시 설정 (일괄 변경)",
    romSection: "ROM 및 저장",
    optRaw: "[원문] 표시",
    optArt: "이동/Look 시 자동 삽화",
    optMap: "탐험 지도 표시",
    saveSettings: "설정 저장",
    changeRom: "ROM 변경",
    resetConfirm: "이 ROM의 진행 데이터를 삭제하시겠습니까?",
    resetYes: "예",
    resetNo: "취소",
    settingsSaved: "설정을 저장했습니다.",
    apiKeyLabel: "Gemini API 키",
    romFileLabel: "ROM 파일",
    chooseFile: "파일 선택",
    noFileSelected: "선택된 파일 없음",
    setupNotice: "API 키와 ROM 파일을 선택하세요.",
    resumeNotice: (name, savedAt) =>
      `이전 저장 데이터 있음 (${name}${savedAt ? ` / ${savedAt}` : ""}). 같은 ROM을 선택하면 이어서 진행합니다.`,
    enterApiKeyFirst: "먼저 API 키를 입력하세요.",
    jszmLoadFailed: "jszm.js 로드 실패",
    apiKeyMissing: "Gemini API 키가 설정되지 않았습니다.",
    startingRom: (name) => `${name} 실행 중...`,
    resumingRom: (name, savedAt) => `${name} 이전 상태 (${savedAt || "자동 저장"}) 복원 중...`,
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
    transHeader: "[번역]"
  },
  zh: {
    placeholder: "例：帮助 / Gemini～ / 设置",
    settingsTitle: "设置",
    close: "关闭",
    displaySection: "显示设置（批量）",
    romSection: "ROM 与存档",
    optRaw: "显示【原文】",
    optArt: "移动/Look 时自动插图",
    optMap: "显示探索地图",
    saveSettings: "保存设置",
    changeRom: "更换 ROM",
    resetConfirm: "要清除此 ROM 的进度数据吗？",
    resetYes: "是",
    resetNo: "取消",
    settingsSaved: "已保存设置。",
    apiKeyLabel: "Gemini API 密钥",
    romFileLabel: "ROM 文件",
    chooseFile: "选择文件",
    noFileSelected: "未选择文件",
    setupNotice: "请输入 API 密钥并选择 ROM 文件。",
    resumeNotice: (name, savedAt) =>
      `发现上次存档（${name}${savedAt ? ` / ${savedAt}` : ""}）。选择同一 ROM 即可继续游玩。`,
    enterApiKeyFirst: "请先输入 API 密钥。",
    jszmLoadFailed: "jszm.js 加载失败",
    apiKeyMissing: "未设置 Gemini API 密钥。",
    startingRom: (name) => `正在启动 ${name}...`,
    resumingRom: (name, savedAt) => `正在恢复 ${name} 的上次状态（${savedAt || "自动存档"}）...`,
    askingGemini: "正在咨询 Gemini...",
    running: "运行中...",
    drawingArt: "正在生成插图...",
    artSkipped: (msg) => `跳过插图: ${msg}`,
    noRom: "尚未加载 ROM。",
    saveOk: (stamp) => `已保存到此 ROM 槽位（${stamp}）`,
    saveFail: "保存失败。",
    noSaveData: "此 ROM 槽位没有存档。",
    loadOk: (savedAt) => `已读取（${savedAt}）。`,
    resetDone: "已重置此 ROM 的进度数据，请重新选择 ROM。",
    changeRomNotice: "请选择新的 ROM 文件（其他 ROM 数据将保留）。",
    langChanged: (label) => `语言已更改（当前: ${label}）`,
    origHeader: "[原文]",
    transHeader: "[译文]"
  },
  en: {
    placeholder: "e.g. help / gemini~ / setting",
    settingsTitle: "Settings",
    close: "Close",
    displaySection: "Display Settings (Batch)",
    romSection: "ROM & Save",
    optRaw: "Show Original Text",
    optArt: "Auto illustration on move / look",
    optMap: "Show Map",
    saveSettings: "Save Settings",
    changeRom: "Change ROM",
    resetConfirm: "Delete all progress for this ROM?",
    resetYes: "Yes",
    resetNo: "Cancel",
    settingsSaved: "Settings saved.",
    apiKeyLabel: "Gemini API Key",
    romFileLabel: "ROM File",
    chooseFile: "Choose File",
    noFileSelected: "No file selected",
    setupNotice: "Enter your API key and select a ROM file.",
    resumeNotice: (name, savedAt) =>
      `Previous save found (${name}${savedAt ? ` / ${savedAt}` : ""}). Select the same ROM to resume.`,
    enterApiKeyFirst: "Please enter your API key first.",
    jszmLoadFailed: "Failed to load jszm.js",
    apiKeyMissing: "Gemini API key is not set.",
    startingRom: (name) => `Starting ${name}...`,
    resumingRom: (name, savedAt) => `Resuming ${name} (${savedAt || "auto save"})...`,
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
    transHeader: "[Translation]"
  }
};

const dynamicUiCache = new Map();
let dynamicUiPending = null;
let currentSetupNotice = null;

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
  return BUILTIN_UI.en;
}

function persistPrefs() {
  saveGlobalPrefs({
    geminiApiKey: apiKey,
    langOverride,
    autoArt,
    showRaw
  });
  if (apiKey) localStorage.setItem("gemini_zork_api_key", apiKey);
}

function setCheckboxText(inputEl, text) {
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
  document.documentElement.lang = fam === "other" ? getLangKey().slice(0, 2) || "en" : fam;

  if (inp) {
    const nextPh = ui.placeholder || BUILTIN_UI.en.placeholder;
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
  if (titles?.[0]) titles[0].textContent = ui.displaySection;
  if (titles?.[1]) titles[1].textContent = ui.romSection;

  setCheckboxText(optRaw, ui.optRaw);
  setCheckboxText(optArt, ui.optArt);
  setCheckboxText(optMap, ui.optMap);

  if (saveSettingsBtn) saveSettingsBtn.textContent = ui.saveSettings;
  if (changeRomBtn) changeRomBtn.textContent = ui.changeRom;

  const resetSpan = resetConfirm?.querySelector("span");
  if (resetSpan) resetSpan.textContent = ui.resetConfirm;
  if (resetYesBtn) resetYesBtn.textContent = ui.resetYes;
  if (resetNoBtn) resetNoBtn.textContent = ui.resetNo;

  const sc = document.getElementById("sc");
  if (sc) {
    const labels = sc.querySelectorAll(".field label");
    if (labels[0]) labels[0].textContent = ui.apiKeyLabel;
    if (labels[1]) labels[1].textContent = ui.romFileLabel;
    const fileBtn = sc.querySelector("#f-btn");
    const fileName = sc.querySelector("#f-name");
    const noticeEl = sc.querySelector("#h");
    if (fileBtn) fileBtn.textContent = ui.chooseFile;
    if (fileName && !romName) fileName.textContent = ui.noFileSelected;
    if (noticeEl) noticeEl.textContent = currentSetupNotice || ui.setupNotice;
  }
}

function buildEnglishHelpBase() {
  return [
    "[Commands]",
    "- Gear button / setting (settings / config): Open Settings panel",
    "- help (?): Show this help",
    "- sync [passphrase] / sync off: Set or disable cloud sync",
    "- gemini [question]: Chat with Gemini without advancing the game",
    "- lang [code/auto]: Change translation language (current: {lang})",
    "- map / hide map: Toggle map panel",
    "- art / regen art: Show or regenerate scene illustration",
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
        placeholder: BUILTIN_UI.en.placeholder,
        settingsTitle: BUILTIN_UI.en.settingsTitle,
        close: BUILTIN_UI.en.close,
        displaySection: BUILTIN_UI.en.displaySection,
        romSection: BUILTIN_UI.en.romSection,
        optRaw: BUILTIN_UI.en.optRaw,
        optArt: BUILTIN_UI.en.optArt,
        optMap: BUILTIN_UI.en.optMap,
        saveSettings: BUILTIN_UI.en.saveSettings,
        changeRom: BUILTIN_UI.en.changeRom,
        resetConfirm: BUILTIN_UI.en.resetConfirm,
        resetYes: BUILTIN_UI.en.resetYes,
        resetNo: BUILTIN_UI.en.resetNo,
        apiKeyLabel: BUILTIN_UI.en.apiKeyLabel,
        romFileLabel: BUILTIN_UI.en.romFileLabel,
        chooseFile: BUILTIN_UI.en.chooseFile,
        noFileSelected: BUILTIN_UI.en.noFileSelected,
        setupNotice: BUILTIN_UI.en.setupNotice,
        langChangedTemplate: "Language changed (current: {lang})",
        origHeader: BUILTIN_UI.en.origHeader,
        transHeader: BUILTIN_UI.en.transHeader,
        helpTemplate: buildEnglishHelpBase()
      };
      const raw = await gem(
        `Translate ALL JSON values naturally and strictly into ${getLangLabel()}, including placeholder examples, section headers, and helpTemplate. Keep {lang} placeholders intact. Keep Zork command tokens like n, s, e, w, look, inventory, score, open, close, read, examine, take, drop, sync intact. Return ONLY valid JSON with the exact same keys.`,
        JSON.stringify(base)
      );
      const clean = raw.replace(/^```(?:json)?\s*|\s*```$/gi, "").trim();
      const parsed = JSON.parse(clean);
      const merged = {
        ...BUILTIN_UI.en,
        ...parsed,
        placeholder: parsed.placeholder || BUILTIN_UI.en.placeholder,
        langChanged: (label) =>
          String(parsed.langChangedTemplate || "Language changed (current: {lang})").replace("{lang}", label),
        helpTemplate: parsed.helpTemplate || buildEnglishHelpBase()
      };
      dynamicUiCache.set(key, merged);
      applyUiToDom();
    } catch {
      // ignore
    } finally {
      dynamicUiPending = null;
    }
  })();
  return dynamicUiPending;
}

function syncSettingsUi() {
  applyUiToDom();
  if (optRaw) optRaw.checked = showRaw;
  if (optArt) optArt.checked = autoArt;
  if (optMap && mp) optMap.checked = !mp.classList.contains("hidden");
  if (resetConfirm) resetConfirm.classList.add("hidden");
  ensureDynamicUi();
}

function setSettingsOpen(open) {
  if (!settingsPanel) return;
  if (open) {
    syncSettingsUi();
    settingsPanel.classList.remove("hidden");
  } else {
    if (resetConfirm) resetConfirm.classList.add("hidden");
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
      "- sync [암호] / sync off: 클라우드 동기화 설정/해제",
      "- 제미나이 [질문] (gemini [질문]): 턴을 진행하지 않고 Gemini와 대화",
      "- 언어 [언어/auto] (lang [code/auto]): 번역 언어 변경 (현재: " + langLabel + ")",
      "- 지도 / 지도 숨기기 (map / hide map): 지도 표시 전환",
      "- 그림 / 그림 재생성 (art / regen art): 삽화 표시/재생성",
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
      "- sync [口令] / sync off: 设置或关闭云同步",
      "- Gemini [问题]: 不推进回合直接咨询 Gemini",
      "- 语言 [语言/auto] (lang [code/auto]): 切换翻译语言（当前: " + langLabel + "）",
      "- 地图 / 隐藏地图 (map / hide map): 切换地图显示",
      "- 插图 / 重新生成插图 (art / regen art): 显示或重新生成插图",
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
    "・同期 [合言葉] / 同期 解除（sync [passphrase] / sync off）：クラウド自動同期",
    "・ジェミニ [質問]：VMを進めずにGeminiへ相談・雑談",
    "・言語 [言語名/auto]：翻訳言語を変更（現在: " + langLabel + "）",
    "・地図 / 地図を隠す（map / hide map）：探索マップの表示切替",
    "・絵を見る / 絵を再生成（art / regen art）：現在の場面の挿絵を表示／再取得",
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
    img.onload = () => { box.scrollTop = box.scrollHeight; };
    box.appendChild(img);
    return img;
  }
  const d = document.createElement("div");
  d.className = `msg ${role}`;
  d.textContent = text;
  box.appendChild(d);
  box.scrollTop = box.scrollHeight;
  return d;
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
  if (!isMovementCmd(cmd) && !isLookCmd(cmd)) return fallbackRoom;
  const firstLine = (raw || "")
    .replace(/^>\s*/gm, "")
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

async function gem(sys, prompt) {
  const ui = getActiveUi();
  if (!apiKey) throw new Error(ui.apiKeyMissing);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: sys }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.25, maxOutputTokens: 1024 }
    })
  });
  const j = await res.json();
  if (!res.ok) throw new Error((j.error && j.error.message) || `API ${res.status}`);
  return (j.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
}

async function askGeminiFreeChat(question) {
  const ctx = recentHistory.slice(-4).map((h) => `${h.role}: ${h.text}`).join("\n");
  const sys = [
    "You are a helpful guide for text adventures like Zork.",
    "This is free chat mode; do not advance the game turn.",
    `Respond strictly in ${getLangLabel()}.`,
    `ROM: ${romName || "None"} / Room: ${roomName}`,
    scene ? `Recent scene: ${scene.slice(0, 240)}` : ""
  ].filter(Boolean).join("\n");
  const prompt = ctx ? `Recent history:\n${ctx}\n\nQuestion: ${question}` : question;
  return gem(sys, prompt);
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
      // 1024x1024等で返ってきても 512x512 以内に収めてから2値化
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

      const darknessScale = 0.78;
      const threshold = 128;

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

async function art(s, targetRoomId, targetRoomName, { forceRegen = false } = {}) {
  if (!forceRegen && romId && targetRoomId) {
    const cached = await getCachedArt(romId, targetRoomId, ART_STYLE_VERSION);
    if (cached) {
      add("image", cached);
      return;
    }
  }

  const ui = getActiveUi();
  const ld = add("system", ui.drawingArt);
  try {
    const desc = (s || "").replace(/\s+/g, " ").trim();
    const hint = mapEngine.getArtHint(targetRoomId);
    const subj = hint?.subject
      || (/west of house/i.test(targetRoomName)
        ? "An abandoned, decaying colonial wooden house looming in deep darkness at midnight, front door heavily boarded shut with nailed planks, a crooked rusty metal mailbox on a rotting wooden post in the foreground, thick dead weeds, dense black forest swallowing the horizon, heavy overcast storm sky with almost no moonlight, oppressive gloom."
        : `${targetRoomName}. ${desc.slice(0, 220)}, low-key dark lighting, mostly black shadows, clear silhouettes and details, atmospheric background.`);
    const prompt = [
      "1-bit pure black and white woodcut engraving illustration, low-key dark mood, mostly black shadows, vintage PC-88 / Macintosh HyperCard / dark OSR RPG style.",
      "Strictly two colors only: solid pure black (#000000) and solid pure white (#FFFFFF), heavy stippling, fine dithering, and crisp ink hatching.",
      "No gray tones, no smooth shading, no gradients, no color, no bright white blowouts.",
      `Empty abandoned scenery: ${subj}`,
      "Strictly NO people, NO humans, NO characters, NO silhouettes of persons, NO figures, NO faces, NO hands, NO crowds, NO text, NO border, NO frame."
    ].join(" ");

    const res = await fetch("/api/art", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt })
    });
    const j = await res.json();
    ld.remove();
    if (!res.ok || !j.dataUrl) throw new Error(j.error || `HTTP ${res.status}`);

    const bwDataUrl = await binarizeTo1Bit(j.dataUrl);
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
  const cleanRaw = String(raw || "").replace(/^>\s*/gm, "").trim();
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

  const translated = (await gem(sys, cleanRaw)).trim();
  const parts = [];
  if (showRaw) {
    parts.push(`${ui.origHeader}\n${cleanRaw}`);
  }
  parts.push(`${ui.transHeader}\n${translated}`);
  return parts.join("\n\n").trim();
}

// --- マップ スナップショット & 部屋数優先マージ ---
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
    await saveMapRun(romId, {
      visited: mapEngine.visited,
      edges: mapEngine.edges,
      mismatches: mapEngine.mismatches,
      currentRoomId: mapEngine.currentRoomId
    });
  }
  mapEngine.render();
}

// --- Cloudflare KV 同期 ---
async function cloudPushSlot(targetRomId, slotName, payload) {
  if (!syncKey || !targetRomId) return false;
  try {
    const qs = new URLSearchParams({ key: syncKey, romId: targetRomId, slot: slotName });
    const res = await fetch(`/api/sync?${qs}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function cloudPullSlot(targetRomId, slotName) {
  if (!syncKey || !targetRomId) return null;
  try {
    const qs = new URLSearchParams({ key: syncKey, romId: targetRomId, slot: slotName });
    const res = await fetch(`/api/sync?${qs}`, { cache: "no-store" });
    if (!res.ok) return null;
    const j = await res.json();
    return j?.data || null;
  } catch {
    return null;
  }
}

// --- Z-machine スナップショット（save / restore） ---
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
  if (!vm) return null;
  try {
    if (typeof vm.saveState === "function") {
      const st = vm.saveState();
      return { kind: "saveState", payload: bytesToBase64(st) };
    }
    if (vm.mem instanceof Uint8Array) {
      return {
        kind: "mem",
        payload: bytesToBase64(vm.mem),
        pc: vm.pc ?? null,
        sp: vm.sp ?? null,
        fp: vm.fp ?? null
      };
    }
    if (vmSaveBuffer instanceof Uint8Array) {
      return { kind: "zorkSave", payload: bytesToBase64(vmSaveBuffer) };
    }
  } catch {
    // ignore
  }
  return null;
}

function applyVmSnapshotToInstance(targetVm, snap) {
  if (!targetVm || !snap?.payload) return false;
  try {
    const bytes = base64ToBytes(snap.payload);
    if (!bytes) return false;
    if (snap.kind === "saveState" && typeof targetVm.loadState === "function") {
      targetVm.loadState(bytes);
      return true;
    }
    if (snap.kind === "mem" && targetVm.mem instanceof Uint8Array && targetVm.mem.length === bytes.length) {
      targetVm.mem.set(bytes);
      if (snap.pc !== null && "pc" in targetVm) targetVm.pc = snap.pc;
      if (snap.sp !== null && "sp" in targetVm) targetVm.sp = snap.sp;
      if (snap.fp !== null && "fp" in targetVm) targetVm.fp = snap.fp;
      return true;
    }
    if (snap.kind === "zorkSave") {
      vmSaveBuffer = bytes;
      pendingRestoreData = bytes;
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

function createAndWireVm(bytes, restoreSnap = null) {
  const instance = new JSZM(bytes);
  instance.print = function* (x) { buf += x; };
  instance.highlight = function* () {};
  instance.read = function* () { return yield { __jszm_need_input: true }; };
  instance.save = function* (data) {
    try {
      vmSaveBuffer = data instanceof Uint8Array ? new Uint8Array(data) : data || true;
      if (romId) {
        persistRomSlotAsync(romId, "zork_save", {
          romName,
          roomId,
          roomName,
          scene,
          recentHistory: recentHistory.slice(-20),
          vmSnapshot: captureVmSnapshot(),
          mapSnapshot: captureMapSnapshot(),
          savedAt: new Date().toLocaleString()
        });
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

  if (restoreSnap) {
    applyVmSnapshotToInstance(instance, restoreSnap);
  }
  return instance;
}

function normalizeSlotData(raw) {
  if (!raw) return null;
  if (raw.data && typeof raw.data === "object") return raw.data;
  return raw;
}

async function persistRomSlotAsync(targetRomId, slotName, payload) {
  if (!targetRomId) return false;
  const enriched = { ...payload, updatedAt: Date.now() };
  try {
    const res = await saveRomSlot(targetRomId, slotName, enriched);
    try {
      localStorage.setItem(`z_slot_${targetRomId}_${slotName}`, JSON.stringify(enriched));
    } catch {}
    cloudPushSlot(targetRomId, slotName, enriched);
    return res;
  } catch {
    try {
      localStorage.setItem(`z_slot_${targetRomId}_${slotName}`, JSON.stringify(enriched));
      cloudPushSlot(targetRomId, slotName, enriched);
      return enriched.savedAt || true;
    } catch {
      return false;
    }
  }
}

async function loadRomSlotAsync(targetRomId, slotName) {
  if (!targetRomId) return null;
  let localData = null;
  try {
    localData = await loadRomSlot(targetRomId, slotName);
  } catch {}
  if (!localData) {
    try {
      const raw = localStorage.getItem(`z_slot_${targetRomId}_${slotName}`);
      localData = raw ? JSON.parse(raw) : null;
    } catch {}
  }

  const cloudData = await cloudPullSlot(targetRomId, slotName);
  const localNorm = normalizeSlotData(localData);
  const cloudNorm = normalizeSlotData(cloudData);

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
    localStorage.setItem(LAST_ROM_META_KEY, JSON.stringify(meta));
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

function resetSessionState({ keepBox = false } = {}) {
  vm = null;
  gen = null;
  romBytes = null;
  loaded = false;
  ended = false;
  wait = false;
  buf = "";
  vmSaveBuffer = null;
  pendingRestoreData = null;
  roomId = "west-of-house";
  roomName = "West of House";
  scene = "";
  recentHistory = [];
  inp.disabled = true;
  if (!keepBox) box.innerHTML = "";
}

function showSetupCard(notice) {
  currentSetupNotice = notice || null;
  if (document.getElementById("sc")) {
    applyUiToDom();
    return;
  }
  const ui = getActiveUi();
  const lastMeta = !currentSetupNotice ? loadLastRomMeta() : null;
  const msg = currentSetupNotice
    || (lastMeta?.romName ? ui.resumeNotice(lastMeta.romName, lastMeta.savedAt) : ui.setupNotice);

  const c = document.createElement("div");
  c.id = "sc";
  c.className = "setup-card";
  c.innerHTML = `
    <div class="field">
      <label>${ui.apiKeyLabel}</label>
      <input id="k" type="password" autocomplete="new-password" placeholder="AIza...">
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
  box.appendChild(c);

  const k = c.querySelector("#k");
  const f = c.querySelector("#f");
  const fBtn = c.querySelector("#f-btn");
  const fName = c.querySelector("#f-name");
  const h = c.querySelector("#h");
  k.value = apiKey;
  k.addEventListener("input", () => {
    apiKey = k.value.trim();
    persistPrefs();
    ensureDynamicUi();
  });

  fBtn.addEventListener("click", () => f.click());

  f.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    fName.textContent = file.name;
    apiKey = k.value.trim();
    persistPrefs();
    if (!apiKey) {
      h.textContent = getActiveUi().enterApiKeyFirst;
      return;
    }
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

    const isZork1 = /zork\s*1|zork1/i.test(romName) || romId.includes("840726");
    await mapEngine.initForRom(romId, "./data/zork1-map.json", isZork1);

    const savedAuto = await loadRomSlotAsync(romId, "auto_save");
    const savedManual = await loadRomSlotAsync(romId, "manual_save");
    const resumeData = savedAuto || savedManual;

    loaded = true;

    if (resumeData && Array.isArray(resumeData.recentHistory) && resumeData.recentHistory.length > 0) {
      const uiNow = getActiveUi();
      add("system", uiNow.resumingRom(romName, resumeData.savedAt));

      roomId = resumeData.roomId || "west-of-house";
      roomName = resumeData.roomName || "West of House";
      scene = resumeData.scene || "";
      recentHistory = resumeData.recentHistory.slice(-20);

      const mapSnap = resumeData.mergedMapSnapshot || resumeData.mapSnapshot;
      if (mapSnap) {
        await applyMapSnapshot(mapSnap);
      }
      if (!mapEngine.visited[roomId]) {
        await mapEngine.recordMove({ rawRoomName: roomName, prevRoomId: roomId, cmd: null });
      }

      if (resumeData.vmSnapshot?.kind === "zorkSave") {
        pendingRestoreData = base64ToBytes(resumeData.vmSnapshot.payload);
      }

      vm = createAndWireVm(bytes, resumeData.vmSnapshot || null);
      gen = vm.run();

      const b = advanceVm();
      if (resumeData.vmSnapshot?.kind === "mem" || resumeData.vmSnapshot?.kind === "saveState") {
        applyVmSnapshotToInstance(vm, resumeData.vmSnapshot);
      }

      for (const hItem of recentHistory) {
        if (!hItem || !hItem.text) continue;
        add(hItem.role === "user" ? "user" : "ai", hItem.text);
      }
      if (autoArt && roomId) {
        await art(scene || "West of House", roomId, roomName);
      }
      mapEngine.render();

      if (!b.done) {
        inp.disabled = false;
        inp.focus();
      }
      return;
    }

    add("system", getActiveUi().startingRom(romName));

    vm = createAndWireVm(bytes, null);
    gen = vm.run();

    const b = advanceVm();
    const raw = (b.output || "West of House").trim();
    scene = raw;

    const initialMove = await mapEngine.recordMove({
      rawRoomName: "West of House",
      prevRoomId: null,
      cmd: null
    });
    roomId = initialMove.roomId || "west-of-house";
    roomName = initialMove.roomName || "West of House";

    if (autoArt) await art(raw, roomId, roomName);

    const formatted = await formatVmMessage(raw, roomName, true);
    add("ai", formatted);
    recentHistory.push({ role: "ai", text: formatted });

    const savedAt = new Date().toLocaleString();
    const payload = {
      romName,
      roomId,
      roomName,
      scene,
      recentHistory: recentHistory.slice(-20),
      vmSnapshot: captureVmSnapshot(),
      mapSnapshot: captureMapSnapshot(),
      savedAt
    };
    await persistRomSlotAsync(romId, "auto_save", payload);
    saveLastRomMeta({ romId, romName, savedAt });

    if (!b.done) {
      inp.disabled = false;
      inp.focus();
    }
  });
}

async function handleSave() {
  const ui = getActiveUi();
  if (!romId) {
    add("system", ui.noRom);
    return;
  }
  const savedAt = new Date().toLocaleString();
  const payload = {
    romName,
    roomId,
    roomName,
    scene,
    recentHistory: recentHistory.slice(-20),
    vmSnapshot: captureVmSnapshot(),
    mapSnapshot: captureMapSnapshot(),
    savedAt
  };
  const res = await persistRomSlotAsync(romId, "manual_save", payload);
  await persistRomSlotAsync(romId, "auto_save", payload);
  saveLastRomMeta({ romId, romName, savedAt });
  const stamp = typeof res === "string" && res ? res : savedAt;
  add("system", res === false ? ui.saveFail : ui.saveOk(stamp));
}

async function handleLoad() {
  const ui = getActiveUi();
  if (!romId) {
    add("system", ui.noRom);
    return;
  }
  const data = await loadRomSlotAsync(romId, "manual_save");
  if (!data) {
    add("system", ui.noSaveData);
    return;
  }
  roomId = data.roomId || roomId;
  roomName = data.roomName || roomName;
  scene = data.scene || scene;
  recentHistory = Array.isArray(data.recentHistory) ? data.recentHistory.slice(-20) : [];

  const mapSnap = data.mergedMapSnapshot || data.mapSnapshot;
  if (mapSnap) {
    await applyMapSnapshot(mapSnap);
  }
  if (!mapEngine.visited[roomId]) {
    await mapEngine.recordMove({
      rawRoomName: roomName,
      prevRoomId: roomId,
      cmd: null
    });
  }

  if (romBytes && typeof JSZM !== "undefined" && data.vmSnapshot) {
    if (data.vmSnapshot.kind === "zorkSave") {
      pendingRestoreData = base64ToBytes(data.vmSnapshot.payload);
    }
    vm = createAndWireVm(romBytes, data.vmSnapshot);
    gen = vm.run();
    const b = advanceVm();
    if (data.vmSnapshot.kind === "mem" || data.vmSnapshot.kind === "saveState") {
      applyVmSnapshotToInstance(vm, data.vmSnapshot);
    }
    ended = Boolean(b.done);
    inp.disabled = ended;
  }

  mapEngine.render();

  box.innerHTML = "";
  for (const h of recentHistory) {
    if (!h || !h.text) continue;
    add(h.role === "user" ? "user" : "ai", h.text);
  }
  if (autoArt && roomId) {
    await art(scene, roomId, roomName);
  }

  const stamp = data.savedAt || new Date().toLocaleString();
  await persistRomSlotAsync(romId, "auto_save", {
    romName,
    roomId,
    roomName,
    scene,
    recentHistory,
    vmSnapshot: data.vmSnapshot || captureVmSnapshot(),
    mapSnapshot: captureMapSnapshot(),
    savedAt: stamp
  });

  add("system", ui.loadOk(stamp));
}

async function handleResetConfirmed() {
  const ui = getActiveUi();
  setSettingsOpen(false);
  if (!romId) {
    resetSessionState({ keepBox: false });
    showSetupCard();
    return;
  }
  await clearAllForRom(romId);
  try {
    localStorage.removeItem(`z_slot_${romId}_auto_save`);
    localStorage.removeItem(`z_slot_${romId}_manual_save`);
    localStorage.removeItem(`z_slot_${romId}_zork_save`);
    localStorage.removeItem(LAST_ROM_META_KEY);
  } catch {}
  const currentRomId = romId;
  resetSessionState({ keepBox: false });
  await mapEngine.initForRom(currentRomId, "./data/zork1-map.json", true);
  romId = currentRomId;
  showSetupCard(ui.resetDone);
}

settingsBtn?.addEventListener("click", () => {
  const isOpen = settingsPanel && !settingsPanel.classList.contains("hidden");
  setSettingsOpen(!isOpen);
});

closeSettingsBtn?.addEventListener("click", () => setSettingsOpen(false));

saveSettingsBtn?.addEventListener("click", () => {
  showRaw = Boolean(optRaw?.checked);
  autoArt = Boolean(optArt?.checked);
  if (mp) {
    if (optMap?.checked) {
      mp.classList.remove("hidden");
      mapEngine.render();
    } else {
      mp.classList.add("hidden");
    }
  }
  persistPrefs();
  setSettingsOpen(false);

  const now = Date.now();
  if (now - lastSettingsNoticeAt > 500) {
    lastSettingsNoticeAt = now;
    add("system", getActiveUi().settingsSaved);
  }
});

changeRomBtn?.addEventListener("click", () => {
  setSettingsOpen(false);
  resetSessionState({ keepBox: false });
  romId = null;
  romName = "";
  showSetupCard(getActiveUi().changeRomNotice);
});

syncBtn?.addEventListener("click", async () => {
  if (!syncKey) {
    setSettingsOpen(false);
    add("system", "同期するには先にチャット欄で「sync 合言葉」（例: sync my-zork-2026）を入力してください。");
    return;
  }
  await handleSave();
  await handleLoad();
  setSettingsOpen(false);
});

loadBtn?.addEventListener("click", async () => {
  await handleLoad();
  setSettingsOpen(false);
});

resetBtn?.addEventListener("click", () => {
  resetConfirm?.classList.toggle("hidden");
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
    const nextKey = sm[1].trim();
    if (nextKey.length < 4 || /^(off|なし|解除)$/i.test(nextKey)) {
      syncKey = "";
      localStorage.removeItem(SYNC_KEY_STORAGE);
      add("system", "クラウド同期をオフにしました。");
    } else {
      syncKey = nextKey;
      localStorage.setItem(SYNC_KEY_STORAGE, syncKey);
      add("system", "クラウド同期を有効にしました。PCとスマホで同じ合言葉を入力すると自動同期します。");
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
    if (settingsPanel && !settingsPanel.classList.contains("hidden")) {
      syncSettingsUi();
    }
    await ensureDynamicUi();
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
    mapEngine.render();
    return;
  }
  if (t === "地図を隠す" || t === "지도 숨기기" || l === "hide map") {
    add("user", t);
    mp?.classList.add("hidden");
    return;
  }
  if (t === "絵を見る" || t === "그림" || l === "art") {
    add("user", t);
    await art(scene, roomId, roomName, { forceRegen: false });
    return;
  }
  if (t === "絵を再生成" || t === "그림 재생성" || l === "regen art") {
    add("user", t);
    await art(scene, roomId, roomName, { forceRegen: true });
    return;
  }
  if (t === "セーブ" || t === "저장" || l === "save") { add("user", t); await handleSave(); return; }
  if (t === "ロード" || t === "불러오기" || l === "load") { add("user", t); await handleLoad(); return; }
  if (t === "最初から" || t === "초기화" || l === "reset") {
    setSettingsOpen(true);
    resetConfirm?.classList.remove("hidden");
    return;
  }

  if (!loaded || !wait || ended) return;

  inp.disabled = true;
  add("user", t);
  const ld = add("system", getActiveUi().running);
  try {
    const cmd = /^[a-zA-Z0-9\s,'".!?-]{1,24}$/.test(t) && !/[ぁ-んァ-ヶ一-龠가-힣]/.test(t)
      ? t
      : (await gem(
          [
            "Convert the user's input into ONE valid Zork I (Infocom) parser command in lowercase English.",
            "Output ONLY the command text (no quotes, no explanations, no punctuation).",
            "Follow Zork I parser rules strictly:",
            "- To look at an object, ALWAYS use 'look at <object>' or 'examine <object>' (NEVER 'look <object>').",
            "- To look inside an object, use 'look in <object>'.",
            "- To take/get/open/close/read/enter/climb, use standard verb + noun (e.g. 'open window', 'enter window', 'read leaflet').",
            "- For movement, use short directions: n, s, e, w, ne, nw, se, sw, u, d."
          ].join("\n"),
          t
        )).replace(/["'`]/g, "").trim();

    add("cmd", `> ${cmd}`);

    wait = false;
    const tr = advanceVm(cmd);
    const raw = (tr.output || "(No output)").trim();

    const prevRoomId = roomId;
    const candidateRoom = extractRoomFromVmOutput(raw, cmd, roomName);
    const moveRes = await mapEngine.recordMove({ rawRoomName: candidateRoom, prevRoomId, cmd });

    if (moveRes.roomId) {
      roomId = moveRes.roomId;
      roomName = moveRes.roomName || roomName;
    }
    scene = raw;

    const movedRoom = Boolean(moveRes.moved) || (isMovementCmd(cmd) && roomId !== prevRoomId);
    const showRoomHeader = movedRoom || isLookCmd(cmd);
    const formatted = await formatVmMessage(raw, roomName, showRoomHeader);
    ld.remove();

    if (autoArt && (movedRoom || isLookCmd(cmd))) {
      await art(raw, roomId, roomName);
    }

    add("ai", formatted);
    recentHistory.push({ role: "user", text: t }, { role: "ai", text: formatted });

    const savedAt = new Date().toLocaleString();
    const payload = {
      romName,
      roomId,
      roomName,
      scene,
      recentHistory: recentHistory.slice(-20),
      vmSnapshot: captureVmSnapshot(),
      mapSnapshot: captureMapSnapshot(),
      savedAt
    };
    await persistRomSlotAsync(romId, "auto_save", payload);
    saveLastRomMeta({ romId, romName, savedAt });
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

applyUiToDom();
showSetupCard();
ensureDynamicUi();
