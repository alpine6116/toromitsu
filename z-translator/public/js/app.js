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
const settingsBtn = document.getElementById("settings-btn");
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
let langOverride = null;
let autoArt = prefs.autoArt !== undefined ? prefs.autoArt : true;
let showRaw = prefs.showRaw !== undefined ? prefs.showRaw : true;
let showInv = Boolean(prefs.showInv);
let showItems = Boolean(prefs.showItems);

saveGlobalPrefs({
  ...prefs,
  geminiApiKey: apiKey,
  langOverride: null
});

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
    syncSettingsUi();
    settingsPanel.classList.remove("hidden");
  } else {
    if (resetConfirm) resetConfirm.classList.add("hidden");
    settingsPanel.classList.add("hidden");
  }
}

function buildHelpText() {
  const fam = getLangFamily();
  if (fam === "ko") {
    return [
      "[명령어]",
      "- 설정 (setting / settings / config): 설정 패널 열기",
      "- 도움말 (help / ?): 이 안내 표시",
      "- 제미나이 [질문] (gemini [질문]): 턴을 진행하지 않고 Gemini와 대화",
      "- 언어 [언어/자동] (lang [name/auto]): 번역 언어 변경 (현재: " + getLangLabel() + ")",
      "- 지도 (map): 지도 표시 / 지도 숨기기 (hide map)",
      "- 그림 / 그림 재생성 (art / regen art): 삽화 표시/재생성",
      "- 맵 분석 (map analysis): 그래프와 참조 맵 비교",
      "",
      "[기본 영어 명령]",
      "- n / s / e / w / ne / nw / se / sw / u / d: 이동",
      "- look (l): 주변 둘러보기 / inventory (i): 소지품 확인"
    ].join("\n");
  }
  if (fam === "en") {
    return [
      "[Commands]",
      "- setting (settings / config / option): Open Settings panel",
      "- help (?): Show this help",
      "- gemini [question]: Chat with Gemini without advancing the game",
      "- lang [name/auto]: Change translation language (current: " + getLangLabel() + ")",
      "- map / hide map: Toggle map panel",
      "- art / regen art: Show or regenerate scene illustration",
      "- map analysis: Show graph vs reference map report",
      "",
      "[Basic Zork Commands]",
      "- n / s / e / w / ne / nw / se / sw / u / d: Move",
      "- look (l): Examine the current room",
      "- inventory (i): Check your items",
      "- open / close / read / examine (x) / take / drop [item]"
    ].join("\n");
  }
  return [
    "【表示・操作コマンド】",
    "・設定（setting / settings / config）：表示切替・SAVE・LOAD・ROMの変更・RESET パネルを開く",
    "・ヘルプ（help / ? / ？）：この案内を表示",
    "・ジェミニ [質問]：VMを進めずにGeminiへ相談・雑談",
    "・言語 [言語名/自動]：翻訳言語を変更（現在: " + getLangLabel() + "）",
    "・地図 / 地図を隠す（map / hide map）：探索マップの表示切替",
    "・絵を見る / 絵を再生成（art / regen art）：現在の場面の挿絵を表示／再取得",
    "・マップ解析（map analysis）：実測グラフと参照マップの差分を表示",
    "",
    "【基本的な英語コマンド（そのまま入力OK）】",
    "・n / s / e / w / ne / nw / se / sw / u / d ：移動",
    "・look（l）：現在の場所を詳しく見る（自動挿絵ON時は画像を表示）",
    "・inventory（i）：持ち物を確認する",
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

function isEmptyMemoValue(val) {
  const v = (val || "").replace(/^>\s*/, "").trim();
  return !v || /^(?:なし|無し|none|nil|不明|未確認|없음|없어요|[-—])$/i.test(v);
}

function isMovementCmd(cmd) {
  return /^(?:n|s|e|w|ne|nw|se|sw|u|d|in|out|north|south|east|west|northeast|northwest|southeast|southwest|up|down|enter|exit|go\s+(?:n|s|e|w|ne|nw|se|sw|u|d|in|out|north|south|east|west|up|down)|climb\s+.+)$/i.test(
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

function buildEnglishStatusMemo(raw) {
  const ui = tUi();
  const lines = [];
  if (showInv) {
    const invMatch = (raw || "").match(/you are carrying:\s*([^\n]+)/i);
    if (invMatch && !isEmptyMemoValue(invMatch[1])) {
      lines.push(`- ${ui.invLabel}: ${invMatch[1].trim()}`);
    }
  }
  if (showItems) {
    const items = [];
    const thereMatch = (raw || "").match(/there is (?:a|an|some) ([^.\n]+?)(?:\s+here)?[.\n]/gi);
    if (thereMatch) {
      for (const m of thereMatch) {
        const cleaned = m
          .replace(/^there is (?:a|an|some)\s+/i, "")
          .replace(/\s+here[.\n]?$/i, "")
          .replace(/[.\n]+$/, "")
          .trim();
        if (cleaned && !isEmptyMemoValue(cleaned)) items.push(cleaned);
      }
    }
    if (items.length > 0) {
      lines.push(`- ${ui.itemsLabel}: ${items.join(", ")}`);
    }
  }
  if (lines.length === 0) return "";
  return `${ui.memoHeader}\n${lines.join("\n")}`;
}

function filterReply(rep, originalText = "") {
  const ui = tUi();
  const fam = getLangFamily();
  let o = (rep || "")
    .replace(/^>\s*/gm, "")
    .replace(/^(?:CMD|現在の現在地)[:：][^\n]*\n?/gim, "");

  const lines = o.split("\n");
  const out = [];
  let inMemo = false;
  let memoItems = [];
  let hasOrigSection = false;

  const flushMemo = () => {
    if (memoItems.length > 0) {
      out.push(ui.memoHeader, ...memoItems);
    }
    memoItems = [];
    inMemo = false;
  };

  for (const rawLine of lines) {
    const ln = rawLine.replace(/^>\s*/, "").trim();

    if (/^(?:【状況メモ】|\[Status Memo\]|\[상태 메모\])$/i.test(ln)) {
      flushMemo();
      inMemo = true;
      continue;
    }

    if (/^【原文】$|^\[Original\]$|^\[원문\]$/i.test(ln)) {
      flushMemo();
      hasOrigSection = true;
      if (!isEnglishMode() && showRaw) {
        out.push(ui.origHeader);
      }
      continue;
    }

    if (/^【訳文】$|^\[Translation\]$|^\[번역\]$/i.test(ln)) {
      flushMemo();
      out.push(ui.transHeader);
      continue;
    }

    if (/^【[^】]+】$|^\[[^\]]+\]$/.test(ln)) {
      flushMemo();
      out.push(ln);
      continue;
    }

    const invMatch = ln.match(/^[・\-*]\s*(?:持ち物|Inventory|소지품)[:：]\s*(.*)$/i);
    if (invMatch) {
      if (showInv && !isEmptyMemoValue(invMatch[1])) {
        const prefix = fam === "ja" ? "・" : "- ";
        const sep = fam === "ja" ? "：" : ": ";
        memoItems.push(`${prefix}${ui.invLabel}${sep}${invMatch[1].trim()}`);
      }
      continue;
    }

    const itemsMatch = ln.match(/^[・\-*]\s*(?:目につく物|Visible items?|보이는 물건)[:：]\s*(.*)$/i);
    if (itemsMatch) {
      if (showItems && !isEmptyMemoValue(itemsMatch[1])) {
        const prefix = fam === "ja" ? "・" : "- ";
        const sep = fam === "ja" ? "：" : ": ";
        memoItems.push(`${prefix}${ui.itemsLabel}${sep}${itemsMatch[1].trim()}`);
      }
      continue;
    }

    if (/^[・\-*]\s*(?:現在地|移動できそうな方角)[:：]/.test(ln)) {
      continue;
    }

    if (inMemo && ln === "") {
      flushMemo();
      continue;
    }

    if (inMemo) {
      if (!isEmptyMemoValue(ln) && /^[・\-*]/.test(ln)) {
        memoItems.push(ln);
      }
    } else {
      out.push(rawLine.replace(/^>\s*/, ""));
    }
  }

  flushMemo();
  let result = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  if (!isEnglishMode() && showRaw && !hasOrigSection && originalText) {
    const cleanOrig = originalText.replace(/^>\s*/gm, "").trim();
    result = `${ui.origHeader}\n${cleanOrig}\n\n${result}`.trim();
  }

  if (!isEnglishMode() && !showRaw) {
    result = result.replace(/(?:^|\n)(?:【原文】|\[Original\]|\[원문\])[^\n]*\n[\s\S]*?(?=\n(?:【[^】]+】|\[[^\]]+\])|$)/gi, "").trim();
  }

  return result;
}

async function gem(sys, prompt) {
  const ui = tUi();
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

async function art(s, targetRoomId, targetRoomName, { forceRegen = false } = {}) {
  if (!forceRegen && romId && targetRoomId) {
    const cached = await getCachedArt(romId, targetRoomId, ART_STYLE_VERSION);
    if (cached) {
      add("image", cached);
      return;
    }
  }

  const ui = tUi();
  const ld = add("system", ui.drawingArt);
  try {
    const desc = (s || "").replace(/\s+/g, " ").trim();
    const hint = mapEngine.getArtHint(targetRoomId);
    const subj = hint?.subject
      || (/west of house/i.test(targetRoomName)
        ? "An eerie colonial white wooden house standing in a dark overgrown grassy field at dusk, front door heavily boarded shut with nailed wooden planks, a weathered small metal mailbox on a wooden post in the left foreground, dense dark forest silhouettes along the horizon, brooding twilight storm clouds, deep charcoal shadows."
        : `${targetRoomName}. ${desc.slice(0, 220)}, moody dusk lighting, dense dark shadows, atmospheric background.`);
    const prompt = `Moody vintage copperplate engraving and woodcut illustration, dense cross-hatching, heavy dark ink shading, low-key chiaroscuro lighting, full-bleed composition, ${subj} Strictly no border, no frame, no caption, no text, no signature, no watermark, no underground cave.`;

    const res = await fetch("/api/art", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt })
    });
    const j = await res.json();
    ld.remove();
    if (!res.ok || !j.dataUrl) throw new Error(j.error || `HTTP ${res.status}`);

    if (romId && targetRoomId) {
      await setCachedArt(romId, targetRoomId, j.dataUrl, ART_STYLE_VERSION);
    }
    add("image", j.dataUrl);
  } catch (e) {
    ld.remove();
    add("system", ui.artSkipped(e.message));
  }
}

function buildTranslationPrompt(targetRoomName, showRoomHeader) {
  const ui = tUi();
  const langLabel = getLangLabel();
  const fam = getLangFamily();
  const invLine = fam === "ja" ? "・持ち物：" : `- ${ui.invLabel}: `;
  const itemsLine = fam === "ja" ? "・目につく物：" : `- ${ui.itemsLabel}: `;

  return [
    `Write ${ui.transHeader} strictly in ${langLabel}. Do not mix other languages in ${ui.transHeader}.`,
    showRaw
      ? `ALWAYS include ${ui.origHeader} first with the exact verbatim English VM output.`
      : `Do NOT include ${ui.origHeader}.`,
    showRoomHeader
      ? `On the FIRST line inside ${ui.transHeader}, display the translated room name followed by the original English room name in parentheses, e.g. Translated Room (${targetRoomName}).`
      : "Do NOT add a room title line if the VM output is just an action result.",
    "Do NOT output CMD:, 現在の現在地:, or > lines.",
    "Do NOT include 現在地 or 移動できそうな方角 inside the memo section.",
    `Only include ${ui.memoHeader} if there are non-empty items.`,
    ui.origHeader,
    ui.transHeader,
    ui.memoHeader,
    invLine,
    itemsLine
  ].join("\n");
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
  loaded = false;
  ended = false;
  wait = false;
  buf = "";
  roomId = "west-of-house";
  roomName = "West of House";
  scene = "";
  recentHistory = [];
  inp.disabled = true;
  if (!keepBox) box.innerHTML = "";
}

function showSetupCard(notice) {
  if (document.getElementById("sc")) return;
  const ui = tUi();
  const msg = notice || ui.setupNotice;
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
        <span id="f-name" style="color:var(--muted);font-size:0.84rem;">${romName || ui.noFileSelected}</span>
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
  });

  fBtn.addEventListener("click", () => f.click());

  f.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    fName.textContent = file.name;
    apiKey = k.value.trim();
    persistPrefs();
    if (!apiKey) {
      h.textContent = tUi().enterApiKeyFirst;
      return;
    }
    if (typeof JSZM === "undefined") {
      h.textContent = tUi().jszmLoadFailed;
      return;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const nextRomId = await computeRomId(bytes);

    resetSessionState({ keepBox: false });
    romId = nextRomId;
    romName = file.name;

    const isZork1 = /zork\s*1|zork1/i.test(romName) || romId.includes("840726");
    await mapEngine.initForRom(romId, "./data/zork1-map.json", isZork1);

    loaded = true;
    add("system", tUi().startingRom(romName));

    vm = new JSZM(bytes);
    vm.print = function* (x) { buf += x; };
    vm.highlight = function* () {};
    vm.read = function* () { return yield { __jszm_need_input: true }; };
    vm.save = function* () { return false; };
    vm.restore = function* () { return null; };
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

    let filtered;
    if (isEnglishMode()) {
      const cleanRaw = raw.replace(/^>\s*/gm, "").trim();
      const memo = buildEnglishStatusMemo(cleanRaw);
      filtered = memo ? `${cleanRaw}\n\n${memo}` : cleanRaw;
    } else {
      const sys = buildTranslationPrompt(roomName, true);
      const rep = await gem(sys, raw);
      filtered = filterReply(rep, raw);
    }

    add("ai", filtered);
    recentHistory.push({ role: "ai", text: filtered });

    saveRomSlot(romId, "auto_save", {
      romName,
      roomId,
      roomName,
      scene,
      recentHistory: recentHistory.slice(-10),
      savedAt: new Date().toLocaleString()
    });

    if (!b.done) {
      inp.disabled = false;
      inp.focus();
    }
  });
}

function normalizeSlotData(raw) {
  if (!raw) return null;
  if (raw.data && typeof raw.data === "object") return raw.data;
  return raw;
}

function handleSave() {
  const ui = tUi();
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
    savedAt
  };
  const res = saveRomSlot(romId, "manual_save", payload);
  saveRomSlot(romId, "auto_save", payload);
  const stamp = typeof res === "string" && res ? res : savedAt;
  add("system", res === false ? ui.saveFail : ui.saveOk(stamp));
}

async function handleLoad() {
  const ui = tUi();
  if (!romId) {
    add("system", ui.noRom);
    return;
  }
  const rawSlot = await loadRomSlot(romId, "manual_save");
  const data = normalizeSlotData(rawSlot);
  if (!data) {
    add("system", ui.noSaveData);
    return;
  }
  roomId = data.roomId || roomId;
  roomName = data.roomName || roomName;
  scene = data.scene || scene;
  recentHistory = Array.isArray(data.recentHistory) ? data.recentHistory.slice(-20) : [];

  await mapEngine.recordMove({
    rawRoomName: roomName,
    prevRoomId: roomId,
    cmd: null
  });
  mapEngine.render();

  box.innerHTML = "";
  for (const h of recentHistory) {
    if (!h || !h.text) continue;
    add(h.role === "user" ? "user" : "ai", h.text);
  }
  if (autoArt && roomId) {
    await art(scene, roomId, roomName);
  }

  saveRomSlot(romId, "auto_save", {
    romName,
    roomId,
    roomName,
    scene,
    recentHistory,
    savedAt: data.savedAt || new Date().toLocaleString()
  });

  add("system", ui.loadOk(data.savedAt || new Date().toLocaleString()));
}

async function handleResetConfirmed() {
  const ui = tUi();
  setSettingsOpen(false);
  if (!romId) {
    resetSessionState({ keepBox: false });
    showSetupCard();
    return;
  }
  await clearAllForRom(romId);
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
  showInv = Boolean(optInv?.checked);
  showItems = Boolean(optItems?.checked);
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
  add("system", tUi().settingsSaved);
});

changeRomBtn?.addEventListener("click", () => {
  setSettingsOpen(false);
  resetSessionState({ keepBox: false });
  romId = null;
  romName = "";
  showSetupCard(tUi().changeRomNotice);
});

saveBtn?.addEventListener("click", () => {
  handleSave();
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
  const ui = tUi();

  if (
    t === "設定" ||
    t === "설정" ||
    /^(?:settings?|config|options?|preferences?)$/i.test(l)
  ) {
    add("user", t);
    setSettingsOpen(true);
    return;
  }

  const geminiMatch = t.match(/^(?:ジェミニ|제미나이|gemini)[、,\s:：～~ー-]*\s*(.+)$/i);
  if (geminiMatch) {
    const q = geminiMatch[1].trim();
    add("user", t);
    const ld = add("system", ui.askingGemini);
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
    const v = lm[1].trim().toLowerCase();
    if (/^(auto|自動|default|자동|ブラウザ|browser)$/.test(v)) {
      langOverride = null;
    } else if (/^(日本語|ja|jp|jpn|japanese|일본어)$/.test(v)) {
      langOverride = "ja-JP";
    } else if (/^(英語|en|eng|english|영어)$/.test(v)) {
      langOverride = "en-US";
    } else if (/^(韓国語|ko|kor|korean|한국어)$/.test(v)) {
      langOverride = "ko-KR";
    } else {
      langOverride = lm[1].trim();
    }
    persistPrefs();
    syncLanguageUi();
    if (settingsPanel && !settingsPanel.classList.contains("hidden")) {
      syncSettingsUi();
    }
    add("system", tUi().langChanged(getLangLabel()));
    return;
  }

  if (t === "ヘルプ" || t === "도움말" || l === "help" || t === "?" || t === "？") {
    add("user", t);
    add("help", buildHelpText());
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
  if (t === "セーブ" || t === "저장" || l === "save") { add("user", t); handleSave(); return; }
  if (t === "ロード" || t === "불러오기" || l === "load") { add("user", t); await handleLoad(); return; }
  if (t === "最初から" || t === "초기화" || l === "reset") {
    setSettingsOpen(true);
    resetConfirm?.classList.remove("hidden");
    return;
  }

  if (!loaded || !wait || ended) return;

  inp.disabled = true;
  add("user", t);
  const ld = add("system", ui.running);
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

    const candidateRoom = extractRoomFromVmOutput(raw, cmd, roomName);
    const prevRoomId = roomId;
    const moveRes = await mapEngine.recordMove({ rawRoomName: candidateRoom, prevRoomId, cmd });

    if (moveRes.roomId) {
      roomId = moveRes.roomId;
      roomName = moveRes.roomName || roomName;
    }
    scene = raw;

    let filtered;
    if (isEnglishMode()) {
      ld.remove();
      const cleanRaw = raw.replace(/^>\s*/gm, "").trim();
      const memo = buildEnglishStatusMemo(cleanRaw);
      filtered = memo ? `${cleanRaw}\n\n${memo}` : cleanRaw;
    } else {
      const showRoomHeader = moveRes.moved || isLookCmd(cmd);
      const sys = buildTranslationPrompt(roomName, showRoomHeader);
      const prompt = `Context CMD: ${cmd}\nContext current room: ${roomName}\n\nVM Output:\n${raw}`;
      const rep = await gem(sys, prompt);
      ld.remove();
      filtered = filterReply(rep, raw);
    }

    if (autoArt && (moveRes.moved || isLookCmd(cmd))) {
      await art(raw, roomId, roomName);
    }

    add("ai", filtered);
    recentHistory.push({ role: "user", text: t }, { role: "ai", text: filtered });

    saveRomSlot(romId, "auto_save", {
      romName,
      roomId,
      roomName,
      scene,
      recentHistory: recentHistory.slice(-20),
      savedAt: new Date().toLocaleString()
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

syncLanguageUi();
showSetupCard();
