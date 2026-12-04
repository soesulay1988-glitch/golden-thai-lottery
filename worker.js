const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" }
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/health") {
      return json({ status: "ok" });
    }

    if (path === "/api/db-check") {
      try {
        await env.DB.prepare("SELECT 1").first();
        return json({
          status: "ok",
          database: "connected"
        });
      } catch {
        return json({ status: "error" }, 503);
      }
    }

    if (
      path !== "/api/proof-images" &&
      !path.startsWith("/api/proof-images/")
    ) {
      return env.ASSETS.fetch(request);
    }

    try {
      const method = request.method;

      if (method !== "GET") {
        if (
          !env.ADMIN_PASSWORD ||
          request.headers.get("Authorization") !==
            "Bearer " + env.ADMIN_PASSWORD
        ) {
          return json({ error: "Unauthorized" }, 401);
        }
      }

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS proof_images_v1 (
          id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 5),
          mime TEXT NOT NULL,
          image BLOB NOT NULL
        )
      `).run();

      if (path === "/api/proof-images" && method === "GET") {
        const rows = await env.DB.prepare(
          "SELECT id FROM proof_images_v1 ORDER BY id"
        ).all();

        return json(rows.results.map(row => ({
          id: row.id,
          url: "/api/proof-images/" + row.id
        })));
      }

      if (path === "/api/proof-images" && method === "DELETE") {
        await env.DB.prepare(
          "DELETE FROM proof_images_v1"
        ).run();
        return json({ success: true });
      }

      const match = path.match(
        /^\/api\/proof-images\/([1-5])$/
      );

      if (!match) {
        return json({ error: "Invalid image slot" }, 400);
      }

      const id = Number(match[1]);

      if (method === "GET") {
        const row = await env.DB.prepare(
          "SELECT mime, image FROM proof_images_v1 WHERE id = ?"
        ).bind(id).first();

        if (!row) {
          return json({ error: "Not found" }, 404);
        }

        const headers = {
          "Content-Type": row.mime,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        };

        if (url.searchParams.has("download")) {
          const ext = row.mime === "image/png" ? "png" :
            row.mime === "image/webp" ? "webp" : "jpg";
          headers["Content-Disposition"] =
            `attachment; filename="proof-${id}.${ext}"`;
        }

        return new Response(
          new Uint8Array(row.image),
          { headers }
        );
      }

      if (method === "PUT") {
        const mime = request.headers.get("Content-Type");

        if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) {
          return json({ error: "Invalid image type" }, 415);
        }

        const reader = request.body?.getReader();
        if (!reader) return json({ error: "Empty image" }, 400);

        const chunks = [];
        let size = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 900000) {
            await reader.cancel();
            return json({ error: "Image too large" }, 413);
          }
          chunks.push(value);
        }

        if (!size) return json({ error: "Empty image" }, 400);

        const image = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          image.set(chunk, offset);
          offset += chunk.length;
        }

        await env.DB.prepare(`
          INSERT INTO proof_images_v1 (id, mime, image)
          VALUES (?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            mime = excluded.mime,
            image = excluded.image
        `).bind(id, mime, image.buffer).run();

        return json({ success: true });
      }

      if (method === "DELETE") {
        await env.DB.prepare(
          "DELETE FROM proof_images_v1 WHERE id = ?"
        ).bind(id).run();

        return json({ success: true });
      }

      return json({ error: "Method not allowed" }, 405);
    } catch {
      return json({ error: "Server error" }, 500);
    }
  }
};
