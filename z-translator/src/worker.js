function base64ToUint8Array(base64) {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function uint8ArrayToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function sanitizeKeyPart(v, fallback = "unknown") {
  const s = String(v || fallback).replace(/[^a-zA-Z0-9._-]/g, "_");
  return s.slice(0, 80) || fallback;
}

function parseDataUrl(dataUrl) {
  const m = String(dataUrl || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!m) return null;
  return { mime: m[1], base64: m[2] };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // --- 画像生成 & R2 1-bit PNG キャッシュAPI (/api/art) ---
    if (url.pathname === "/api/art" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const romId = sanitizeKeyPart(body?.romId, "default-rom");
      const roomId = sanitizeKeyPart(body?.roomId, "start");
      const styleVersion = sanitizeKeyPart(body?.styleVersion, "v18-1bit-osr-darksky-512");
      const bypassCache = Boolean(body?.bypassCache);
      const objectKey = `art/${romId}/${roomId}/${styleVersion}.png`;

      if (!env.ART_CACHE_R2) {
        return Response.json(
          { error: "R2 binding ART_CACHE_R2 is not configured" },
          { status: 500 }
        );
      }

      // 1. クライアントで 1-bit PNG 化した画像を R2 へ保存
      if (body?.saveDataUrl) {
        const parsed = parseDataUrl(body.saveDataUrl);
        if (!parsed) {
          return Response.json({ error: "Invalid saveDataUrl" }, { status: 400 });
        }
        try {
          const bytes = base64ToUint8Array(parsed.base64);
          await env.ART_CACHE_R2.put(objectKey, bytes, {
            httpMetadata: { contentType: parsed.mime || "image/png" },
            customMetadata: {
              romId,
              roomId,
              styleVersion,
              format: "1bit-png",
              updatedAt: new Date().toISOString()
            }
          });
          return Response.json({ ok: true, saved: true, key: objectKey });
        } catch (err) {
          return Response.json(
            { error: (err && err.message) || "R2 put failed" },
            { status: 500 }
          );
        }
      }

      // 2. R2 キャッシュ参照（bypassCache=true のときはスキップ）
      if (!bypassCache) {
        try {
          const cachedObj = await env.ART_CACHE_R2.get(objectKey);
          if (cachedObj) {
            const bytes = new Uint8Array(await cachedObj.arrayBuffer());
            const mime = cachedObj.httpMetadata?.contentType || "image/png";
            return Response.json({
              dataUrl: `data:${mime};base64,${uint8ArrayToBase64(bytes)}`,
              cached: true,
              is1Bit: true,
              source: "r2",
              key: objectKey
            });
          }
        } catch (err) {
          return Response.json(
            { error: (err && err.message) || "R2 get failed" },
            { status: 500 }
          );
        }
      }

      // 3. キャッシュミス時のみ Workers AI で生成
      const prompt = String(body?.prompt || "").trim();
      if (!prompt) {
        return Response.json({ error: "Missing prompt" }, { status: 400 });
      }

      try {
        const result = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", {
          prompt,
          steps: 4
        });
        const dataUrl = result && result.image
          ? `data:image/png;base64,${result.image}`
          : null;
        if (!dataUrl) {
          return Response.json({ error: "No image returned" }, { status: 502 });
        }
        if (ctx?.waitUntil) {
          ctx.waitUntil(Promise.resolve());
        }
        return Response.json({
          dataUrl,
          cached: false,
          is1Bit: false,
          source: "workers-ai",
          key: objectKey
        });
      } catch (err) {
        return Response.json(
          { error: (err && err.message) || "AI run failed" },
          { status: 500 }
        );
      }
    }

    // --- Cloudflare KV 同期API (/api/sync) ---
    if (url.pathname === "/api/sync") {
      const syncKey = (url.searchParams.get("key") || "").trim();
      const romId = (url.searchParams.get("romId") || "").trim();
      const slot = (url.searchParams.get("slot") || "auto_save").trim();

      if (!env.Z_SYNC) {
        return Response.json(
          { error: "KV binding Z_SYNC is not configured" },
          { status: 500 }
        );
      }
      if (!syncKey || syncKey.length < 4 || !romId) {
        return Response.json(
          { error: "Invalid key or romId" },
          { status: 400 }
        );
      }

      const hashBuf = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(`${syncKey}::${romId}::${slot}`)
      );
      const kvKey =
        "sync:" +
        [...new Uint8Array(hashBuf)]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");

      if (request.method === "GET") {
        const data = await env.Z_SYNC.get(kvKey, "json");
        return Response.json({ data: data || null });
      }

      if (request.method === "POST") {
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== "object") {
          return Response.json({ error: "Invalid JSON body" }, { status: 400 });
        }
        const payload = {
          ...body,
          updatedAt: Date.now()
        };
        await env.Z_SYNC.put(kvKey, JSON.stringify(payload));
        return Response.json({ ok: true, updatedAt: payload.updatedAt });
      }

      return new Response("Method Not Allowed", { status: 405 });
    }

    return env.ASSETS.fetch(request);
  }
};
