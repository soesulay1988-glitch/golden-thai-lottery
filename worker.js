export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({ status: "ok" });
    }

    if (url.pathname === "/api/db-check") {
      try {
        await env.DB.prepare("SELECT 1").first();
        return Response.json({
          status: "ok",
          database: "connected"
        });
      } catch {
        return Response.json({
          status: "error",
          database: "not connected"
        }, { status: 503 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};
