"use strict";
// Mapa do layout mobile (ADR 036): minimapa sempre à vista e mapa grande.
// Copia as imagens que o jogo usa no mapa original (patch 0046) e só lê: marcar
// um lugar não move o personagem nem envia nada.
window.WydMap = (() => {
  const BLOCK = 128;               // unidades (e pixels) por bloco de terreno
  const SHIFT = 4;                 // o original desenha o mapa 4 px acima (TMGround::FrameMove)
  const MINI_SCALE = 1.6, ZOOMS = [0.8, 1.4, 2.4];
  const DRAW_MS = 150, RETRY_MS = 5000, MAX_TRIES = 3;
  const NEAR = 500;                // lugares da lista
  const ARRIVED = 4, TAP_PX = 8, SNAP_PX = 22;
  const PARTY_PANEL = 1 << 9;
  const COLOR = { me: "#fff3cf", party: "#6fe07a", player: "#6db7ff", mob: "#ff5d4a", other: "#ffd75e" };
  const STORE = "wyd.minimap";

  let call = () => null;
  let heap = () => null;
  let openOriginal = () => {};
  let onOpen = () => {};
  let ui = null;
  let drawnAt = 0;
  let block = "";
  let tiles = new Map();           // "bx,by" → { image, tries, at }
  let places = null;               // minimap.dat, lido uma vez por entrada no mundo
  let mark = null;                 // { x, y, name }
  let center = null;               // centro do mapa grande; null = segue o personagem
  let zoom = 1;
  let listKey = null;
  const evidence = { opens: 0, tiles: 0, marks: 0, arrived: 0 };

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function button(label, className, onClick, spoken) {
    const b = el("button", { type: "button", className, textContent: label });
    if (spoken) b.setAttribute("aria-label", spoken);
    b.addEventListener("click", onClick);
    return b;
  }

  const text = (name, ...args) => window.WydLogin.readText(call(name, ...args)).replaceAll("_", " ").trim();
  const inField = () => call("_wyd_field_has_my_human") === 1;
  const original = () => call("_wyd_map_original") === 1;
  const me = () => ({ x: call("_wyd_field_myhuman_x"), y: call("_wyd_field_myhuman_y") });
  const steps = p => { const m = me(); return Math.round(Math.hypot(p.x - m.x, p.y - m.y)); };
  const miniOn = () => { try { return localStorage.getItem(STORE) !== "0"; } catch { return true; } };

  // Um bloco por vez, para não travar o quadro em que o personagem troca de área.
  function load() {
    const bx = call("_wyd_field_ground_index_x"), by = call("_wyd_field_ground_index_y");
    if (!(bx >= 0 && by >= 0)) return;
    const [ox, oy] = block.split(",").map(Number);
    if (`${bx},${by}` !== block) {
      const jumped = block && Math.max(Math.abs(bx - ox), Math.abs(by - oy)) > 1;
      if (jumped) mark = null;     // teleporte: a direção deixou de valer
      block = `${bx},${by}`;
      center = null;
      for (const key of tiles.keys()) {
        const [x, y] = key.split(",").map(Number);
        if (Math.max(Math.abs(x - bx), Math.abs(y - by)) > 2) tiles.delete(key);
      }
    }
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const x = bx + dx, y = by + dy, key = `${x},${y}`;
      const tile = tiles.get(key) ?? { image: null, tries: 0, at: -Infinity };
      if (tile.image || tile.tries >= MAX_TRIES || performance.now() - tile.at < RETRY_MS) continue;
      tiles.set(key, tile);
      tile.tries++;
      tile.at = performance.now();
      const p = call("_wyd_map_tile", x, y) >>> 0, bytes = heap();
      if (p && bytes) {
        const data = new Uint8ClampedArray(bytes.slice(p, p + BLOCK * BLOCK * 4));
        for (let i = 3; i < data.length; i += 4) data[i] = 255;   // o alfa é usado só pela mistura do original
        tile.image = el("canvas", { width: BLOCK, height: BLOCK });
        tile.image.getContext("2d").putImageData(new ImageData(data, BLOCK, BLOCK), 0, 0);
        evidence.tiles++;
      }
      return;
    }
  }

  function readPlaces() {
    places = [];
    for (let i = 0; i < 256; i++) {
      const x = call("_wyd_map_place", i, 0) | 0, y = call("_wyd_map_place", i, 1) | 0;
      const name = x > 0 && y > 0 ? text("_wyd_map_place_name", i) : "";
      if (name) places.push({ x, y, name, color: `#${((call("_wyd_map_place", i, 2) >>> 0) & 0xffffff).toString(16).padStart(6, "0")}` });
    }
  }

  // Mundo → tela, girado como a câmera: para cima no mapa é para cima no jogo.
  function view(w, h, scale, c) {
    const a = call("_wyd_map_camera") ?? Math.PI / 4, sin = Math.sin(a) * scale, cos = Math.cos(a) * scale;
    return { w, h, sin, cos,
      to: p => ({ x: w / 2 + (p.x - c.x) * sin - (p.y - c.y) * cos, y: h / 2 - (p.x - c.x) * cos - (p.y - c.y) * sin }),
      from: (x, y) => {
        const r = (x - w / 2) / (scale * scale), u = (h / 2 - y) / (scale * scale);
        return { x: c.x + r * sin + u * cos, y: c.y - r * cos + u * sin };
      } };
  }

  function dot(g, p, r, color) {
    g.beginPath();
    g.arc(p.x, p.y, r, 0, 2 * Math.PI);
    g.fillStyle = color;
    g.fill();
    g.strokeStyle = "#000";
    g.lineWidth = 1;
    g.stroke();
  }

  function arrow(g, p, angle, r, color) {
    g.save();
    g.translate(p.x, p.y);
    g.rotate(angle);
    g.beginPath();
    g.moveTo(r, 0);
    g.lineTo(-r * .7, r * .7);
    g.lineTo(-r * .3, 0);
    g.lineTo(-r * .7, -r * .7);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.strokeStyle = "#000";
    g.lineWidth = 1.5;
    g.stroke();
    g.restore();
  }

  function draw(canvas, scale, c, big) {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (!w || !h) return null;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext("2d"), v = view(w, h, scale, c);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#14130f";
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (const [key, tile] of tiles) {
      if (!tile.image) continue;
      const [bx, by] = key.split(",").map(Number);
      const o = v.to({ x: bx * BLOCK, y: (by + 1) * BLOCK - SHIFT });
      g.setTransform(dpr * v.sin, -dpr * v.cos, dpr * v.cos, dpr * v.sin, dpr * o.x, dpr * o.y);
      g.drawImage(tile.image, 0, 0, BLOCK + .5, BLOCK + .5);   // meio pixel: sem emenda entre blocos
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const shown = p => p.x > -20 && p.y > -10 && p.x < w + 20 && p.y < h + 10;

    g.font = "600 11px system-ui, sans-serif";
    g.textAlign = "center";
    const labels = [];
    for (const place of places) {
      const p = v.to(place);
      if (!shown(p)) continue;
      dot(g, p, big ? 4 : 2.5, place.color);
      // Nome só onde não cobre outro: os demais estão na lista.
      const wide = g.measureText(place.name).width / 2;
      if (!big || labels.some(l => Math.abs(l.x - p.x) < l.wide + wide + 4 && Math.abs(l.y - p.y) < 14)) continue;
      labels.push({ x: p.x, y: p.y, wide });
      g.lineWidth = 3;
      g.strokeStyle = "#000";
      g.strokeText(place.name, p.x, p.y - 8);
      g.fillStyle = "#fff";
      g.fillText(place.name, p.x, p.y - 8);
    }

    const at = id => v.to({ x: call("_wyd_field_human_x", id), y: call("_wyd_field_human_y", id) });
    const r = big ? 4 : 3;
    for (let id = call("_wyd_field_human_next", 999) >>> 0; id; id = call("_wyd_field_human_next", id) >>> 0) {
      if (call("_wyd_field_human_die", id)) continue;
      const p = at(id);
      if (shown(p)) dot(g, p, r, call("_wyd_field_human_attackable", id) === 1 ? COLOR.mob : COLOR.other);
    }
    const party = new Set();
    if (call("_wyd_field_party_value", 0, 1) !== 1)   // 1: convite pendente
      for (let i = 0; i < (call("_wyd_field_party_count") ?? 0); i++) party.add(call("_wyd_field_party_value", i, 0));
    for (let id = call("_wyd_social_next", 0) >>> 0; id; id = call("_wyd_social_next", id) >>> 0) {
      const p = at(id);
      if (shown(p)) dot(g, p, r + 1, party.has(id) ? COLOR.party : COLOR.player);
    }

    const m = me(), here = v.to(m);
    if (mark) {
      const p = v.to(mark), edge = 9, foot = edge + (big ? 0 : 15);   // o texto do minimapa cobre o rodapé
      if (p.x >= edge && p.y >= edge && p.x <= w - edge && p.y <= h - foot) {
        g.beginPath();
        g.arc(p.x, p.y, 7, 0, 2 * Math.PI);
        g.moveTo(p.x - 10, p.y); g.lineTo(p.x + 10, p.y);
        g.moveTo(p.x, p.y - 10); g.lineTo(p.x, p.y + 10);
        g.lineWidth = 4; g.strokeStyle = "#000"; g.stroke();
        g.lineWidth = 2; g.strokeStyle = "#ff9d3c"; g.stroke();
      } else {
        // Fora da área: seta na borda, na direção do lugar.
        const dx = p.x - w / 2, dy = p.y - h / 2, k = Math.min((w / 2 - edge) / Math.abs(dx || 1e-6), (h / 2 - (dy > 0 ? foot : edge)) / Math.abs(dy || 1e-6));
        arrow(g, { x: w / 2 + dx * k, y: h / 2 + dy * k }, Math.atan2(dy, dx), 9, "#ff9d3c");
      }
    }
    // m_fAngle = atan2(dx, dy) + 90° (TMHuman).
    const f = (call("_wyd_field_human_angle", call("_wyd_field_myhuman_id") >>> 0) ?? 0) - Math.PI / 2;
    const front = v.to({ x: m.x + Math.sin(f), y: m.y + Math.cos(f) });
    arrow(g, here, Math.atan2(front.y - here.y, front.x - here.x), big ? 11 : 8, COLOR.me);
    return v;
  }

  function setMark(p) {
    mark = p;
    if (p) evidence.marks++;
    listKey = null;
    drawnAt = 0;
    render();
  }

  function build() {
    const miniMap = el("canvas"), miniText = el("span");
    const mini = el("button", { type: "button", className: "wyd-map-mini", hidden: true }, miniMap, miniText);
    mini.setAttribute("aria-label", "Abrir o mapa");
    mini.addEventListener("click", open);
    document.getElementById("wyd-hud").append(mini);

    const map = el("canvas");
    map.setAttribute("role", "img");
    map.setAttribute("aria-label", "Mapa: arraste para ver em volta e toque para marcar um lugar");
    const turn = d => { zoom = Math.min(ZOOMS.length - 1, Math.max(0, zoom + d)); drawnAt = 0; render(); };
    const more = button("+", "", () => turn(1), "Aproximar"), less = button("−", "", () => turn(-1), "Afastar");
    const follow = button("Onde estou", "", () => { center = null; drawnAt = 0; render(); });
    const empty = el("p", { className: "wyd-map-empty", textContent: "O jogo não tem imagem deste lugar." });
    const where = el("h3"), state = el("p", { className: "wyd-map-state" });
    state.setAttribute("role", "status");
    const clear = button("Tirar marca", "", () => setMark(null));
    const list = el("div", { className: "wyd-social-list" }), scroll = window.WydMore(() => list);
    const key = (color, label) => { const i = el("i"); i.style.background = color; return el("span", {}, i, label); };
    const legend = el("p", { className: "wyd-map-key" }, key(COLOR.party, "grupo"), key(COLOR.player, "jogador"), key(COLOR.mob, "monstro"), key(COLOR.other, "NPC"));
    const toggle = button("", "wyd-bag-link", () => {
      try { localStorage.setItem(STORE, miniOn() ? "0" : "1"); } catch { /* sem armazenamento: fica ligado */ }
      render();
    });
    const legacy = button("Mapa do jogo", "wyd-bag-link", () => { close(); if (!original()) openOriginal(); });
    const shut = button("✕", "wyd-bag-close", close, "Fechar");
    const root = el("section", { id: "wyd-map", className: "wyd-bag wyd-map", hidden: true }, el("div", { className: "wyd-bag-box" },
      el("div", { className: "wyd-map-area" }, map, empty, el("div", { className: "wyd-map-tools" }, more, less, follow)),
      el("div", { className: "wyd-map-side" }, shut, el("div", { className: "wyd-map-head" }, where), el("div", { className: "wyd-social-head" }, state, clear, scroll.button), list, legend,
        el("div", { className: "wyd-map-foot" }, toggle, legacy))));
    root.setAttribute("aria-label", "Mapa");
    document.body.append(root);

    let drag = null;
    map.addEventListener("pointerdown", e => {
      if (drag) return;
      try { map.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: center ?? me(), moved: false };
    });
    map.addEventListener("pointermove", e => {
      if (drag?.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < TAP_PX) return;
      drag.moved = true;
      const v = view(0, 0, ZOOMS[zoom], drag.from), p = v.from(-dx, -dy);
      const [bx, by] = block.split(",").map(Number);   // sem sair da área carregada
      center = { x: Math.min((bx + 2) * BLOCK, Math.max((bx - 1) * BLOCK, p.x)), y: Math.min((by + 2) * BLOCK, Math.max((by - 1) * BLOCK, p.y)) };
      drawnAt = 0;
      render();
    });
    map.addEventListener("pointerup", e => {
      if (drag?.id !== e.pointerId) return;
      const tapped = !drag.moved;
      drag = null;
      if (!tapped) return;
      const box = map.getBoundingClientRect(), v = view(box.width, box.height, ZOOMS[zoom], center ?? me());
      const x = e.clientX - box.left, y = e.clientY - box.top;
      const near = q => { const p = v.to(q); return Math.hypot(p.x - x, p.y - y); };
      if (mark && near(mark) < SNAP_PX) return setMark(null);
      const place = places.reduce((best, q) => near(q) < Math.min(SNAP_PX, best ? near(best) : Infinity) ? q : best, null);
      setMark(place ? { x: place.x, y: place.y, name: place.name } : { ...v.from(x, y), name: "" });
    });
    map.addEventListener("pointercancel", () => { drag = null; });
    return { mini, miniMap, miniText, root, map, more, less, follow, empty, where, state, clear, list, scroll, toggle };
  }

  // Ordem fixa enquanto a lista está aberta, para o botão não sair de baixo do dedo.
  function renderList() {
    const key = `${block}|${mark ? `${mark.x},${mark.y}` : ""}`;
    if (key !== listKey) {
      listKey = key;
      const near = places.map(p => ({ p, d: steps(p) })).filter(o => o.d <= NEAR).sort((a, b) => a.d - b.d);
      ui.rows = near.map(({ p }) => {
        const far = el("small"), b = el("button", { type: "button", className: "wyd-map-place" }, el("b", { textContent: p.name }), far);
        const on = mark?.x === p.x && mark?.y === p.y;
        b.setAttribute("aria-pressed", String(on));
        b.addEventListener("click", () => {
          center = on ? null : { x: p.x, y: p.y };
          setMark(on ? null : { x: p.x, y: p.y, name: p.name });
        });
        return { p, b, far };
      });
      ui.list.replaceChildren(...(ui.rows.length ? ui.rows.map(r => r.b) : [el("p", { textContent: "Nenhum lugar com nome por perto. Toque no mapa para marcar um ponto." })]));
    }
    for (const { p, far } of ui.rows) {
      const d = `${steps(p)} passos`;
      if (far.textContent !== d) far.textContent = d;
    }
    ui.scroll.update();
  }

  function render() {
    const now = performance.now();
    if (!ui || now - drawnAt < DRAW_MS) return;
    drawnAt = now;
    const m = me();
    ui.mini.hidden = !miniOn() || original();
    if (!ui.root.hidden) {
      const blank = ![...tiles.values()].some(t => t.image);
      draw(ui.map, ZOOMS[zoom], center ?? m, true);
      ui.empty.hidden = !blank;
      ui.more.disabled = zoom === ZOOMS.length - 1;
      ui.less.disabled = zoom === 0;
      ui.follow.hidden = !center;
      ui.where.textContent = `X ${Math.floor(m.x)}  Y ${Math.floor(m.y)}`;
      ui.state.textContent = mark ? `${mark.name || "Ponto marcado"}: ${steps(mark)} passos` : "Toque para marcar";
      ui.clear.hidden = !mark;
      ui.toggle.textContent = miniOn() ? "Esconder minimapa" : "Mostrar minimapa";
      renderList();
    } else if (!ui.mini.hidden) {
      draw(ui.miniMap, MINI_SCALE, m, false);
      const label = mark ? `${steps(mark)} passos` : `${Math.floor(m.x)} ${Math.floor(m.y)}`;
      if (ui.miniText.textContent !== label) ui.miniText.textContent = label;
    }
  }

  // Chamado pelo laço de client.js.
  function update() {
    if (!ui) return;
    if (!inField()) {
      if (!block) return;
      ui.root.hidden = ui.mini.hidden = true;
      tiles.clear();
      block = "";
      places = mark = center = listKey = null;
      return;
    }
    if (performance.now() - drawnAt < DRAW_MS) return;
    places ?? readPlaces();
    load();
    if (mark && steps(mark) <= ARRIVED) {
      evidence.arrived++;
      mark = null;
    }
    // Caixa ou janela do jogo aberta: ela precisa aparecer.
    if (!ui.root.hidden && (call("_wyd_scene_msgbox_message") || (call("_wyd_field_open_panels") & ~PARTY_PANEL))) close();
    render();
  }

  function close() {
    ui.root.hidden = true;
    center = null;
    drawnAt = 0;
  }

  function open() {
    if (!places) return;
    ui.root.hidden = false;
    center = listKey = null;
    drawnAt = 0;
    evidence.opens++;
    window.WydPad.stop();
    onOpen();
    render();
  }

  // Botão do HUD. Com o mapa original à vista, ele continua sendo o do jogo.
  function press() {
    if (!ui || !inField() || original() || !places) return openOriginal();
    if (!ui.root.hidden) return close();
    if (call("_wyd_scene_msgbox_message") || (call("_wyd_field_open_panels") & ~PARTY_PANEL)) return openOriginal();
    open();
  }

  function attach(options) {
    call = options.call;
    heap = options.heap;
    openOriginal = options.openOriginal;
    onOpen = options.onOpen ?? onOpen;
    ui = build();
  }

  return { attach, update, press, evidence };
})();
