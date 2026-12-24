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
  if (/^enter\b/.test(c)) return "in";
  if (/^exit\b/.test(c)) return "out";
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

function buildCollisionFreeCoords(nodes, step, nodeW = 148, nodeH = 38) {
  const coordsById = {};
  const placedBoxes = [];

  const sorted = [...nodes].sort((a, b) => {
    const ay = a.coords?.y ?? 0;
    const by = b.coords?.y ?? 0;
    if (ay !== by) return ay - by;
    return (a.coords?.x ?? 0) - (b.coords?.x ?? 0);
  });

  const overlaps = (cx, cy) => {
    const left = cx - nodeW / 2;
    const right = cx + nodeW / 2;
    const top = cy - nodeH / 2;
    const bottom = cy + nodeH / 2;
    return placedBoxes.some(
      (b) => left < b.right && right > b.left && top < b.bottom && bottom > b.top
    );
  };

  for (const node of sorted) {
    const baseX = (node.coords?.x ?? 0) * step;
    const baseY = (node.coords?.y ?? 0) * step;
    let chosenX = baseX;
    let chosenY = baseY;

    if (overlaps(chosenX, chosenY)) {
      let found = false;
      const stepY = nodeH + 14;
      const stepX = nodeW * 0.55;
      for (let radius = 1; radius <= 8 && !found; radius++) {
        const candidates = [
          { x: baseX, y: baseY - radius * stepY },
          { x: baseX, y: baseY + radius * stepY },
          { x: baseX + radius * stepX, y: baseY },
          { x: baseX - radius * stepX, y: baseY },
          { x: baseX + radius * stepX, y: baseY - radius * stepY * 0.6 },
          { x: baseX - radius * stepX, y: baseY - radius * stepY * 0.6 },
          { x: baseX + radius * stepX, y: baseY + radius * stepY * 0.6 },
          { x: baseX - radius * stepX, y: baseY + radius * stepY * 0.6 }
        ];
        for (const c of candidates) {
          if (!overlaps(c.x, c.y)) {
            chosenX = c.x;
            chosenY = c.y;
            found = true;
            break;
          }
        }
      }
    }

    coordsById[node.id] = { x: chosenX, y: chosenY };
    placedBoxes.push({
      left: chosenX - nodeW / 2,
      right: chosenX + nodeW / 2,
      top: chosenY - nodeH / 2,
      bottom: chosenY + nodeH / 2
    });
  }

  return coordsById;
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
    this.zoom = 1;
    this.lastLayout = null;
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

  async recordMove({ rawRoomName, prevRoomId, cmd }) {
    const resolved = this.resolveRoom(rawRoomName);
    if (!resolved) return { moved: false, roomId: this.currentRoomId };

    const { id, name, refRoom } = resolved;
    const dir = normalizeDir(cmd);
    const prevId = prevRoomId || this.currentRoomId;
    const moved = Boolean(prevId && prevId !== id);
    const isMaze = refRoom?.region === "maze";

    if (!this.visited[id]) {
      let coords = { x: 0, y: 0 };
      if (!isMaze && refRoom?.coords && typeof refRoom.coords.x === "number" && typeof refRoom.coords.y === "number") {
        coords = { x: refRoom.coords.x, y: refRoom.coords.y };
      } else if (prevId && this.visited[prevId] && dir && DIR_OFFSETS[dir]) {
        const p = this.visited[prevId].coords;
        const off = DIR_OFFSETS[dir];
        coords = { x: p.x + off.x, y: p.y + off.y };
      }
      this.visited[id] = {
        id,
        name,
        region: refRoom?.region || "custom",
        coords,
        visitCount: 0
      };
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
    const totalRefCount = this.ref?.rooms ? Object.keys(this.ref.rooms).length : 0;
    const edgeCount = this.edges.length;
    const verifiedCount = this.edges.filter((e) => e.verified).length;
    const mismatchCount = this.mismatches.length;
    const refMode = this.ref ? `Ref ON (${this.ref.meta?.game || "zork1"})` : "Observed only";
    return [
      "[Map Analysis]",
      `- Mode: ${refMode}`,
      `- Revealed rooms: ${visitedCount}${totalRefCount ? ` / ${totalRefCount}` : ""}`,
      `- Recorded edges: ${edgeCount} (verified: ${verifiedCount})`,
      `- Ref mismatches: ${mismatchCount}`
    ].join("\n");
  }

  focusRoom(roomId = this.currentRoomId, zoom = this.zoom) {
    const viewport = this.canvasEl?.closest("#map-viewport") || this.canvasEl?.parentElement;
    if (!viewport || !this.lastLayout || !roomId || !this.visited?.[roomId]) return;

    const { toPx, totalW, totalH } = this.lastLayout;
    const p = toPx(roomId);
    const z = zoom || 1;

    requestAnimationFrame(() => {
      const maxScrollLeft = Math.max(0, totalW * z - viewport.clientWidth);
      const maxScrollTop = Math.max(0, totalH * z - viewport.clientHeight);
      const targetLeft = Math.min(maxScrollLeft, Math.max(0, p.x * z - viewport.clientWidth / 2));
      const targetTop = Math.min(maxScrollTop, Math.max(0, p.y * z - viewport.clientHeight / 2));
      viewport.scrollTo({ left: targetLeft, top: targetTop, behavior: "instant" });
    });
  }

  render() {
    if (!this.canvasEl || !this.svgEl) return;

    this.canvasEl.querySelectorAll(".map-node").forEach((el) => el.remove());
    this.svgEl.innerHTML = "";
    this.svgEl.style.zIndex = "1";

    const nodes = Object.values(this.visited);
    const viewport = this.canvasEl.closest("#map-viewport") || this.canvasEl.parentElement;
    const stage = this.canvasEl.closest("#map-stage");
    const viewW = viewport?.clientWidth || 920;
    const viewH = viewport?.clientHeight || 300;

    const step = 144;
    const padX = 160;
    const padY = 110;

    const rawLayout = buildCollisionFreeCoords(nodes, step);
    const rawVals = Object.values(rawLayout);

    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (rawVals.length > 0) {
      minX = Math.min(...rawVals.map((p) => p.x));
      maxX = Math.max(...rawVals.map((p) => p.x));
      minY = Math.min(...rawVals.map((p) => p.y));
      maxY = Math.max(...rawVals.map((p) => p.y));
    }

    const offsetX = padX - minX;
    const offsetY = padY - minY;
    const totalW = Math.max(viewW, maxX - minX + padX * 2);
    const totalH = Math.max(viewH, maxY - minY + padY * 2);

    const toPx = (id) => {
      const p = rawLayout[id] || { x: 0, y: 0 };
      return { x: offsetX + p.x, y: offsetY + p.y };
    };

    if (stage) {
      stage.style.width = `${totalW}px`;
      stage.style.height = `${totalH}px`;
    }
    this.canvasEl.style.width = `${totalW}px`;
    this.canvasEl.style.height = `${totalH}px`;
    this.svgEl.setAttribute("width", String(totalW));
    this.svgEl.setAttribute("height", String(totalH));
    this.svgEl.setAttribute("viewBox", `0 0 ${totalW} ${totalH}`);
    this.svgEl.style.width = `${totalW}px`;
    this.svgEl.style.height = `${totalH}px`;

    this.lastLayout = { toPx, totalW, totalH };

    for (const edge of this.edges) {
      const fromNode = this.visited[edge.from];
      const toNode = this.visited[edge.to];
      if (!fromNode || !toNode) continue;

      const p1 = toPx(edge.from);
      const p2 = toPx(edge.to);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(p1.x));
      line.setAttribute("y1", String(p1.y));
      line.setAttribute("x2", String(p2.x));
      line.setAttribute("y2", String(p2.y));
      line.setAttribute("stroke", edge.mismatch ? "#e06c75" : edge.verified ? "#9ca3af" : "#6b7280");
      line.setAttribute("stroke-width", edge.verified ? "2" : "1.2");
      if (!edge.verified) line.setAttribute("stroke-dasharray", "4,3");
      this.svgEl.appendChild(line);
    }

    for (const node of nodes) {
      const p = toPx(node.id);
      const isCurrent = node.id === this.currentRoomId;
      const el = document.createElement("div");
      el.className = "map-node" + (isCurrent ? " current" : "");
      el.title = node.name;
      el.style.position = "absolute";
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
      el.style.maxWidth = "136px";
      el.style.overflow = "hidden";
      el.style.textOverflow = "ellipsis";
      el.style.zIndex = isCurrent ? "3" : "2";
      el.style.transform = "translate(-50%, -50%)";
      el.style.padding = "4px 8px";
      el.style.borderRadius = "6px";
      el.style.fontSize = "0.72rem";
      el.style.whiteSpace = "nowrap";
      el.style.border = isCurrent ? "1.5px solid #fff" : "1px solid #444";
      el.style.background = isCurrent ? "#2f3542" : "#1f1f1f";
      el.style.color = "#ededed";
      el.textContent = node.name;
      this.canvasEl.appendChild(el);
    }

    this.focusRoom(this.currentRoomId, this.zoom);

    if (this.statusEl) {
      const cur = this.currentRoomId
        ? this.visited[this.currentRoomId]?.name || this.currentRoomId
        : "Not started";
      const refLabel = this.ref ? "Ref ON" : "Observed only";
      this.statusEl.textContent = `Location: ${cur} / Revealed: ${nodes.length} (${refLabel})`;
    }
  }
}
