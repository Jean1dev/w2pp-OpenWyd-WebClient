#!/usr/bin/env node
// Teste isolado do layout mobile (web/device.js, touch.js, mobile-hud.js,
// mobile.css) com um runtime FALSO que só registra as mensagens de mouse e
// teclado. Toques reais via CDP (Input.dispatchTouchEvent) no Chromium com
// emulação de celular. Não é evidência de gameplay nem de dispositivo real:
// isso exige o runtime compilado, o servidor e o aparelho (docs/evidence/07-web).
// Uso: npm run mobile:ui
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { chromium, devices } from 'playwright';

const WEB = join(resolve(import.meta.dirname, '..'), 'web');
const WM = { MOVE: 0x200, LDOWN: 0x201, LUP: 0x202, RDOWN: 0x204, RUP: 0x205, MDOWN: 0x207, MUP: 0x208,
  WHEEL: 0x20a, KEYDOWN: 0x100, KEYUP: 0x101, CHAR: 0x102 };

const FAKE_RUNTIME = `
(() => {
  window.fake = { mouse: [], keys: [], bootCanvas: null };
  Object.assign(Module, {
    UTF8ToString: () => "",
    _wyd_audio_set_levels: () => 1,
    _wyd_audio_get_level: () => 50,
    _wyd_audio_resume: () => 1,
    _wyd_boot_client() { fake.bootCanvas = [Module.canvas.width, Module.canvas.height]; return 1; },
    _wyd_set_game_state() {},
    _wyd_tick_client: () => 0,
    _wyd_field_has_my_human: () => window.fakeInField ? 1 : 0,
    // Campo de texto do jogo: Enter abre (chat do jogo), Esc fecha.
    _wyd_text_input_active: () => window.fakeText ? 1 : 0,
    _wyd_mouse_event: (msg, f, x, y, w) => { fake.mouse.push([msg, f, x, y, w]); return 1; },
    _wyd_key_event: (msg, code) => {
      fake.keys.push([msg, code]);
      if (msg === 0x100 && code === 0x0d && window.fakeEnterOpensText) window.fakeText = true;
      if (msg === 0x100 && code === 0x1b) window.fakeText = false;
      return 1;
    },
  });
  setTimeout(() => Module.onRuntimeInitialized(), 0);
})();
`;

const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const send = (type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
  if (path === '/config.json') return send('application/json', JSON.stringify({ channel: 'fake', wsUrl: 'ws://127.0.0.1:1/x', clientVersion: 7662, chat: true }));
  if (path === '/runtime.js') return send('text/javascript', FAKE_RUNTIME);
  if (path === '/openwyd_assets.js') return send('text/javascript', '');
  try {
    const body = readFileSync(join(WEB, path === '/' ? 'client.html' : path.slice(1)));
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
      '.webmanifest': 'application/manifest+json' };
    send(types[extname(path)] ?? 'application/octet-stream', body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/client.html`;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function ready(page) {
  for (let i = 0; i < 200; i++) {
    if (await page.evaluate(() => !!(window.clientEvidence?.ready && window.fake?.bootCanvas))) return;
    await sleep(50);
  }
  throw new Error('runtime falso não iniciou');
}

// Toques reais (geram pointer events do navegador, com touch-action e
// supressão de eventos de mouse de compatibilidade).
function touch(cdp) {
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(([x, y], id) => ({ x, y, id, radiusX: 2, radiusY: 2, force: 1 }))
  });
  return {
    async tap(x, y) { await send('touchStart', [[x, y]]); await sleep(30); await send('touchEnd', []); },
    async hold(x, y, ms) { await send('touchStart', [[x, y]]); await sleep(ms); await send('touchEnd', []); },
    async drag(x0, y0, x1, y1, steps = 8) {
      await send('touchStart', [[x0, y0]]);
      for (let i = 1; i <= steps; i++) { await send('touchMove', [[x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps]]); await sleep(10); }
      await send('touchEnd', []);
    },
    async two(a0, b0, a1, b1, steps = 10) {
      await send('touchStart', [a0]);
      await send('touchStart', [a0, b0]);
      for (let i = 1; i <= steps; i++) {
        const lerp = (p, q) => [p[0] + (q[0] - p[0]) * i / steps, p[1] + (q[1] - p[1]) * i / steps];
        await send('touchMove', [lerp(a0, a1), lerp(b0, b1)]);
        await sleep(10);
      }
      await send('touchEnd', []);
    }
  };
}

async function canvasBox(page) {
  return page.locator('#canvas').boundingBox();
}

function toScreen(box, boot, lx, ly) {
  return [box.x + (lx + 0.5) * box.width / boot[0], box.y + (ly + 0.5) * box.height / boot[1]];
}

const browser = await chromium.launch({ headless: true });

for (const deviceName of ['Pixel 7', 'iPhone 14']) {
  const d = devices[deviceName];
  console.log(`\n# ${deviceName} (emulação Chromium)`);
  const landscape = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: landscape, screen: { width: landscape.width, height: landscape.height } });
  const page = await context.newPage();
  // Registra cada WebSocket aberto pela página (o chat da página usa /chat/ws).
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.__sockets = [];
    window.WebSocket = function (url, ...rest) { window.__sockets.push(String(url)); return new Native(url, ...rest); };
    window.WebSocket.prototype = Native.prototype;
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const cdp = await context.newCDPSession(page);
  const t = touch(cdp);

  // 1. Detecção automática, resolução padrão e canvas ocupando a tela.
  await page.goto(base);
  await ready(page);
  let s = await page.evaluate(() => ({ ui: document.documentElement.dataset.ui, dev: WydDevice.snapshot(),
    boot: fake.bootCanvas, orient: document.documentElement.dataset.orientation,
    h1: getComputedStyle(document.querySelector('h1')).display,
    rotate: getComputedStyle(document.getElementById('wyd-rotate')).display,
    hud: getComputedStyle(document.getElementById('wyd-hud')).display }));
  check(`${deviceName}: detectado como mobile`, s.ui === 'mobile' && s.dev.source === 'detected', JSON.stringify(s.dev));
  check(`${deviceName}: padrão 640x480`, s.boot.join('x') === '640x480', s.boot.join('x'));
  check(`${deviceName}: paisagem sem aviso, sem título, HUD visível`, s.orient === 'landscape' && s.rotate === 'none'
    && s.h1 === 'none' && s.hud === 'block', JSON.stringify(s));
  let box = await canvasBox(page);
  const vp = page.viewportSize();
  check(`${deviceName}: canvas ajustado à tela`, Math.abs(box.height - vp.height) <= 2 || Math.abs(box.width - vp.width) <= 2,
    `${Math.round(box.width)}x${Math.round(box.height)} em ${vp.width}x${vp.height}`);
  s = await page.evaluate(() => ({ skills: getComputedStyle(document.querySelector('.wyd-hud-right')).display,
    system: getComputedStyle(document.querySelector('.wyd-hud-system')).display }));
  check(`${deviceName}: fora do Field só botões de sistema`, s.skills === 'none' && s.system !== 'none', JSON.stringify(s));

  const boot = await page.evaluate(() => fake.bootCanvas);
  const clear = () => page.evaluate(() => { fake.mouse.length = 0; fake.keys.length = 0; });
  const mouse = () => page.evaluate(() => fake.mouse);
  const keys = () => page.evaluate(() => fake.keys);

  // 2. Toque curto: MOVE, LDOWN, LUP no ponto lógico certo. O runtime lê o botão
  // uma vez por quadro: o LUP tem de esperar quadros, senão o clique se perde.
  await clear();
  let [sx, sy] = toScreen(box, boot, 320, 240);
  await t.tap(sx, sy);
  const early = await mouse();
  check(`${deviceName}: toque segura o botão até o próximo quadro`,
    early.map(e => e[0]).join() === [WM.MOVE, WM.LDOWN].join(), JSON.stringify(early));
  await sleep(250);
  let m = await mouse();
  check(`${deviceName}: toque → MOVE, LDOWN, LUP`, m.map(e => e[0]).join() === [WM.MOVE, WM.LDOWN, WM.LUP].join()
    && m.every(e => Math.abs(e[2] - 320) <= 1 && Math.abs(e[3] - 240) <= 1), JSON.stringify(m));
  check(`${deviceName}: LDOWN com MK_LBUTTON, LUP sem`, m[1]?.[1] === 1 && m[2]?.[1] === 0, JSON.stringify(m));

  // Um canto, para provar a escala nas duas direções.
  await clear();
  [sx, sy] = toScreen(box, boot, 40, 450);
  await t.tap(sx, sy);
  await sleep(250);
  m = await mouse();
  check(`${deviceName}: toque no canto (40,450)`, m.length === 3 && Math.abs(m[1][2] - 40) <= 1 && Math.abs(m[1][3] - 450) <= 1, JSON.stringify(m[1]));

  // 3. Toque longo: RDOWN … RUP, sem clique esquerdo.
  await clear();
  [sx, sy] = toScreen(box, boot, 300, 200);
  await t.hold(sx, sy, 650);
  await sleep(50);
  m = await mouse();
  const msgs = m.map(e => e[0]);
  check(`${deviceName}: toque longo → RDOWN, RUP`, msgs.includes(WM.RDOWN) && msgs.at(-1) === WM.RUP
    && !msgs.includes(WM.LDOWN), msgs.map(x => x.toString(16)).join());

  // 4. Arrastar: LDOWN no início, MOVE com MK_LBUTTON, LUP no fim.
  await clear();
  const [ax, ay] = toScreen(box, boot, 100, 100);
  const [bx, by] = toScreen(box, boot, 300, 200);
  await t.drag(ax, ay, bx, by);
  await sleep(50);
  m = await mouse();
  const down = m.findIndex(e => e[0] === WM.LDOWN);
  const held = m.filter(e => e[0] === WM.MOVE && e[1] === 1);
  check(`${deviceName}: arrasto LDOWN no início`, down >= 0 && Math.abs(m[down][2] - 100) <= 1 && Math.abs(m[down][3] - 100) <= 1, JSON.stringify(m[down]));
  check(`${deviceName}: arrasto com MK_LBUTTON até o fim`, held.length >= 3 && m.at(-1)[0] === WM.LUP
    && Math.abs(m.at(-1)[2] - 300) <= 2 && Math.abs(m.at(-1)[3] - 200) <= 2, `${held.length} moves, fim ${JSON.stringify(m.at(-1))}`);

  // 5. Pinça: afastar = roda +120; aproximar = -120; sem clique.
  await clear();
  const c = toScreen(box, boot, 320, 240);
  await t.two([c[0] - 30, c[1]], [c[0] + 30, c[1]], [c[0] - 130, c[1]], [c[0] + 130, c[1]]);
  await sleep(50);
  m = await mouse();
  const wheels = m.filter(e => e[0] === WM.WHEEL);
  check(`${deviceName}: pinça abrindo → roda +120`, wheels.length >= 3 && wheels.every(e => e[4] === 120)
    && !m.some(e => e[0] === WM.LDOWN || e[0] === WM.RDOWN), `${wheels.length} passos`);
  await clear();
  await t.two([c[0] - 130, c[1]], [c[0] + 130, c[1]], [c[0] - 30, c[1]], [c[0] + 30, c[1]]);
  await sleep(50);
  m = await mouse();
  check(`${deviceName}: pinça fechando → roda -120`, m.filter(e => e[0] === WM.WHEEL).length >= 3
    && m.filter(e => e[0] === WM.WHEEL).every(e => e[4] === -120), String(m.length));

  // 6. Dois dedos juntos: botão do meio (giro da câmera).
  await clear();
  await t.two([c[0] - 40, c[1]], [c[0] + 40, c[1]], [c[0] + 60, c[1] + 10], [c[0] + 140, c[1] + 10]);
  await sleep(50);
  m = await mouse();
  check(`${deviceName}: dois dedos → MDOWN, MOVE com MK_MBUTTON, MUP`, m.some(e => e[0] === WM.MDOWN)
    && m.filter(e => e[0] === WM.MOVE && e[1] === 0x10).length >= 3 && m.at(-1)[0] === WM.MUP
    && !m.some(e => e[0] === WM.LDOWN || e[0] === WM.WHEEL), m.map(e => e[0].toString(16)).join());

  // 7. HUD no Field: botões enviam KEYDOWN, CHAR, KEYUP da tabela confirmada.
  await page.evaluate(() => { window.fakeInField = true; });
  await sleep(600);
  s = await page.evaluate(() => getComputedStyle(document.querySelector('.wyd-hud-right')).display);
  check(`${deviceName}: no Field a barra aparece`, s !== 'none', s);
  const hud = async (label, expect) => {
    await clear();
    const b = await page.locator('.wyd-hud-btn', { hasText: new RegExp(`^${label}$`) }).first().boundingBox();
    await t.tap(b.x + b.width / 2, b.y + b.height / 2);
    await sleep(50);
    const k = await keys();
    const ms = await mouse();
    check(`${deviceName}: botão ${label} → ${expect.map(x => x.toString(16)).join('/')}`,
      JSON.stringify(k) === JSON.stringify([[WM.KEYDOWN, expect[0]], [WM.CHAR, expect[1]], [WM.KEYUP, expect[0]]]) && ms.length === 0,
      JSON.stringify({ k, mouse: ms.length }));
  };
  await hud('Inv', [0x49, 0x69]);
  await hud('Skill', [0x53, 0x73]);
  await hud('3', [0x33, 0x33]);
  await hud('0', [0x30, 0x30]);
  await hud('Q', [0x51, 0x71]);
  await hud('Esc', [0x1b, 0x1b]);

  // 8. Teclado virtual: Enter abre o campo do jogo, digitar vira CHAR, o
  // campo oculto não guarda o texto, Backspace chega, Esc fecha.
  await page.evaluate(() => { window.fakeEnterOpensText = true; window.fakeText = false; });
  await clear();
  const enter = await page.locator('.wyd-hud-btn', { hasText: '↵' }).boundingBox();
  await t.tap(enter.x + enter.width / 2, enter.y + enter.height / 2);
  await sleep(50);
  s = await page.evaluate(() => document.activeElement?.id);
  check(`${deviceName}: Enter com campo ativo foca o teclado`, s === 'wyd-keyboard', String(s));
  await clear();
  await page.keyboard.type('Ab1é');
  await page.keyboard.press('Backspace');
  await sleep(30);
  s = await page.evaluate(() => ({ keys: fake.keys, value: document.getElementById('wyd-keyboard').value }));
  const chars = s.keys.filter(k => k[0] === WM.CHAR).map(k => k[1]);
  check(`${deviceName}: digitação vira CHAR Latin-1`, chars.slice(0, 4).join() === [0x41, 0x62, 0x31, 0xe9].join(), chars.map(x => x.toString(16)).join());
  check(`${deviceName}: Backspace chega ao jogo`, s.keys.some(k => k[0] === WM.KEYDOWN && k[1] === 0x08), '');
  check(`${deviceName}: campo oculto não guarda texto`, s.value.trim() === '', JSON.stringify(s.value));
  await page.evaluate(() => { window.fakeText = false; });
  await sleep(600);
  s = await page.evaluate(() => document.activeElement?.id);
  check(`${deviceName}: campo do jogo fechado fecha o teclado`, s !== 'wyd-keyboard', String(s));

  // Toque no canvas com campo de texto ativo (login) abre o teclado.
  await page.evaluate(() => { window.fakeText = true; });
  [sx, sy] = toScreen(box, boot, 320, 240);
  await t.tap(sx, sy);
  await sleep(50);
  s = await page.evaluate(() => document.activeElement?.id);
  check(`${deviceName}: toque com campo ativo abre o teclado`, s === 'wyd-keyboard', String(s));
  await page.evaluate(() => { window.fakeText = false; document.getElementById('wyd-keyboard').blur(); });

  // 9. Sem o chat da página no celular: só o chat interno do jogo (Enter, ↵).
  s = await page.evaluate(() => ({
    button: [...document.querySelectorAll('.wyd-hud-btn')].some(b => /^Chat$/.test(b.textContent)),
    panel: getComputedStyle(document.getElementById('chat')).display,
    state: WydChat.evidence.state,
    sockets: (window.__sockets || []).filter(u => /chat/i.test(u)).length
  }));
  check(`${deviceName}: sem chat da página (só o do jogo)`, !s.button && s.panel === 'none'
    && s.state === 'mobile' && s.sockets === 0, JSON.stringify(s));

  // 10. Retrato: aviso de girar, runtime continua.
  await page.setViewportSize({ width: landscape.height, height: landscape.width });
  await sleep(300);
  s = await page.evaluate(() => ({ orient: document.documentElement.dataset.orientation,
    rotate: getComputedStyle(document.getElementById('wyd-rotate')).display, frames: clientEvidence.frames }));
  check(`${deviceName}: retrato mostra aviso`, s.orient === 'portrait' && s.rotate === 'flex', JSON.stringify(s));
  await page.setViewportSize(landscape);
  await sleep(300);
  s = await page.evaluate(() => getComputedStyle(document.getElementById('wyd-rotate')).display);
  check(`${deviceName}: paisagem esconde aviso`, s === 'none', s);

  // 11. Preferência manual e ?ui=.
  await page.goto(base + '?ui=desktop');
  await ready(page);
  s = await page.evaluate(() => ({ ui: document.documentElement.dataset.ui ?? null, src: WydDevice.source,
    hud: !!document.getElementById('wyd-hud') }));
  check(`${deviceName}: ?ui=desktop força desktop`, s.ui === null && s.src === 'query' && !s.hud, JSON.stringify(s));
  await page.evaluate(() => localStorage.setItem('wyd.layout.v1', 'desktop'));
  await page.goto(base);
  await ready(page);
  s = await page.evaluate(() => ({ ui: document.documentElement.dataset.ui ?? null, src: WydDevice.source,
    sel: document.getElementById('wyd-layout').value }));
  check(`${deviceName}: preferência salva "desktop"`, s.ui === null && s.src === 'saved' && s.sel === 'desktop', JSON.stringify(s));
  await page.evaluate(() => localStorage.removeItem('wyd.layout.v1'));

  // 12. Sem API de tela cheia (iPhone): o botão explica a Tela de Início. Pelo
  // ícone, o botão some. API e navigator.standalone são simulados.
  for (const installed of [false, true]) {
    const ios = await context.newPage();
    ios.on('pageerror', e => errors.push(String(e)));
    await ios.addInitScript(on => {
      Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false });
      Object.defineProperty(Document.prototype, 'webkitFullscreenEnabled', { get: () => false });
      Object.defineProperty(Navigator.prototype, 'standalone', { get: () => on, configurable: true });
    }, installed);
    await ios.goto(base);
    await ready(ios);
    const full = ios.locator('.wyd-hud-btn[aria-label="Tela cheia"]');
    if (installed) {
      s = await ios.evaluate(() => ({ snap: WydSettings.snapshot().installed, panel: document.getElementById('wyd-fullscreen').hidden }));
      check(`${deviceName}: pela Tela de Início, sem botão de tela cheia`, s.snap && s.panel && !(await full.isVisible()), JSON.stringify(s));
    } else {
      await full.tap();
      const help = ios.locator('#wyd-fullscreen-help');
      const hb = await help.boundingBox();
      check(`${deviceName}: sem API, o botão do HUD abre a ajuda`, await help.isVisible()
        && /Tela de Início/.test(await help.textContent()) && hb.y >= 0 && hb.y + hb.height <= landscape.height, JSON.stringify(hb));
      if (process.env.MOBILE_SHOT) await ios.screenshot({ path: `${process.env.MOBILE_SHOT}-help-${deviceName.replace(/\s/g, '')}.png` });
      // Safari deitado com a barra de abas: sobram uns 285 px de altura.
      await ios.setViewportSize({ width: 750, height: 285 });
      const eb = await help.locator('button').boundingBox();
      check(`${deviceName}: "Entendi" visível com 285 px de altura`, eb.y >= 0 && eb.y + eb.height <= 285, JSON.stringify(eb));
      if (process.env.MOBILE_SHOT) await ios.screenshot({ path: `${process.env.MOBILE_SHOT}-help285-${deviceName.replace(/\s/g, '')}.png` });
      await help.locator('button').tap();
      check(`${deviceName}: "Entendi" fecha a ajuda`, !(await help.isVisible()));
      await ios.locator('.wyd-settings > summary').tap();
      check(`${deviceName}: painel sem a linha Tamanho`, !(await ios.locator('#wyd-scale').isVisible()));
      await ios.locator('#wyd-fullscreen').tap();
      check(`${deviceName}: botão do painel abre a ajuda`, await help.isVisible());
    }
    await ios.close();
  }

  check(`${deviceName}: sem erros de página`, errors.length === 0, errors.join(' | '));
  if (process.env.MOBILE_SHOT) {
    await page.goto(base);
    await ready(page);
    await page.evaluate(() => { window.fakeInField = true; });
    await sleep(600);
    await page.screenshot({ path: `${process.env.MOBILE_SHOT}-${deviceName.replace(/\s/g, '')}.png` });
  }
  await context.close();
}

// 13. Desktop continua desktop (sem toque, ponteiro fino).
{
  console.log('\n# desktop');
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  // Registra cada WebSocket aberto pela página (o chat da página usa /chat/ws).
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.__sockets = [];
    window.WebSocket = function (url, ...rest) { window.__sockets.push(String(url)); return new Native(url, ...rest); };
    window.WebSocket.prototype = Native.prototype;
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  });
  await page.goto(base);
  await ready(page);
  const s = await page.evaluate(() => ({ ui: document.documentElement.dataset.ui ?? null, boot: fake.bootCanvas,
    hud: !!document.getElementById('wyd-hud'), rotate: getComputedStyle(document.getElementById('wyd-rotate')).display,
    kb: !!document.getElementById('wyd-keyboard') }));
  check('desktop: layout inalterado', s.ui === null && s.boot.join('x') === '800x600' && !s.hud && !s.kb && s.rotate === 'none', JSON.stringify(s));
  const c = await page.evaluate(() => ({ hidden: document.getElementById('chat').hidden,
    sockets: (window.__sockets || []).filter(u => /chat/i.test(u)).length }));
  check('desktop: chat da página continua', !c.hidden && c.sockets >= 1, JSON.stringify(c));
  await context.close();
}

await browser.close();
server.close();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} ok`);
process.exit(failed.length ? 1 : 0);
