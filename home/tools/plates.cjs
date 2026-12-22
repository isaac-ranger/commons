// Make Thin's plates: pictures of the built house from fixed cameras, with each camera's numbers, so a page with no 3D at all can
// put people exactly where they stand. Run with the page served (default http://127.0.0.1:18892/, a trial house's page on its default
// ports), with playwright-core installed or named by PLAYWRIGHT. It draws in software, so it is slow:
//   node home/tools/plates.cjs [base-url] [out-dir]
// One render at a time: each one keeps the graphics card busy until it is done.
const { chromium } = require(process.env.PLAYWRIGHT || "playwright-core");
const fs = require("fs"), path = require("path");
(async () => {
  const base = process.argv[2] || "http://127.0.0.1:18892/", out = process.argv[3] || path.join(__dirname, "../web/thin/plates");
  fs.mkdirSync(out, { recursive: true });
  // Drawn in software, never on the graphics card: a stuck page there can reset the whole card, and the screen with it. With DISPLAY
  // set to a screen this seat can't open, software 3D fails without a word, so it is dropped (12-21).
  const env = { ...process.env }; delete env.DISPLAY; delete env.WAYLAND_DISPLAY;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium-browser", headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"], env });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 300)));
  await page.goto(base + "built/index.html?plain=1");
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 600000 });
  const rooms = await page.evaluate(() => window.home.state.house.layout.rooms.filter((r) => r.id !== "nook").map((r) => r.id));
  const sides = { north: 0.42, east: 0.42 + Math.PI / 2, south: 0.42 + Math.PI, west: 0.42 + 1.5 * Math.PI }, hours = ["day", "dusk", "night"], specs = [];
  for (const hour of hours) { for (const [side, az] of Object.entries(sides)) specs.push({ id: `house-${side}-${hour}`, kind: "house", side, az, hour }); specs.push({ id: `land-${hour}`, kind: "land", hour }); }
  for (const hour of ["day", "night"]) for (const room of rooms) specs.push({ id: `room-${room}-${hour}`, kind: "room", room, hour });
  const plates = [];
  for (const s of specs) {
    const meta = await page.evaluate((spec) => window.plate(spec), s);
    await page.locator("#view").screenshot({ path: path.join(out, s.id + ".jpg"), type: "jpeg", quality: 80 });
    plates.push({ ...s, az: undefined, file: s.id + ".jpg", ...meta });
    process.stdout.write(".");
  }
  const facts = await page.evaluate(() => window.facts());
  fs.writeFileSync(path.join(out, "plates.json"), JSON.stringify({ made: new Date().toISOString(), note: "pictures of the built house (home/web/built) from fixed cameras; viewProj is column-major, world metres to clip space", ...facts, plates }));
  console.log("\n" + plates.length + " plates, " + (fs.readdirSync(out).reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0) / 1e6).toFixed(1) + " MB in " + out);
  await browser.close();
})();
