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
const romBadge = document.getElementById("rom-badge");
const changeRomBtn = document.getElementById("change-rom-btn");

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
let showDirs = prefs.showDirs !== undefined ? prefs.showDirs : true;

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

function persistPrefs() {
  saveGlobalPrefs({
    geminiApiKey: apiKey,
    langOverride,
    autoArt,
    showRaw,
    showInv,
    showItems,
    showDirs
  });
  if (apiKey) localStorage.setItem("gemini_zork_api_key", apiKey);
}

function buildHelpText() {
  return [
    "【表示・操作コマンド】",
    "・ヘルプ（help / ? / ？）：この案内を表示",
    "・ジェミニ [質問]：VMを進めずにGeminiへ相談・雑談",
    "・言語 [言語名/自動]：翻訳言語を変更（現在: " + getLangLabel() + "）",
    "  例：「言語 日本語」「言語 英語」「言語 韓国語」「言語 自動」「lang en」「lang auto」",
    "・地図を見る / 地図を隠す：探索マップの表示・非表示",
    "・マップ解析：実測グラフと参照マップの差分を表示",
    "・原文をオフ / 原文をオン：【原文】の表示切替（※英語モード時は常時表示）",
    "・持ち物をオン / 持ち物をオフ：状況メモ「持ち物」の表示切替（初期オフ）",
    "・目につく物をオン / 目につく物をオフ：状況メモ「目につく物」の表示切替（初期オフ）",
    "・方角をオン / 方角をオフ：状況メモ「移動できそうな方角」の表示切替（初期オン）",
    "・絵を見る / 絵を再生成：現在の場面の挿絵を表示／再取得",
    "・絵をオフ / 絵をオン：移動時の自動挿絵の切替（初期オン）",
    "・セーブ / ロード：現在のROM枠へ手動保存・復元",
    "・最初から：現在のROM枠の進行データを消去して初期設定へ戻る",
    "",
    "【基本的な英語コマンド（そのまま入力OK）】",
    "・n / s / e / w ：北 / 南 / 東 / 西へ移動",
    "・ne / nw / se / sw ：斜め移動",
    "・u / d ：上へ / 下へ（climb tree なども可）",
    "・look（l）：現在の場所を詳しく見る",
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

function filterReply(rep) {
  let o = (rep || "").replace(/^(?:CMD|現在の現在地)[:：][^\n]*\n?/gim, "");
  if (!isEnglishMode() && !showRaw) {
    o = o.replace(/(?:^|\n)【原文】[^\n]*\n[\s\S]*?(?=\n【[^】]+】|$)/g, "");
  }
  const lines = o.split("\n").filter((ln) => {
    if (!showInv && /^[・\-*]\s*持ち物[:：]/.test(ln)) return false;
    if (!showItems && /^[・\-*]\s*目につく物[:：]/.test(ln)) return false;
    if (!showDirs && /^[・\-*]\s*移動できそうな方角[:：]/.test(ln)) return false;
    return true;
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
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
  const sys = [
    "あなたはZorkなどのテキストアドベンチャーに詳しい案内役です。",
    "現在はVMのターンを進めない自由チャットモードです。",
    `回答言語は ${getLangLabel()} にしてください。`,
    `現在のROM: ${romName || "未選択"} / 現在地: ${roomName}`,
    scene ? `直近の情景: ${scene.slice(0, 240)}` : ""
  ].filter(Boolean).join("\n");
  const prompt = ctx ? `直近の履歴:\n${ctx}\n\n質問: ${question}` : question;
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

  const ld = add("system", "Workers AIで描画中...");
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
    romBadge.textContent = `${romName} (${romId.slice(0, 14)})`;

    const isZork1 = /zork\s*1|zork1/i.test(romName) || romId.includes("840726");
    await mapEngine.initForRom(romId, "./data/zork1-map.json", isZork1);

    loaded = true;
    add("system", `${romName} を起動中...`);

    vm = new JSZM(bytes);
    vm.print = function* (x) { buf += x; };
    vm.highlight = function* () {};
    vm.read = function* () { return yield { __jszm_need_input: true }; };
    vm.save = function*
