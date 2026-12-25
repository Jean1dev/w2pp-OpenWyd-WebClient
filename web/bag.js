"use strict";
// Inventário do layout mobile (ADR 031). Mostra o que as grades originais têm e
// aperta os caminhos do próprio jogo (wyd_bag_*, patch 0041): usar, equipar,
// retirar, atalho e lixeira. O servidor decide; a tela só relê o resultado.
window.WydBag = (() => {
  const WORN = 0, CARRIED = 1;              // "place" do patch 0041
  const CAN_USE = 1, CAN_EQUIP = 2, CAN_QUICK = 4, TRADING = 8;
  const PARTY_PANEL = 1 << 9;               // a lista do grupo não atrapalha
  const CELLS = 15, WORN_TAB = 4, CAPE = 15;
  const ANSWER_MS = 1500;
  const COIN = 5;                           // wyd_field_my_score
  // Mesma ordem dos espaços de equipamento do protocolo (1 a 15).
  const SLOTS = ["Elmo", "Peito", "Calça", "Luvas", "Botas", "Mão esq.", "Mão dir.", "Anel", "Colar", "Orbe",
    "Pedra", "Guilda", "Evento", "Montaria", "Capa"];
  const NOT_NOW = "O jogo não aceitou agora. Tente de novo.";

  let call = () => null;
  let openOriginal = () => {};
  let onOpen = () => {};
  let ui = null;
  let tab = 0;          // 0 a 3: páginas da bolsa; 4: equipados
  let picked = null;    // { place, slot, item }
  let pending = null;   // ação enviada: { until, key }
  let asking = false;   // confirmação de descarte
  let gameNote = "";    // último aviso do jogo já visto
  const evidence = { opens: 0, uses: 0, equips: 0, unequips: 0, quicks: 0, discards: 0, last: null };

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

  const text = (name, ...args) => window.WydLogin.readText(call(name, ...args)).replaceAll("_", " ").trim();
  const read = (place, slot, which) => call("_wyd_bag_item", place, slot, which) ?? 0;
  const inField = () => (call("_wyd_bag_pages") ?? 0) !== 0;
  const busy = () => ((call("_wyd_field_open_panels") ?? 0) & ~PARTY_PANEL) !== 0
    || (call("_wyd_scene_msgbox_message") ?? 0) !== 0;
  const at = i => tab === WORN_TAB ? [WORN, i + 1] : [CARRIED, tab * CELLS + i];
  const itemKey = (place, slot) => [0, 1, 2, 3].map(w => read(place, slot, w)).join();

  function build() {
    const tabs = ["1", "2", "3", "4", "Equipados"].map((label, i) => {
      const b = button(label, "wyd-bag-tab", () => { tab = i; pick(null); render(); });
      b.setAttribute("aria-label", i === WORN_TAB ? label : `Página ${label} da bolsa`);
      return b;
    });
    const cells = Array.from({ length: CELLS }, (_, i) => {
      const art = el("canvas", { width: 1, height: 1 });
      const name = el("span", { className: "wyd-bag-slot" });
      const amount = el("b", { className: "wyd-bag-amount" });
      const refine = el("i", { className: "wyd-bag-refine" });
      const b = el("button", { type: "button", className: "wyd-bag-cell" }, art, name, refine, amount);
      b.addEventListener("click", () => {
        const [place, slot] = at(i);
        const item = read(place, slot, 0);
        pick(item > 0 ? { place, slot, item } : null);
        render();
      });
      return { b, art, name, amount, refine, key: null };
    });
    const coin = el("span", { className: "wyd-bag-coin" });
    const art = el("canvas", { width: 1, height: 1 });
    const name = el("h3");
    const lines = el("div", { className: "wyd-bag-lines" });
    const note = el("p", { className: "wyd-bag-note" });
    note.setAttribute("role", "status");
    const quick = ["Q", "W", "E"].map((k, i) => {
      const b = button(k, "", () => act("quicks", "_wyd_bag_quick", `Colocado no atalho ${k}.`, i));
      b.setAttribute("aria-label", `Colocar no atalho ${k}`);
      return b;
    });
    const quickRow = el("div", { className: "wyd-bag-row" }, el("span", { textContent: "Atalho" }), ...quick);
    const use = button("Usar", "wyd-bag-main", () => act("uses", "_wyd_bag_use"));
    const equip = button("Equipar", "wyd-bag-main", () => act("equips", "_wyd_bag_equip"));
    const unequip = button("Retirar", "wyd-bag-main", () => act("unequips", "_wyd_bag_unequip"));
    const drop = button("Descartar", "wyd-bag-danger", () => { asking = true; say(""); render(); });
    const main = el("div", { className: "wyd-bag-row" }, use, equip, unequip, drop);
    const cancel = button("Cancelar", "", () => { asking = false; render(); });
    const confirm = button("Descartar", "wyd-bag-danger", () => act("discards", "_wyd_bag_discard"));
    const question = el("p");
    const ask = el("div", { className: "wyd-bag-ask" }, question, el("div", { className: "wyd-bag-row" }, cancel, confirm));
    ask.setAttribute("role", "alertdialog");
    ask.setAttribute("aria-label", "Confirmar descarte");
    const close = button("✕", "wyd-bag-close", hide);
    close.setAttribute("aria-label", "Fechar");
    const original = button("Janela original", "wyd-bag-link", () => { hide(); openOriginal(); });
    const detail = el("div", { className: "wyd-bag-detail" }, el("div", { className: "wyd-bag-head" }, art, name), lines);
    const left = el("div", { className: "wyd-bag-left" }, el("div", { className: "wyd-bag-tabs" }, ...tabs),
      el("div", { className: "wyd-bag-grid" }, ...cells.map(c => c.b)),
      el("div", { className: "wyd-bag-foot" }, coin, original));
    const right = el("div", { className: "wyd-bag-right" }, close, detail, note, quickRow, main, ask);
    const root = el("section", { id: "wyd-bag", className: "wyd-bag", hidden: true }, el("div", { className: "wyd-bag-box" }, left, right));
    root.setAttribute("aria-label", "Inventário");
    document.body.append(root);
    ui = { root, tabs, cells, coin, art, name, lines, note, quick, quickRow, use, equip, unequip, drop, main, ask, question, confirm, detail, detailKey: null };
  }

  function say(message, error = false) {
    ui.note.textContent = message;
    ui.note.classList.toggle("wyd-bag-error", error);
  }

  function pick(next) {
    picked = next;
    pending = null;
    asking = false;
    ui.detailKey = null;
    say("");
  }

  const gameSays = () => call("_wyd_scene_message_visible") === 1 ? text("_wyd_scene_message_text") : "";

  function act(kind, name, done = "", ...args) {
    if (!picked || pending) return;
    asking = false;
    const { place, slot, item } = picked;
    const key = itemKey(place, slot);
    gameNote = "";
    const result = call(name, slot, item, ...args);
    if (result === 1) {
      evidence[kind]++;
      evidence.last = kind;
      say(done);
      // Espera a resposta antes de aceitar outro toque: repetir desfaria a troca.
      if (kind !== "quicks") pending = { until: performance.now() + ANSWER_MS, key };
    } else {
      evidence.last = `${kind}:${result}`;
      say(result === -1 ? "Não há espaço na bolsa." : result === -2 ? "Seu personagem não pode equipar este item." : gameSays() || NOT_NOW, true);
    }
    update();
  }

  function renderCells() {
    const pages = call("_wyd_bag_pages") ?? 0;
    ui.tabs.forEach((b, i) => {
      b.setAttribute("aria-pressed", String(i === tab));
      b.disabled = i < WORN_TAB && !(pages & (1 << i));
    });
    ui.cells.forEach((c, i) => {
      const [place, slot] = at(i);
      const key = itemKey(place, slot), item = read(place, slot, 0);
      const worn = place === WORN ? SLOTS[i] : "";
      c.b.classList.toggle("wyd-bag-on", !!picked && picked.place === place && picked.slot === slot);
      const cellKey = `${place}:${slot}:${key}`;
      // Sem o desenho, tenta de novo: a textura pode ainda não ter chegado.
      if (c.key === cellKey && (c.drawn || item === 0)) return;
      c.key = cellKey;
      c.drawn = window.WydIcons.draw(c.art, item);
      const amount = read(place, slot, 1), refine = read(place, slot, 2);
      c.name.textContent = c.drawn ? "" : item > 0 ? "?" : worn;
      c.amount.textContent = amount > 1 ? amount : "";
      c.refine.textContent = refine > 0 ? `+${refine}` : "";
      c.b.classList.toggle("wyd-bag-trading", (read(place, slot, 3) & TRADING) !== 0);
      c.b.setAttribute("aria-label", [worn || `Espaço ${i + 1}`, item > 0 ? "com item" : "vazio",
        refine > 0 ? `+${refine}` : "", amount > 1 ? `${amount} unidades` : ""].filter(Boolean).join(", "));
    });
    ui.coin.textContent = `Gold: ${Math.max(0, call("_wyd_field_my_score", COIN) ?? 0).toLocaleString("pt-BR")}`;
  }

  function renderDetail() {
    const key = picked ? `${picked.place}:${picked.slot}:${itemKey(picked.place, picked.slot)}` : "";
    if (key !== ui.detailKey) {
      ui.detailKey = key;
      const count = picked ? call("_wyd_bag_describe", picked.place, picked.slot) ?? 0 : 0;
      ui.name.textContent = !picked ? "Toque em um item" : count > 0 ? text("_wyd_bag_line", 0) : "Item";
      window.WydIcons.draw(ui.art, picked?.item ?? 0);
      ui.lines.replaceChildren();
      for (let i = 1; i < count; i++) {
        const line = text("_wyd_bag_line", i);
        if (!line) continue;
        const p = el("p", { textContent: line });
        const color = call("_wyd_bag_line_color", i) ?? 0;
        const rgb = [color >> 16 & 255, color >> 8 & 255, color & 255];
        if (rgb[0] + rgb[1] + rgb[2] >= 200) p.style.color = `rgb(${rgb.join()})`; // escuro não se lê aqui
        ui.lines.append(p);
      }
      ui.detail.scrollTop = 0;
    }
    const can = picked ? read(picked.place, picked.slot, 3) : 0;
    const free = !!picked && !(can & TRADING);
    const bag = free && picked.place === CARRIED;
    ui.use.hidden = !(bag && can & CAN_USE);
    ui.equip.hidden = !(bag && can & CAN_EQUIP);
    ui.unequip.hidden = !(free && picked.place === WORN && picked.slot !== CAPE);
    ui.drop.hidden = !bag;
    ui.quickRow.hidden = asking || !(bag && can & CAN_QUICK);
    ui.main.hidden = asking || !free;
    ui.ask.hidden = !(asking && bag);
    for (const b of [ui.use, ui.equip, ui.unequip, ui.drop, ui.confirm, ...ui.quick]) b.disabled = !!pending;
    ui.quick.forEach((b, i) => b.setAttribute("aria-pressed",
      String(!!picked && (call("_wyd_field_quick_slot", i, 0) ?? 0) === picked.item)));
    if (asking && bag) {
      const amount = read(picked.place, picked.slot, 1);
      ui.question.textContent = `Descartar ${ui.name.textContent}${amount > 1 ? ` (${amount} unidades)` : ""}? Não dá para desfazer.`;
    }
  }

  function render() {
    renderCells();
    renderDetail();
  }

  // Chamado pelo laço de client.js.
  function update() {
    if (!ui || ui.root.hidden) return;
    // O jogo abriu uma janela ou caixa (portal, confirmação): ela precisa aparecer.
    if (!inField() || busy()) return hide();
    if (picked) {
      const same = read(picked.place, picked.slot, 0) === picked.item;
      if (pending && itemKey(picked.place, picked.slot) !== pending.key) pending = null;
      else if (pending && performance.now() > pending.until) {
        pending = null;
        if (!ui.note.textContent) say("Nada mudou: o servidor não aceitou ou ainda não respondeu.", true);
      }
      if (!same) pick(null);
    }
    const now = gameSays();
    if (now !== gameNote) {
      gameNote = now;
      if (now) say(now);
    }
    render();
  }

  function show() {
    if (tab < WORN_TAB && !((call("_wyd_bag_pages") ?? 0) & (1 << tab))) tab = 0;
    gameNote = gameSays();
    pick(null);
    ui.root.hidden = false;
    render();
    evidence.opens++;
    window.WydPad.stop();
    onOpen();
  }

  function hide() {
    ui.root.hidden = true;
  }

  // Botão do HUD. Com uma janela do jogo aberta (loja, banco), quem serve é o
  // inventário original.
  function press() {
    if (!ui || !inField() || busy()) return openOriginal();
    if (ui.root.hidden) show();
    else hide();
  }

  function attach(options) {
    call = options.call;
    openOriginal = options.openOriginal;
    onOpen = options.onOpen ?? onOpen;
    build();
  }

  return { attach, update, press, evidence };
})();
