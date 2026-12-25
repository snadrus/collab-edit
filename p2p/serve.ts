import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";
import { WebSocketServer } from "ws";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "p2p/dist");
const PORT = Number(process.env.PORT || 8791);
const HOST = process.env.HOST || "127.0.0.1";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json",
  ".png": "image/png",
  ".mjs": "text/javascript; charset=utf-8",
  ".pdf": "application/pdf",
  ".wasm": "application/wasm",
  ".bcmap": "application/octet-stream",
  ".pfb": "application/octet-stream",
};

function copyFile(from: string, to: string): void {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function inject(html: string, script: string): string {
  return html
    .replace("<head>", "<head>\n  <script>window.__FELARUMI_P2P__=true</script>")
    .replace(script, `<script type="module" src="/p2p.js"></script>\n  ${script.replace("<script ", '<script type="module" ')}`);
}

export async function buildStatic(): Promise<void> {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });
  await esbuild.build({
    entryPoints: {
      p2p: path.join(ROOT, "p2p/src/boot.ts"),
      app: path.join(ROOT, "src/client/main.ts"),
      "sheets/app": path.join(ROOT, "apps/felanumio/src/client.ts"),
      "deck/app": path.join(ROOT, "apps/provendeck/src/client.ts"),
      "pdf/app": path.join(ROOT, "apps/provensign/src/client.ts"),
      "board/app": path.join(ROOT, "apps/provenboard/src/client.ts"),
    },
    bundle: true,
    format: "esm",
    splitting: true,
    outdir: DIST,
    target: "es2022",
    legalComments: "none",
    // Public sponsor + registry values (same defaults as ProvenStorage pages.yml). import.meta.env is
    // accessed dynamically by @provenstorage/sponsored-client, so the whole object must be inlined.
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env": JSON.stringify({
        VITE_SPONSOR_URL: process.env.VITE_SPONSOR_URL || "https://fast.scionbase.ai",
        VITE_SPONSOR_NETWORKS: process.env.VITE_SPONSOR_NETWORKS || "calibration",
        VITE_FOLDER_REGISTRY_MAINNET: process.env.VITE_FOLDER_REGISTRY_MAINNET || "0x0ADf3E4fc709EAC4973Ca5D17FCfEB10eB7b01EB",
        VITE_REGISTRY_FROM_BLOCK_MAINNET: process.env.VITE_REGISTRY_FROM_BLOCK_MAINNET || "6580537",
      }),
    },
  });
  const pub = path.join(ROOT, "public");
  for (const name of fs.readdirSync(pub)) {
    if (name === "app.js" || name === "app.js.map" || name === "index.html") continue;
    const from = path.join(pub, name);
    const to = path.join(DIST, name);
    fs.cpSync(from, to, { recursive: true });
  }
  fs.writeFileSync(path.join(DIST, "index.html"), inject(fs.readFileSync(path.join(pub, "index.html"), "utf8"), '<script src="/app.js"></script>'));
  const sheets = path.join(ROOT, "apps/felanumio/public");
  fs.mkdirSync(path.join(DIST, "sheets"), { recursive: true });
  fs.copyFileSync(path.join(sheets, "app.css"), path.join(DIST, "sheets/app.css"));
  fs.writeFileSync(
    path.join(DIST, "sheets/index.html"),
    inject(fs.readFileSync(path.join(sheets, "index.html"), "utf8"), '<script src="/sheets/app.js"></script>'),
  );
  const deck = path.join(ROOT, "apps/provendeck/public");
  fs.mkdirSync(path.join(DIST, "deck"), { recursive: true });
  fs.copyFileSync(path.join(deck, "app.css"), path.join(DIST, "deck/app.css"));
  fs.writeFileSync(
    path.join(DIST, "deck/index.html"),
    inject(fs.readFileSync(path.join(deck, "index.html"), "utf8"), '<script type="module" src="/deck/app.js"></script>'),
  );
  const pdf = path.join(ROOT, "apps/provensign/public");
  fs.mkdirSync(path.join(DIST, "pdf"), { recursive: true });
  fs.copyFileSync(path.join(pdf, "app.css"), path.join(DIST, "pdf/app.css"));
  fs.writeFileSync(
    path.join(DIST, "pdf/index.html"),
    inject(fs.readFileSync(path.join(pdf, "index.html"), "utf8"), '<script type="module" src="/pdf/app.js"></script>'),
  );
  const board = path.join(ROOT, "apps/provenboard/public");
  fs.mkdirSync(path.join(DIST, "board"), { recursive: true });
  fs.copyFileSync(path.join(board, "app.css"), path.join(DIST, "board/app.css"));
  fs.writeFileSync(
    path.join(DIST, "board/index.html"),
    inject(fs.readFileSync(path.join(board, "index.html"), "utf8"), '<script type="module" src="/board/app.js"></script>'),
  );
  const pdfjsRoot = path.join(ROOT, "node_modules/pdfjs-dist");
  copyFile(path.join(pdfjsRoot, "build/pdf.worker.min.mjs"), path.join(DIST, "pdf/pdf.worker.min.mjs"));
  fs.cpSync(path.join(pdfjsRoot, "wasm"), path.join(DIST, "pdf/wasm"), { recursive: true });
  fs.cpSync(path.join(pdfjsRoot, "standard_fonts"), path.join(DIST, "pdf/standard_fonts"), { recursive: true });
  fs.cpSync(path.join(pdfjsRoot, "cmaps"), path.join(DIST, "pdf/cmaps"), { recursive: true });
  fs.mkdirSync(path.join(DIST, "ui"), { recursive: true });
  copyFile(path.join(ROOT, "packages/ui/shell.css"), path.join(DIST, "ui/shell.css"));
}

function safeFile(urlPath: string): string | null {
  const rel = decodeURIComponent(urlPath.split("?")[0]).replace(/^\/+/, "");
  if (!rel || rel.includes("\0") || rel.includes("..")) return null;
  const full = path.resolve(DIST, rel);
  if (full !== DIST && !full.startsWith(DIST + path.sep)) return null;
  return full;
}

function sendFile(res: import("node:http").ServerResponse, file: string): void {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end("Not found");
    return;
  }
  const ext = path.extname(file);
  res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream", "cache-control": "no-cache" });
  fs.createReadStream(file).pipe(res);
}

if (process.env.SKIP_BUILD === "1" && fs.existsSync(path.join(DIST, "index.html"))) {
  console.log("Using the existing static build");
} else {
  await buildStatic();
}

if (process.env.BUILD_ONLY === "1") {
  console.log(`static build written to ${DIST}`);
  process.exit(0);
}

const rooms = new Map<string, Map<string, import("ws").WebSocket>>();
const wss = new WebSocketServer({ noServer: true });
const server = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  const pathname = url.pathname;
  const under = (prefixes: string[]) => prefixes.some((p) => pathname === p || pathname === `${p}/` || pathname.startsWith(`${p}/`));
  // Same prefixes host-base.ts understands, so local smoke can hit /provenpen and /trepen (and the grid pair).
  if (under(["/provenpen", "/trepen", "/fipen", "/felarumi"]) || pathname === "/" || pathname.startsWith("/d/") || /^\/[vce]\/[^/]+\/?$/.test(pathname)) {
    sendFile(res, path.join(DIST, "index.html"));
    return;
  }
  if (under(["/provengrid", "/tregrid", "/figrid", "/felanumio"]) || pathname === "/sheets" || pathname === "/sheets/" || pathname.startsWith("/sheets/b/") || /^\/sheets\/[vce]\/[^/]+\/?$/.test(pathname)) {
    sendFile(res, path.join(DIST, "sheets/index.html"));
    return;
  }
  if (pathname === "/provendeck" || pathname === "/provendeck/" || pathname === "/deck" || pathname === "/deck/" || pathname.startsWith("/provendeck/d/") || pathname.startsWith("/deck/d/")) {
    sendFile(res, path.join(DIST, "deck/index.html"));
    return;
  }
  if (pathname === "/provenboard" || pathname === "/provenboard/" || pathname === "/board" || pathname === "/board/" || pathname.startsWith("/provenboard/") || pathname.startsWith("/board/d/")) {
    const asset = safeFile(pathname.startsWith("/board/") ? pathname : pathname.replace(/^\/provenboard/, "/board"));
    if (asset && fs.existsSync(asset) && fs.statSync(asset).isFile() && !pathname.endsWith("/")) {
      sendFile(res, asset);
      return;
    }
    sendFile(res, path.join(DIST, "board/index.html"));
    return;
  }
  if (pathname === "/provensign" || pathname === "/provensign/" || pathname === "/pdf" || pathname === "/pdf/" || pathname.startsWith("/provensign/") || pathname.startsWith("/pdf/d/")) {
    const asset = safeFile(pathname.startsWith("/pdf/") ? pathname : pathname.replace(/^\/provensign/, "/pdf"));
    if (asset && fs.existsSync(asset) && fs.statSync(asset).isFile() && !pathname.endsWith("/")) {
      sendFile(res, asset);
      return;
    }
    sendFile(res, path.join(DIST, "pdf/index.html"));
    return;
  }
  const file = safeFile(pathname);
  if (file) {
    sendFile(res, file);
    return;
  }
  res.writeHead(404).end("Not found");
});

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url || "/", "http://localhost");
  if (url.pathname !== "/relay") {
    socket.destroy();
    return;
  }
  const roomId = url.searchParams.get("room") || "";
  const peer = url.searchParams.get("peer") || "";
  wss.handleUpgrade(req, socket, head, (ws) => {
    let room = rooms.get(roomId);
    if (!room) {
      room = new Map();
      rooms.set(roomId, room);
    }
    const others = [...room.keys()];
    room.set(peer, ws);
    ws.send(JSON.stringify({ t: "peers", peers: others }));
    for (const [id, other] of room) {
        if (id !== peer && other.readyState === 1) other.send(JSON.stringify({ t: "join", peer }));
    }
    ws.on("message", (data) => {
      let msg: { t?: string; to?: string; body?: unknown };
      try {
        msg = JSON.parse(data.toString()) as { t?: string; to?: string; body?: unknown };
      } catch {
        return;
      }
      if (msg.t !== "msg" || !room) return;
      const packet = JSON.stringify({ t: "msg", from: peer, body: msg.body });
      for (const [id, other] of room) {
        if (id === peer || other.readyState !== 1) continue;
        if (msg.to === "*" || msg.to === id) other.send(packet);
      }
    });
    ws.on("close", () => {
      room?.delete(peer);
      if (room) {
        for (const other of room.values()) {
          if (other.readyState === 1) other.send(JSON.stringify({ t: "leave", peer }));
        }
        if (room.size === 0) rooms.delete(roomId);
      }
    });
  });
});

server.listen(PORT, HOST, () => {
  console.log(`ProvenPen static host on http://${HOST}:${PORT}`);
});
