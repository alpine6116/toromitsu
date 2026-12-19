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

const DIR_LABELS = {
  n: "北 (n)",
  s: "南 (s)",
  e: "東 (e)",
  w: "西 (w)",
  ne: "北東 (ne)",
  nw: "北西 (nw)",
  se: "南東 (se)",
  sw: "南西 (sw)",
  u: "上 (u)",
  d: "下 (d)",
  in: "中へ (in)",
  out: "外へ (out)"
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

    this.ref = null;
    this.aliasMap = new Map();
    this.romId = null;

    this.visited = {};
    this.edges = [];
    this.mismatches = [];
    this.currentRoomId = null;
  }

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

  getArtHint(roomId) {
    return this.ref?.rooms?.[roomId]?.artHint || null;
  }

  /** マップ情報（参照エッジ＋実測エッジ）から現在地の方角候補を返す */
  getAvailableDirs(roomId = this.currentRoomId) {
    if (!roomId) return [];
    const dirs = new Set();

    if (Array.isArray(this.ref?.edges)) {
      for (const e of this.ref.edges) {
        if (e.from === roomId && e.dir) dirs.add(e.dir);
      }
    }

    for (const e of this.edges) {
      if (e.from === roomId && e.dir && !e.mismatch) dirs.add(e.dir);
    }

    return [...dirs].map((d) => ({
      code: d,
      label: DIR_LABELS[d] || d
    }));
  }

  getAvailableDirsText(roomId = this.currentRoomId) {
    const list = this.getAvailableDirs(roomId);
    if (!list.length) return "未確認";
    return list.map((item) => item.label).join("、");
  }

  async recordMove({ rawRoomName, prevRoomId, cmd }) {
    const resolved = this.resolveRoom(rawRoomName);
    if (!resolved) return { moved: false, roomId: this.currentRoomId };

    const { id, name, refRoom } = resolved;
    const dir = normalizeDir(cmd);
    const prevId = prevRoomId || this.currentRoomId;
    const moved = Boolean(prevId && prevId !== id);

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

  getAnalysisReport() {
    const visitedCount = Object.keys(this.visited).length;
    const edgeCount = this.edges.length;
    const mismatchCount = this.mismatches.length;
    const refMode = this.ref ? `参照あり (${this.ref.meta?.game || "zork1"})` : "実測のみ";
    const dirsText = this.getAvailableDirsText(this.currentRoomId);
    return [
      "【マップ解析】",
      `・モード: ${refMode}`,
      `・訪問部屋数: ${visitedCount}`,
      `・記録エッジ数: ${edgeCount}`,
      `・参照との不一致: ${mismatchCount}`,
      `・現在地の候補方角: ${dirsText}`
    ].join("\n");
  }

  render() {
    if (!this.canvasEl || !this.svgEl) return;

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
