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
  // Mundo mínimo com as regras lidas em TMFieldScene/TMHuman/EventTranslator:
  // o hover só muda no tick, o botão vale por nível, e enquanto anda com o
  // botão segurado (moving) passar sobre alguém não ataca nem abre NPC.
  const vit = window.vit = { score: [320, 1280, 90, 400, 119], exp: 45.678, mount: [-1, -1], hidden: 0, calls: 0, chatLeft: -1, through: [] };
  // Barra de skills, atalhos e ícones (desenho sintético, uma cor por item).
  const belt = window.belt = { page: 0, items: { 0: 5000, 1: 5001, 10: 5010 }, wait: {}, quick: [[400, 25], [401, 0], [0, 0]], noIcon: [], reads: 0, size: [0, 0] };
  Module.HEAPU8 = new Uint8Array(1 << 18);
  const bag = window.bag = { pages: 3, box: 0, message: "", text: [], log: [], result: 1, counter: 0, bank: 5000, items: {
    "1:0": [400, 25, 0, 5, "Po\xe7\xe3o_de_Cura", ["Recupera HP", "linha escura"]],
    "1:6": [1100, 0, 9, 2, "Espada +9", ["Ataque 120", "", "Requer n\xedvel 200", ...Array(9).fill("B\xf4nus")]],
    "1:20": [700, 0, 0, 8, "Item em troca", []],
    "0:1": [1200, 0, 3, 0, "Elmo +3", ["Defesa 40"]], "0:15": [1300, 0, 0, 0, "Capa", []],
    "2:0": [400, 0, 0, 0, "Po\xe7\xe3o_de_Cura", ["Recupera HP", ...Array(12).fill(""), "Pre\xe7o : 105 (Imposto:5%)"]],
    "2:26": [1101, 0, 0, 0, "Machado", ["Ataque 90"]], "3:0": [1400, 0, 5, 0, "Arco +5", ["Ataque 70"]], "3:119": [401, 3, 0, 0, "Po\xe7\xe3o", []] },
    str(t) { Module.HEAPU8.set([...t].map(c => c.charCodeAt(0)).concat(0), 1024); return 1024; },
    act(kind, slot, item) { bag.log.push([kind, slot, item].join(":")); return bag.result; } };
  // Personagem: pontos livres (atributo, maestria, skill), atributos e textos do jogo.
  const hero = window.hero = { points: [5, 3, 10, 45, 12, 30, 28], special: [[10, 20], [0, 60], [19, 20], [5, 60]], master: false, log: [], ok: 1, passive: [5002],
    text: ["Foema", "", "Magia", "Magia_Negra", "Magia_Especial", "Magia_Branca", "", "", "", "", "120", "340", "88", "110%", "4.0%", "3", "Magia Branca", "Magia Negra", "Magia Especial"] };
  Object.assign(bag.items, { "4:0": [5000, 0, 0, 0, "Flecha_M\xe1gica", ["Alcance 5", "Mana 10"]], "4:2": [5002, 0, 0, 0, "Dom\xednio", ["Passiva"]], "4:9": [5009, 0, 0, 0, "Raio", []], "4:24": [5400, 0, 0, 0, "Avan\xe7ada", []],
    "5:0": [5000, 0, 0, 0, "Flecha_M\xe1gica", []], "5:1": [5001, 0, 0, 0, "Cura", ["Alcance 3", ...Array(12).fill(""), "Pontos : 4"]], "5:7": [5007, 0, 0, 0, "Mestra", []] });
  // Grupo e troca: linhas [id, estado, nível, nome]; ofertas são itens de bag (6: e 7:).
  const social = window.social = { party: [], near: {}, asking: 0, trade: [0, 0, 0, 0, 0, 0], wait: 0, bagLeft: 0, ok: 1, log: [],
    act(...a) { social.log.push(a.join(":")); return social.ok; } };
  // Mapa: bloco atual, lugares [x, y, cor, nome] e blocos sem imagem.
  const map = window.map = { block: [0, 0], places: [], none: false, camera: Math.PI / 4, angle: 0, original: 0, reads: [] };
  const world = window.world = {
    list: [], cursor: [0, 0], hover: 0, L: false, R: false, moving: false, panels: 0, slot: -1, log: [], auto: [0, 2, 30, 30], autoLog: [],
    at(id) { return id === 7 ? { sx: Module.canvas.width / 2, sy: Module.canvas.height / 2, x: 100, y: 100 } : world.list.find(e => e.id === id); },
    tick() {
      const [cx, cy] = world.cursor;
      world.hover = world.list.find(e => Math.abs(e.sx - cx) < 16 && Math.abs(e.sy + 20 - cy) < 18)?.id ?? 0;
      const e = world.at(world.hover);
      const add = x => { if (world.log.at(-1) !== x) world.log.push(x); };
      if (world.L && !world.moving) {
        if (e && world.hover) { if (e.mob) add("attack:" + e.id); }
        else { world.moving = true; add("walk"); }
      }
      if (world.R) add("cast:" + world.slot + ":" + world.hover);
    },
    mouse(msg, x, y) {
      world.cursor = [x, y];
      if (msg === 0x201) world.L = true;
      if (msg === 0x204) world.R = true;
      if (msg === 0x205) world.R = false;
      if (msg === 0x202) {
        world.L = world.moving = false;
        const e = world.at(world.hover);
        world.log.push(world.hover && e && !e.mob ? "npc:" + e.id : "up");
      }
    }
  };
  Object.assign(Module, {
    UTF8ToString: () => "",
    _wyd_audio_set_levels: () => 1,
    _wyd_audio_get_level: () => 50,
    _wyd_audio_resume: () => 1,
    _wyd_boot_client() { fake.bootCanvas = [Module.canvas.width, Module.canvas.height]; return 1; },
    _wyd_set_game_state() {},
    _wyd_configure_optimized_view: () => window.fakeNoWide ? 0 : 1,
    _wyd_optimized_view_enabled: () => 1,
    _wyd_optimized_ui_scale_percent: () => 80,
    _wyd_tick_client: () => { world.tick(); return 0; },
    _wyd_field_has_my_human: () => window.fakeInField ? 1 : 0,
    _wyd_field_my_score: i => vit.score[i] ?? -1,
    _wyd_field_my_exp_percent: () => vit.exp,
    _wyd_field_my_mount_hp: w => vit.mount[w],
    _wyd_field_set_vitals_hidden: h => { vit.hidden = h; vit.calls++; return 1; },
    _wyd_field_belt_page: () => window.fakeInField ? belt.page : -1,
    _wyd_field_belt_item: s => belt.items[s] ?? 0,
    _wyd_field_belt_cooldown: (s, w) => belt.wait[s]?.[w] ?? 0,
    _wyd_field_quick_slot: (s, w) => belt.quick[s]?.[w] ?? 0,
    _wyd_item_icon: item => {
      belt.reads++;
      if (belt.noIcon.includes(item)) { belt.size = [0, 0]; return 0; }
      const n = 35, c = [item * 37 % 200 + 40, item * 91 % 200 + 40, item * 53 % 200 + 40];
      for (let i = 0; i < n * n; i++) Module.HEAPU8.set([...(i % n > i / n ? c : c.map(v => v >> 1)), 255], 4096 + i * 4);
      belt.size = [n, n];
      return 4096;
    },
    _wyd_item_icon_size: w => belt.size[w],
    _wyd_field_human_name: id => social.near[id] ? bag.str(social.near[id]) : 0,
    _wyd_field_human_present: id => world.at(id) ? 1 : 0,
    _wyd_field_ground_index_x: () => map.block[0], _wyd_field_ground_index_y: () => map.block[1],
    _wyd_field_human_angle: () => map.angle, _wyd_field_human_die: () => 0,
    _wyd_map_camera: () => map.camera, _wyd_map_original: () => map.original,
    _wyd_map_place: (i, f) => map.places[i]?.[f] ?? 0,
    _wyd_map_place_name: i => bag.str(map.places[i]?.[3] ?? ""),
    // Cada bloco: metade oeste escura, metade leste clara, faixa norte vermelha; alfa 0, como pode vir do jogo.
    _wyd_map_tile: (x, y) => {
      map.reads.push(x + ',' + y);
      if (map.none || x < 0 || y < 0) return 0;
      const at = 1 << 17;
      for (let i = 0; i < 128 * 128; i++) Module.HEAPU8.set(i < 128 * 16 ? [200, 0, 0, 0] : i % 128 < 64 ? [0, 60, 0, 0] : [0, 160, 0, 0], at + i * 4);
      return at;
    },
    _wyd_field_party_count: () => social.party.length,
    _wyd_field_party_value: (r, f) => social.party[r]?.[f] ?? -1,
    _wyd_party_name: r => bag.str(social.party[r]?.[3] ?? ""),
    _wyd_social_next: after => Math.min(...world.list.map(e => e.id).filter(i => i > after && i < 1000 && i !== 7), Infinity) % Infinity || 0,
    _wyd_party_invite: id => social.act("invite", id),
    _wyd_party_answer: (id, yes) => { if (!yes) social.party = []; return social.act("join", id, yes); },
    _wyd_party_remove: (r, id) => social.act("remove", r, id),
    _wyd_trade_ask: id => social.act("ask", id),
    _wyd_trade_request: () => bag.box === 601 ? social.asking : 0,
    _wyd_trade_answer: (id, yes) => { const ok = social.act("answer", id, yes); if (ok === 1) bag.box = 0; return ok; },
    _wyd_field_trade_value: f => social.trade[f],
    _wyd_trade_offer: (s, i) => social.act("offer", s, i),
    _wyd_trade_gold: n => { if (social.ok === 1) social.trade[4] = n; return social.act("gold", n); },
    _wyd_trade_wait: () => social.wait,
    _wyd_trade_check: on => { if (social.ok === 1) social.trade[2] = on; return social.act("check", on); },
    _wyd_trade_cancel: () => { social.trade[0] = 0; world.panels = 0; return social.act("cancel"); },
    _wyd_trade_done: () => { if (!social.bagLeft) return 0; social.bagLeft = 0; world.panels = 0; return 1; },
    // Bolsa: [índice, quantidade, refino, ações, nome, linhas]. As ações só
    // registram o pedido; quem muda a bolsa é a "resposta do servidor" (reply).
    _wyd_bag_pages: () => window.fakeInField ? bag.pages : 0,
    _wyd_bag_item: (p, s, w) => bag.items[p + ":" + s]?.[w] ?? 0,
    _wyd_bag_describe: (p, s) => { const it = bag.items[p + ":" + s]; if (!it) return 0; bag.text = [it[4], ...it[5]]; return 15; },
    _wyd_bag_line: i => bag.str(bag.text[i] ?? ""),
    _wyd_bag_line_color: i => [0xffffff, 0xffffaa, 0x101010][i] ?? 0xff0000,
    _wyd_bag_use: (s, i) => bag.act("use", s, i),
    _wyd_bag_equip: (s, i) => bag.act("equip", s, i),
    _wyd_bag_unequip: (s, i) => bag.act("unequip", s, i),
    _wyd_bag_discard: (s, i) => bag.act("discard", s, i),
    _wyd_bag_quick: (s, i, q) => { belt.quick[q] = [i, 1]; return bag.act("quick" + q, s, i); },
    _wyd_hero_points: i => hero.points[i] ?? 0,
    _wyd_hero_text: i => bag.str(i >= 6 && i <= 9 ? hero.special[i - 6].map(n => String(n).padStart(3)).join("/") : hero.text[i] ?? ""),
    _wyd_hero_spend: k => { hero.log.push("spend:" + k); return hero.ok; },
    _wyd_hero_passive: i => hero.passive.includes(i) ? 1 : 0,
    _wyd_hero_assign: (s, i, b) => { hero.log.push("assign:" + [s, i, b].join(":")); if (hero.ok === 1) belt.items[b] = i; return hero.ok; },
    _wyd_hero_unassign: b => { hero.log.push("unassign:" + b); delete belt.items[b]; return 1; },
    _wyd_hero_learn: (s, i) => { hero.log.push("learn:" + s + ":" + i); return hero.ok; },
    _wyd_hero_leave: () => { hero.log.push("leave"); hero.master = false; world.panels = 0; return 1; },
    _wyd_field_skillmaster_visible: () => hero.master ? 1 : 0,
    // Loja e banco: o runtime também só pede; a resposta vem no teste.
    _wyd_bag_counter: () => window.fakeInField ? bag.counter : 0,
    _wyd_bag_counter_close: () => { bag.log.push("close"); bag.counter = 0; world.panels = 0; return 1; },
    _wyd_bag_buy: (s, i) => bag.act("buy", s, i),
    _wyd_bag_sell: (s, i) => bag.act("sell", s, i),
    _wyd_bag_store: (p, s, i) => bag.act("store" + p, s, i),
    _wyd_bag_gold: (out, n) => { bag.log.push("gold:" + out + ":" + n); return bag.result; },
    _wyd_field_cargo_coin: () => bag.bank,
    _wyd_scene_message_visible: () => bag.message ? 1 : 0,
    _wyd_scene_message_text: () => bag.str(bag.message),
    _wyd_field_set_chat_left: x => { vit.chatLeft = x; return 1; },
    _wyd_field_set_chat_click_through: on => { vit.through.push(on); return 1; },
    _wyd_field_myhuman_id: () => 7,
    _wyd_field_myhuman_x: () => 100, _wyd_field_myhuman_y: () => 100,
    _wyd_field_human_screen: (id, w) => { const e = world.at(id); return e ? (w ? e.sy : e.sx) : -1; },
    _wyd_field_human_x: id => world.at(id)?.x ?? -1, _wyd_field_human_y: id => world.at(id)?.y ?? -1,
    _wyd_field_human_next: after => Math.min(...world.list.map(e => e.id).filter(i => i > after), Infinity) % Infinity || 0,
    _wyd_field_human_attackable: id => world.at(id)?.mob ? 1 : 0,
    _wyd_field_human_life: id => world.at(id)?.life ?? 100,
    _wyd_field_auto_target: () => world.auto[0] ? world.autoTarget ?? 0 : 0,
    _wyd_field_hover_human_id: () => world.hover,
    _wyd_field_hover_entity: () => world.hover ? 1 : 0,
    _wyd_field_pick_at: (x, y) => { world.cursor = [x, y]; return 1; },
    _wyd_field_open_panels: () => world.panels,
    _wyd_scene_msgbox_message: () => bag.box,
    _wyd_field_cursor_item: () => 0,
    _wyd_field_selected_short_skill: () => world.slot,
    _wyd_field_short_skill_aggressive: s => [1, 0, -1][s] ?? -1,
    // Macro do jogo: [modo, posição, poção, ração].
    _wyd_field_auto_get: w => window.fakeInField ? world.auto[w] : -1,
    _wyd_field_auto_set: (w, v) => { if (!window.fakeInField) return 0; world.auto[w] = v; world.autoLog.push([w, v]); return 1; },
    // Campo de texto do jogo: Enter abre (chat do jogo), Esc fecha.
    _wyd_text_input_active: () => window.fakeText ? 1 : 0,
    _wyd_mouse_event: (msg, f, x, y, w) => { fake.mouse.push([msg, f, x, y, w]); world.mouse(msg, x, y); return 1; },
    _wyd_key_event: (msg, code) => {
      fake.keys.push([msg, code]);
      if (msg === 0x102 && code >= 0x30 && code <= 0x39) world.slot = code === 0x30 ? 9 : code - 0x31;
      if (msg === 0x100 && code === 0x0d && window.fakeEnterOpensText) window.fakeText = true;
      if (msg === 0x100 && code === 0x1b) window.fakeText = false;
      return 1;
    },
  });
  // Painel de login (TMSelectServerScene): a lista é pulada uma vez por cena, o
  // envio mostra "Conectando" e a resposta chega depois, como aviso ou troca de cena.
  if (window.fakeLogin) {
    const L = window.login = { state: 7, scene: 'list', ready: true, box: 0, message: '', sent: [] };
    Module.HEAPU8 = new Uint8Array(1 << 18);
    const latin1 = b => String.fromCharCode(...b.slice(0, b.indexOf(0)));
    Object.assign(Module, {
      _wyd_get_game_state: () => L.state,
      _wyd_selectserver_auto: () => { if (L.state !== 7 || L.scene !== 'list') return 0; L.scene = 'panel'; return 1; },
      _wyd_selectserver_login: () => {},
      _wyd_scene_msgbox_message: () => L.box,
      _wyd_scene_message_visible: () => L.message ? 1 : 0,
      _wyd_scene_message_text: () => { Module.HEAPU8.set([...L.message].map(c => c.charCodeAt(0)).concat(0), 16); return 16; },
      // Teclado do PIN: lock 0 pede, 2 espera; 0x0FDE → 1, 0x0FDF → 0.
      _wyd_selchar_initialized: () => L.state === 5 ? 1 : 0,
      _wyd_selchar_pin_state: () => L.state !== 5 ? 0 : L.lock === 0 ? 1 : L.lock === 2 ? 2 : 0,
      _wyd_selchar_pin_submit: () => {},
      ccall: (name, ret, types, args) => {
        if (name === 'wyd_selchar_create') return window.sel.create(...args);
        if (name === 'wyd_selchar_pin_submit') {
          if (L.lock !== 0) return 0;
          (L.pins ??= []).push(latin1(args[0]));
          L.lock = 2;
          return 1;
        }
        if (L.scene !== 'panel' || !L.ready) return 0;
        if (L.refuseNow) { L.message = L.refuseNow; return -1; }
        L.sent.push(types[0] === 'array' ? args.map(latin1) : args);
        L.message = 'Conectando ao servidor';
        return 1;
      }
    });
  }
  // Seleção (TMSelectCharScene): a cena mostra os painéis de novo a cada troca de
  // vista, a câmera de abertura atrasa a escolha e o servidor responde depois.
  if (window.fakeSelect) {
    const C = window.sel = { view: 1, chars: [
      { name: 'Aventura', cls: 0, level: 118, exp: '4611686018427387904' }, null,
      { name: 'Arqueira', cls: 3, level: 9, exp: '1500' }, null],
      camera: true, picked: -1, hidden: 0, flashes: 0, log: [],
      create(cls, name) {
        C.log.push('create:' + cls + ':' + name);
        if (C.refuse) { login.message = C.refuse; return 0; }
        return 1;
      },
      go(view) { C.view = view; C.picked = -1; C.hidden = 0; }
    };
    const str = t => { Module.HEAPU8.set([...t].map(c => c.charCodeAt(0)).concat(0), 512); return 512; };
    const NAMES = ['TransKnight', 'Foema', 'BeastMaster', 'Huntress', 'Celestial'];
    const tick = Module._wyd_tick_client;
    Object.assign(Module, {
      _wyd_tick_client: () => { if (login.state === 5 && C.view && !C.hidden) C.flashes++; return tick(); },
      _wyd_selchar_view: () => login.state === 5 && login.lock === 1 ? C.view : 0,
      _wyd_selchar_set_hidden: h => { if (C.hidden !== h) C.log.push('hidden:' + h); C.hidden = h; return 1; },
      _wyd_selchar_name: i => str(C.chars[i]?.name ?? ''),
      _wyd_selchar_class: i => C.chars[i]?.cls ?? -1,
      _wyd_selchar_level: i => C.chars[i]?.level ?? 0,
      _wyd_selchar_score: (i, f) => [12345, 1, 6789, 1, 210, 40, 95, 130][f],
      _wyd_selchar_class_name: c => str(NAMES[c] ?? ''),
      _wyd_selchar_info: (i, w) => str(['Armia', '1234567', C.chars[i].exp, 'Confian\xe7a', 'Trans', 'Espada_M\xe1gica', 'Outros', '10', '20', '30', '255'][w]),
      _wyd_selchar_pick: i => { if (C.camera) return 0; if (C.picked !== i) C.log.push('pick:' + i); C.picked = i; return 1; },
      _wyd_selchar_open_create: o => { C.go(o ? 2 : 1); return 1; },
      _wyd_selchar_enter: i => { C.log.push('enter:' + i); return C.notReady ? 0 : 1; },
      _wyd_selchar_leave: () => { login.box = 65796; return 1; }
    });
  }
  setTimeout(() => Module.onRuntimeInitialized(), 0);
})();
`;

const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const send = (type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
  if (path === '/config.json') return send('application/json', JSON.stringify({ channel: 'fake', wsUrl: 'ws://127.0.0.1:1/x', clientVersion: 7662, chat: true,
    portalLogin: `http://${req.headers.host}/portal` }));
  if (path === '/portal') return send('text/html', 'portal');
  if (path === '/auth/game-login' && /handoff=1/.test(req.headers.cookie ?? '')) return send('application/json', '{"account":"doportal","code":"abcdefghij"}');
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

// Margens de um iPhone deitado, que a emulação informa como zero.
const notch = (page, on) => page.evaluate(on => {
  for (const e of document.querySelectorAll('.wyd-bag:not(.wyd-social-prompt), .wyd-hero')) e.style.padding = on ? '4px 65px 25px' : '';
}, on);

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
// Partes independentes, para rodar em paralelo: --part=controls|login|pin|select|auto|bag|counter|hero|social|map|perf|desktop.
const part = process.argv.find(a => a.startsWith('--part='))?.slice(7);
const phones = name => !part || part === name ? ['Pixel 7', 'iPhone 14'] : [];

for (const deviceName of phones('controls')) {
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
  check(`${deviceName}: padrão é a tela larga`, s.boot[1] === 480
    && Math.abs(s.boot[0] / 480 - landscape.width / landscape.height) < 0.01, s.boot.join('x'));
  check(`${deviceName}: paisagem sem aviso, sem título, HUD visível`, s.orient === 'landscape' && s.rotate === 'none'
    && s.h1 === 'none' && s.hud === 'block', JSON.stringify(s));
  let box = await canvasBox(page);
  const vp = page.viewportSize();
  check(`${deviceName}: canvas ocupa a tela toda`, Math.abs(box.height - vp.height) <= 4 && Math.abs(box.width - vp.width) <= 4,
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
  const hudBtn = title => page.locator(`.wyd-hud-btn[title="${title}"]`);
  const hud = async (label, expect) => {
    await clear();
    const b = await hudBtn(label).boundingBox();
    await t.tap(b.x + b.width / 2, b.y + b.height / 2);
    await sleep(50);
    const k = await keys();
    const ms = await mouse();
    check(`${deviceName}: botão ${label} → ${expect.map(x => x.toString(16)).join('/')}`,
      JSON.stringify(k) === JSON.stringify([[WM.KEYDOWN, expect[0]], [WM.CHAR, expect[1]], [WM.KEYUP, expect[0]]]) && ms.length === 0,
      JSON.stringify({ k, mouse: ms.length }));
  };
  // Com uma janela do jogo aberta (loja, banco), o botão é a tecla original.
  await page.evaluate(() => { world.panels = 8; });
  await hud('Inventário (I)', [0x49, 0x69]);
  await hud('Skills (S)', [0x53, 0x73]);
  await hud('Personagem (C)', [0x43, 0x63]);
  await page.evaluate(() => { world.panels = 0; });
  await hud('Atalho Q', [0x51, 0x71]);
  await hud('Página da barra (Z)', [0x5a, 0x7a]);
  await hud('Fechar / voltar', [0x1b, 0x1b]);

  // 7a. Barras de HP, MP e EXP (ADR 024).
  const vitals = async patch => {
    await page.evaluate(p => Object.assign(vit, p), patch);
    await sleep(250);
    return page.evaluate(() => ({ hidden: vit.hidden, shown: !!document.querySelector('.wyd-vitals').offsetWidth,
      level: document.querySelector('.wyd-vitals-head b').textContent,
      low: !!document.querySelector('.wyd-bar-low'), mount: !!document.querySelector('.wyd-bar-mount').offsetWidth,
      ...Object.fromEntries(['hp', 'mp', 'exp', 'mount'].map(k => [k + 'Text', document.querySelector(`.wyd-bar-${k} span`).textContent])),
      hpFill: document.querySelector('.wyd-bar-hp i').getBoundingClientRect().width / document.querySelector('.wyd-bar-hp').clientWidth,
      cut: [...document.querySelectorAll('.wyd-bar')].some(b => b.offsetWidth && b.scrollWidth > b.clientWidth) }));
  };
  s = await vitals({ score: [0, 0, 0, 0, 0], hidden: 0 });
  check(`${deviceName}: sem dados não mostra barras nem esconde o painel original`, !s.shown && s.hidden === 0, JSON.stringify(s));
  s = await vitals({ score: [640, 1280, 90, 400, 119] });
  check(`${deviceName}: barras mostram HP, MP, EXP e nível`, s.shown && s.hidden === 1 && s.hpText === '640/1280' && s.mpText === '90/400'
    && s.expText === '45.67%' && s.level === 'Nv 120' && Math.abs(s.hpFill - 0.5) < 0.02 && !s.low && !s.mount, JSON.stringify(s));
  s = await vitals({ score: [32000, 320000, 0, 0, 398], exp: 99.999, mount: [12000, 30000] });
  check(`${deviceName}: HP baixo, montaria e números grandes cabem`, s.low && s.mount && s.mountText === '12000/30000' && !s.cut
    && s.expText === '99.99%' && s.mpText === '0/0', JSON.stringify(s));

  // 7a1. Ícones, recarga e quantidade nos botões (ADR 030).
  const slot = title => page.evaluate(t => {
    const b = document.querySelector(`.wyd-hud-right [title="${t}"]`), c = b.querySelector('canvas');
    return { art: b.classList.contains('wyd-slot-art'), empty: b.classList.contains('wyd-slot-empty'), busy: b.classList.contains('wyd-slot-busy'),
      info: b.querySelector('.wyd-slot-info').textContent, wait: b.querySelector('i').style.getPropertyValue('--wyd-wait'), size: c.width,
      px: [...c.getContext('2d').getImageData(c.width - 1, 0, 1, 1).data].join() };
  }, title);
  const color = item => [37, 91, 53].map(k => item * k % 200 + 40).concat(255).join();
  await page.evaluate(() => { belt.wait = { 0: [4200, 6000], 1: [500, 1000] }; belt.items[2] = 5002; belt.noIcon = [5002]; });
  await sleep(250);
  s = [await slot('Skill 1'), await slot('Skill 2'), await slot('Skill 3'), await slot('Skill 4')];
  check(`${deviceName}: skill mostra o ícone do jogo e a recarga`, s[0].art && s[0].px === color(5000) && s[0].size === 35 && s[0].busy
    && s[0].info === '5' && s[0].wait === '252deg', JSON.stringify(s[0]));
  check(`${deviceName}: recarga de 1 s só escurece`, s[1].px === color(5001) && s[1].busy && s[1].info === '' && s[1].wait === '180deg', JSON.stringify(s[1]));
  check(`${deviceName}: skill sem ícone mantém o número; slot vazio esmaece`, !s[2].art && !s[2].empty && !s[3].art && s[3].empty, JSON.stringify(s.slice(2)));
  s = [await slot('Atalho Q'), await slot('Atalho W'), await slot('Atalho E')];
  check(`${deviceName}: poção mostra ícone e quantidade`, s[0].px === color(400) && s[0].info === '25' && !s[0].empty
    && s[1].info === '0' && s[1].empty && !s[2].art && s[2].empty && s[2].info === '', JSON.stringify(s));
  if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-icons-${deviceName.replace(/\s/g, '')}.png` });
  await page.evaluate(() => { belt.page = 1; belt.wait = {}; belt.quick[0][1] = 24; });
  await sleep(250);
  s = [await slot('Skill 1'), await slot('Skill 2'), await slot('Atalho Q')];
  check(`${deviceName}: outra página da barra troca os ícones`, s[0].px === color(5010) && !s[0].busy && s[0].info === '' && !s[1].art && s[1].empty
    && s[2].info === '24', JSON.stringify(s));
  const reads = await page.evaluate(() => { belt.page = 0; return belt.reads; });
  await sleep(400);
  s = await page.evaluate(() => belt.reads);
  check(`${deviceName}: cada ícone é lido do jogo uma vez`, s === reads, `${reads} → ${s}`);
  await page.evaluate(() => { delete belt.items[2]; });

  // 7a2. Chat do jogo ao lado do direcional (ADR 025).
  s = await page.evaluate(() => {
    const k = document.querySelector('.wyd-stick').getBoundingClientRect(), c = Module.canvas.getBoundingClientRect();
    return { chat: vit.chatLeft * c.width / Module.canvas.width + c.left, stick: k.right };
  });
  check(`${deviceName}: chat começa depois do direcional`, s.chat > s.stick && s.chat < s.stick + 15, JSON.stringify(s));

  // 7b. Nada sobreposto nem fora da tela, também na altura do Safari com abas.
  for (const size of [landscape, { width: 750, height: 285 }]) {
    await page.setViewportSize(size);
    await sleep(100);
    s = await page.evaluate(() => {
      const els = [...document.querySelectorAll('.wyd-hud-btn, .wyd-stick, .wyd-vitals, .wyd-settings > summary')].filter(e => e.offsetWidth);
      const round = e => getComputedStyle(e).borderRadius === '50%';
      const bad = [];
      els.forEach((a, i) => {
        const p = a.getBoundingClientRect();
        if (p.left < 0 || p.top < 0 || p.right > innerWidth || p.bottom > innerHeight) bad.push('fora: ' + (a.title || a.className));
        for (const b of els.slice(i + 1)) {
          const q = b.getBoundingClientRect();
          const hit = round(a) && round(b)
            ? Math.hypot(p.x + p.width / 2 - q.x - q.width / 2, p.y + p.height / 2 - q.y - q.height / 2) < (p.width + q.width) / 2 - 1
            : p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
          if (hit) bad.push((a.title || a.className) + ' × ' + (b.title || b.className));
        }
      });
      return { n: els.length, bad };
    });
    check(`${deviceName}: HUD sem sobreposição em ${size.width}x${size.height}`, s.n > 20 && s.bad.length === 0, JSON.stringify(s));
  }
  await page.setViewportSize(landscape);
  await vitals({ score: [640, 1280, 90, 400, 119], exp: 45.678, mount: [-1, -1] });

  // 7c. Direcional, ataque e skills (web/pad.js) contra o mundo falso.
  const W = boot[0], H = boot[1];
  const setWorld = (list, panels = 0) => page.evaluate(([list, panels]) => {
    Object.assign(world, { list, panels, L: false, R: false, moving: false, log: [] });
    fake.mouse.length = fake.keys.length = 0;
  }, [list, panels]);
  const log = () => page.evaluate(() => world.log);
  const released = () => page.evaluate(() => !world.L && !world.R && WydPad.state().mode === 'idle');
  const hold = async (el, dx, dy, ms) => {
    const b = await el.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
    if (dx || dy) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y: y + dy, id: 0 }] });
    await sleep(ms);
    const during = await page.evaluate(() => ({ L: world.L, cursor: [...world.cursor], log: [...world.log] }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(400);
    return during;
  };
  const stick = page.locator('.wyd-stick'), attack = hudBtn('Atacar o monstro mais próximo');
  const npc = (id, sx, sy) => ({ id, sx, sy, x: 102, y: 100 });
  const mob = (id, sx, sy, x = 102) => ({ id, sx, sy, x, y: 100, mob: true });

  for (const [nome, dx, dy] of [['direita', 40, 0], ['esquerda', -40, 0], ['cima', 0, -40], ['baixo', 0, 40]]) {
    await setWorld([]);
    const d = await hold(stick, dx, dy, 400);
    const vx = d.cursor[0] - W / 2, vy = d.cursor[1] - H * 0.54;
    check(`${deviceName}: direcional para ${nome} anda e solta`, d.L && d.log.join() === 'walk'
      && (dx ? Math.sign(vx) === Math.sign(dx) && Math.abs(vy) < 5 : Math.sign(vy) === Math.sign(dy) && Math.abs(vx) < 5)
      && await released() && (await log()).join() === 'walk,up', JSON.stringify(d.cursor));
  }
  // NPC exatamente no primeiro ponto: não clica nele, nem ao apertar nem ao soltar.
  await setWorld([npc(1001, W / 2 + 0.24 * H, H * 0.54 - 20)]);
  await hold(stick, 40, 0, 500);
  let l = await log();
  check(`${deviceName}: direcional desvia do NPC ao apertar e ao soltar`, l.includes('walk') && !l.some(x => x.startsWith('npc')) && await released(), l.join());
  await setWorld([], 1 << 7);
  await hold(stick, 40, 0, 300);
  check(`${deviceName}: com janela aberta o direcional não clica`, (await mouse()).length === 0);

  // Os cliques do pad atravessam o chat, que volta ao normal depois.
  await setWorld([]);
  await page.evaluate(() => { vit.through.length = 0; });
  await hold(stick, 0, 40, 300);
  s = await page.evaluate(() => [...vit.through]);
  check(`${deviceName}: chat só deixa passar cliques enquanto o pad age`, s.join() === '1,0', s.join());

  // Ataque: ignora o NPC mais perto, escolhe o monstro mais próximo.
  await setWorld([npc(1001, W / 2 + 40, H / 2), mob(1002, W / 2 + 150, H / 2, 105), mob(1003, W / 2 - 100, H / 2, 98)]);
  await t.tap(...await attack.boundingBox().then(b => [b.x + 37, b.y + 37]));
  await sleep(500);
  l = await log();
  check(`${deviceName}: atacar mira o monstro mais próximo`, l.join() === 'attack:1003,up' && await released(), l.join());
  await setWorld([mob(1002, W / 2 + 150, H / 2)]);
  await hold(attack, 0, 0, 1300);
  l = await log();
  check(`${deviceName}: segurar repete o ataque`, l.filter(x => x === 'attack:1002').length >= 2 && !l.includes('walk') && await released(), l.join());
  await setWorld([npc(1001, W / 2 + 40, H / 2)]);
  await hold(attack, 0, 0, 200);
  check(`${deviceName}: sem monstro não clica`, (await log()).length === 0 && await released());

  // Direcional e ataque juntos: solta o passo, ataca, volta a andar.
  await setWorld([mob(1002, W / 2 - 150, H / 2)]);
  const sb = await stick.boundingBox(), ab = await attack.boundingBox();
  const P0 = { x: sb.x + 100, y: sb.y + 62, id: 0 }, P1 = { x: ab.x + 37, y: ab.y + 37, id: 1 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [P0] });
  await sleep(250);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [P0, P1] });
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [P1] });
  await sleep(600);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(300);
  l = await log();
  check(`${deviceName}: ataca no meio da caminhada e volta a andar`, l.join() === 'walk,up,attack:1002,up,walk,up' && await released(), l.join());

  // Alvo: nome, vida e marca; "Alvo" só escolhe, o ataque vai no escolhido.
  const next = hudBtn('Trocar de alvo');
  const bar = () => page.evaluate(() => {
    const b = document.querySelector('.wyd-target'), m = document.querySelector('.wyd-target-mark'), c = Module.canvas.getBoundingClientRect();
    const r = m.getBoundingClientRect();
    return { on: !!b.offsetWidth, life: b.querySelector('b').textContent, fill: b.querySelector('i').style.transform, id: WydPad.state().target,
      mark: m.offsetWidth ? Math.round((r.left + r.width / 2 - c.left) * Module.canvas.width / c.width) : -1 };
  });
  const tapNext = async () => { await next.tap(); await sleep(200); return bar(); };
  await setWorld([npc(1001, W / 2 + 40, H / 2)]);
  await sleep(200);
  let b0 = await tapNext();
  check(`${deviceName}: sem monstro não há alvo`, !b0.on && b0.mark === -1, JSON.stringify(b0));
  await setWorld([{ ...mob(1002, W / 2 + 150, H / 2, 103), life: 71.2 }, mob(1003, W / 2 - 100, H / 2, 98), mob(1004, W / 2, H / 2 - 100, 107)]);
  const order = [];
  for (let i = 0; i < 4; i++) order.push(await tapNext());
  check(`${deviceName}: Alvo percorre do mais próximo ao mais distante e recomeça, sem clicar`, order.map(o => o.id).join() === '1003,1002,1004,1003'
    && (await mouse()).length === 0, order.map(o => o.id).join());
  check(`${deviceName}: vida e marca acompanham o alvo`, order[1].life === '72%' && order[1].fill === 'scaleX(0.712)' && Math.abs(order[1].mark - (W / 2 + 150)) <= 2, JSON.stringify(order[1]));
  await tapNext();
  await hold(attack, 0, 0, 100);
  l = await log();
  check(`${deviceName}: o ataque vai no alvo escolhido, não no mais próximo`, l.join() === 'attack:1002,up', l.join());
  if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-alvo-${deviceName.replace(/\s/g, '')}.png` });
  await page.evaluate(() => { world.list = world.list.filter(e => e.id !== 1002); });
  await sleep(200);
  check(`${deviceName}: alvo morto some`, !(await bar()).on);
  const cr = await page.evaluate(() => { const c = Module.canvas.getBoundingClientRect(); return { x: c.left, y: c.top, k: c.width / Module.canvas.width }; });
  await t.tap(cr.x + (W / 2) * cr.k, cr.y + (H / 2 - 80) * cr.k);
  await sleep(300);
  b0 = await bar();
  check(`${deviceName}: tocar no monstro também o torna alvo`, b0.id === 1004 && b0.on, JSON.stringify(b0));
  await page.evaluate(() => { world.auto[0] = 1; world.autoTarget = 1003; });
  await sleep(200);
  b0 = await bar();
  check(`${deviceName}: com o macro ligado, mostra o alvo dele`, b0.id === 1003, JSON.stringify(b0));
  await page.evaluate(() => { world.auto[0] = 0; world.autoTarget = 0; world.panels = 1 << 7; });
  await sleep(200);
  check(`${deviceName}: janela do jogo esconde o alvo`, !(await bar()).on);
  await page.evaluate(() => { world.panels = 0; });
  for (const [w, h] of [[landscape.width, landscape.height], [667, 285]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(250);
    const hit = await page.evaluate(() => {
      const r = q => [...document.querySelectorAll(q)].filter(x => x.offsetWidth).map(x => x.getBoundingClientRect());
      const over = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      const next = r('.wyd-hud-next')[0], panel = r('.wyd-target')[0], others = r('.wyd-hud-btn:not(.wyd-hud-next), .wyd-stick, .wyd-vitals');
      return [panel, next].map(a => a ? others.filter(o => over(a, o)).length : -1).concat(over(panel, next), next.top >= 0);
    });
    check(`${deviceName}: alvo e botão não cobrem os outros (${w}x${h})`, hit.join() === '0,0,false,true', hit.join());
  }
  await page.setViewportSize(landscape);
  await sleep(250);

  // Skills: 1 ofensiva (monstro), 2 de apoio (chão), 3 vazia; 0 na segunda página.
  const tapBtn = async title => { const b = await hudBtn(title).boundingBox(); await t.tap(b.x + b.width / 2, b.y + b.height / 2); await sleep(500); };
  await setWorld([mob(1002, W / 2 + 150, H / 2)]);
  await tapBtn('Skill 1');
  l = await log();
  check(`${deviceName}: skill ofensiva vai no monstro`, l.join() === 'cast:0:1002' && await released(), l.join());
  await setWorld([mob(1002, W / 2 + 150, H / 2)]);
  await tapBtn('Skill 2');
  l = await log();
  check(`${deviceName}: skill de apoio não mira o monstro`, l.join() === 'cast:1:0' && await released(), l.join());
  await setWorld([mob(1002, W / 2 + 150, H / 2)]);
  await tapBtn('Skill 3');
  check(`${deviceName}: slot vazio só seleciona`, (await log()).length === 0 && (await keys()).length === 3 && (await mouse()).length === 0);
  await tapBtn('Mostrar as skills 6 a 0 ou 1 a 5');
  await setWorld([]);
  await tapBtn('Skill 0');
  check(`${deviceName}: segunda página manda a tecla 0`, JSON.stringify((await keys())[0]) === JSON.stringify([WM.KEYDOWN, 0x30]));
  await tapBtn('Mostrar as skills 6 a 0 ou 1 a 5');

  // Perder o foco no meio da caminhada solta o botão na hora.
  await setWorld([]);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [P0] });
  await sleep(250);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  check(`${deviceName}: perder o foco solta tudo`, await released());
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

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

  // Botão ⌨: abre o chat do jogo e o teclado, que continua aberto (antes o
  // laço o fechava em 1/4 s por não haver campo de texto).
  await clear();
  const kbBtn = await hudBtn('Teclado').boundingBox();
  await t.tap(kbBtn.x + kbBtn.width / 2, kbBtn.y + kbBtn.height / 2);
  await sleep(1500);
  s = await page.evaluate(() => ({ id: document.activeElement?.id, keys: fake.keys.map(k => k[1]).join() }));
  check(`${deviceName}: ⌨ abre o chat e o teclado fica aberto`, s.id === 'wyd-keyboard' && s.keys === '13,13,13', JSON.stringify(s));
  await clear();
  await t.tap(kbBtn.x + kbBtn.width / 2, kbBtn.y + kbBtn.height / 2);
  await sleep(600);
  s = await page.evaluate(() => ({ id: document.activeElement?.id, keys: fake.keys.length }));
  check(`${deviceName}: ⌨ com o chat aberto não manda outro Enter`, s.id === 'wyd-keyboard' && s.keys === 0, JSON.stringify(s));
  // Campo que demora a abrir: o teclado espera; sem campo nenhum, fecha.
  await page.evaluate(() => { window.fakeText = window.fakeEnterOpensText = false; document.getElementById('wyd-keyboard').blur(); });
  await t.tap(kbBtn.x + kbBtn.width / 2, kbBtn.y + kbBtn.height / 2);
  await sleep(500);
  await page.evaluate(() => { window.fakeText = true; });
  await sleep(1000);
  const late = await page.evaluate(() => document.activeElement?.id);
  await page.evaluate(() => { window.fakeText = false; });
  await sleep(500);
  s = await page.evaluate(() => document.activeElement?.id);
  check(`${deviceName}: teclado espera o campo do jogo e fecha com ele`, late === 'wyd-keyboard' && s !== 'wyd-keyboard', `${late}, ${s}`);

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

  // 11a. Aberto em retrato, com a barra de status fora da janela (iPhone pelo
  // ícone): espera girar e mede a tela em paisagem, sem faixa preta.
  await page.setViewportSize({ width: landscape.height, height: landscape.width - 62 });
  await page.goto(base);
  await sleep(700);
  s = await page.evaluate(() => fake.bootCanvas);
  check(`${deviceName}: em retrato espera girar`, s === null, JSON.stringify(s));
  await page.setViewportSize(landscape);
  await ready(page);
  s = await page.evaluate(() => ({ boot: fake.bootCanvas, w: Module.canvas.getBoundingClientRect().width, vw: innerWidth }));
  check(`${deviceName}: depois de girar ocupa a tela toda`, Math.abs(s.w - s.vw) <= 4
    && Math.abs(s.boot[0] / 480 - landscape.width / landscape.height) < 0.01, JSON.stringify(s));

  // 11b. Escolha 4:3 no painel, e runtime sem o modo largo.
  await page.goto(base);
  await ready(page);
  await page.locator('.wyd-settings > summary').tap();
  await page.selectOption('#wyd-view', 'classic');
  await Promise.all([page.waitForEvent('load'), page.click('.wyd-settings-confirm .wyd-primary')]);
  await ready(page);
  s = await page.evaluate(() => ({ boot: fake.bootCanvas, sel: document.getElementById('wyd-view').value }));
  check(`${deviceName}: painel volta para 4:3`, s.boot.join('x') === '640x480' && s.sel === 'classic', JSON.stringify(s));
  await page.evaluate(() => localStorage.removeItem('wyd.settings.v1'));
  await page.addInitScript(() => { window.fakeNoWide = sessionStorage.noWide === '1'; });
  await page.evaluate(() => { sessionStorage.noWide = '1'; });
  await page.goto(base);
  await ready(page);
  s = await page.evaluate(() => fake.bootCanvas);
  check(`${deviceName}: runtime sem modo largo cai em 4:3`, s.join('x') === '640x480', s.join('x'));
  await page.evaluate(() => sessionStorage.clear());

  // 11c. Pelo ícone no iPhone, já deitado, com innerHeight ainda sem a barra de
  // status (62 px): a proporção tem de ser a da tela.
  {
    const ios = await context.newPage();
    await ios.addInitScript(([w, h]) => {
      Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true });
      Object.defineProperty(window, 'innerHeight', { get: () => h - 62, configurable: true });
      Object.defineProperty(Screen.prototype, 'width', { get: () => h });
      Object.defineProperty(Screen.prototype, 'height', { get: () => w });
    }, [landscape.width, landscape.height]);
    await ios.goto(base);
    await ready(ios);
    s = await ios.evaluate(() => { const r = Module.canvas.getBoundingClientRect(); return { boot: fake.bootCanvas, w: r.width, h: r.height }; });
    check(`${deviceName}: pelo ícone, sem faixa preta com a janela mal medida`, Math.abs(s.boot[0] / 480 - landscape.width / landscape.height) < 0.01
      && landscape.height - s.h <= 4 && landscape.width - s.w <= 4, JSON.stringify(s));
    await ios.close();
  }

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
    await page.setViewportSize({ width: 750, height: 285 });
    await sleep(100);
    await page.screenshot({ path: `${process.env.MOBILE_SHOT}-285-${deviceName.replace(/\s/g, '')}.png` });
  }
  await context.close();
}

// 12b. Formulário de login (ADR 026).
for (const deviceName of phones('login')) {
  console.log(`\n# login — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const open = async ({ handoff = false, context = null } = {}) => {
    context ??= await browser.newContext({ ...d, viewport: view, screen: view });
    if (handoff) await context.addCookies([{ name: 'handoff', value: '1', url: base }]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.errors = [];
    page.on('pageerror', e => page.errors.push(String(e)));
    await page.addInitScript(() => { window.fakeLogin = true; });
    await page.goto(base);
    await ready(page);
    return { context, page };
  };
  const shown = page => page.locator('#wyd-login').isVisible();
  const msg = page => page.locator('.wyd-login-message').textContent();
  // waitForFunction usa eval, que o CSP da página bloqueia.
  const until = async (page, fn) => {
    for (let i = 0; i < 100; i++) {
      if (await page.evaluate(fn)) return true;
      await sleep(50);
    }
    return false;
  };
  const enter = async (page, a, p) => {
    await page.fill('#wyd-account', a);
    await page.fill('#wyd-password', p);
    await page.tap('.wyd-login-submit');
  };
  const secret = 'Sénha_123';

  let { context, page } = await open();
  check(`${deviceName}: sem login automático o formulário abre`, await until(page, () => !document.getElementById('wyd-login').hidden));
  let s = await page.evaluate(() => {
    const r = q => document.querySelector(q).getBoundingClientRect();
    const cs = getComputedStyle(document.getElementById('wyd-password'));
    const box = document.getElementById('wyd-login');
    return { fit: box.scrollHeight <= box.clientHeight + 1, font: parseFloat(cs.fontSize), select: cs.userSelect,
      height: r('.wyd-login-submit').height, auto: [...document.querySelectorAll('.wyd-login-input input')].map(i => i.autocomplete).join(),
      type: document.getElementById('wyd-password').type, esc: getComputedStyle(document.querySelector('.wyd-hud-system')).display,
      kb: getComputedStyle(document.querySelector('.wyd-hud-btn[title="Teclado"]')).display,
      gear: r('.wyd-hud-top').bottom <= r('.wyd-login h2').top };
  });
  check(`${deviceName}: cabe na tela, sem zoom e com preenchimento automático`, s.fit && s.font >= 16 && s.select === 'text' && s.height >= 44
    && s.auto === 'username,current-password' && s.type === 'password' && s.esc === 'none' && s.kb === 'none' && s.gear, JSON.stringify(s));
  if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-login-${deviceName.replace(/\s/g, '')}.png` });

  await page.tap('.wyd-login-reveal');
  const revealed = await page.getAttribute('#wyd-password', 'type');
  await page.tap('.wyd-login-reveal');
  check(`${deviceName}: mostrar e ocultar a senha`, revealed === 'text' && await page.getAttribute('#wyd-password', 'type') === 'password');

  await enter(page, 'abc', secret);
  const shortAccount = await msg(page);
  await enter(page, 'jogador1', 'senhamuitolonga');
  check(`${deviceName}: limites da conta e da senha sem enviar`, /4 a 12/.test(shortAccount) && /4 a 11/.test(await msg(page))
    && await page.evaluate(() => login.sent.length === 0));

  // Teclado aberto: a área visível encolhe.
  await page.setViewportSize({ width: view.width, height: 170 });
  await sleep(150);
  s = await page.evaluate(() => {
    const b = document.querySelector('.wyd-login-submit').getBoundingClientRect(), i = document.getElementById('wyd-password').getBoundingClientRect();
    return { submit: b.bottom, input: i.top, h: innerHeight, top: getComputedStyle(document.querySelector('.wyd-hud-top')).display };
  });
  check(`${deviceName}: com o teclado aberto os campos e o botão cabem`, s.submit <= s.h && s.input >= 0 && s.top === 'none', JSON.stringify(s));
  if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-login-kb-${deviceName.replace(/\s/g, '')}.png` });
  await page.setViewportSize(view);

  check(`${deviceName}: guardar a senha é escolha do jogador`, !await page.isChecked('#wyd-remember'));
  await page.check('#wyd-remember');
  await enter(page, 'jogador1', secret);
  await until(page, () => login.sent.length === 1);
  await page.tap('.wyd-login-submit', { force: true });
  await sleep(500);
  s = await page.evaluate(() => ({ sent: login.sent, disabled: document.querySelector('.wyd-login-submit').disabled }));
  check(`${deviceName}: envia uma vez, com acento em Latin-1`, JSON.stringify(s.sent) === JSON.stringify([['jogador1', secret]]) && s.disabled, String(s.sent.length));
  await page.evaluate(() => { login.message = 'Senha não confere.'; });
  check(`${deviceName}: recusa do servidor aparece no formulário`, await until(page, () => document.querySelector('.wyd-login-message').textContent === 'Senha não confere.')
    && !await page.isDisabled('.wyd-login-submit') && await page.evaluate(() => localStorage.getItem('wyd.account.v1') === null && localStorage.getItem('wyd.password.v1') === null));

  await page.evaluate(() => { login.message = ''; });
  await page.tap('.wyd-login-submit');
  await until(page, () => login.sent.length === 2);
  await page.evaluate(() => { login.scene = 'list'; });
  check(`${deviceName}: conexão perdida libera nova tentativa`, await until(page, () => /conectar ao servidor/.test(document.querySelector('.wyd-login-message').textContent)));

  await page.tap('.wyd-login-submit');
  await until(page, () => login.sent.length === 3);
  await page.evaluate(() => { login.message = ''; login.state = 5; });
  check(`${deviceName}: login aceito fecha o formulário e limpa a senha`, await until(page, () => document.getElementById('wyd-login').hidden)
    && await page.inputValue('#wyd-password') === '' && await page.evaluate(() => !document.documentElement.hasAttribute('data-login')));
  s = await page.evaluate(() => ({ store: { ...localStorage }, rest: JSON.stringify([{ ...sessionStorage }, clientEvidence, clientProbe(), location.href, document.cookie]) }));
  check(`${deviceName}: marcado, conta e senha ficam só no localStorage`, s.store['wyd.account.v1'] === 'jogador1' && s.store['wyd.password.v1'] === secret
    && !s.rest.includes(secret));

  await page.evaluate(() => { login.state = 7; login.scene = 'list'; login.message = 'Conexão encerrada.'; });
  check(`${deviceName}: de volta ao login, reabre com a conta e o aviso`, await until(page, () => !document.getElementById('wyd-login').hidden)
    && await page.inputValue('#wyd-account') === 'jogador1' && await page.inputValue('#wyd-password') === secret && await msg(page) === 'Conexão encerrada.');
  await page.evaluate(() => { login.box = 9; });
  const under = await until(page, () => document.getElementById('wyd-login').hidden);
  await page.evaluate(() => { login.box = 0; });
  check(`${deviceName}: caixa do jogo não fica escondida`, under && await until(page, () => !document.getElementById('wyd-login').hidden));
  await page.tap('text=Usar a tela original');
  await sleep(600);
  check(`${deviceName}: tela original continua disponível`, !await shown(page) && page.errors.length === 0, page.errors.join());
  await page.close();

  ({ page } = await open({ context }));
  await until(page, () => !document.getElementById('wyd-login').hidden);
  const remembered = await page.inputValue('#wyd-account');
  const filled = await page.isChecked('#wyd-remember') && await page.inputValue('#wyd-password') === secret
    && await page.getAttribute('#wyd-password', 'type') === 'password';
  await page.tap('.wyd-login-submit');
  await until(page, () => login.sent.length === 1);
  check(`${deviceName}: ao reabrir, basta tocar em Entrar`, filled
    && JSON.stringify(await page.evaluate(() => login.sent)) === JSON.stringify([['jogador1', secret]]));
  await page.evaluate(() => { login.message = 'Senha não confere.'; });
  await until(page, () => document.querySelector('.wyd-login-message').textContent === 'Senha não confere.');
  await page.fill('#wyd-account', 'jogador2');
  check(`${deviceName}: a senha lembrada não vai para outra conta`, await page.inputValue('#wyd-password') === '');
  await page.fill('#wyd-account', 'jogador1');
  await page.evaluate(() => { login.ready = false; login.message = ''; login.sent.length = 0; });
  await page.uncheck('#wyd-remember');
  check(`${deviceName}: desmarcar apaga na hora`, await page.evaluate(() => !localStorage.getItem('wyd.account.v1') && !localStorage.getItem('wyd.password.v1')));
  await page.fill('#wyd-password', secret);
  await page.tap('.wyd-login-submit');
  await sleep(500);
  const early = await page.evaluate(() => login.sent.length);
  await page.evaluate(() => { login.ready = true; });
  await until(page, () => login.sent.length === 1);
  await page.evaluate(() => { login.state = 5; });
  await until(page, () => document.getElementById('wyd-login').hidden);
  check(`${deviceName}: lembra a conta, espera o painel e esquece quando desmarcado`, remembered === 'jogador1' && early === 0
    && await page.evaluate(() => localStorage.getItem('wyd.account.v1') === null && localStorage.getItem('wyd.password.v1') === null));
  await context.close();

  ({ context, page } = await open());
  await until(page, () => !document.getElementById('wyd-login').hidden);
  await page.tap('text=Entrar pelo site');
  await page.waitForURL('**/portal').catch(() => {});
  check(`${deviceName}: "Entrar pelo site" abre o portal`, page.url().endsWith('/portal'), page.url());
  await context.close();

  ({ context, page } = await open({ handoff: true }));
  await until(page, () => login.sent.length === 1);
  await sleep(600);
  const quiet = !await shown(page);
  await page.evaluate(() => { login.message = 'Conta em uso.'; });
  check(`${deviceName}: login automático não mostra o formulário, só a recusa`, quiet && await until(page, () =>
    !document.getElementById('wyd-login').hidden && document.querySelector('.wyd-login-message').textContent === 'Conta em uso.'));
  await context.close();
}

// 12c. Teclado do PIN (ADR 027).
for (const deviceName of phones('pin')) {
  console.log(`\n# PIN — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: view, screen: view });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(() => { window.fakeLogin = true; });
  await page.goto(base);
  await ready(page);
  const until = async fn => {
    for (let i = 0; i < 100; i++) {
      if (await page.evaluate(fn)) return true;
      await sleep(50);
    }
    return false;
  };
  const open = () => until(() => !document.getElementById('wyd-pin').hidden);
  const closed = () => until(() => document.getElementById('wyd-pin').hidden);
  const type = async pin => { for (const c of pin) await page.tap(`.wyd-pin-keys button[aria-label="${c}"]`); };
  const ok = '.wyd-pin-ok';
  const dots = () => page.locator('.wyd-pin-on').count();
  const msg = () => page.locator('.wyd-pin-message').textContent();

  check(`${deviceName}: fora do pedido o teclado não aparece`, await page.locator('#wyd-pin').isHidden());
  await page.evaluate(() => { login.state = 5; login.lock = 0; });
  check(`${deviceName}: aparece quando o jogo pede o PIN, sem o formulário de login`, await open() && await page.locator('#wyd-login').isHidden());
  for (const h of [view.height, 285]) {
    await page.setViewportSize({ width: h === 285 ? 667 : view.width, height: h });
    await sleep(150);
    const s = await page.evaluate(() => {
      const box = document.getElementById('wyd-pin');
      const rects = [...document.querySelectorAll('.wyd-pin-keys button')].map(b => b.getBoundingClientRect());
      return { fit: box.scrollHeight <= box.clientHeight + 1, w: Math.min(...rects.map(r => r.width)), h: Math.min(...rects.map(r => r.height)),
        hud: document.querySelector('.wyd-hud-top').getBoundingClientRect().bottom <= rects[0].top,
        esc: getComputedStyle(document.querySelector('.wyd-hud-system')).display };
    });
    check(`${deviceName}: teclas grandes e tudo na tela (altura ${h})`, s.fit && s.w >= 44 && s.h >= 44 && s.hud && s.esc === 'none', JSON.stringify(s));
    if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-pin-${h}-${deviceName.replace(/\s/g, '')}.png` });
  }
  await page.setViewportSize(view);

  await type('739');
  const short = await page.isDisabled(ok);
  await type('1');
  await page.tap('.wyd-pin-keys button[aria-label="Apagar"]');
  const erased = await dots();
  await type('1582');
  check(`${deviceName}: de 4 a 6 números, com apagar`, short && erased === 3 && await dots() === 6 && !await page.isDisabled(ok));
  await page.tap(ok);
  let s = await page.evaluate(() => ({ pins: login.pins, off: [...document.querySelectorAll('.wyd-pin-keys button')].every(b => b.disabled) }));
  check(`${deviceName}: envia uma vez e trava à espera da resposta`, JSON.stringify(s.pins) === '["739158"]' && s.off && await dots() === 0, String(s.pins?.length));
  await page.evaluate(() => { login.lock = 0; });
  check(`${deviceName}: PIN errado avisa e permite tentar de novo`, await until(() => /PIN incorreto/.test(document.querySelector('.wyd-pin-message').textContent))
    && !await page.isDisabled('.wyd-pin-keys button[aria-label="7"]'));
  await type('7391');
  await page.tap(ok);
  await page.evaluate(() => { login.lock = 0; login.message = 'Conta bloqueada.'; });
  check(`${deviceName}: aviso do servidor tem prioridade`, await until(() => document.querySelector('.wyd-pin-message').textContent === 'Conta bloqueada.'), await msg());
  await type('4826');
  await page.tap(ok);
  await page.evaluate(() => { login.message = ''; login.lock = 1; });
  check(`${deviceName}: PIN aceito fecha o teclado`, await closed() && await page.evaluate(() => !document.documentElement.hasAttribute('data-pin')));
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, clientEvidence, clientProbe(), location.href]));
  check(`${deviceName}: o PIN não fica guardado`, !/739158|7391|4826/.test(stored));

  await page.evaluate(() => { login.lock = 0; });
  await open();
  await type('12');
  await page.evaluate(() => { login.box = 9; });
  const under = await closed();
  await page.evaluate(() => { login.box = 0; });
  check(`${deviceName}: caixa do jogo não fica escondida e o PIN parcial some`, under && await open() && await dots() === 0);
  await page.tap('.wyd-pin-original');
  await sleep(600);
  const kept = await page.locator('#wyd-pin').isHidden();
  await page.evaluate(() => { login.state = 7; });
  await sleep(600);
  await page.evaluate(() => { login.state = 5; });
  check(`${deviceName}: teclado original disponível até o próximo login`, kept && await open() && errors.length === 0, errors.join());
  await context.close();
}

// 12e. Seleção de personagem (ADR 029).
for (const deviceName of phones('select')) {
  console.log(`\n# seleção de personagem — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: view, screen: view });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(() => { window.fakeLogin = window.fakeSelect = true; });
  await page.goto(base);
  await ready(page);
  const until = async (fn, arg) => {
    for (let i = 0; i < 100; i++) {
      if (await page.evaluate(fn, arg)) return true;
      await sleep(50);
    }
    return false;
  };
  const open = () => until(() => !document.getElementById('wyd-select').hidden);
  const closed = () => until(() => document.getElementById('wyd-select').hidden);
  const log = () => page.evaluate(() => sel.log.splice(0).join(' '));
  const msg = t => until(x => document.querySelector('.wyd-select-message').textContent.includes(x), t);
  const slots = '.wyd-select-list:not([hidden]) .wyd-select-item';
  const main = '.wyd-select-right > .wyd-select-main';
  const shot = async n => { if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-select-${n}-${deviceName.replace(/\s/g, '')}.png` }); };
  const layout = () => page.evaluate(() => {
    const box = n => n.getBoundingClientRect();
    const seen = [...document.querySelectorAll('.wyd-select button, .wyd-select input')].filter(n => n.offsetParent).map(box);
    const [l, r] = ['left', 'right'].map(x => document.querySelector('.wyd-select-' + x));
    const hud = [...document.querySelectorAll('.wyd-hud-top .wyd-hud-btn')].filter(n => n.offsetParent).map(box);
    return { h: Math.min(...seen.map(b => b.height)), inside: seen.every(b => b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth),
      fit: [l, r].every(x => x.scrollHeight <= x.clientHeight + 1 && x.scrollWidth <= x.clientWidth)
        && [...r.querySelectorAll('dd')].every(n => n.scrollWidth <= n.clientWidth && box(n).right <= box(r).right - 8), middle: Math.round(box(r).left - box(l).right),
      hud: hud.every(b => b.left >= box(l).right && b.right <= box(r).left), esc: getComputedStyle(document.querySelector('.wyd-hud-system')).display };
  });
  const good = s => s.h >= 44 && s.inside && s.fit && s.middle >= 180 && s.hud && s.esc === 'none';

  await page.evaluate(() => { login.state = 5; login.lock = 0; });
  await until(() => !document.getElementById('wyd-pin').hidden);
  check(`${deviceName}: espera o PIN`, await page.locator('#wyd-select').isHidden() && await log() === '');
  await page.evaluate(() => { login.lock = 1; });
  check(`${deviceName}: aparece depois do PIN`, await open() && await page.locator('#wyd-pin').isHidden());
  const names = await page.locator(slots).allTextContents();
  check(`${deviceName}: lista os quatro espaços`, names.join('|') === 'AventuraTransKnight · Nível 119|+ Criar personagemEspaço vazio|ArqueiraHuntress · Nível 10|+ Criar personagemEspaço vazio', names.join('|'));
  const right = await page.locator('.wyd-select-right').innerText();
  check(`${deviceName}: atributos do personagem escolhido`, ['Aventura', 'Armia', '210', '12.345', 'Confiança', 'Espada Mágica', '255', '1.234.567', '4.611.686.018.427.387.904'].every(t => right.includes(t)), right.replace(/\s+/g, ' '));
  await log();
  await page.evaluate(() => { sel.camera = false; });
  check(`${deviceName}: aproxima a câmera quando a abertura termina`, await until(() => sel.picked === 0));
  for (const h of [view.height, 285]) {
    await page.setViewportSize({ width: h === 285 ? 667 : view.width, height: h });
    await sleep(150);
    const s = await layout();
    check(`${deviceName}: lista e atributos cabem, com o meio livre (altura ${h})`, good(s), JSON.stringify(s));
    await shot(h);
  }
  await page.setViewportSize(view);

  await log();
  await page.locator(slots).nth(2).tap();
  check(`${deviceName}: tocar troca de personagem`, await log() === 'pick:2' && await page.locator('.wyd-select h2').textContent() === 'Arqueira'
    && await page.locator('.wyd-select-list:not([hidden]) .wyd-select-on b').textContent() === 'Arqueira');
  await page.evaluate(() => { sel.notReady = true; });
  await page.tap(main);
  const refusedLocal = await msg('ainda não está pronto') && !await page.isDisabled(main);
  await page.evaluate(() => { sel.notReady = false; });
  await log();
  await page.tap(main);
  check(`${deviceName}: conecta uma vez e trava à espera`, refusedLocal && await log() === 'enter:2' && await page.isDisabled(main)
    && await page.textContent(main) === 'Conectando…' && await page.locator(slots).first().isDisabled());
  await page.evaluate(() => { login.message = 'Falha ao entrar.'; });
  check(`${deviceName}: recusa do servidor aparece e libera`, await msg('Falha ao entrar.') && !await page.isDisabled(main));
  await page.evaluate(() => { login.message = ''; });

  await page.locator(slots).nth(1).tap();
  check(`${deviceName}: espaço vazio abre a criação`, await until(() => sel.view === 2) && await page.locator('#wyd-char-name').isVisible()
    && await page.locator(slots).count() === 4 && await until(() => sel.picked === 0));
  for (const h of [view.height, 285]) {
    await page.setViewportSize({ width: h === 285 ? 667 : view.width, height: h });
    await sleep(150);
    const s = await layout();
    check(`${deviceName}: criação cabe na tela (altura ${h})`, good(s), JSON.stringify(s));
    await shot('criar-' + h);
  }
  // Teclado aberto no Android: a página encolhe.
  await page.setViewportSize({ width: view.width, height: 180 });
  await sleep(150);
  const kb = await page.evaluate(() => ['#wyd-char-name', '.wyd-select-form .wyd-select-main'].every(q => document.querySelector(q).getBoundingClientRect().bottom <= innerHeight));
  check(`${deviceName}: nome e Criar visíveis com o teclado aberto`, kb);
  await page.setViewportSize(view);
  await log();
  await page.locator(slots).nth(3).tap();
  await page.fill('#wyd-char-name', 'não');
  await page.tap('.wyd-select-form .wyd-select-main');
  check(`${deviceName}: nome inválido não é enviado`, await msg('4 a 12 letras') && await log() === 'pick:3');
  await page.fill('#wyd-char-name', 'Nova-01');
  await page.tap('.wyd-select-form .wyd-select-main');
  const sentOnce = await log();
  await page.evaluate(() => { login.message = 'Falha ao criar.'; });
  check(`${deviceName}: nome recusado pelo servidor permite outro`, sentOnce === 'create:3:Nova-01' && await msg('Falha ao criar.') && !await page.isDisabled('.wyd-select-form .wyd-select-main'));
  await page.evaluate(() => { login.message = ''; });
  await page.tap('.wyd-select-form .wyd-select-main');
  await page.evaluate(() => { sel.chars[1] = { name: 'Nova-01', cls: 3, level: 0, exp: '0' }; sel.go(1); });
  check(`${deviceName}: criado volta para a lista já escolhido`, await until(() => document.querySelector('.wyd-select-on b')?.textContent === 'Nova-01') && await until(() => sel.picked === 1)
    && await page.isEnabled(main));

  await page.tap('text=Voltar ao login');
  const under = await closed();
  await page.evaluate(() => { login.box = 0; });
  check(`${deviceName}: a confirmação de saída do jogo fica visível`, under && await open());
  const flashes = await page.evaluate(() => sel.flashes);
  await page.evaluate(() => sel.go(1));
  await sleep(200);
  check(`${deviceName}: os painéis originais não piscam`, await page.evaluate(() => sel.flashes) === flashes);
  await log();
  await page.tap('text=Excluir ou tela original');
  const back = await closed() && /hidden:0$/.test(await log());
  await sleep(500);
  const kept = await page.locator('#wyd-select').isHidden() && await page.evaluate(() => sel.hidden === 0);
  await page.evaluate(() => { login.state = 7; });
  await sleep(600);
  await page.evaluate(() => { login.state = 5; });
  check(`${deviceName}: tela original disponível até o próximo login`, back && kept && await open());
  check(`${deviceName}: lembra o último espaço usado`, await page.locator('.wyd-select-list:not([hidden]) .wyd-select-on b').textContent() === 'Arqueira');
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, clientEvidence.probe, clientProbe()]));
  check(`${deviceName}: nomes de personagens não ficam guardados`, !/Arqueira|Nova-01/.test(stored));

  await page.evaluate(() => { sel.chars = [null, null, null, null]; });
  check(`${deviceName}: conta sem personagem convida a criar`, await until(() => /Nenhum personagem/.test(document.querySelector('.wyd-select h2').textContent)) && await page.locator(main).isHidden());
  await page.evaluate(() => { login.state = 0; });
  check(`${deviceName}: some ao entrar no jogo`, await closed() && await page.evaluate(() => !document.documentElement.hasAttribute('data-select')) && errors.length === 0, errors.join());
  await context.close();
}

// 12d. Ataque automático (ADR 028).
for (const deviceName of phones('bag')) {
  console.log(`\n# inventário — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: view, screen: view });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await ready(page);
  await page.evaluate(() => { window.fakeInField = true; vit.score = [640, 1280, 90, 400, 119, 1234567]; });
  await sleep(600);
  const inv = '.wyd-hud-btn[title="Inventário (I)"]';
  const cell = i => page.locator('#wyd-bag .wyd-bag-cell').nth(i).tap();
  const press = label => page.locator('#wyd-bag button:visible', { hasText: new RegExp(`^${label}$`) }).tap();
  const shown = () => page.locator('#wyd-bag').isVisible();
  const log = () => page.evaluate(() => bag.log.splice(0).join());
  const buttons = () => page.evaluate(() => [...document.querySelectorAll('#wyd-bag .wyd-bag-right button')].filter(b => b.offsetWidth).map(b => b.textContent).join());
  const note = () => page.locator('#wyd-bag .wyd-bag-note').textContent();
  const shot = n => process.env.MOBILE_SHOT && page.screenshot({ path: `${process.env.MOBILE_SHOT}-bag-${n}-${deviceName.replace(/\s/g, '')}.png` });
  await page.evaluate(() => { fake.keys.length = 0; fake.mouse.length = 0; });
  await page.tap(inv);
  await sleep(200);
  let s = await page.evaluate(() => ({ keys: fake.keys.length, mouse: fake.mouse.length, coin: document.querySelector('#wyd-bag .wyd-bag-coin').textContent,
    off: [...document.querySelectorAll('#wyd-bag .wyd-bag-tab')].filter(b => b.offsetWidth).map(b => b.disabled).join(),
    first: document.querySelector('#wyd-bag .wyd-bag-cell').textContent, refine: document.querySelectorAll('#wyd-bag .wyd-bag-cell')[6].textContent,
    art: document.querySelector('#wyd-bag .wyd-bag-cell canvas').width }));
  check(`${deviceName}: o botão abre a bolsa sem mandar nada ao jogo`, await shown() && s.keys === 0 && s.mouse === 0, JSON.stringify(s));
  check(`${deviceName}: ícone, quantidade, refino, gold e páginas bloqueadas`, s.art === 35 && s.first === '25' && s.refine === '+9'
    && s.coin === 'Gold: 1.234.567' && s.off === 'false,false,true,true,false', JSON.stringify(s));
  await cell(0);
  s = await page.evaluate(() => ({ name: document.querySelector('#wyd-bag h3').textContent, lines: [...document.querySelectorAll('#wyd-bag .wyd-bag-lines p')].map(p => [p.textContent, p.style.color]) }));
  check(`${deviceName}: descrição do jogo, com acento e cor legível`, s.name === 'Poção de Cura' && s.lines[0][0] === 'Recupera HP'
    && s.lines[0][1] === 'rgb(255, 255, 170)' && s.lines[1][1] === '', JSON.stringify(s));
  check(`${deviceName}: poção tem usar, descartar e atalhos`, await buttons() === '✕,Q,W,E,Usar,Descartar', await buttons());
  await press('W');
  s = await page.evaluate(() => [...document.querySelectorAll('#wyd-bag .wyd-bag-row button')].filter(b => b.offsetWidth && b.getAttribute('aria-pressed') === 'true').map(b => b.textContent).join());
  check(`${deviceName}: poção vai para o atalho W`, await log() === 'quick1:0:400' && s.includes('W') && await note() === 'Colocado no atalho W.', s);
  await shot('pocao');
  await press('Usar');
  await page.locator('#wyd-bag .wyd-bag-main', { hasText: 'Usar' }).tap({ force: true });
  check(`${deviceName}: usar envia uma vez até a resposta`, await log() === 'use:0:400');
  await page.evaluate(() => { bag.items['1:0'][1] = 24; });
  await sleep(250);
  s = await page.evaluate(() => document.querySelector('#wyd-bag .wyd-bag-cell').textContent);
  await press('Usar');
  check(`${deviceName}: com a resposta, atualiza e libera`, s === '24' && await log() === 'use:0:400', s);
  await sleep(1900);
  check(`${deviceName}: sem resposta, avisa`, /Nada mudou/.test(await note()), await note());

  await press('Descartar');
  s = await page.locator('#wyd-bag .wyd-bag-ask p').textContent();
  await shot('descartar');
  check(`${deviceName}: descartar pergunta antes`, s === 'Descartar Poção de Cura (24 unidades)? Não dá para desfazer.' && await log() === '', s);
  await press('Cancelar');
  check(`${deviceName}: cancelar não envia`, await log() === '' && await buttons() === '✕,Q,W,E,Usar,Descartar');
  await press('Descartar');
  await press('Descartar');
  check(`${deviceName}: confirmar descarta o item mostrado`, await log() === 'discard:0:400');
  await page.evaluate(() => { delete bag.items['1:0']; });
  await sleep(250);
  check(`${deviceName}: item que saiu fecha a descrição`, await page.locator('#wyd-bag h3').textContent() === 'Toque em um item' && await buttons() === '✕');

  await cell(6);
  check(`${deviceName}: espada tem equipar e descartar`, await buttons() === '✕,Equipar,Descartar', await buttons());
  for (const h of [view.height, 285]) {
    await page.setViewportSize({ width: h === 285 ? 667 : view.width, height: h });
    await sleep(200);
    s = await page.evaluate(() => {
      const b = document.querySelector('#wyd-bag .wyd-bag-box').getBoundingClientRect(), all = [...document.querySelectorAll('#wyd-bag button')].filter(x => x.offsetWidth).map(x => x.getBoundingClientRect());
      return { in: b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth, small: all.filter(r => r.width < 40 || r.height < 40).length,
        out: all.filter(r => r.bottom > b.bottom || r.right > b.right || r.top < b.top).length, b: [b.width, b.height] };
    });
    check(`${deviceName}: cabe na tela, com alvos de toque (altura ${h})`, s.in && s.small === 0 && s.out === 0, JSON.stringify(s));
    await shot(`espada-${h}`);
  }
  await page.setViewportSize(view);
  await page.evaluate(() => { bag.result = -2; });
  await press('Equipar');
  check(`${deviceName}: requisito não atendido aparece`, /não pode equipar/.test(await note()) && await log() === 'equip:6:1100', await note());
  await page.evaluate(() => { bag.result = 0; bag.message = 'Aguarde.'; });
  await press('Equipar');
  check(`${deviceName}: recusa mostra o aviso do jogo`, await note() === 'Aguarde.' && await log() === 'equip:6:1100', await note());

  await page.evaluate(() => { bag.result = 1; bag.message = ''; });
  await press('2');
  await cell(5);
  check(`${deviceName}: item em troca não tem ações`, await buttons() === '✕', await buttons());
  await press('Equipados');
  await sleep(150);
  await shot('equipados');
  s = await page.evaluate(() => [...document.querySelectorAll('#wyd-bag .wyd-bag-cell')].filter(b => b.offsetWidth).map(b => b.querySelector('canvas').offsetWidth ? 'ícone' : b.textContent).join());
  check(`${deviceName}: espaços vazios mostram o nome, sem quadro por cima`, s.startsWith('ícone,Peito,Calça') && s.endsWith('Montaria,ícone'), s);
  await cell(0);
  s = await buttons();
  await press('Retirar');
  check(`${deviceName}: equipado pode ser retirado, sem descarte`, s === '✕,Retirar' && await log() === 'unequip:1:1200', s);
  await cell(14);
  check(`${deviceName}: capa não tem retirar`, await buttons() === '✕', await buttons());

  await page.evaluate(() => { bag.box = 883; });
  await sleep(250);
  check(`${deviceName}: caixa do jogo não fica escondida`, !await shown());
  await page.evaluate(() => { bag.box = 0; fake.keys.length = 0; });
  await page.tap(inv);
  await press('Janela original');
  s = await page.evaluate(() => JSON.stringify(fake.keys));
  check(`${deviceName}: janela original continua disponível`, !await shown() && s === JSON.stringify([[WM.KEYDOWN, 0x49], [WM.CHAR, 0x69], [WM.KEYUP, 0x49]]), s);
  await page.tap(inv);
  await page.tap('#wyd-bag .wyd-bag-close');
  check(`${deviceName}: fechar e sem erros de página`, !await shown() && errors.length === 0, errors.join(' | '));
  await context.close();
}

for (const deviceName of phones('counter')) {
  console.log(`\n# loja e banco — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: view, screen: view });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await ready(page);
  const inv = '.wyd-hud-btn[title="Inventário (I)"]';
  const cell = i => page.locator('#wyd-bag .wyd-bag-cell').nth(i).tap();
  const press = label => page.locator('#wyd-bag button:visible', { hasText: new RegExp(`^${label}$`) }).last().tap();
  const shown = () => page.locator('#wyd-bag').isVisible();
  const log = () => page.evaluate(() => bag.log.splice(0).join());
  const texts = q => page.evaluate(q => [...document.querySelectorAll(q)].filter(b => b.offsetWidth).map(b => b.textContent).join(), q);
  const actions = () => texts('#wyd-bag .wyd-bag-right button');
  const note = () => page.locator('#wyd-bag .wyd-bag-note').textContent();
  const open = async (counter, panels) => { await page.evaluate(([c, p]) => { bag.counter = c; world.panels = p; }, [counter, panels]); await sleep(250); };
  const shot = n => process.env.MOBILE_SHOT && page.screenshot({ path: `${process.env.MOBILE_SHOT}-counter-${n}-${deviceName.replace(/\s/g, '')}.png` });
  const fits = async what => {
    // 852x393: iPhone com entalhe (notch() reserva as margens dele).
    for (const [w, h] of [[view.width, view.height], [852, 393], [667, 285]]) {
      await page.setViewportSize({ width: w, height: h });
      await notch(page, w === 852);
      await sleep(200);
      const s = await page.evaluate(() => {
        const box = document.querySelector('#wyd-bag .wyd-bag-box').getBoundingClientRect(), grid = document.querySelector('#wyd-bag .wyd-bag-grid');
        const all = [...document.querySelectorAll('#wyd-bag button')].filter(x => x.offsetWidth);
        const rects = all.filter(x => !grid.contains(x)).map(x => x.getBoundingClientRect());
        return { in: box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth,
          small: all.map(x => x.getBoundingClientRect()).filter(r => r.width < 40 || r.height < 40).length,
          out: rects.filter(r => r.bottom > box.bottom || r.right > box.right || r.top < box.top).length,
          over: rects.filter((r, i) => rects.some((q, j) => j > i && r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1)).length };
      });
      check(`${deviceName}: ${what} cabe na tela, sem sobrepor (${w}x${h})`, s.in && !s.small && !s.out && !s.over, JSON.stringify(s));
      await shot(`${what}-${h}`);
    }
    await page.setViewportSize(view);
    await sleep(100);
  };
  const SHOP = 1 << 3 | 1 << 7, BANK = 1 << 4 | 1 << 7;
  await page.evaluate(() => { window.fakeInField = true; vit.score = [640, 1280, 90, 400, 119, 1000]; });
  await sleep(400);

  // Loja.
  await open(1, SHOP);
  check(`${deviceName}: a loja abre a tela sozinha, com abas e 27 espaços`, await shown() && await texts('#wyd-bag .wyd-bag-tab') === 'Loja,Bolsa'
    && await page.locator('#wyd-bag .wyd-bag-cell:visible').count() === 27, await texts('#wyd-bag .wyd-bag-tab'));
  await cell(0);
  const whole = q => page.evaluate(q => {
    const g = document.querySelector(q).getBoundingClientRect();
    return [...document.querySelectorAll(`${q} button`)].filter(b => b.offsetWidth).map(b => b.getBoundingClientRect()).filter(r => r.bottom > g.bottom + 1 || r.right > g.right + 1).length;
  }, q);
  const cuts = [];
  for (const [w, h] of [[view.width, view.height], [852, 393], [667, 285]]) {
    await page.setViewportSize({ width: w, height: h });
    await notch(page, w === 852);
    await sleep(200);
    cuts.push(await whole('#wyd-bag .wyd-bag-grid'));
  }
  await notch(page, false);
  await page.setViewportSize(view);
  check(`${deviceName}: os 27 itens da loja aparecem inteiros, sem rolar`, cuts.join() === '0,0,0', cuts.join());
  check(`${deviceName}: item à venda mostra o preço do jogo e só Comprar`, await texts('#wyd-bag .wyd-bag-price') === 'Preço : 105 (Imposto:5%)'
    && await texts('#wyd-bag .wyd-bag-lines p') === 'Recupera HP' && await actions() === '✕,Comprar', await actions());
  await fits('loja');
  await press('Comprar');
  await page.locator('#wyd-bag .wyd-bag-main', { hasText: 'Comprar' }).tap({ force: true });
  check(`${deviceName}: comprar envia uma vez até a resposta`, await log() === 'buy:0:400' && await note() === '');
  await page.evaluate(() => { bag.items['1:1'] = [400, 1, 0, 5, 'x', []]; vit.score[5] = 895; });
  await sleep(250);
  check(`${deviceName}: com o item na bolsa, confirma e permite outra compra`, await note() === 'Comprado.' && await texts('#wyd-bag .wyd-bag-coin') === 'Gold: 895'
    && !await page.locator('#wyd-bag .wyd-bag-main', { hasText: 'Comprar' }).isDisabled(), await note());
  await press('Comprar');
  await page.evaluate(() => { bag.message = 'Gold insuficiente.'; });
  await sleep(1900);
  check(`${deviceName}: recusa do servidor aparece`, await log() === 'buy:0:400' && await note() === 'Gold insuficiente.', await note());
  await page.evaluate(() => { bag.message = ''; bag.result = -1; });
  await sleep(250);
  await press('Comprar');
  check(`${deviceName}: bolsa cheia avisa`, await note() === 'Não há espaço na bolsa.' && await log() === 'buy:0:400');
  await page.evaluate(() => { bag.result = 1; });
  await cell(26);
  check(`${deviceName}: a lista rola até o último item`, await texts('#wyd-bag h3') === 'Machado');

  await press('Bolsa');
  await cell(0);
  const sellActions = await actions();
  await press('Vender');
  let s = await texts('#wyd-bag .wyd-bag-ask p');
  check(`${deviceName}: vender pergunta antes, sem usar nem descartar`, sellActions === '✕,Vender' && s === 'Vender Poção de Cura (25 unidades)?' && await log() === '', `${sellActions} ${s}`);
  await press('Cancelar');
  await press('Vender');
  await page.locator('#wyd-bag .wyd-bag-ask .wyd-bag-danger').tap();
  check(`${deviceName}: confirmar vende o item mostrado`, await log() === 'sell:0:400');
  await page.evaluate(() => { delete bag.items['1:0']; });
  await sleep(250);
  check(`${deviceName}: vendido fecha a descrição`, await note() === 'Vendido.' && await texts('#wyd-bag h3') === 'Toque em um item', await note());

  await page.evaluate(() => { fake.keys.length = 0; });
  await press('Janela original');
  await sleep(250);
  const away = !await shown();
  await page.tap(inv);
  check(`${deviceName}: janela original fica à vista e o botão da bolsa volta`, away && await shown() && await page.evaluate(() => fake.keys.length === 0 && bag.log.length === 0));
  await page.evaluate(() => { bag.box = 883; });
  await sleep(250);
  const hidden = !await shown();
  await page.evaluate(() => { bag.box = 0; });
  await sleep(250);
  check(`${deviceName}: caixa do jogo aparece e depois a loja volta`, hidden && await shown());
  await page.tap('#wyd-bag .wyd-bag-close');
  await sleep(250);
  check(`${deviceName}: fechar fecha também a loja do jogo`, await log() === 'close' && !await shown());

  // Banco.
  await open(2, BANK);
  check(`${deviceName}: o banco abre com três páginas e 40 espaços`, await shown() && await texts('#wyd-bag .wyd-bag-tab') === 'Banco,Bolsa,1,2,3'
    && await page.locator('#wyd-bag .wyd-bag-cell:visible').count() === 40 && await actions() === '✕,Guardar gold,Retirar gold', await actions());
  await fits('banco');
  await page.setViewportSize({ width: 852, height: 393 });
  await notch(page, true);
  await sleep(300);
  const bankCut = await whole('#wyd-bag .wyd-bag-grid');
  await notch(page, false);
  await page.setViewportSize({ width: 667, height: 285 });
  await sleep(200);
  const more = page.locator('#wyd-bag .wyd-more');
  const from = [await more.textContent(), await whole('#wyd-bag .wyd-bag-grid')];
  // Arraste de verdade: o toque do Playwright rolaria a lista sozinho.
  const g = await page.locator('#wyd-bag .wyd-bag-grid').boundingBox();
  const cdp = await context.newCDPSession(page);
  const finger = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: g.x + 60, y }] });
  await finger('touchStart', g.y + 130);
  for (let i = 1; i <= 10; i++) { await finger('touchMove', g.y + 130 - 8 * i); await sleep(16); }
  await finger('touchEnd');
  await sleep(300);
  const dragged = await page.evaluate(() => document.querySelector('#wyd-bag .wyd-bag-grid').scrollTop);
  for (let i = 0; i < 5 && await more.textContent() === '▼'; i++) { await more.tap(); await sleep(200); }
  const to = [await more.textContent(), await whole('#wyd-bag .wyd-bag-grid')];
  await more.tap();
  check(`${deviceName}: banco inteiro na tela; na menor, arrasta ou usa o botão`, bankCut === 0 && from[0] === '▼' && from[1] > 0 && dragged > 20
    && to.join() === '▲,0' && await page.evaluate(() => document.querySelector('#wyd-bag .wyd-bag-grid').scrollTop) === 0, JSON.stringify({ bankCut, from, dragged, to }));
  await page.setViewportSize(view);
  await sleep(200);
  await cell(0);
  s = await actions();
  await press('Retirar');
  check(`${deviceName}: retirar do banco`, s === '✕,Retirar' && await log() === 'store3:0:1400', s);
  await page.evaluate(() => { bag.items['1:2'] = bag.items['3:0']; delete bag.items['3:0']; });
  await sleep(250);
  check(`${deviceName}: retirado avisa onde está`, await note() === 'Está na bolsa.', await note());
  await press('3');
  await cell(39);
  await press('Retirar');
  check(`${deviceName}: último espaço da página 3`, await log() === 'store3:119:401');
  await press('Bolsa');
  await cell(6);
  s = await actions();
  await page.evaluate(() => { bag.result = -1; });
  await press('Guardar');
  check(`${deviceName}: guardar com o banco cheio avisa`, s === '✕,Guardar' && await log() === 'store1:6:1100' && await note() === 'Não há espaço no banco.', await note());
  await page.evaluate(() => { bag.result = 1; });

  await press('Gold');
  s = await texts('#wyd-bag .wyd-bag-lines p');
  await press('Guardar gold');
  for (const k of ['0', '2', '5', '000']) await press(k);
  check(`${deviceName}: gold não passa do que há na bolsa`, s === 'Na bolsa: 895,No banco: 5.000' && await texts('#wyd-bag .wyd-bag-value') === '895', `${s} ${await texts('#wyd-bag .wyd-bag-value')}`);
  await fits('gold');
  await press('⌫');
  await page.locator('#wyd-bag .wyd-bag-gold .wyd-bag-main').tap();
  check(`${deviceName}: guardar gold envia o valor`, await log() === 'gold:0:89');
  await page.evaluate(() => { vit.score[5] -= 89; bag.bank += 89; });
  await sleep(250);
  check(`${deviceName}: saldos novos aparecem`, await note() === 'Gold guardado.' && await texts('#wyd-bag .wyd-bag-lines p') === 'Na bolsa: 806,No banco: 5.089', await note());
  await press('Retirar gold');
  await press('Tudo');
  await page.locator('#wyd-bag .wyd-bag-gold .wyd-bag-main').tap();
  check(`${deviceName}: retirar tudo`, await log() === 'gold:1:5089');

  // O jogo fechou a janela; a bolsa comum volta ao normal.
  await open(0, 0);
  const gone = !await shown();
  await page.tap(inv);
  check(`${deviceName}: o jogo fecha o banco e a bolsa volta ao normal`, gone && await texts('#wyd-bag .wyd-bag-tab') === '1,2,3,4,Equipados'
    && await page.locator('#wyd-bag .wyd-bag-cell:visible').count() === 15 && errors.length === 0, errors.join(' | '));
  await context.close();
}

for (const deviceName of phones('hero')) {
  console.log(`\n# personagem e skills — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: view, screen: view });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await ready(page);
  const hudBtn = t => page.tap(`.wyd-hud-btn[title="${t}"]`);
  const press = label => page.locator('.wyd-hero button:visible', { hasText: new RegExp(`^${label}$`) }).tap();
  const plus = name => page.locator(`.wyd-hero-plus[aria-label="Mais ${name}"]`);
  const shown = () => page.locator('#wyd-hero').isVisible();
  const log = () => page.evaluate(() => hero.log.splice(0).join());
  const texts = q => page.evaluate(q => [...document.querySelectorAll(q)].filter(b => b.offsetWidth).map(b => b.textContent).join(), q);
  const note = () => page.locator('.wyd-hero-note').textContent();
  const shot = n => process.env.MOBILE_SHOT && page.screenshot({ path: `${process.env.MOBILE_SHOT}-hero-${n}-${deviceName.replace(/\s/g, '')}.png` });
  const fits = async what => {
    // 852x393: iPhone com entalhe (notch() reserva as margens dele).
    for (const [w, h] of [[view.width, view.height], [852, 393], [667, 285]]) {
      await page.setViewportSize({ width: w, height: h });
      await notch(page, w === 852);
      await sleep(200);
      const s = await page.evaluate(() => {
        const box = document.querySelector('.wyd-hero-box').getBoundingClientRect();
        const all = [...document.querySelectorAll('.wyd-hero button')].filter(x => x.offsetWidth);
        const rects = all.filter(x => !x.closest('.wyd-hero-list, .wyd-hero-stats')).map(x => x.getBoundingClientRect());
        const detail = document.querySelector('.wyd-hero-detail');
        return { in: box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth,
          small: all.map(x => x.getBoundingClientRect()).filter(r => r.width < 40 || r.height < 40).length,
          out: rects.filter(r => r.bottom > box.bottom || r.right > box.right || r.top < box.top).length,
          detail: !detail.offsetWidth || detail.offsetHeight >= 36,
          over: rects.filter((r, i) => rects.some((q, j) => j > i && r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1)).length };
      });
      check(`${deviceName}: ${what} cabe na tela, sem sobrepor (${w}x${h})`, s.in && !s.small && !s.out && !s.over && s.detail, JSON.stringify(s));
      await shot(`${what}-${h}`);
    }
    await page.setViewportSize(view);
    await sleep(100);
  };
  await page.evaluate(() => { window.fakeInField = true; vit.score = [640, 1280, 90, 400, 119, 1000, 0b1000000101, 0]; fake.keys.length = 0; });
  await sleep(500);

  // Pontos.
  await hudBtn('Personagem (C)');
  await sleep(200);
  let s = await texts('.wyd-hero-stat');
  check(`${deviceName}: o botão abre a tela sem tecla, com atributos e maestrias`, await shown() && await page.evaluate(() => fake.keys.length === 0)
    && s === 'Força45+,Inteligência12+,Destreza30+,Constituição28+,Magia10/20+,Magia Negra0/60+,Magia Especial19/20+,Magia Branca5/60+', s);
  s = await texts('.wyd-hero-facts');
  check(`${deviceName}: classe, nível e atributos de combate do jogo`, s.startsWith('Foema, nível 120Dano 120Dano da skill 340Defesa 88'), s);
  await plus('Força').tap();
  await plus('Destreza').tap();
  await plus('Magia Especial').tap();
  s = `${await log()}|${await texts('.wyd-hero-stat i')}|${await texts('.wyd-hero-free')}`;
  check(`${deviceName}: + só marca; maestria para no limite`, s === '| +1, +1, +1|Atributos: 3 pontos,Maestrias: 2 pontos'
    && await plus('Magia Especial').isDisabled() && await note() === 'Não dá para desfazer depois de confirmar.', s);
  await fits('pontos');
  await press('Desfazer');
  check(`${deviceName}: desfazer tira a última marca`, await texts('.wyd-hero-stat i') === ' +1, +1' && await texts('.wyd-hero-free') === 'Atributos: 3 pontos,Maestrias: 3 pontos');
  await press('Confirmar 2');
  s = await log();
  await sleep(300);
  check(`${deviceName}: envia um ponto e espera a resposta`, s === 'spend:0' && await log() === '' && await texts('.wyd-hero-foot button') === 'Desfazer,Parar (0 de 2)', s);
  await page.evaluate(() => { hero.points[0]--; hero.points[3]++; });
  await sleep(250);
  s = await log();
  await page.evaluate(() => { hero.points[0]--; hero.points[5]++; });
  await sleep(250);
  check(`${deviceName}: segue na ordem e termina`, s === 'spend:2' && await note() === 'Pontos aplicados.' && (await texts('.wyd-hero-stat')).startsWith('Força46+,Inteligência12+,Destreza31+'), `${s} ${await note()}`);
  await plus('Força').tap();
  await plus('Força').tap();
  await press('Confirmar 2');
  await sleep(1900);
  check(`${deviceName}: sem resposta, para sem repetir`, await log() === 'spend:0' && (await note()).startsWith('O servidor não aceitou') && await texts('.wyd-hero-stat i') === '', await note());
  await page.evaluate(() => { hero.points[0] = 301; });
  await sleep(250);
  s = await texts('.wyd-hero-free');
  await plus('Constituição').tap();
  await plus('Constituição').tap();
  check(`${deviceName}: 300 pontos ou mais gastam 100 por toque, avisado antes`, s.startsWith('Atributos: 301 pontos, 100 por toque') && await texts('.wyd-hero-stat i') === ' +101', `${s} ${await texts('.wyd-hero-stat i')}`);
  await press('Confirmar 101');
  await page.evaluate(() => { hero.points[0] -= 1; });
  await sleep(250);
  check(`${deviceName}: gasto diferente do previsto interrompe`, await log() === 'spend:3' && (await note()).startsWith('O servidor gastou 1 pontos em vez de 100'), await note());
  await page.evaluate(() => { hero.points[0] = 40; });
  await sleep(250);
  const box = await plus('Força').boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await sleep(1000);
  await page.mouse.up();
  await sleep(200);
  const held = Number((await texts('.wyd-hero-stat i')).trim());
  await sleep(300);
  check(`${deviceName}: segurar repete e soltar para`, held >= 3 && held <= 8 && Number((await texts('.wyd-hero-stat i')).trim()) === held && await log() === '', held);

  // Skills.
  await press('Skills');
  s = await texts('.wyd-hero-list h4');
  check(`${deviceName}: skills aprendidas em grupos e barra de 10`, s === 'Magia Branca,Magia Negra,Segunda classe' && await page.locator('.wyd-hero-list .wyd-hero-cell:visible').count() === 4
    && await page.locator('.wyd-hero-bar .wyd-hero-cell:visible').count() === 10, s);
  await page.tap('.wyd-hero-cell[aria-label="Skill 1"]:visible');
  check(`${deviceName}: descrição do jogo e o que fazer`, await texts('.wyd-hero h3') === 'Flecha Mágica' && await texts('.wyd-hero-lines p') === 'Alcance 5,Mana 10' && await note() === 'Toque no botão onde ela vai ficar.', await note());
  await fits('skills');
  await page.tap('.wyd-hero-cell[aria-label^="Botão 5,"]');
  check(`${deviceName}: skill vai para o botão tocado`, await log() === 'assign:0:5000:4' && await note() === 'Flecha Mágica no botão 5.', await note());
  await page.tap('.wyd-hero-cell[aria-label="Skill 3"]:visible');
  s = await note();
  await page.tap('.wyd-hero-cell[aria-label^="Botão 5,"]');
  check(`${deviceName}: passiva não vai para botão`, s.startsWith('Skill passiva') && await log() === '' && await texts('.wyd-hero h3') === 'Flecha Mágica', s);
  await press('Tirar do botão');
  check(`${deviceName}: tirar do botão`, await log() === 'unassign:4' && await note() === 'Botão liberado.');
  await press('Página 1 de 2');
  await page.tap('.wyd-hero-cell[aria-label="Skill 10"]:visible');
  await page.tap('.wyd-hero-cell[aria-label^="Botão 0,"]');
  check(`${deviceName}: segunda página da barra`, await log() === 'assign:9:5009:19');
  await press('Janela original');
  check(`${deviceName}: janela original de skills`, !await shown() && await page.evaluate(() => JSON.stringify(fake.keys)).then(k => k.includes('83')));

  // Classe com as 24 skills aprendidas.
  await page.evaluate(() => { for (let i = 0; i < 24; i++) bag.items["4:" + i] ??= [5000 + i, 0, 0, 0, "Skill", []]; });
  await hudBtn('Skills (S)');
  await sleep(200);
  s = await page.evaluate(() => {
    const g = document.querySelector('.wyd-hero-list').getBoundingClientRect();
    return [24, 25].map(n => [...document.querySelectorAll('.wyd-hero-list .wyd-hero-cell')].filter(b => b.offsetWidth).slice(0, n).filter(b => b.getBoundingClientRect().bottom > g.bottom + 1).length).join();
  });
  check(`${deviceName}: as 24 skills da classe inteiras; o resto tem botão`, s.startsWith('0,') && (s === '0,0' || await page.locator('.wyd-hero .wyd-more').isVisible()), s);
  await shot('skills-24');
  await page.tap('.wyd-hero-close');

  // Mestre de skills.
  await page.evaluate(() => { hero.master = true; world.panels = 1 << 6; });
  await sleep(250);
  check(`${deviceName}: o mestre abre a aba Aprender sozinha`, await shown() && await page.locator('.wyd-hero-list .wyd-hero-cell:visible').count() === 3
    && await note() === 'Pontos de skill: 10' && await page.locator('.wyd-hero-known:visible').count() === 1, await note());
  await page.tap('.wyd-hero-cell[aria-label="Skill 1, já aprendida"]');
  s = await texts('.wyd-hero-foot button');
  await page.tap('.wyd-hero-cell[aria-label="Skill 2"]:visible');
  check(`${deviceName}: custo à vista; já aprendida não oferece`, s === '' && await texts('.wyd-hero-cost') === 'Pontos : 4', s);
  await page.locator('.wyd-hero-foot .wyd-hero-main:visible').tap();
  s = `${await note()}|${await log()}`;
  check(`${deviceName}: aprender pergunta antes`, s === 'Aprender Cura? Não dá para desfazer.|', s);
  await fits('aprender');
  await press('Cancelar');
  await page.locator('.wyd-hero-foot .wyd-hero-main:visible').tap();
  await press('Confirmar');
  check(`${deviceName}: confirmar pede uma vez`, await log() === 'learn:1:5001' && await page.locator('.wyd-hero-foot .wyd-hero-main:visible').isDisabled());
  await page.evaluate(() => { vit.score[6] |= 2; hero.points[2] = 6; });
  await sleep(250);
  check(`${deviceName}: aprendida aparece marcada`, (await note()).startsWith('Skill aprendida.') && await page.locator('.wyd-hero-known:visible').count() === 2, await note());
  await page.tap('.wyd-hero-cell[aria-label="Skill 8"]:visible');
  await page.locator('.wyd-hero-foot .wyd-hero-main:visible').tap();
  check(`${deviceName}: 8ª skill avisa do gold e da exclusividade`, (await note()).includes('50.000.000'), await note());
  await press('✕');
  await sleep(250);
  check(`${deviceName}: fechar fecha também o mestre`, await log() === 'leave' && !await shown());
  await page.evaluate(() => { world.panels = 0; });
  await hudBtn('Skills (S)');
  await page.evaluate(() => { bag.box = 883; });
  await sleep(250);
  check(`${deviceName}: caixa do jogo esconde a tela`, !await shown() && errors.length === 0, errors.join(' | '));
  await context.close();
}

for (const deviceName of phones('auto')) {
  console.log(`\n# ataque automático — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: view, screen: view });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(() => {
    window.wake = { on: 0, asks: 0 };
    Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => ({ request: async () => {
      wake.on++; wake.asks++;
      const l = new EventTarget();
      l.release = async () => { wake.on--; l.dispatchEvent(new Event('release')); };
      return l;
    } }) });
  });
  const enter = async () => {
    await page.goto(base);
    await ready(page);
    await page.evaluate(() => { window.fakeInField = true; vit.score = [640, 1280, 90, 400, 119]; });
    await sleep(600);
  };
  const btn = '#wyd-auto-btn', go = '.wyd-auto-go';
  const pick = text => page.locator('.wyd-auto-choice button', { hasText: text }).tap();
  const auto = () => page.evaluate(() => world.auto.join());
  const visible = () => page.locator('#wyd-auto').isVisible();
  const shot = n => process.env.MOBILE_SHOT && page.screenshot({ path: `${process.env.MOBILE_SHOT}-auto-${n}-${deviceName.replace(/\s/g, '')}.png` });
  await enter();
  await page.tap(btn);
  check(`${deviceName}: Auto abre a configuração sem ligar nada`, await visible() && await auto() === '0,2,30,30');
  for (const mode of ['Físico', 'Mágico']) for (const h of [view.height, 285]) {
    await page.setViewportSize({ width: h === 285 ? 667 : view.width, height: h });
    await pick(mode);
    await sleep(100);
    const s = await page.evaluate(() => {
      const b = document.getElementById('wyd-auto'), r = b.getBoundingClientRect();
      const small = [...b.querySelectorAll('button')].map(x => x.getBoundingClientRect()).filter(x => x.width && (x.width < 40 || x.height < 40)).length;
      return { fit: b.scrollHeight <= b.clientHeight + 1 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight, small, sh: b.scrollHeight, ch: b.clientHeight };
    });
    check(`${deviceName}: painel ${mode} cabe na tela (altura ${h})`, s.fit && s.small === 0, JSON.stringify(s));
    await shot(`${mode === 'Físico' ? 'fisico' : 'magico'}-${h}`);
  }
  let arts = await page.evaluate(() => [...document.querySelectorAll('.wyd-auto-skills button')].map(b => b.classList.contains('wyd-auto-art')));
  check(`${deviceName}: painel mostra o ícone das skills da barra`, arts[0] && arts[1] && !arts[2], arts.join());
  await page.setViewportSize(view);
  await pick('Físico');
  await pick('Voltar');
  await page.tap('[aria-label="Poção de HP/MP abaixo de: aumentar"]');
  await page.tap('[aria-label="Ração da montaria abaixo de: aumentar"]');
  await page.evaluate(() => { world.autoLog.length = 0; });
  await page.tap(go);
  let s = await page.evaluate(() => ({ last: world.autoLog.at(-1).join(), pressed: document.getElementById('wyd-auto-btn').getAttribute('aria-pressed'), wake: wake.on, mouse: fake.mouse.length }));
  check(`${deviceName}: Iniciar configura e só depois liga`, await auto() === '1,1,60,40' && s.last === '0,1' && !await visible() && s.pressed === 'true', JSON.stringify(s));
  await sleep(100);
  check(`${deviceName}: tela fica acesa enquanto está ligado`, await page.evaluate(() => wake.on) === 1);
  await shot('ligado');
  await page.tap(btn);
  await sleep(100);
  check(`${deviceName}: o mesmo botão para na hora`, (await auto()).startsWith('0,') && !await visible() && await page.evaluate(() => wake.on) === 0);

  await enter();
  await page.tap(btn);
  await page.tap(go);
  check(`${deviceName}: lembra a configuração, sem ligar sozinho`, await auto() === '1,1,60,40');
  await page.evaluate(() => { world.auto[0] = 0; });
  await sleep(500);
  check(`${deviceName}: macro desligado pelo jogo atualiza o botão`, await page.textContent(btn) === 'Auto');

  // Mágico: slot 1 é de ataque, 2 é buff, 3 vazio.
  await page.tap(btn);
  await pick('Mágico');
  const off = await page.evaluate(() => [...document.querySelectorAll('.wyd-auto-skills button')].map(b => b.disabled ? 0 : 1).join(''));
  await page.evaluate(() => { fake.keys.length = 0; });
  await page.tap(go);
  check(`${deviceName}: mágico seleciona a skill de ataque e liga`, off === '1000000000' && await page.evaluate(() => world.slot) === 0 && (await auto()).startsWith('2,2,'), off);
  await page.evaluate(() => { world.slot = 1; });
  await sleep(500);
  check(`${deviceName}: depois de um buff volta para a skill de ataque`, await page.evaluate(() => world.slot) === 0);
  await page.evaluate(() => { window.fakeText = true; world.slot = 1; fake.keys.length = 0; });
  await sleep(500);
  check(`${deviceName}: com o chat aberto não digita o número da skill`, await page.evaluate(() => fake.keys.length) === 0);
  await page.evaluate(() => { window.fakeText = false; });
  await page.tap(btn);
  await page.evaluate(() => { Module._wyd_field_short_skill_aggressive = () => 0; });
  await page.tap(btn);
  await page.tap(go);
  check(`${deviceName}: sem skill de ataque avisa e não liga`, /skill de ataque/.test(await page.textContent('.wyd-auto-hint')) && (await auto()).startsWith('0,') && await visible());
  await page.evaluate(() => { window.fakeInField = false; });
  await sleep(500);
  check(`${deviceName}: sair do jogo fecha o painel`, !await visible() && errors.length === 0, errors.join());
  await context.close();
}

for (const deviceName of phones('social')) {
  console.log(`\n# grupo e troca — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: view, screen: view });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await ready(page);
  const hud = '.wyd-hud-btn[title="Grupo (P)"]';
  const visible = id => page.locator(id).isVisible();
  const press = (id, label) => page.locator(`${id} button:visible`, { hasText: new RegExp(`^${label}$`) }).first().tap();
  const log = () => page.evaluate(() => social.log.splice(0).join());
  const set = async (f, arg) => { await page.evaluate(f, arg); await sleep(300); };
  const texts = q => page.evaluate(q => [...document.querySelectorAll(q)].filter(b => b.offsetWidth).map(b => b.textContent).join('|'), q);
  const fits = async (id, what) => {
    for (const [w, h] of [[view.width, view.height], [852, 393], [667, 285]]) {
      await page.setViewportSize({ width: w, height: h });
      await notch(page, w === 852);
      await sleep(250);
      const s = await page.evaluate(id => {
        const root = document.querySelector(id), box = root.firstElementChild.getBoundingClientRect();
        const all = [...root.querySelectorAll('button')].filter(x => x.offsetWidth);
        const rects = all.filter(x => !x.closest('.wyd-social-list')).map(x => x.getBoundingClientRect());
        return { in: box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth,
          small: all.map(x => x.getBoundingClientRect()).filter(r => r.width < 39.5 || r.height < 39.5).length,
          out: rects.filter(r => r.bottom > box.bottom || r.right > box.right || r.top < box.top || r.left < box.left).length,
          over: rects.filter((r, i) => rects.some((q, j) => j > i && r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1)).length };
      }, id);
      check(`${deviceName}: ${what} cabe na tela, sem sobrepor (${w}x${h})`, s.in && !s.small && !s.out && !s.over, JSON.stringify(s));
      if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-social-${what.replace(/\s/g, '-')}-${h}-${deviceName.replace(/\s/g, '')}.png` });
    }
    await notch(page, false);
    await page.setViewportSize(view);
    await sleep(100);
  };
  await set(() => {
    window.fakeInField = true;
    vit.score = [640, 1280, 90, 400, 119, 1000];
    social.near = { 7: 'Eu', 21: 'Bruna', 22: 'Caio_Longe' };
    world.list = [{ id: 22, x: 110, y: 100, sx: 9, sy: 9 }, { id: 21, x: 102, y: 100, sx: 9, sy: 9, life: 80 }, { id: 1500, mob: true, x: 101, y: 100, sx: 9, sy: 9 }];
  });

  // Grupo: lista, convite, tirar e sair.
  await page.tap(hud);
  await sleep(300);
  check(`${deviceName}: o botão Grupo abre a tela, com os jogadores do mais perto ao mais longe`, await visible('#wyd-social')
    && await texts('.wyd-social-col:last-child .wyd-social-row b') === 'Bruna|Caio Longe', await texts('.wyd-social-row b'));
  await press('#wyd-social', 'Convidar');
  await page.locator('#wyd-social button', { hasText: 'Convidar' }).first().tap({ force: true });
  check(`${deviceName}: convidar envia uma vez e avisa`, await log() === 'invite:21' && /Convite enviado a Bruna/.test(await texts('#wyd-social .wyd-bag-note')));
  await set(() => { social.party = [[7, 2, 119, 'Eu'], [21, 0, 99, 'Bruna']]; });
  await sleep(1500);
  const rows = await texts('.wyd-social-col:first-child .wyd-social-row small');
  check(`${deviceName}: o grupo mostra nível, líder e vida`, rows === 'Nv 120 · líder · você|Nv 100 · 80% de vida', rows);
  await fits('#wyd-social', 'grupo');
  await press('#wyd-social', 'Tirar');
  const asked = await texts('.wyd-social-confirm p');
  check(`${deviceName}: tirar pergunta antes`, asked === 'Tirar Bruna do grupo?' && await log() === '', asked);
  await fits('#wyd-social', 'grupo-pergunta');
  await page.locator('.wyd-social-confirm .wyd-bag-danger').tap();
  check(`${deviceName}: confirmar tira a pessoa mostrada`, await log() === 'remove:1:21');
  await set(() => { social.party = []; });
  check(`${deviceName}: a resposta do servidor aparece`, await texts('#wyd-social .wyd-bag-note') === 'Bruna saiu do grupo.');
  await set(() => { social.party = [[21, 2, 99, 'Bruna'], [7, 0, 119, 'Eu']]; });
  const asMember = await texts('.wyd-social-list button');
  check(`${deviceName}: quem não é líder só pode sair ou trocar`, asMember === 'Sair|Trocar|Trocar', asMember);
  await press('#wyd-social', 'Sair');
  await page.locator('.wyd-social-confirm .wyd-bag-danger').tap();
  check(`${deviceName}: sair usa a própria linha`, await log() === 'remove:1:7');
  await sleep(1900);
  check(`${deviceName}: sem resposta, avisa`, /Nada mudou/.test(await texts('#wyd-social .wyd-bag-note')));
  await set(() => { social.party = []; social.ok = -1; });
  await press('#wyd-social', 'Trocar');
  check(`${deviceName}: troca longe demais avisa`, await log() === 'ask:21' && /Chegue mais perto/.test(await texts('#wyd-social .wyd-bag-note')));
  await page.evaluate(() => { social.ok = 1; fake.keys.length = 0; });
  await press('#wyd-social', 'Mostrar a lista do jogo');
  check(`${deviceName}: a lista original continua a um toque`, await page.evaluate(() => fake.keys.some(k => k[1] === 0x50)) && !await visible('#wyd-social'));

  // Convite recebido.
  await page.tap(hud);
  await set(() => { social.party = [[21, 1, 99, 'Bruna']]; });
  const waits = !await visible('#wyd-social-prompt');
  await press('#wyd-social', '✕');
  await sleep(300);
  const invited = await texts('#wyd-social-prompt p');
  check(`${deviceName}: convite aparece fora das outras telas, com nome e nível`, waits && invited.startsWith('Bruna (nível 100) chamou você para um grupo.'), invited);
  await fits('#wyd-social-prompt', 'convite');
  await press('#wyd-social-prompt', 'Aceitar');
  const gone = !await visible('#wyd-social-prompt');
  await sleep(1900);
  check(`${deviceName}: aceitar envia; sem resposta, o convite volta com aviso`, await log() === 'join:21:1' && gone && /não aceitou/.test(await texts('#wyd-social-prompt p')));
  await press('#wyd-social-prompt', 'Recusar');
  await sleep(300);
  check(`${deviceName}: recusar limpa o convite`, await log() === 'join:21:0' && !await visible('#wyd-social-prompt'));

  // Pedido de troca recebido.
  await set(() => { social.asking = 21; bag.box = 601; });
  check(`${deviceName}: pedido de troca mostra quem pede`, await texts('#wyd-social-prompt p') === 'Bruna quer fazer uma troca com você.|' || await texts('#wyd-social-prompt p') === 'Bruna quer fazer uma troca com você.', await texts('#wyd-social-prompt p'));
  await press('#wyd-social-prompt', 'Recusar');
  await set(() => { bag.box = 601; });
  await press('#wyd-social-prompt', 'Aceitar');
  check(`${deviceName}: recusar e aceitar apertam a caixa do jogo`, await log() === 'answer:21:0,answer:21:1');

  // Troca.
  const PANELS = 1 << 5 | 1 << 7;
  await set(p => { social.trade = [1, 21, 0, 0, 0, 0]; world.panels = p; }, PANELS);
  check(`${deviceName}: a troca abre sozinha, com os dois lados de 15 espaços`, await visible('#wyd-trade') && !await visible('#wyd-bag')
    && await page.locator('#wyd-trade .wyd-bag-cell:visible').count() === 30 && await texts('.wyd-trade-side h3') === 'Você dá|Bruna dá');
  await fits('#wyd-trade', 'troca');
  await press('#wyd-trade', 'Bolsa 1');
  await page.locator('.wyd-trade-bag .wyd-bag-cell').nth(6).tap();
  await fits('#wyd-trade', 'troca-bolsa');
  await press('#wyd-trade', 'Colocar na troca');
  check(`${deviceName}: colocar item envia o item mostrado`, await log() === 'offer:6:1100' && await texts('#wyd-trade .wyd-bag-note') === 'Colocado na troca.');
  await page.evaluate(() => { social.ok = -2; });
  await page.locator('.wyd-trade-bag .wyd-bag-cell').nth(0).tap();
  await press('#wyd-trade', 'Colocar na troca');
  check(`${deviceName}: item que não se troca é recusado com aviso`, await texts('#wyd-trade .wyd-bag-note') === 'Este item não pode ser trocado.');
  await page.evaluate(() => { social.ok = 1; social.log.length = 0; bag.items['6:0'] = bag.items['1:6']; });
  await press('#wyd-trade', 'Gold');
  for (const k of ['9', '000', '0']) await press('#wyd-trade', k);
  const capped = await texts('.wyd-bag-value');
  await fits('#wyd-trade', 'troca-gold');
  await press('#wyd-trade', '⌫');
  await press('#wyd-trade', 'Oferecer gold');
  await sleep(300);
  check(`${deviceName}: gold não passa do que existe e só entra uma vez`, capped === '1.000' && await log() === 'gold:100'
    && await page.locator('#wyd-trade .wyd-bag-tab', { hasText: 'Gold' }).isDisabled(), capped);

  await press('#wyd-trade', 'Confirmar');
  let q = await texts('#wyd-trade .wyd-bag-ask p');
  check(`${deviceName}: confirmar resume os dois lados antes`, q === 'Você dá 1 item e 100 de gold e recebe nada. Depois não dá para desfazer.' && await log() === '', q);
  await fits('#wyd-trade', 'troca-pergunta');
  await set(() => { bag.items['7:0'] = [1101, 0, 0, 0, 'Machado', ['Ataque 90']]; social.wait = 1900; });
  check(`${deviceName}: oferta alterada fecha a pergunta, avisa e segura o botão`, !await page.locator('#wyd-trade .wyd-bag-ask').isVisible()
    && /Bruna mudou a oferta/.test(await texts('#wyd-trade .wyd-bag-note')) && await page.locator('#wyd-trade button:visible', { hasText: 'Aguarde 2 s' }).isDisabled());
  await page.locator('.wyd-trade-side').nth(1).locator('.wyd-bag-cell').first().tap();
  check(`${deviceName}: item do outro mostra a descrição`, await texts('#wyd-trade .wyd-bag-detail h3') === 'Machado');
  await set(() => { social.wait = 0; });
  // Mudança entre o desenho e o toque: não confirma.
  await press('#wyd-trade', 'Confirmar');
  await page.evaluate(() => {
    bag.items['7:1'] = [1400, 0, 5, 0, 'Arco +5', []];
    [...document.querySelectorAll('#wyd-trade .wyd-bag-ask button')].at(-1).click();
  });
  check(`${deviceName}: oferta trocada na hora do toque não é confirmada`, await log() === '' && /mudou a oferta/.test(await texts('#wyd-trade .wyd-bag-note')));
  await sleep(300);
  await press('#wyd-trade', 'Confirmar');
  q = await texts('#wyd-trade .wyd-bag-ask p');
  await press('#wyd-trade', 'Confirmar troca');
  await sleep(300);
  check(`${deviceName}: confirma a oferta mostrada`, /recebe 2 itens\./.test(q) && await log() === 'check:1' && /✓/.test(await texts('.wyd-trade-state')), q);
  await set(() => { social.trade[3] = 1; });
  await sleep(4300);
  check(`${deviceName}: dois confirmados sem conclusão explica o que fazer`, /Desmarque e confirme/.test(await texts('#wyd-trade .wyd-bag-note')));
  await press('#wyd-trade', 'Desmarcar');
  check(`${deviceName}: desmarcar é direto`, await log() === 'check:0');
  await press('#wyd-trade', 'Janela original');
  await sleep(300);
  const away = !await visible('#wyd-trade');
  await page.evaluate(() => WydSocial.press());
  check(`${deviceName}: janela original fica à vista e o botão Grupo volta`, away && await visible('#wyd-trade'));

  await set(() => { social.trade = [0, 0, 0, 0, 0, 0]; social.bagLeft = 1; world.panels = 1 << 7; delete bag.items['1:6']; });
  check(`${deviceName}: troca concluída fecha a bolsa original e avisa`, !await visible('#wyd-trade') && await texts('.wyd-social-toast') === 'Troca concluída. Confira a bolsa.'
    && await page.evaluate(() => social.bagLeft === 0 && world.panels === 0), await texts('.wyd-social-toast'));
  await set(p => { for (const k of ['6:0', '7:0', '7:1']) delete bag.items[k]; social.trade = [1, 21, 0, 0, 0, 0]; world.panels = p; }, PANELS);
  await press('#wyd-trade', 'Cancelar troca');
  await sleep(100);
  check(`${deviceName}: cancelar fecha a troca e avisa`, await log() === 'cancel' && !await visible('#wyd-trade') && await texts('.wyd-social-toast') === 'Troca cancelada.');
  await set(() => { window.fakeInField = false; });
  check(`${deviceName}: sair do jogo fecha tudo`, !await visible('#wyd-social') && !await visible('#wyd-trade') && errors.length === 0, errors.join());
  await context.close();
}

// O limitador com telas de várias taxas e o relógio simulado: um minuto de verdade não caberia aqui.
if (!part || part === 'perf') {
  console.log('\n# fluidez — relógio simulado');
  const source = readFileSync(join(WEB, 'perf.js'), 'utf8');
  const run = (saved, hz, ms, jitter = 0, from = 0) => {
    const store = { 'wyd.perf': saved };
    const window = {};
    let clock = 0;
    new Function('window', 'localStorage', 'performance', 'document', source)(window,
      { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, { now: () => clock }, {});
    let frames = 0;
    const n = Math.round(ms * hz / 1000);
    for (let i = 1; i <= n; i++) {
      const now = 1000 + from + i * 1000 / hz + (i % 2 ? jitter : -jitter);
      if (!window.WydPerf.due(now)) continue;
      clock += 9;
      frames++;
      window.WydPerf.done(now, true);
    }
    return { rate: frames * 1000 / ms, e: window.WydPerf.evidence };
  };
  for (const [hz, cap, want] of [[60, 60, 60], [90, 60, 60], [120, 60, 60], [144, 60, 60], [60, 30, 30], [90, 30, 30], [120, 30, 30], [30, 60, 30], [45, 60, 45]]) {
    const r = run(JSON.stringify({ cap }), hz, 10000, 1);
    check(`tela de ${hz} Hz com limite ${cap}: ${want} quadros`, Math.abs(r.rate - want) <= want * 0.02, r.rate.toFixed(1));
  }
  const long = run(null, 60, 185000);
  check('medidor: início, último minuto, tempo e custo', long.e.first === 60 && long.e.recent === 60 && long.e.minutes === 3
    && long.e.work === 9 && long.e.fps === 60, JSON.stringify(long.e));
  check('preferência estragada vale o padrão', run('{"cap":7', 120, 2000).e.cap === 60);
}

for (const deviceName of phones('perf')) {
  console.log(`\n# fluidez — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: view, screen: view });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await ready(page);
  await page.evaluate(() => { window.fakeInField = true; vit.score = [640, 1280, 90, 400, 119, 1000]; });
  await sleep(600);
  // Quadros do jogo por quadro da tela: não depende de a máquina do teste estar lenta.
  const ratio = () => page.evaluate(() => new Promise(done => {
    const from = clientEvidence.frames, began = performance.now();
    let screen = 0;
    const tick = () => { screen++; const ms = performance.now() - began; if (ms < 1500) return requestAnimationFrame(tick); done({ game: clientEvidence.frames - from, screen, ms }); };
    requestAnimationFrame(tick);
  }));
  let r = await ratio();
  check(`${deviceName}: padrão fluido roda todo quadro da tela`, r.game >= r.screen * 0.9 && r.game * 1000 / r.ms <= 63, JSON.stringify(r));
  check(`${deviceName}: medidor escondido por padrão`, !await page.locator('.wyd-fps').isVisible());

  await page.tap('.wyd-settings > summary');
  await page.selectOption('#wyd-fps', '30');
  const covered = await page.evaluate(() => [...document.querySelectorAll('.wyd-settings-panel button, .wyd-settings-panel select')].filter(e => {
    e.scrollIntoView({ block: 'nearest' });
    const b = e.getBoundingClientRect();
    return b.width && [0.05, 0.5, 0.95].some(k => !e.contains(document.elementFromPoint(b.left + b.width * k, b.top + b.height / 2)));
  }).map(e => e.id || e.textContent));
  check(`${deviceName}: nada cobre o painel de configurações`, covered.length === 0, covered.join());
  await page.locator('#wyd-fps-meter').scrollIntoViewIfNeeded();
  await page.tap('#wyd-fps-meter');
  if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-perf-painel-${deviceName.replace(' ', '')}.png` });
  await page.tap('.wyd-settings > summary');
  r = await ratio();
  check(`${deviceName}: economia fica em 30, sem recarregar`, r.game * 1000 / r.ms <= 32 && r.game * 1000 / r.ms >= 24, JSON.stringify(r));
  const text = await page.locator('.wyd-fps').textContent();
  check(`${deviceName}: medidor mostra FPS, custo e tempo`, /^FPS (2[4-9]|3[0-2]) · \d+ ms · 0 min$/.test(text), text);
  const boxes = await page.evaluate(() => {
    const b = document.querySelector('.wyd-fps').getBoundingClientRect();
    const over = [...document.querySelectorAll('#wyd-hud button, .wyd-pad-stick, .wyd-vitals')].filter(e => {
      const r = e.getBoundingClientRect();
      return r.width && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
    });
    return over.map(e => e.className);
  });
  check(`${deviceName}: medidor não cobre botão nem barra`, boxes.length === 0, boxes.join());
  if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-perf-medidor-${deviceName.replace(' ', '')}.png` });

  // O jogo lê o botão uma vez por quadro: com 30, o toque ainda precisa de 2 quadros do jogo.
  const cdp = await context.newCDPSession(page);
  await page.evaluate(() => {
    window.held = [];
    const mouse = Module._wyd_mouse_event;
    let from = 0;
    Module._wyd_mouse_event = (m, ...rest) => {
      if (m === 0x0201) from = clientEvidence.frames;
      if (m === 0x0202) held.push(clientEvidence.frames - from);
      return mouse(m, ...rest);
    };
  });
  for (let i = 0; i < 4; i++) {
    await touch(cdp).tap(view.width * 0.4, view.height * 0.4);
    await sleep(260);
  }
  const held = await page.evaluate(() => window.held);
  check(`${deviceName}: em 30 o toque dura pelo menos 2 quadros do jogo`, held.length === 4 && held.every(n => n >= 2), held.join());

  await page.reload();
  await ready(page);
  await page.evaluate(() => { window.fakeInField = true; vit.score = [640, 1280, 90, 400, 119, 1000]; });
  await sleep(600);
  check(`${deviceName}: escolhas lembradas`, await page.evaluate(() => document.getElementById('wyd-fps').value) === '30'
    && await page.locator('.wyd-fps').isVisible());
  check(`${deviceName}: nenhum erro de página`, errors.length === 0, errors.join());
  await context.close();
}

for (const deviceName of phones('map')) {
  console.log(`\n# mapa — ${deviceName}`);
  const d = devices[deviceName];
  const view = { width: d.viewport.height, height: d.viewport.width };
  const context = await browser.newContext({ ...d, viewport: view, screen: view });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await ready(page);
  const hud = '.wyd-hud-btn[title="Mapa (M)"]', mini = '.wyd-map-mini', big = '#wyd-map';
  const visible = q => page.locator(q).isVisible();
  const press = label => page.locator(`${big} button:visible`, { hasText: label }).first().tap();
  const set = async (f, arg) => { await page.evaluate(f, arg); await sleep(350); };
  const textOf = q => page.locator(q).textContent();
  // Cor no ponto do canvas, em px de tela a partir do centro.
  const color = (q, dx, dy) => page.evaluate(([q, dx, dy]) => {
    const c = document.querySelector(q), k = c.width / c.clientWidth;
    return [...c.getContext('2d').getImageData(Math.round(c.width / 2 + dx * k), Math.round(c.height / 2 + dy * k), 1, 1).data].join();
  }, [q, dx, dy]);
  const GREEN = '0,160,0,255', DARK = '0,60,0,255';
  // (1090, 1080): bloco (8, 8), 2 unidades a leste do meio do bloco.
  await set(() => {
    window.fakeInField = true;
    vit.score = [640, 1280, 90, 400, 119, 1000];
    map.block = [8, 8];
    map.places = [[1130, 1090, 0xFF44AA44, 'Armia'], [1300, 1080, 0xFFFFFFFF, 'Loja_de_Po\xe7\xf5es'], [3000, 3000, 0xFFFFFFFF, 'Longe'], [0, 0, 0, '']];
    Module._wyd_field_myhuman_x = () => map.me[0];
    Module._wyd_field_myhuman_y = () => map.me[1];
    map.me = [1090, 1080];
    social.near = { 7: 'Eu', 21: 'Bruna' };
    social.party = [[7, 2, 119, 'Eu'], [21, 0, 99, 'Bruna']];
  });
  for (let i = 0; i < 40 && await page.evaluate(() => map.reads.length) < 9; i++) await sleep(100);
  await sleep(400);
  check(`${deviceName}: o minimapa aparece sozinho e lê os 9 blocos uma vez cada`, await visible(mini) && await page.evaluate(() => map.reads.length === 9 && new Set(map.reads).size === 9), await page.evaluate(() => map.reads.join(' ')));
  check(`${deviceName}: o minimapa mostra a posição`, await textOf(`${mini} span`) === '1090 1080');
  // Com a câmera a 45°, leste fica à direita e para cima; oeste, à esquerda e para baixo.
  const sides = [await color(`${mini} canvas`, 20, -20), await color(`${mini} canvas`, -20, 20)];
  check(`${deviceName}: o mapa fica girado como a câmera, sem transparência`, sides[0] === GREEN && sides[1] === DARK, sides.join(' '));
  await set(() => { map.camera = Math.PI / 2; });
  const north = [await color(`${mini} canvas`, 25, 0), await color(`${mini} canvas`, -25, 0)];
  check(`${deviceName}: girar a câmera gira o mapa`, north[0] === GREEN && north[1] === DARK, north.join(' '));
  await set(() => { map.camera = Math.PI / 4; world.list = [{ id: 1500, mob: true, x: 1100, y: 1070, sx: 9, sy: 9 }, { id: 21, x: 1080, y: 1090, sx: 9, sy: 9 }]; });
  // 10 a leste e 10 ao sul = 14,1 unidades à direita na tela.
  const dots = [await color(`${mini} canvas`, 22.6, 0), await color(`${mini} canvas`, -22.6, 0)];
  check(`${deviceName}: monstro e membro do grupo no lugar certo`, dots[0] === '255,93,74,255' && dots[1] === '111,224,122,255', dots.join(' '));

  // O minimapa não cobre outros botões; na tela baixa, some.
  for (const [w, h] of [[view.width, view.height], [852, 393], [667, 340], [667, 285]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(300);
    const s = await page.evaluate(q => {
      const m = document.querySelector(q), r = m.getBoundingClientRect();
      const hit = [...document.querySelectorAll('#wyd-hud button, .wyd-stick, .wyd-vitals, .wyd-target')].filter(b => b !== m && b.offsetWidth)
        .filter(b => { const o = b.getBoundingClientRect(); return o.left < r.right && r.left < o.right && o.top < r.bottom && r.top < o.bottom; });
      return { shown: !!m.offsetWidth, w: Math.round(r.width), right: r.right <= innerWidth, hit: hit.map(b => b.title || b.className) };
    }, mini);
    check(`${deviceName}: minimapa livre dos botões (${w}x${h})`, h < 330 ? !s.shown : s.shown && s.w >= 60 && s.right && !s.hit.length, JSON.stringify(s));
    if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-map-mini-${h}-${deviceName.replace(/\s/g, '')}.png` });
  }
  await page.setViewportSize(view);
  await sleep(300);

  await page.locator(mini).tap();
  await sleep(300);
  const list = await page.locator('.wyd-map-place').allTextContents();
  check(`${deviceName}: tocar no minimapa abre o mapa, com os lugares do mais perto ao mais longe`, await visible(big)
    && list.join('|') === 'Armia41 passos|Loja de Poções210 passos', list.join('|'));
  for (const [w, h] of [[view.width, view.height], [852, 393], [667, 285]]) {
    await page.setViewportSize({ width: w, height: h });
    await notch(page, w === 852);
    await sleep(300);
    const s = await page.evaluate(q => {
      const root = document.querySelector(q), box = root.firstElementChild.getBoundingClientRect(), area = root.querySelector('.wyd-map-area canvas').getBoundingClientRect();
      const all = [...root.querySelectorAll('button')].filter(x => x.offsetWidth), rects = all.filter(x => !x.closest('.wyd-social-list')).map(x => x.getBoundingClientRect());
      return { in: box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth, area: [area.width, area.height].map(Math.round),
        small: all.map(x => x.getBoundingClientRect()).filter(r => r.width < 39.5 || r.height < 39.5).length, list: root.querySelector('.wyd-social-list').clientHeight,
        out: rects.filter(r => r.bottom > box.bottom || r.right > box.right || r.top < box.top || r.left < box.left).length,
        over: rects.filter((r, i) => rects.some((q, j) => j > i && r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1)).length };
    }, big);
    check(`${deviceName}: mapa grande cabe, sem sobrepor (${w}x${h})`, s.in && !s.small && !s.out && !s.over && s.area[0] >= 380 && s.area[1] >= 230 && s.list >= 44, JSON.stringify(s));
    if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-map-grande-${h}-${deviceName.replace(/\s/g, '')}.png` });
  }
  await notch(page, false);
  await page.setViewportSize(view);
  await sleep(300);

  // Marcar pela lista, pelo mapa e tirar.
  await press('Armia');
  await sleep(300);
  check(`${deviceName}: tocar no lugar marca e centraliza nele`, await textOf('.wyd-map-state') === 'Armia: 41 passos' && await color(`${big} canvas`, 0, 0) === '255,157,60,255', await color(`${big} canvas`, 0, 0));
  await press('Onde estou');
  await press('Tirar marca');
  await sleep(300);
  check(`${deviceName}: tirar a marca`, await textOf('.wyd-map-state') === 'Toque para marcar');
  const box = await page.locator(`${big} canvas`).first().boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  // 1,4 px por unidade: 100 px acima = 71 passos.
  await page.touchscreen.tap(cx, cy - 100);
  await sleep(300);
  check(`${deviceName}: tocar no mapa marca o ponto`, await textOf('.wyd-map-state') === 'Ponto marcado: 71 passos', await textOf('.wyd-map-state'));
  await page.touchscreen.tap(cx, cy - 100);
  await sleep(300);
  check(`${deviceName}: tocar de novo tira a marca`, await textOf('.wyd-map-state') === 'Toque para marcar');
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', cx, cy);
  for (let i = 1; i <= 5; i++) await touch('touchMove', cx + 60 * i / 5, cy);
  await touch('touchEnd');
  await sleep(300);
  const moved = await color(`${big} canvas`, 60, 0);
  check(`${deviceName}: arrastar move o mapa junto com o dedo, sem marcar`, moved === '255,243,207,255' && await textOf('.wyd-map-state') === 'Toque para marcar' && await page.locator(`${big} button`, { hasText: 'Onde estou' }).isVisible(), moved);
  await press('Onde estou');
  await page.locator(`${big} button[aria-label="Aproximar"]`).tap();
  await sleep(300);
  check(`${deviceName}: aproximar tem limite`, await page.locator(`${big} button[aria-label="Aproximar"]`).isDisabled() && await color(`${big} canvas`, 0, 0) === '255,243,207,255');

  // Marca longe: seta na borda do minimapa; chegando, some.
  await press('Loja');
  await page.locator(`${big} button[aria-label="Fechar"]`).tap();
  await sleep(300);
  check(`${deviceName}: o minimapa mostra a distância da marca`, !await visible(big) && await textOf(`${mini} span`) === '210 passos');
  if (process.env.MOBILE_SHOT) await page.screenshot({ path: `${process.env.MOBILE_SHOT}-map-marca-${deviceName.replace(/\s/g, '')}.png` });
  await set(() => { map.me = [1298, 1080]; map.block = [10, 8]; });
  await sleep(300);
  check(`${deviceName}: teleporte tira a marca`, await textOf(`${mini} span`) === '1298 1080');
  await sleep(1500);
  check(`${deviceName}: mudar de área lê só os blocos novos`, await page.evaluate(() => new Set(map.reads).size === map.reads.length && map.reads.includes('11,9')), await page.evaluate(() => map.reads.join(' ')));

  await set(() => { map.me = [1290, 1080]; });
  await page.tap(hud);
  await sleep(300);
  await press('Loja');
  await page.tap(`${big} button[aria-label="Fechar"]`);
  await sleep(300);
  const going = await textOf(`${mini} span`);
  await set(() => { map.me = [1297, 1081]; });
  check(`${deviceName}: chegar ao lugar tira a marca`, going === '10 passos' && await textOf(`${mini} span`) === '1297 1081', going);

  // Esconder, janelas do jogo e mapa original.
  await page.tap(hud);
  await sleep(300);
  await press('Esconder minimapa');
  await sleep(300);
  await page.tap(`${big} button[aria-label="Fechar"]`);
  await sleep(300);
  check(`${deviceName}: esconder o minimapa fica lembrado`, !await visible(mini) && await page.evaluate(() => localStorage.getItem('wyd.minimap')) === '0');
  await page.tap(hud);
  await sleep(300);
  await press('Mostrar minimapa');
  await set(() => { bag.box = 601; social.asking = 21; });
  check(`${deviceName}: pergunta do jogo fecha o mapa`, !await visible(big));
  await set(() => { bag.box = 0; social.asking = 0; fake.keys.length = 0; });
  await page.tap(hud);
  await sleep(300);
  await press('Mapa do jogo');
  await sleep(100);
  const sent = await page.evaluate(() => fake.keys.filter(k => k[1] === 0x4d).length);
  await set(() => { map.original = 1; });
  const gone = !await visible(mini);
  await page.tap(hud);
  await sleep(300);
  check(`${deviceName}: o mapa do jogo continua a um toque, e o botão o fecha`, sent > 0 && gone && !await visible(big) && await page.evaluate(() => fake.keys.filter(k => k[1] === 0x4d).length) === 2 * sent);
  await set(() => { map.original = 0; map.none = true; map.block = [30, 30]; map.me = [3900, 3900]; });
  await page.tap(hud);
  await sleep(1600);
  check(`${deviceName}: lugar sem imagem avisa e não lê sem parar`, await visible('.wyd-map-empty') && await page.evaluate(() => map.reads.filter(r => r === '30,30').length === 1));
  await set(() => { window.fakeInField = false; });
  check(`${deviceName}: sair do jogo fecha tudo`, !await visible(big) && !await visible(mini) && errors.length === 0, errors.join());
  await context.close();
}

// 13. Desktop continua desktop (sem toque, ponteiro fino).
if (!part || part === 'desktop') {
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
    kb: !!document.getElementById('wyd-keyboard') || !!document.getElementById('wyd-login') || !!document.getElementById('wyd-pin') || !!document.getElementById('wyd-auto') || !!document.getElementById('wyd-select') || !!document.getElementById('wyd-social') || !!document.getElementById('wyd-map') }));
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
