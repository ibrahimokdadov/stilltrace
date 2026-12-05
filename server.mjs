import http from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("./public/", import.meta.url)),
  port = Number(process.env.PORT || 8794);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".ico": "image/x-icon",
};
const server = http.createServer(async (req, res) => {
  try {
    if (!["GET", "HEAD"].includes(req.method)) {
      res.writeHead(405, { Allow: "GET, HEAD" });
      return res.end();
    }
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    const file = resolve(
      root,
      "." + (pathname === "/" ? "/index.html" : pathname),
    );
    if (!file.startsWith(resolve(root) + sep)) {
      res.writeHead(404);
      return res.end();
    }
    let info = await stat(file);
    if (!info.isFile()) {
      res.writeHead(404);
      return res.end();
    }
    const headers = {
      "Content-Type": mime[extname(file)] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Accept-Ranges": "bytes",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'",
    };
    let start = 0,
      end = info.size - 1,
      code = 200;
    if (req.headers.range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      if (!m || Number(m[1]) > end || (m[2] && Number(m[2]) < Number(m[1]))) {
        res.writeHead(416, { "Content-Range": `bytes */${info.size}` });
        return res.end();
      }
      start = Number(m[1]);
      end = m[2] ? Math.min(end, Number(m[2])) : end;
      code = 206;
      headers["Content-Range"] = `bytes ${start}-${end}/${info.size}`;
    }
    res.writeHead(code, { ...headers, "Content-Length": end - start + 1 });
    if (req.method === "HEAD") return res.end();
    let s = createReadStream(file, { start, end });
    s.on("error", () => res.destroy());
    res.on("close", () => s.destroy());
    s.pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
});
server.on("error", (e) => {
  console.error(e.message);
  process.exitCode = 1;
});
const host = process.env.HOST || "127.0.0.1";
server.listen(port, host, () =>
  console.log(`Stilltrace: http://${host}:${server.address().port}/`),
);
