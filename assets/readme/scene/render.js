// Renders scene.html to ../banner.png (1280x400) with headless Chromium.
// From the repo root: npm install, then node assets/readme/scene/render.js
// The page is served from the repo root because the scene imports the live
// ../../../scene-3d.js and the vendored three.js, so nothing is duplicated here.
const path = require("path");
const http = require("http");
const fs = require("fs");
const { chromium } = require("@playwright/test");

const HERE = __dirname;
const ROOT = path.resolve(HERE, "..", "..", "..");
const OUT = path.join(HERE, "..", "banner.png");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".woff2": "font/woff2" };

const server = http.createServer((req, res) => {
  const file = path.join(ROOT, decodeURIComponent(req.url.split("?")[0]));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

server.listen(0, "127.0.0.1", async () => {
  const port = server.address().port;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 400 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
  page.on("pageerror", (e) => { console.error(e); process.exitCode = 1; });
  page.on("console", (m) => { if (m.type() === "error") { console.error(m.text()); process.exitCode = 1; } });
  await page.goto(`http://127.0.0.1:${port}/assets/readme/scene/scene.html`);
  await page.waitForSelector("body[data-ready]", { timeout: 60000 });
  await page.screenshot({ path: OUT, type: "png" });
  await browser.close();
  server.close();
  console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
});
