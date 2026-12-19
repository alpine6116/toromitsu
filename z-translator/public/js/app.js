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

const prefs = loadGlobalPrefs();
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

const isEnglishMode = () => /^en/i.test(langOverride || BROWSER_LANG);
const getLang = () => langOverride || BROWSER_LANG;
const getLangLabel = () => {
  const l = getLang();
  try {
    const n = new Intl.DisplayNames(["en"], { type: "language" }).of(l);
    return n ? `${n} (${l})` : l;
  } catch {
    return l;
  }
};

function syncPlaceholder() {
  if (!inp) return;
  inp.placeholder = isEnglishMode()
    ? "e.g. help / gemini~ / setting"
    : "例：ヘルプ / ジェミニ～ / 設定";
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
  if (isEnglishMode()) {
    return [
      "[Commands]",
      "- setting (settings / config / option): Open Settings panel",
      "- help (?): Show this help",
      "- gemini [question]: Chat with Gemini without advancing the game",
      "- lang [name/auto]: Change translation language (current: " + getLangLabel() + ")",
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
    "・設定（setting / settings / config / option）：表示切替・SAVE・LOAD・ROMの変更・RESET パネルを開く",
    "・ヘルプ（help / ? / ？）：この案内を表示",
    "・ジェミニ [質問]：VMを進めずにGeminiへ相談・雑談",
    "・言語 [言語名/自動]：翻訳言語を変更（現在: " + getLangLabel() + "）",
    "  例：「言語 日本語」「言語 英語」「言語 韓国語」「言語 自動」「lang en」「lang auto」",
    "・絵を見る / 絵を再生成：現在の場面の挿絵を表示／再取得",
    "・マップ解析：実測グラフと参照マップの差分を表示",
    "",
    "【基本的な英語コマンド（そのまま入力OK）】",
    "・n / s / e / w ：北 / 南 / 東 / 西へ移動",
    "・ne / nw / se / sw ：斜め移動",
    "・u / d ：上へ / 下へ（climb tree なども可）",
    "・look（l）：現在の場所を詳しく見る（自動挿絵ON時は画像を表示）",
    "・inventory（i）：持ち物を確認する",
    "・open [物]：開ける（例: open mailbox）",
    "・close [物]：閉める",
    "・read [物]：読む（例: read leaflet）",
    "・examine [物]（x [物]）：調べる",
    "・take [物] / drop [物]：拾う / 置く",
    "・turn on [物] / turn off [物]：スイッチを入れる / 切る",
    "・wait（z）：1ターン待つ"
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
  return !v || /^(?:なし|無し|none|nil|不明|未確認|[-—])$/i.test(v);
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

function filterReply(rep) {
  let o = (rep || "")
    .replace(/^>\s*/gm, "")
    .replace(/^(?:CMD|現在の現在地)[:：][^\n]*\n?/gim, "");

  if (!isEnglishMode() && !showRaw) {
    o = o.replace(/(?:^|\n)【原文】[^\n]*\n[\s\S]*?(?=\n【[^】]+】|$)/g, "");
  }

  const lines = o.split("\n");
  const out = [];
  let inMemo = false;
  let memoItems = [];

  const flushMemo = () => {
    if (memoItems.length > 0) {
      out.push(isEnglishMode() ? "[Status Memo]" : "【状況メモ】", ...memoItems);
    }
    memoItems = [];
    inMemo = false;
  };

  for (const rawLine of lines) {
    const ln = rawLine.replace(/^>\s*/, "").trim();

    if (/^(?:【状況メモ】|\[Status Memo\])$/i.test(ln)) {
      flushMemo();
      inMemo = true;
      continue;
    }

    if (/^【[^】]+】$/.test(ln)) {
      flushMemo();
      out.push(ln);
      continue;
    }

    const invMatch = ln.match(/^[・\-*]\s*(?:持ち物|Inventory)[:：]\s*(.*)$/i);
    if (invMatch) {
      if (showInv && !isEmptyMemoValue(invMatch[1])) {
        const label = isEnglishMode() ? "Inventory" : "持ち物";
        memoItems.push(`- ${label}: ${invMatch[1].trim()}`);
      }
      continue;
    }

    const itemsMatch = ln.match(/^[・\-*]\s*(?:目につく物|Visible items?)[:：]\s*(.*)$/i);
    if (itemsMatch) {
      if (showItems && !isEmptyMemoValue(itemsMatch[1])) {
        const label = isEnglishMode() ? "Visible items" : "目につく物";
        memoItems.push(`- ${label}: ${itemsMatch[1].trim()}`);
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
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function gem(sys, prompt) {
  if (!apiKey) throw new Error("Gemini APIキーが未設定です。");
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
  const sys = isEnglishMode()
    ? [
        "You are a helpful guide for text adventures like Zork.",
        "This is free chat mode; do not advance the game turn.",
        `Respond strictly in ${getLangLabel()}.`,
        `ROM: ${romName || "None"} / Room: ${roomName}`,
        scene ? `Recent scene: ${scene.slice(0, 240)}` : ""
      ].filter(Boolean).join("\n")
    : [
        "あなたはZorkなどのテキストアドベンチャーに詳しい案内役です。",
        "現在はVMのターンを進めない自由チャットモードです。",
        `回答言語は ${getLangLabel()} にしてください。`,
        `現在のROM: ${romName || "未選択"} / 現在地: ${roomName}`,
        scene ? `直近の情景: ${scene.slice(0, 240)}` : ""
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

  const ld = add("system", isEnglishMode() ? "Generating illustration..." : "Workers AIで描画中...");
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
    add("system", `挿絵スキップ: ${e.message}`);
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

function showSetupCard(notice = "APIキーとROMを選択してください。") {
  if (document.getElementById("sc")) return;
  const c = document.createElement("div");
  c.id = "sc";
  c.className = "setup-card";
  c.innerHTML = `
    <div class="field">
      <label>Gemini API キー</label>
      <input id="k" type="password" autocomplete="new-password" placeholder="AIza...">
    </div>
    <div class="field">
      <label>ROMファイル</label>
      <input id="f" type="file" accept=".dat,.z1,.z2,.z3,.z4,.z5,.z6,.z8">
    </div>
    <div class="msg system" id="h">${notice}</div>
  `;
  box.appendChild(c);

  const k = c.querySelector("#k");
  const f = c.querySelector("#f");
  const h = c.querySelector("#h");
  k.value = apiKey;
  k.addEventListener("input", () => {
    apiKey = k.value.trim();
    persistPrefs();
  });

  f.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    apiKey = k.value.trim();
    persistPrefs();
    if (!apiKey) {
      h.textContent = "先にAPIキーを入力してください。";
      return;
    }
    if (typeof JSZM === "undefined") {
      h.textContent = "jszm.js読込失敗";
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
    add("system", `${romName} を起動中...`);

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
      filtered = raw.replace(/^>\s*/gm, "").trim();
    } else {
      const sys = [
        `Write the 【訳文】 section strictly in ${getLangLabel()}. Do not mix other languages in 【訳文】.`,
        `On the FIRST line inside 【訳文】, display the translated room name followed by the original English room name in parentheses, e.g. 訳名 (${roomName}).`,
        "Do NOT output CMD:, 現在の現在地:, or > lines.",
        "Do NOT include 現在地 or 移動できそうな方角 inside 【状況メモ】.",
        "Only include 【状況メモ】 if there are non-empty items.",
        "Format:",
        "【原文】",
        "【訳文】",
        "【状況メモ】",
        "・持ち物：",
        "・目につく物："
      ].join("\n");
      const rep = await gem(sys, raw);
      filtered = filterReply(rep);
    }

    add("ai", filtered);
    recentHistory.push({ role: "ai", text: filtered });

    saveRomSlot(romId, "auto_save", {
      romName,
      roomId,
      roomName,
      scene,
      recentHistory: recentHistory.slice(-10)
    });

    if (!b.done) {
      inp.disabled = false;
      inp.focus();
    }
  });
}

function handleSave() {
  if (!romId) {
    add("system", "ROMが未読込です。");
    return;
  }
  const stamp = saveRomSlot(romId, "manual_save", {
    romName,
    roomId,
    roomName,
    scene,
    recentHistory: recentHistory.slice(-10)
  });
  add("system", stamp ? `このROM枠にSAVEしました（${stamp}）` : "SAVEに失敗しました。");
}

function handleLoad() {
  if (!romId) {
    add("system", "ROMが未読込です。");
    return;
  }
  const data = loadRomSlot(romId, "manual_save");
  if (!data) {
    add("system", "このROM枠のSAVEデータはありません。");
    return;
  }
  roomId = data.roomId || roomId;
  roomName = data.roomName || roomName;
  scene = data.scene || scene;
  recentHistory = data.recentHistory || [];
  add("system", `LOADしました（${data.savedAt}）。`);
}

async function handleResetConfirmed() {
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
  showSetupCard("このROMの進行データをRESETしました。ROMを再選択してください。");
}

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
  add("system", isEnglishMode() ? "Settings saved." : "設定を一括保存しました。");
});

changeRomBtn?.addEventListener("click", () => {
  setSettingsOpen(false);
  resetSessionState({ keepBox: false });
  romId = null;
  romName = "";
  showSetupCard("新しいROMを選択してください（他ROMのデータは保持されます）。");
});

saveBtn?.addEventListener("click", () => {
  handleSave();
  setSettingsOpen(false);
});

loadBtn?.addEventListener("click", () => {
  handleLoad();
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

  if (
    t === "設定" ||
    /^(?:settings?|config|options?|preferences?)$/i.test(l)
  ) {
    add("user", t);
    setSettingsOpen(true);
    return;
  }

  const geminiMatch = t.match(/^(?:ジェミニ|gemini)[、,\s:：～~ー-]*\s*(.+)$/i);
  if (geminiMatch) {
    const q = geminiMatch[1].trim();
    add("user", t);
    const ld = add("system", isEnglishMode() ? "Asking Gemini..." : "Geminiに相談中...");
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

  const lm = t.match(/^(?:言語|lang|language)(?:\s+|[:：]\s*)(.+)$/i);
  if (lm) {
    add("user", t);
    const v = lm[1].trim();
    if (/^(auto|自動|default)$/i.test(v)) langOverride = null;
    else if (/^(日本語|ja)$/i.test(v)) langOverride = "ja-JP";
    else if (/^(英語|en)$/i.test(v)) langOverride = "en-US";
    else if (/^(韓国語|ko)$/i.test(v)) langOverride = "ko-KR";
    else langOverride = v;
    persistPrefs();
    syncPlaceholder();
    add(
      "system",
      isEnglishMode()
        ? `Language changed (current: ${getLangLabel()})`
        : `翻訳言語を変更しました（現在: ${getLangLabel()}）`
    );
    return;
  }

  if (t === "ヘルプ" || l === "help" || t === "?" || t === "？") {
    add("user", t);
    add("help", buildHelpText());
    return;
  }
  if (t === "マップ解析" || l === "map analysis") {
    add("user", t);
    add("help", mapEngine.getAnalysisReport());
    return;
  }
  if (t === "絵を見る" || l === "art") { add("user", t); await art(scene, roomId, roomName, { forceRegen: false }); return; }
  if (t === "絵を再生成" || l === "regen art") { add("user", t); await art(scene, roomId, roomName, { forceRegen: true }); return; }
  if (t === "セーブ" || l === "save") { add("user", t); handleSave(); return; }
  if (t === "ロード" || l === "load") { add("user", t); handleLoad(); return; }
  if (t === "最初から" || l === "reset") {
    setSettingsOpen(true);
    resetConfirm?.classList.remove("hidden");
    return;
  }

  if (!loaded || !wait || ended) return;

  inp.disabled = true;
  add("user", t);
  const ld = add("system", isEnglishMode() ? "Running..." : "実行中...");
  try {
    const cmd = /^[a-zA-Z0-9\s,'".!?-]{1,24}$/.test(t) && !/[ぁ-んァ-ヶ一-龠]/.test(t)
      ? t
      : (await gem("Output ONLY concise Zork I English command (1-4 words, lowercase).", t)).replace(/["'`]/g, "").trim();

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
      filtered = raw.replace(/^>\s*/gm, "").trim();
    } else {
      const targetLang = getLangLabel();
      const showRoomHeader = moveRes.moved || isLookCmd(cmd);
      const sys = [
        `Write 【訳文】 strictly in ${targetLang}. Do not mix other languages in 【訳文】.`,
        showRoomHeader
          ? `On the FIRST line inside 【訳文】, display the translated room name followed by the original English room name in parentheses, e.g. 訳名 (${roomName}).`
          : "Do NOT add a room title line if the VM output is just an action result.",
        "Do NOT output CMD:, 現在の現在地:, or > lines.",
        "Do NOT include 現在地 or 移動できそうな方角 inside 【状況メモ】.",
        "Only include 【状況メモ】 if there are non-empty items.",
        "【原文】",
        "【訳文】",
        "【状況メモ】",
        "・持ち物：",
        "・目につく物："
      ].join("\n");

      const prompt = `Context CMD: ${cmd}\nContext current room: ${roomName}\n\nVM Output:\n${raw}`;
      const rep = await gem(sys, prompt);
      ld.remove();
      filtered = filterReply(rep);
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
      recentHistory: recentHistory.slice(-10)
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

syncPlaceholder();
showSetupCard();
