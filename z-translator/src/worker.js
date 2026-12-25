export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // --- 画像生成API (/api/art) ---
    if (url.pathname === "/api/art" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const prompt = body && body.prompt;
      if (!prompt) {
        return Response.json({ error: "Missing prompt" }, { status: 400 });
      }

      try {
        const result = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", {
          prompt,
          steps: 4,
        });
        const dataUrl = result && result.image
          ? `data:image/png;base64,${result.image}`
          : null;
        if (!dataUrl) {
          return Response.json({ error: "No image returned" }, { status: 502 });
        }
        return Response.json({ dataUrl });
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

      if (request.method === "DELETE") {
        await env.Z_SYNC.delete(kvKey);
        return Response.json({ ok: true, deleted: true });
      }

      return new Response("Method Not Allowed", { status: 405 });
    }

    return env.ASSETS.fetch(request);
  }
};
