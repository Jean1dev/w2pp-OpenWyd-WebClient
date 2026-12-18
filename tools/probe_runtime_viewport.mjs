// Fase 4 (ADR 022): mede o runtime REAL na cena offline (fixture de Field ou
// seleção de servidor, sem servidor) em tamanhos fora de 4:3, no modo legado e
// no modo Optimized. Não faz login nem conexão; não grava credenciais.
//
// Uso: node tools/probe_runtime_viewport.mjs <site> <saída>
//   <site>: python tools/assemble_site.py --out <site> --index local-scene.html
//           + openwyd_assets.* (e music/) do pacote local do operador.
// Variáveis: CASES=id,id  STATE=0|7  KEYS=i,c  KEEP_OPEN=1
//   CLICKS=x:y:rótulo,...  HOLD=ms  TOUCH=1 (toque via CDP com web/touch.js)
//   TOUCH_SRC=arquivo.js  LONGPRESS=ms (só para isolar o toque curto)
// As capturas têm arte do jogo: ficam locais, fora do Git.
import { chromium } from "playwright";
import { createReadStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";

const SITE = resolve(process.argv[2]);
const OUT = resolve(process.argv[3]);
const ONLY = process.env.CASES ? new Set(process.env.CASES.split(",")) : null;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".wasm": "application/wasm", ".data": "application/octet-stream", ".svg": "image/svg+xml" };

const server = createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path === "/") path = "/index.html";
  const file = normalize(join(SITE, path));
  try {
    if (!file.startsWith(SITE) || !(await stat(file)).isFile()) throw 0;
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

// mode: legacy | optimized; w,h: tamanho lógico (canvas); ui: % (Optimized)
const CASES = [
  { id: "legacy-640x480", mode: "legacy", w: 640, h: 480 },
  { id: "legacy-800x600", mode: "legacy", w: 800, h: 600 },
  { id: "legacy-1040x480", mode: "legacy", w: 1040, h: 480 },
  { id: "opt-1040x480-ui80", mode: "optimized", w: 1040, h: 480, ui: 80 },
  { id: "opt-1300x600-ui100", mode: "optimized", w: 1300, h: 600, ui: 100 },
  { id: "opt-844x390-ui80", mode: "optimized", w: 844, h: 390, ui: 80 },
  { id: "opt-800x600-ui100", mode: "optimized", w: 800, h: 600, ui: 100 },
  // Sem injeção: a própria página (settings.js) liga o modo largo por ?view=wide.
  { id: "page-wide-desktop", mode: "page", w: 0, h: 0, q: "view=wide", vw: 1400, vh: 700 },
  { id: "page-wide-mobile", mode: "page", w: 0, h: 0, q: "view=wide&ui=mobile", vw: 844, vh: 390 },
];

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const results = [];
for (const c of CASES) {
  if (ONLY && !ONLY.has(c.id)) continue;
  const page = await browser.newPage({ bypassCSP: true, hasTouch: !!process.env.TOUCH, viewport: c.vw ? { width: c.vw, height: c.vh } : { width: Math.max(1400, c.w + 40), height: Math.max(900, c.h + 200) } });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  // local-scene.html não carrega device.js: simula o layout mobile do client.html.
  if (c.q?.includes("ui=mobile")) await page.addInitScript(() => {
    window.WydDevice = { mobile: true, snapshot: () => ({ layout: "mobile", source: "probe" }), setPreference() {} };
  });
  await page.addInitScript((cfg) => {
    window.__probeCase = cfg;
    let real;
    Object.defineProperty(window, "Module", {
      configurable: true,
      get() { return real; },
      set(value) {
        real = value;
        const original = value.onRuntimeInitialized;
        value.onRuntimeInitialized = function () {
          if (cfg.mode === "page") return original.apply(this, arguments);
          const canvas = document.getElementById("canvas");
          canvas.width = cfg.w; canvas.height = cfg.h;
          canvas.style.width = cfg.w + "px"; canvas.style.height = cfg.h + "px";
          if (cfg.mode === "optimized") {
            window.__configured = value._wyd_configure_optimized_view(1, 0, cfg.w, cfg.h, cfg.w, cfg.h, cfg.ui, 100);
          }
          return original.apply(this, arguments);
        };
      }
    });
  }, c);
  const started = Date.now();
  await page.addInitScript(() => { const t0 = performance.now(); let n = 0; const loop = () => { n++; window.__fps = Math.round(n * 1000 / (performance.now() - t0)); requestAnimationFrame(loop); }; requestAnimationFrame(loop); });
  await page.goto(`${ORIGIN}/local-scene.html?state=${process.env.STATE || 0}${c.q ? "&" + c.q : ""}`, { waitUntil: "load", timeout: 180000 });
  let ok = true;
  try {
    await page.waitForFunction((st) => window.sceneEvidence?.frames > 90 &&
      (st === 7 || window.Module?._wyd_field_has_my_human?.() === 1), +(process.env.STATE || 0), { timeout: 240000 });
    await page.waitForTimeout(1500);
  } catch (e) { ok = false; errors.push("timeout: " + e.message.split("\n")[0]); }
  const info = await page.evaluate(() => {
    const M = window.Module, c = document.getElementById("canvas");
    const f = n => (typeof M?.[n] === "function" ? M[n]() : null);
    return { canvas: [c.width, c.height], settings: window.WydSettings?.snapshot?.().view, displayed: [c.offsetWidth, c.offsetHeight], optimized: f("_wyd_optimized_view_enabled"),
      cssW: f("_wyd_optimized_css_width"), cssH: f("_wyd_optimized_css_height"),
      uiScale: f("_wyd_optimized_ui_scale"), frames: window.sceneEvidence?.frames,
      errors: window.sceneEvidence?.errors, fps: window.__fps, configured: window.__configured ?? null,
      log: (window.sceneEvidence?.diagnostics || []).filter(l => /resolution|viewport|optimized/i.test(l)).slice(0, 6) };
  });
  await page.locator("#canvas").screenshot({ path: join(OUT, `${c.id}.png`) });
  for (const key of (process.env.KEYS || "").split(",").filter(Boolean)) {
    const press = () => page.evaluate((k) => {
      const M = window.Module, up = k.toUpperCase().charCodeAt(0);
      M._wyd_key_event(0x100, up, 0); M._wyd_key_event(0x102, k.charCodeAt(0), 0); M._wyd_key_event(0x101, up, 0);
    }, key);
    await press(); await page.waitForTimeout(1200);
    await page.locator("#canvas").screenshot({ path: join(OUT, `${c.id}-${key}.png`) });
    if (!process.env.KEEP_OPEN) { await press(); await page.waitForTimeout(400); }
  }
  const clicks = [];
  let cdp = null;
  if (process.env.TOUCH) {
    await page.addScriptTag({ url: "/" + (process.env.TOUCH_SRC || "touch.js") });
    await page.evaluate(() => {
      const canvas = document.getElementById("canvas");
      WydTouch.attach({ canvas, point: (cx, cy) => { const r = canvas.getBoundingClientRect();
        return { x: Math.round((cx - r.left) * canvas.width / r.width), y: Math.round((cy - r.top) * canvas.height / r.height) }; },
        send: (msg, f, x, y, w) => Module._wyd_mouse_event(msg >>> 0, f >>> 0, x | 0, y | 0, w | 0) });
    }, null);
    if (process.env.LONGPRESS) await page.evaluate(ms => { WydTouch.TUNING.longPressMs = ms; }, +process.env.LONGPRESS);
    cdp = await page.context().newCDPSession(page);
  }
  for (const spec of (process.env.CLICKS || "").split(",").filter(Boolean)) {
    const [x, y, tag] = spec.split(":");
    const box = await page.locator("#canvas").boundingBox();
    const before = await page.evaluate(() => [Module._wyd_field_myhuman_move_to_x(), Module._wyd_field_myhuman_move_to_y(), Module._wyd_input_mouse_event_count?.()]);
    const [cw, ch] = await page.evaluate(() => [canvas.width, canvas.height]);
    const px = box.x + (+x) * box.width / cw, py = box.y + (+y) * box.height / ch;
    if (cdp) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: px, y: py }] });
      await page.waitForTimeout(+(process.env.HOLD || 40));
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await page.mouse.move(px, py);
      await page.waitForTimeout(150); await page.mouse.down(); await page.waitForTimeout(+(process.env.HOLD || 150)); await page.mouse.up();
    }
    await page.waitForTimeout(1500);
    const after = await page.evaluate(() => ({ pick: [Module._wyd_field_last_pick_valid(), Module._wyd_field_last_pick_x(), Module._wyd_field_last_pick_y()],
      moveTo: [Module._wyd_field_myhuman_move_to_x(), Module._wyd_field_myhuman_move_to_y()], pos: [Module._wyd_field_myhuman_x(), Module._wyd_field_myhuman_y()],
      mouseEvents: Module._wyd_input_mouse_event_count?.() }));
    await page.locator("#canvas").screenshot({ path: join(OUT, `${c.id}-click-${tag || x + "x" + y}.png`) });
    const t = await page.evaluate(async () => { const f0 = sceneEvidence.frames, t0 = performance.now(); await new Promise(r => setTimeout(r, 3000)); return (sceneEvidence.frames - f0) / ((performance.now() - t0) / 1000); });
    const touch = cdp ? await page.evaluate(() => ({ ...WydTouch.evidence })) : null;
    clicks.push({ at: [+x, +y], tag, before, after, touch, gameFps: Math.round(t * 10) / 10 });
  }
  results.push({ ...c, ok, clicks, ms: Date.now() - started, ...info, pageErrors: errors });
  console.log(JSON.stringify(results.at(-1)));
  await page.close();
}
await browser.close();
server.close();
await writeFile(join(OUT, "results.json"), JSON.stringify(results, null, 2));
