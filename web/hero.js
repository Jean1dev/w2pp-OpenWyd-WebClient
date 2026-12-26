"use strict";
// Personagem e skills do layout mobile (ADR 033). Lê as janelas originais e
// aperta os caminhos do próprio jogo (wyd_hero_*, patch 0043): botões "+",
// barra de skills e mestre de skills. O servidor decide; a tela relê o resultado.
//
// Ponto gasto não volta: o toque em "+" só marca, e "Confirmar" envia um por
// vez, parando se a resposta não for a esperada.
window.WydHero = (() => {
  const LEARNED = 4, MASTER = 5;            // "place" de wyd_bag_item (patch 0043)
  const STATS = "stats", SKILLS = "skills", LEARN = "learn";
  const ATTRIBUTE = 0, MASTERY = 1, SKILL = 2; // wyd_hero_points: pontos livres
  const SKILL_PANEL = 1 << 6, PARTY_PANEL = 1 << 9;
  const BULK_FROM = 300, BULK = 100;        // regra do servidor: gasta 100 por toque
  const COST_LINE = 14, ANSWER_MS = 1500;
  const HOLD_MS = 450, REPEAT_MS = 90;
  const NAMES = ["Força", "Inteligência", "Destreza", "Constituição"];
  const FACTS = [[10, "Dano"], [11, "Dano da skill"], [12, "Defesa"], [13, "Vel. de ataque"], [14, "Crítico"], [15, "Velocidade"]];
  const NOT_NOW = "O jogo não aceitou agora. Tente de novo.";

  let call = () => null;
  let openOriginal = () => {};
  let onOpen = () => {};
  let ui = null;
  let tab = STATS;
  let bar = 0;            // página da barra de skills
  let picked = null;      // { place, slot, item } ou { bar, item }
  let staged = [];        // pontos marcados, na ordem: { kind, points }
  let sending = null;     // { total, done, wait: { pool, before, points, until } }
  let pending = null;     // skill pedida ao mestre: { until, key }
  let asking = false;
  let original = false;   // o jogador pediu a janela original do mestre
  let gameNote = "";
  const evidence = { opens: 0, points: 0, assigns: 0, unassigns: 0, learns: 0, last: null };

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function button(label, className, onClick) {
    const b = el("button", { type: "button", className, textContent: label });
    b.addEventListener("click", onClick);
    return b;
  }

  const readText = (name, ...args) => window.WydLogin.readText(call(name, ...args)).replaceAll("_", " ").trim();
  const label = which => readText("_wyd_hero_text", which);
  const points = which => call("_wyd_hero_points", which) ?? 0;
  const itemAt = (place, slot) => call("_wyd_bag_item", place, slot, 0) ?? 0;
  const inField = () => (call("_wyd_bag_pages") ?? 0) !== 0;
  const master = () => call("_wyd_field_skillmaster_visible") === 1;
  const gameSays = () => call("_wyd_scene_message_visible") === 1 ? readText("_wyd_scene_message_text") : "";
  const busy = allowed => ((call("_wyd_field_open_panels") ?? 0) & ~allowed) !== 0 || (call("_wyd_scene_msgbox_message") ?? 0) !== 0;
  const pool = kind => kind < 4 ? ATTRIBUTE : MASTERY;
  const marked = which => staged.reduce((n, s) => n + (pool(s.kind) === which ? s.points : 0), 0);
  const step = (which, left) => which === ATTRIBUTE && left >= BULK_FROM ? BULK : 1;
  // Skill da classe já aprendida (LearnedSkill e classe do personagem).
  const known = item => Math.floor((item - 5000) / 24) === call("_wyd_field_my_score", 7)
    && (((call("_wyd_field_my_score", 6) ?? 0) >>> ((item - 5000) % 24)) & 1) === 1;
  const eighth = item => (item - 5000) % 8 === 7;

  function mastery(i) {
    const [value, limit] = label(6 + i).split("/").map(Number);
    return { value: value || 0, limit: limit || 0 };
  }

  // hint: texto de ajuda, que uma mensagem de verdade substitui.
  function say(message, error = false, hint = false) {
    ui.hint = hint;
    ui.note.textContent = message;
    ui.note.classList.toggle("wyd-hero-error", error);
  }

  function pick(next) {
    picked = next;
    asking = false;
    ui.detailKey = null;
    say("");
  }

  // ---- pontos ----
  function canMark(kind) {
    if (sending || points(pool(kind)) - marked(pool(kind)) <= 0) return false;
    if (kind < 4) return true;
    const m = mastery(kind - 4);
    return m.value + staged.filter(s => s.kind === kind).length < m.limit;
  }

  function mark(kind) {
    if (!canMark(kind)) return false;
    staged.push({ kind, points: step(pool(kind), points(pool(kind)) - marked(pool(kind))) });
    say("");
    render();
    return true;
  }

  // Toque marca um; segurar repete.
  function plus(kind, name) {
    const b = el("button", { type: "button", className: "wyd-hero-plus", textContent: "+" });
    b.setAttribute("aria-label", `Mais ${name}`);
    let timer = 0, held = false;
    const stop = () => { clearTimeout(timer); timer = 0; };
    const repeat = () => { held = true; timer = !ui.root.hidden && mark(kind) ? setTimeout(repeat, REPEAT_MS) : 0; };
    b.addEventListener("pointerdown", () => { stop(); held = false; timer = setTimeout(repeat, HOLD_MS); });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(type, stop);
    b.addEventListener("contextmenu", e => e.preventDefault());
    b.addEventListener("click", () => { stop(); if (!held) mark(kind); held = false; });
    return b;
  }

  function sendNext() {
    const next = staged[0], which = pool(next.kind), before = points(which);
    gameNote = "";
    if (step(which, before) !== next.points) return stopSending("Os pontos mudaram. Confira e marque de novo.");
    if (call("_wyd_hero_spend", next.kind) !== 1) return stopSending(gameSays() || NOT_NOW);
    sending.wait = { pool: which, before, points: next.points, until: performance.now() + ANSWER_MS };
  }

  function stopSending(message) {
    const { done, total } = sending;
    sending = null;
    staged = [];
    evidence.last = `points:${done}/${total}`;
    say(message ? `${message}${done ? ` (${done} de ${total} aplicados.)` : ""}` : "Pontos aplicados.", !!message);
  }

  function confirmPoints() {
    if (sending) return stopSending("Parado."), render();
    if (!staged.length) return;
    sending = { total: marked(ATTRIBUTE) + marked(MASTERY), done: 0, wait: null };
    say("");
    sendNext();
    render();
  }

  function checkAnswer() {
    const { wait } = sending;
    const spent = wait.before - points(wait.pool);
    if (spent === 0) {
      if (performance.now() > wait.until) stopSending(gameSays() || "O servidor não aceitou ou ainda não respondeu.");
      return;
    }
    staged.shift();
    sending.done += Math.max(0, spent);
    evidence.points += Math.max(0, spent);
    if (spent !== wait.points) return stopSending(`O servidor gastou ${spent} pontos em vez de ${wait.points}.`);
    if (staged.length) sendNext();
    else stopSending("");
  }

  // ---- skills ----
  function tapBar(i) {
    const slot = bar * 10 + i, there = call("_wyd_field_belt_item", slot) ?? 0;
    if (picked?.place === LEARNED && call("_wyd_hero_passive", picked.item) !== 1) {
      const result = call("_wyd_hero_assign", picked.slot, picked.item, slot);
      const name = ui.name.textContent;
      evidence.last = `assign:${result}`;
      if (result === 1) {
        evidence.assigns++;
        pick(null);
        say(`${name} no botão ${(i + 1) % 10}.`);
      } else say(gameSays() || NOT_NOW, true);
    } else pick(there > 0 ? { bar: slot, item: there } : null);
    render();
  }

  function unassign() {
    if (picked?.bar === undefined) return;
    const done = call("_wyd_hero_unassign", picked.bar) === 1;
    evidence.last = `unassign:${Number(done)}`;
    if (done) {
      evidence.unassigns++;
      pick(null);
      say("Botão liberado.");
    } else say(NOT_NOW, true);
    render();
  }

  function learn() {
    if (picked?.place !== MASTER || pending) return;
    asking = false;
    gameNote = "";
    const result = call("_wyd_hero_learn", picked.slot, picked.item);
    evidence.last = `learn:${result}`;
    if (result === 1) {
      evidence.learns++;
      pending = { until: performance.now() + ANSWER_MS, item: picked.item };
      say("");
    } else say(gameSays() || NOT_NOW, true);
    render();
  }

  // ---- montagem ----
  function cell(onTap) {
    const art = el("canvas", { width: 1, height: 1 });
    const tag = el("span", { className: "wyd-hero-tag" });
    const b = el("button", { type: "button", className: "wyd-hero-cell" }, art, tag);
    b.addEventListener("click", onTap);
    return { b, art, tag, key: "", drawn: false };
  }

  function paint(c, item) {
    if (c.key === item && (c.drawn || item <= 0)) return;
    c.key = item;
    c.drawn = window.WydIcons.draw(c.art, item);
  }

  function build() {
    const go = next => { tab = next; staged = []; pick(null); ui.list.scrollTop = 0; render(); };
    const tabs = { [STATS]: button("Personagem", "", () => go(STATS)), [SKILLS]: button("Skills", "", () => go(SKILLS)),
      [LEARN]: button("Aprender", "", () => go(LEARN)) };
    const legacy = button("Janela original", "wyd-hero-link", () => {
      const at = master() ? null : tab;
      hide();
      if (at) openOriginal(at);
      else original = true; // já está aberta por trás
    });
    const close = button("✕", "wyd-hero-close", () => { original = master(); if (original) call("_wyd_hero_leave"); hide(); });
    close.setAttribute("aria-label", "Fechar");

    const title = el("h3");
    const row = (kind, name) => {
      const title = el("span", { textContent: name }), value = el("b"), more = el("i"), add = plus(kind, name);
      return { title, value, more, add, node: el("div", { className: "wyd-hero-stat" }, title, el("span", {}, value, more), add) };
    };
    const rows = [...NAMES, "", "", "", ""].map((name, kind) => row(kind, name));
    const free = [el("p", { className: "wyd-hero-free" }), el("p", { className: "wyd-hero-free" })];
    const facts = FACTS.map(([which, name]) => {
      const value = el("b");
      return { which, value, node: el("p", {}, `${name} `, value) };
    });
    const stats = el("div", { className: "wyd-hero-stats" },
      el("div", {}, free[ATTRIBUTE], ...rows.slice(0, 4).map(r => r.node)),
      el("div", {}, free[MASTERY], ...rows.slice(4).map(r => r.node)),
      el("div", { className: "wyd-hero-facts" }, title, ...facts.map(f => f.node)));

    // Aprendidas em grupos; a lista do mestre usa os mesmos espaços.
    const groups = [0, 1, 2, 3, 4].map(() => el("h4"));
    const learned = Array.from({ length: 44 }, (_, slot) => cell(() => tapSkill(LEARNED, slot)));
    const offers = Array.from({ length: 27 }, (_, slot) => cell(() => tapSkill(MASTER, slot)));
    const empty = el("p", { className: "wyd-hero-empty" });
    const list = el("div", { className: "wyd-hero-list" }, empty);
    groups.forEach((h, g) => list.append(h, ...learned.filter((_, i) => groupOf(i) === g).map(c => c.b)));
    list.append(...offers.map(c => c.b));
    const art = el("canvas", { width: 1, height: 1 }), name = el("h3"), cost = el("p", { className: "wyd-hero-cost" });
    const lines = el("div", { className: "wyd-hero-lines" });
    const detail = el("div", { className: "wyd-hero-detail" }, el("div", { className: "wyd-hero-head" }, art, el("div", {}, name, cost)), lines);
    const slots = Array.from({ length: 10 }, (_, i) => {
      const c = cell(() => tapBar(i));
      c.tag.textContent = (i + 1) % 10;
      return c;
    });
    const belt = el("div", { className: "wyd-hero-bar" }, ...slots.map(c => c.b));
    belt.setAttribute("role", "group");
    belt.setAttribute("aria-label", "Botões de skill");
    const skills = el("div", { className: "wyd-hero-skills" }, list, el("div", { className: "wyd-hero-right" }, detail, belt));

    const note = el("p", { className: "wyd-hero-note" });
    note.setAttribute("role", "status");
    const undo = button("Desfazer", "", () => { staged.pop(); render(); });
    const confirm = button("Confirmar", "wyd-hero-main", confirmPoints);
    const turn = button("", "", () => { bar = 1 - bar; if (picked?.bar !== undefined) pick(null); render(); });
    const remove = button("Tirar do botão", "", unassign);
    const cancel = button("Cancelar", "", () => { asking = false; render(); });
    const teach = button("Aprender", "wyd-hero-main", () => { if (asking) return learn(); asking = true; say(""); render(); });
    const more = window.WydMore(() => tab === STATS ? stats : list);
    const foot = el("div", { className: "wyd-hero-foot" }, note, more.button, undo, confirm, remove, turn, cancel, teach);
    const root = el("section", { id: "wyd-hero", className: "wyd-hero", hidden: true }, el("div", { className: "wyd-hero-box" },
      el("div", { className: "wyd-hero-top" }, ...Object.values(tabs), legacy, close), stats, skills, foot));
    root.setAttribute("aria-label", "Personagem e skills");
    document.body.append(root);
    ui = { root, more, tabs, stats, skills, title, rows, free, facts, list, groups, learned, offers, empty, art, name, cost, lines, detail,
      belt, slots, note, undo, confirm, turn, remove, cancel, teach, detailKey: null, hint: false };
  }

  const groupOf = slot => slot < 24 ? slot >> 3 : slot < 36 ? 3 : 4;

  function tapSkill(place, slot) {
    if (pending) return;
    const item = itemAt(place, slot);
    pick(item > 0 ? { place, slot, item } : null);
    render();
  }

  // ---- desenho ----
  function renderStats() {
    const names = [label(0), label(1)].filter(Boolean).join(" / ");
    ui.title.textContent = `${names || "Personagem"}, nível ${(call("_wyd_field_my_score", 4) ?? 0) + 1}`;
    ui.rows.forEach((r, kind) => {
      const m = kind < 4 ? null : mastery(kind - 4);
      if (m) {
        const name = label(kind - 2) || `Maestria ${kind - 3}`;
        if (r.title.textContent !== name) {
          r.title.textContent = name;
          r.add.setAttribute("aria-label", `Mais ${name}`);
        }
      }
      r.value.textContent = m ? `${m.value}/${m.limit}` : points(3 + kind);
      const more = staged.reduce((n, s) => n + (s.kind === kind ? s.points : 0), 0);
      r.more.textContent = more ? ` +${more}` : "";
      r.add.disabled = !canMark(kind);
    });
    for (const which of [ATTRIBUTE, MASTERY]) {
      const left = points(which) - marked(which);
      ui.free[which].textContent = `${which === ATTRIBUTE ? "Atributos" : "Maestrias"}: ${left} ${left === 1 ? "ponto" : "pontos"}`
        + (step(which, left) === BULK ? `, ${BULK} por toque` : "");
    }
    for (const f of ui.facts) f.value.textContent = label(f.which) || "—";
    const total = marked(ATTRIBUTE) + marked(MASTERY);
    ui.confirm.textContent = sending ? `Parar (${sending.done} de ${sending.total})` : total ? `Confirmar ${total}` : "Confirmar";
    ui.confirm.disabled = !sending && !total;
    ui.undo.disabled = !!sending || !total;
    if (total && !sending && !ui.note.textContent) say("Não dá para desfazer depois de confirmar.");
    else if (!total && ui.note.textContent.startsWith("Não dá")) say("");
  }

  function renderSkills() {
    const learning = tab === LEARN;
    const filled = [0, 0, 0, 0, 0];
    ui.learned.forEach((c, slot) => {
      const item = learning ? 0 : itemAt(LEARNED, slot);
      c.b.hidden = item <= 0;
      if (item <= 0) return;
      filled[groupOf(slot)]++;
      paint(c, item);
      c.b.setAttribute("aria-label", `Skill ${slot + 1}`);
      c.tag.textContent = c.drawn ? "" : "?";
      c.b.classList.toggle("wyd-hero-on", picked?.place === LEARNED && picked.slot === slot);
      c.b.classList.toggle("wyd-hero-passive", call("_wyd_hero_passive", item) === 1);
    });
    ui.groups.forEach((h, g) => {
      h.hidden = !filled[g];
      h.textContent = g < 3 ? label(16 + g) || `Grupo ${g + 1}` : g === 3 ? "Segunda classe" : "Especiais";
    });
    let offered = 0;
    ui.offers.forEach((c, slot) => {
      const item = learning ? itemAt(MASTER, slot) : 0;
      c.b.hidden = item <= 0;
      if (item <= 0) return;
      offered++;
      paint(c, item);
      const has = known(item);
      c.b.setAttribute("aria-label", `Skill ${slot + 1}${has ? ", já aprendida" : ""}`);
      c.tag.textContent = has ? "✓" : c.drawn ? "" : "?";
      c.b.classList.toggle("wyd-hero-known", has);
      c.b.classList.toggle("wyd-hero-on", picked?.place === MASTER && picked.slot === slot);
    });
    const none = learning ? !offered : filled.every(n => !n);
    ui.empty.hidden = !none;
    ui.empty.textContent = learning ? "Este mestre não ensina nada." : "Nenhuma skill ainda. Fale com o mestre de skills da sua classe.";
    ui.belt.hidden = learning;
    ui.slots.forEach((c, i) => {
      const slot = bar * 10 + i, item = call("_wyd_field_belt_item", slot) ?? 0;
      paint(c, item);
      c.b.setAttribute("aria-label", `Botão ${(i + 1) % 10}, página ${bar + 1}${item > 0 ? "" : ", vazio"}`);
      c.b.classList.toggle("wyd-hero-on", picked?.bar === slot);
    });
    renderDetail(learning);
    const passive = picked?.place === LEARNED && call("_wyd_hero_passive", picked.item) === 1;
    ui.belt.classList.toggle("wyd-hero-target", picked?.place === LEARNED && !passive);
    ui.turn.textContent = `Página ${bar + 1} de 2`;
    ui.remove.hidden = learning || picked?.bar === undefined;
    ui.turn.hidden = learning;
    const free = points(SKILL);
    ui.cancel.hidden = !learning || !asking;
    ui.teach.hidden = !learning || !picked || known(picked.item);
    ui.teach.disabled = !!pending;
    ui.teach.textContent = asking ? "Confirmar" : "Aprender";
    if (ui.note.textContent && !ui.hint) return;
    const hint = learning ? asking ? `Aprender ${ui.name.textContent}? Não dá para desfazer.${eighth(picked.item) ? " Só dá para ter uma 8ª skill, e ela também custa 50.000.000 de gold." : ""}`
        : `Pontos de skill: ${free}`
      : passive ? "Skill passiva: funciona sozinha, sem botão." : picked?.place === LEARNED ? "Toque no botão onde ela vai ficar." : "";
    if (ui.note.textContent !== hint || !ui.hint) say(hint, false, true);
  }

  function renderDetail(learning) {
    const key = picked ? `${picked.place}:${picked.slot ?? picked.bar}:${picked.item}` : tab;
    if (key === ui.detailKey) return;
    ui.detailKey = key;
    // A skill de um botão é descrita pela janela de skills, se ainda aprendida.
    const slot = picked?.bar === undefined ? picked?.slot : ui.learned.findIndex((_, i) => itemAt(LEARNED, i) === picked.item);
    const count = picked && slot >= 0 ? call("_wyd_bag_describe", picked.place ?? LEARNED, slot) ?? 0 : 0;
    ui.name.textContent = !picked ? "Toque em uma skill" : count > 0 ? readText("_wyd_bag_line", 0) : "Skill";
    window.WydIcons.draw(ui.art, picked?.item ?? 0);
    ui.cost.textContent = learning && count > COST_LINE ? readText("_wyd_bag_line", COST_LINE) : "";
    ui.lines.replaceChildren();
    for (let i = 1; i < (learning ? Math.min(count, COST_LINE) : count); i++) {
      const line = readText("_wyd_bag_line", i);
      if (!line) continue;
      const color = call("_wyd_bag_line_color", i) ?? 0;
      const rgb = [color >> 16 & 255, color >> 8 & 255, color & 255];
      const p = el("p", { textContent: line });
      if (rgb[0] + rgb[1] + rgb[2] >= 200) p.style.color = `rgb(${rgb.join()})`; // escuro não se lê aqui
      ui.lines.append(p);
    }
    ui.detail.scrollTop = 0;
  }

  function render() {
    const learning = master();
    for (const [name, b] of Object.entries(ui.tabs)) b.setAttribute("aria-pressed", String(name === tab));
    ui.tabs[LEARN].hidden = !learning;
    ui.stats.hidden = tab !== STATS;
    ui.skills.hidden = tab === STATS;
    ui.undo.hidden = ui.confirm.hidden = tab !== STATS;
    if (tab === STATS) {
      ui.turn.hidden = ui.remove.hidden = ui.cancel.hidden = ui.teach.hidden = true;
      if (ui.hint) say("");
      renderStats();
    } else renderSkills();
    ui.more.update();
  }

  // Chamado pelo laço de client.js.
  function update() {
    if (!ui) return;
    const learning = inField() && master();
    if (!learning) original = false;
    const blocked = !inField() || busy(PARTY_PANEL | (learning ? SKILL_PANEL : 0));
    if (ui.root.hidden) {
      if (learning && !original && !blocked) show(LEARN);
      return;
    }
    if (blocked) return hide();
    if (tab === LEARN && !learning) return hide();
    if (sending) checkAnswer();
    if (pending) {
      const done = known(pending.item);
      if (done || performance.now() > pending.until) {
        if (done) pick(null);
        if (done || !ui.note.textContent || ui.hint) {
          say(done ? "Skill aprendida. Coloque em um botão na aba Skills." : "Nada mudou: o servidor não aceitou ou ainda não respondeu.", !done);
        }
        pending = null;
      }
    }
    if (picked && (picked.bar === undefined ? itemAt(picked.place, picked.slot) : call("_wyd_field_belt_item", picked.bar)) !== picked.item) pick(null);
    const spoken = gameSays();
    if (spoken !== gameNote) {
      gameNote = spoken;
      if (spoken) say(spoken);
    }
    render();
  }

  function show(next) {
    tab = next;
    staged = [];
    sending = pending = null;
    bar = call("_wyd_field_belt_page") === 1 ? 1 : 0;
    gameNote = gameSays();
    pick(null);
    ui.root.hidden = false;
    ui.list.scrollTop = 0;
    render();
    evidence.opens++;
    window.WydPad.stop();
    onOpen();
  }

  function hide() {
    ui.root.hidden = true;
    staged = [];
    sending = pending = null;
  }

  // Botões do HUD. Com outra janela do jogo aberta, valem as teclas originais.
  function press(next) {
    if (!ui || !inField()) return openOriginal(next);
    if (master() && !busy(PARTY_PANEL | SKILL_PANEL)) return show(next === SKILLS ? LEARN : next);
    if (busy(PARTY_PANEL)) return openOriginal(next);
    show(next);
  }

  function attach(options) {
    call = options.call;
    openOriginal = options.openOriginal;
    onOpen = options.onOpen ?? onOpen;
    build();
  }

  return { attach, update, press, evidence, STATS, SKILLS };
})();
