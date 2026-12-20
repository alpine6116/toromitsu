export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/art" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const prompt = body && body.prompt;
      if (!prompt) {
        return Response.json({ error: "Missing prompt" }, { status: 400 });
      }

      try {
        const result = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", {
          prompt,
          width: 512,
          height: 512,
          steps: 4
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

    return env.ASSETS.fetch(request);
  }
};
