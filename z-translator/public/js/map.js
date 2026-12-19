import { loadMapRun, saveMapRun } from "./storage.js";

const DIR_OFFSETS = {
  n: { x: 0, y: -1 },
  s: { x: 0, y: 1 },
  e: { x: 1, y: 0 },
  w: { x: -1, y: 0 },
  ne: { x: 1, y: -1 },
  nw: { x: -1, y: -1 },
  se: { x: 1, y: 1 },
  sw: { x: -1, y: 1 },
  u: { x: 0, y: -1 },
  d: { x: 0, y: 1 },
  in: { x: -1, y: 0 },
  out: { x: 1, y: 0 }
};

function normalizeText(str) {
  return (str || "")
    .replace(/[（(].*?[）)]/g, "")
    .trim()
    .toLowerCase();
}

function slugify(str) {
  return (
    normalizeText(str)
      .replace(/[^a-z0-9ぁ-んァ-ヶ一-龠]+/g, "-")
      .replace(/^-+|-+$/g, "") || "unknown"
  );
}

function normalizeDir(cmd) {
  const c = (cmd || "").trim().toLowerCase();
  const table = {
    north: "n", n: "n",
    south: "s", s: "s",
    east: "e", e: "e",
    west: "w", w: "w",
    northeast: "ne", ne: "ne",
    northwest: "nw", nw: "nw",
    southeast: "se", se: "se",
    southwest: "sw", sw: "sw",
    up: "u", u: "u",
    down: "d", d: "d",
    enter: "in", in: "in",
    exit: "out", out: "out"
  };
  return table[c] || null;
}

export class MapEngine {
  constructor({ canvasEl, svgEl, statusEl }) {
    this.canvasEl = canvasEl;
    this.svgEl = svgEl;
    this.statusEl = statusEl;

    this.ref = null;           // zork1-map.json（非対応ROMでは null）
    this.aliasMap = new Map(); // normalized alias -> roomId
    this.romId = null;

    this.visited = {};         // roomId -> { id, name, coords, visitCount }
    this.edges = [];           // { from, dir, to, verified, mismatch }
    this.mismatches = [];      // 差分ログ
    this.currentRoomId = null;
  }

  /** ROM切替時に呼び出す：参照データ適用と保存済み実測マップの復元 */
  async initForRom(romId, refJsonUrl = "./data/zork1-map.json", useRef = true) {
    this.romId = romId;
    this.visited = {};
    this.edges = [];
    this.mismatches = [];
    this.currentRoomId = null;
    this.aliasMap.clear();
    this.ref = null;

    if (useRef && refJsonUrl) {
      try {
        const res = await fetch(refJsonUrl, { cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          if (json && typeof json === "object" && json.rooms) {
            this.ref = json;
            this._buildAliasIndex();
          }
        }
      } catch {
        this.ref = null;
      }
    }

    const saved = await loadMapRun(romId);
    if (saved) {
      this.visited = saved.visited || {};
      this.edges = saved.edges || [];
      this.mismatches = saved.mismatches || [];
      this.currentRoomId = saved.currentRoomId || null;
    }

    this.render();
  }

  _buildAliasIndex() {
    if (!this.ref?.rooms) return;
    for (const [id, room] of Object.entries(this.ref.rooms)) {
      this.aliasMap.set(normalizeText(id), id);
      this.aliasMap.set(normalizeText(room.canonicalName), id);
      for (const alias of room.aliases || []) {
        this.aliasMap.set(normalizeText(alias), id);
      }
    }
  }

  /** 部屋名を正規化して canonical roomId を返す */
  resolveRoom(rawName) {
    const key = normalizeText(rawName);
    if (!key || /^(不明|unknown|none|inventory|mailbox|leaflet)$/i.test(key)) {
      return null;
    }
    const matchedId = this.aliasMap.get(key);
    if (matchedId) {
      return {
        id: matchedId,
        name: this.ref.rooms[matchedId].canonicalName,
        refRoom: this.ref.rooms[matchedId]
      };
    }
    return {
      id: `custom:${slugify(rawName)}`,
      name: rawName.replace(/[（(].*?[）)]/g, "").trim(),
      refRoom: null
    };
  }

  /** 挿絵プロンプト用のヒントを返す（参照マップにある場合） */
  getArtHint(roomId) {
    return this.ref?.rooms?.[roomId]?.artHint || null;
  }

  /** 移動結果を記録し、参照マップと照合する（実測VM出力を優先） */
  async recordMove({ rawRoomName, prevRoomId, cmd }) {
    const resolved = this.resolveRoom(rawRoomName);
    if (!resolved) return { moved: false, roomId: this.currentRoomId };

    const { id, name, refRoom } = resolved;
    const dir = normalizeDir(cmd);
    const prevId = prevRoomId || this.currentRoomId;
    const moved = Boolean(prevId && prevId !== id);

    // ノード登録（未登録なら参照座標 or 前ノードからの相対座標）
    if (!this.visited[id]) {
      let coords = { x: 0, y: 0 };
      if (refRoom?.coords && typeof refRoom.coords.x === "number" && typeof refRoom.coords.y === "number") {
        coords = { x: refRoom.coords.x, y: refRoom.coords.y };
      } else if (prevId && this.visited[prevId] && dir && DIR_OFFSETS[dir]) {
        const p = this.visited[prevId].coords;
        const off = DIR_OFFSETS[dir];
        coords = { x: p.x + off.x, y: p.y + off.y };
      }
      this.visited[id] = { id, name, coords, visitCount: 0 };
    }
    this.visited[id].visitCount += 1;
    this.currentRoomId = id;

    // 遷移検証
    if (prevId && moved && dir) {
      const expected = this.ref?.edges?.find((e) => e.from === prevId && e.dir === dir);
      const verified = Boolean(expected && expected.to === id);
      const mismatch = Boolean(expected && expected.to !== id);

      const exists = this.edges.some(
        (e) => e.from === prevId && e.dir === dir && e.to === id
      );
      if (!exists) {
        this.edges.push({ from: prevId, dir, to: id, verified, mismatch });
      }
      if (mismatch) {
        this.mismatches.push({
          from: prevId,
          dir,
          expectedTo: expected.to,
          actualTo: id,
          at: new Date().toISOString()
        });
      }
    }

    await saveMapRun(this.romId, {
      visited: this.visited,
      edges: this.edges,
      mismatches: this.mismatches,
      currentRoomId: this.currentRoomId
    });

    this.render();
    return { moved, roomId: id, roomName: name };
  }

  /** 実測グラフと参照マップの簡易解析レポート */
  getAnalysisReport() {
    const visitedCount = Object.keys(this.visited).length;
    const edgeCount = this.edges.length;
    const mismatchCount = this.mismatches.length;
    const refMode = this.ref ? `参照あり (${this.ref.meta?.game || "zork1"})` : "実測のみ";
    return [
      "【マップ解析】",
      `・モード: ${refMode}`,
      `・訪問部屋数: ${visitedCount}`,
      `・記録エッジ数: ${edgeCount}`,
      `・参照との不一致: ${mismatchCount}`
    ].join("\n");
  }

  /** SVG とノード DOM を再描画 */
  render() {
    if (!this.canvasEl || !this.svgEl) return;

    // 既存ノードを削除（SVG は残す）
    this.canvasEl.querySelectorAll(".map-node").forEach((el) => el.remove());
    this.svgEl.innerHTML = "";
    this.svgEl.style.zIndex = "1";

    const step = Number(this.ref?.meta?.defaultGridStep) || 160;
    const originX = 800;
    const originY = 800;
    const toPx = (coords) => ({
      x: originX + (coords?.x ?? 0) * step,
      y: originY + (coords?.y ?? 0) * step
    });

    // エッジ描画
    for (const edge of this.edges) {
      const fromNode = this.visited[edge.from];
      const toNode = this.visited[edge.to];
      if (!fromNode || !toNode) continue;

      const p1 = toPx(fromNode.coords);
      const p2 = toPx(toNode.coords);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(p1.x));
      line.setAttribute("y1", String(p1.y));
      line.setAttribute("x2", String(p2.x));
      line.setAttribute("y2", String(p2.y));
      line.setAttribute("stroke", edge.mismatch ? "#e06c75" : "#6b7280");
      line.setAttribute("stroke-width", edge.verified ? "2.5" : "1.5");
      if (!edge.verified) line.setAttribute("stroke-dasharray", "5,4");
      this.svgEl.appendChild(line);
    }

    // ノード描画
    for (const node of Object.values(this.visited)) {
      const p = toPx(node.coords);
      const isCurrent = node.id === this.currentRoomId;
      const el = document.createElement("div");
      el.className = "map-node" + (isCurrent ? " current" : "");
      el.style.position = "absolute";
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
      el.style.zIndex = isCurrent ? "3" : "2";
      el.style.transform = "translate(-50%, -50%)";
      el.style.padding = "4px 8px";
      el.style.borderRadius = "6px";
      el.style.fontSize = "0.75rem";
      el.style.whiteSpace = "nowrap";
      el.style.border = isCurrent ? "1px solid #fff" : "1px solid #444";
      el.style.background = isCurrent ? "#2f3542" : "#1f1f1f";
      el.style.color = "#ededed";
      el.textContent = node.name;
      this.canvasEl.appendChild(el);
    }

    // 現在地ノードがビューポート中央に来るようにスクロール
    const viewport = this.canvasEl.parentElement;
    if (viewport && this.currentRoomId && this.visited[this.currentRoomId]) {
      const p = toPx(this.visited[this.currentRoomId].coords);
      viewport.scrollLeft = Math.max(0, p.x - viewport.clientWidth / 2);
      viewport.scrollTop = Math.max(0, p.y - viewport.clientHeight / 2);
    }

    if (this.statusEl) {
      const cur = this.currentRoomId
        ? this.visited[this.currentRoomId]?.name || this.currentRoomId
        : "未開始";
      const refLabel = this.ref ? "参照ON" : "実測のみ";
      this.statusEl.textContent = `現在地: ${cur} / 訪問: ${Object.keys(this.visited).length}部屋 (${refLabel})`;
    }
  }
}
