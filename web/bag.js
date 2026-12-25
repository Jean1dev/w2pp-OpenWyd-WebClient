"use strict";
// Inventário do layout mobile (ADR 031). Mostra o que as grades originais têm e
// aperta os caminhos do próprio jogo (wyd_bag_*, patch 0041): usar, equipar,
// retirar, atalho e lixeira. O servidor decide; a tela só relê o resultado.
// Com uma loja ou o banco abertos, a mesma tela compra, vende, guarda e retira
// (ADR 032, patch 0042).
window.WydBag = (() => {
  const WORN = 0, CARRIED = 1, SALE = 2, STORED = 3; // "place" dos patches 0041 e 0042
  const SHOP = 1, BANK = 2;                 // wyd_bag_counter; 0: só a bolsa
  const CAN_USE = 1, CAN_EQUIP = 2, CAN_QUICK = 4, TRADING = 8;
  const PARTY_PANEL = 1 << 9;               // a lista do grupo não atrapalha
  // Loja, banco, skills, bolsa e personagem: abertos junto com o balcão.
  const COUNTER_PANELS = PARTY_PANEL | 1 << 3 | 1 << 4 | 1 << 6 | 1 << 7 | 1 << 8;
  const CELLS = [15, 15, 27, 40], CAPE = 15; // espaços por página, por "place"
  const PRICE_LINE = 14, MAX_GOLD = 2_000_000_000;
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
  let mode = 0;         // 0, SHOP ou BANK
  let place = CARRIED;  // o que a grade mostra
  let page = 0;
  let original = false; // o jogador pediu a janela original desta loja ou banco
  let gold = null;      // { out, digits } enquanto digita o valor
  let picked = null;    // { place, slot, item }
  let pending = null;   // ação enviada: { until, key, read, done }
  let asking = false;   // confirmação de descarte ou venda
  let gameNote = "";    // último aviso do jogo já visto
  const evidence = { opens: 0, uses: 0, equips: 0, unequips: 0, quicks: 0, discards: 0, buys: 0, sells: 0, stores: 0, golds: 0, last: null };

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
  const counter = () => call("_wyd_bag_counter") ?? 0;
  const busy = (allowed = PARTY_PANEL) => ((call("_wyd_field_open_panels") ?? 0) & ~allowed) !== 0
    || (call("_wyd_scene_msgbox_message") ?? 0) !== 0;
  const at = i => [place, place === WORN ? i + 1 : page * CELLS[place] + i];
  const carriedGold = () => Math.max(0, call("_wyd_field_my_score", COIN) ?? 0);
  const storedGold = () => Math.max(0, call("_wyd_field_cargo_coin") ?? 0);
  const number = n => n.toLocaleString("pt-BR");
  const itemKey = (place, slot) => [0, 1, 2, 3].map(w => read(place, slot, w)).join();
  // O que muda quando o servidor aceita: a bolsa inteira ou o gold.
  const bagKey = () => Array.from({ length: 60 }, (_, i) => `${read(CARRIED, i, 0)}x${read(CARRIED, i, 1)}`).join();
  const goldKey = () => `${carriedGold()}:${storedGold()}`;

  function build() {
    const go = (nextPlace, nextPage) => { place = nextPlace; page = nextPage; gold = null; ui.grid.scrollTop = 0; pick(null); render(); };
    const tab = (label, name, onClick) => {
      const b = button(label, "wyd-bag-tab", onClick);
      if (name) b.setAttribute("aria-label", name);
      return b;
    };
    const stock = tab("Loja", "", () => go(mode === SHOP ? SALE : STORED, 0));
    const mine = tab("Bolsa", "", () => go(CARRIED, 0));
    const pages = ["1", "2", "3", "4"].map((label, i) => tab(label, "", () => go(place === STORED ? STORED : CARRIED, i)));
    const worn = tab("Equipados", "", () => go(WORN, 0));
    const cells = Array.from({ length: Math.max(...CELLS) }, (_, i) => {
      const art = el("canvas", { width: 1, height: 1 });
      const name = el("span", { className: "wyd-bag-slot" });
      const amount = el("b", { className: "wyd-bag-amount" });
      const refine = el("i", { className: "wyd-bag-refine" });
      const b = el("button", { type: "button", className: "wyd-bag-cell" }, art, name, refine, amount);
      b.addEventListener("click", () => {
        const [place, slot] = at(i);
        const item = read(place, slot, 0);
        gold = null;
        pick(item > 0 ? { place, slot, item } : null);
        render();
      });
      return { b, art, name, amount, refine, key: null };
    });
    const coin = el("span", { className: "wyd-bag-coin" });
    const art = el("canvas", { width: 1, height: 1 });
    const name = el("h3");
    const price = el("p", { className: "wyd-bag-price" });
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
    const buy = button("Comprar", "wyd-bag-main", () => send("buys", "_wyd_bag_buy", "Comprado.", bagKey));
    const sell = button("Vender", "wyd-bag-main", () => { asking = true; say(""); render(); });
    const store = button("Guardar", "wyd-bag-main", () => send("stores", "_wyd_bag_store", "Guardado no banco.", bagKey, CARRIED));
    const fetch = button("Retirar", "wyd-bag-main", () => send("stores", "_wyd_bag_store", "Está na bolsa.", bagKey, STORED));
    const main = el("div", { className: "wyd-bag-row" }, use, equip, unequip, drop, buy, sell, store, fetch);
    const cancel = button("Cancelar", "", () => { asking = false; render(); });
    const confirm = button("Descartar", "wyd-bag-danger", () => mode === SHOP
      ? send("sells", "_wyd_bag_sell", "Vendido.", bagKey) : act("discards", "_wyd_bag_discard"));
    const question = el("p");
    const ask = el("div", { className: "wyd-bag-ask" }, question, el("div", { className: "wyd-bag-row" }, cancel, confirm));
    ask.setAttribute("role", "alertdialog");
    ask.setAttribute("aria-label", "Confirmar");
    // Gold do banco: teclado próprio, porque o do celular cobriria a tela.
    const put = button("Guardar gold", "", () => startGold(0));
    const take = button("Retirar gold", "", () => startGold(1));
    const goldRow = el("div", { className: "wyd-bag-row" }, put, take);
    const goldTitle = el("p"), goldValue = el("output", { className: "wyd-bag-value" });
    const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "000", "⌫"].map(k => {
      const b = button(k, "", () => typeGold(k));
      if (k === "⌫") b.setAttribute("aria-label", "Apagar");
      return b;
    });
    const goldSend = button("Guardar", "wyd-bag-main", sendGold);
    const goldPad = el("div", { className: "wyd-bag-gold" }, goldTitle, goldValue, el("div", { className: "wyd-bag-keys" }, ...keys),
      el("div", { className: "wyd-bag-row" }, button("Voltar", "", () => { gold = null; say(""); render(); }),
        button("Tudo", "", () => { gold.digits = String(goldLimit()); render(); }), goldSend));
    const close = button("✕", "wyd-bag-close", () => { if (mode) call("_wyd_bag_counter_close"); original = mode !== 0; hide(); });
    close.setAttribute("aria-label", "Fechar");
    const legacy = button("Janela original", "wyd-bag-link", () => {
      hide();
      if (mode) original = true; // já está aberta por trás
      else openOriginal();
    });
    const goldTab = button("Gold", "", () => { gold = null; pick(null); render(); });
    const detail = el("div", { className: "wyd-bag-detail" }, el("div", { className: "wyd-bag-head" }, art, el("div", {}, name, price)), lines);
    const grid = el("div", { className: "wyd-bag-grid" }, ...cells.map(c => c.b));
    const more = window.WydMore(() => grid);
    const left = el("div", { className: "wyd-bag-left" }, el("div", { className: "wyd-bag-tabs" }, stock, mine, ...pages, worn), grid,
      el("div", { className: "wyd-bag-foot" }, coin, more.button, goldTab, legacy));
    const right = el("div", { className: "wyd-bag-right" }, close, detail, goldPad, note, quickRow, main, goldRow, ask);
    const root = el("section", { id: "wyd-bag", className: "wyd-bag", hidden: true }, el("div", { className: "wyd-bag-box" }, left, right));
    root.setAttribute("aria-label", "Inventário");
    document.body.append(root);
    ui = { root, more, stock, mine, pages, worn, grid, buy, sell, store, fetch, price, goldRow, put, take, goldPad, goldTitle, goldValue, goldSend, goldTab,
      cells, coin, art, name, lines, note, quick, quickRow, use, equip, unequip, drop, main, ask, question, confirm, detail, detailKey: null };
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
      if (kind !== "quicks") pending = { until: performance.now() + ANSWER_MS, key, read: () => itemKey(place, slot), done: "" };
    } else {
      evidence.last = `${kind}:${result}`;
      say(result === -1 ? "Não há espaço na bolsa." : result === -2 ? "Seu personagem não pode equipar este item." : gameSays() || NOT_NOW, true);
    }
    update();
  }

  // `read` diz quando o servidor respondeu: muda em relação a `before`.
  function sent(result, kind, done, read, before) {
    if (result === 1) {
      evidence[kind]++;
      evidence.last = kind;
      say("");
      pending = { until: performance.now() + ANSWER_MS, key: before, read, done };
    } else {
      evidence.last = `${kind}:${result}`;
      say(result === -1 ? (kind === "stores" && picked?.place === CARRIED ? "Não há espaço no banco." : "Não há espaço na bolsa.")
        : gameSays() || NOT_NOW, true);
    }
    update();
  }

  // Loja e banco. `place` só vai para wyd_bag_store.
  function send(kind, name, done, watch, ...first) {
    if (!picked || pending) return;
    asking = false;
    gameNote = "";
    const before = watch();
    sent(call(name, ...first, picked.slot, picked.item), kind, done, watch, before);
  }

  const goldLimit = () => {
    const [from, to] = gold?.out ? [storedGold(), carriedGold()] : [carriedGold(), storedGold()];
    return Math.max(0, Math.min(from, MAX_GOLD - to));
  };

  function startGold(out) {
    if (pending) return;
    pick(null);
    gold = { out, digits: "" };
    render();
  }

  function typeGold(key) {
    if (!gold || pending) return;
    const digits = key === "⌫" ? gold.digits.slice(0, -1) : gold.digits + key;
    gold.digits = Number(digits) === 0 ? "" : String(Math.min(Number(digits), goldLimit()));
    say("");
    render();
  }

  function sendGold() {
    const amount = Number(gold?.digits);
    if (!amount || pending) return;
    gameNote = "";
    const out = gold.out, before = goldKey();
    const result = call("_wyd_bag_gold", out, amount);
    if (result === 1) gold = null;
    sent(result, "golds", out ? "Gold retirado." : "Gold guardado.", goldKey, before);
  }

  function renderCells() {
    const open = place === STORED ? 7 : call("_wyd_bag_pages") ?? 0;
    const press = (b, on) => b.setAttribute("aria-pressed", String(on));
    ui.stock.hidden = ui.mine.hidden = mode === 0;
    ui.stock.textContent = mode === BANK ? "Banco" : "Loja";
    press(ui.stock, place === SALE || place === STORED);
    press(ui.mine, place === CARRIED);
    ui.worn.hidden = mode !== 0;
    press(ui.worn, place === WORN);
    ui.pages.forEach((b, i) => {
      b.hidden = place === SALE || (place === STORED && i > 2);
      press(b, place !== WORN && i === page);
      b.disabled = !(open & (1 << i));
      b.setAttribute("aria-label", `Página ${i + 1} ${place === STORED ? "do banco" : "da bolsa"}`);
    });
    ui.root.classList.toggle("wyd-bag-sale", place === SALE);
    ui.root.classList.toggle("wyd-bag-stored", place === STORED);
    const count = CELLS[place];
    ui.cells.forEach((c, i) => {
      c.b.hidden = i >= count;
      if (c.b.hidden) return;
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
    ui.coin.textContent = `Gold: ${number(carriedGold())}`;
    ui.goldTab.hidden = mode !== BANK;
    ui.more.update();
  }

  function renderDetail() {
    const key = picked ? `${picked.place}:${picked.slot}:${itemKey(picked.place, picked.slot)}` : "";
    if (key !== ui.detailKey) {
      ui.detailKey = key;
      const count = picked ? call("_wyd_bag_describe", picked.place, picked.slot) ?? 0 : 0;
      ui.name.textContent = !picked ? (mode === BANK ? "Toque em um item ou mova gold" : "Toque em um item") : count > 0 ? text("_wyd_bag_line", 0) : "Item";
      window.WydIcons.draw(ui.art, picked?.item ?? 0);
      ui.lines.replaceChildren();
      // Na loja, a última linha do balão é o preço: fica logo abaixo do nome.
      ui.price.textContent = mode === SHOP && count > PRICE_LINE ? text("_wyd_bag_line", PRICE_LINE) : "";
      for (let i = 1; i < (mode === SHOP ? Math.min(count, PRICE_LINE) : count); i++) {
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
    const carried = free && picked.place === CARRIED;
    const bag = carried && mode === 0;
    ui.buy.hidden = !(free && picked.place === SALE);
    ui.sell.hidden = !(carried && mode === SHOP);
    ui.store.hidden = !(carried && mode === BANK);
    ui.fetch.hidden = !(free && picked.place === STORED);
    ui.use.hidden = !(bag && can & CAN_USE);
    ui.equip.hidden = !(bag && can & CAN_EQUIP);
    ui.unequip.hidden = !(free && picked.place === WORN && picked.slot !== CAPE);
    ui.drop.hidden = !bag;
    ui.quickRow.hidden = asking || !(bag && can & CAN_QUICK);
    ui.main.hidden = asking || !free;
    const question = asking && carried && mode !== BANK;
    ui.ask.hidden = !question;
    ui.detail.hidden = !!gold;
    ui.goldPad.hidden = !gold;
    ui.goldRow.hidden = mode !== BANK || !!gold || !!picked;
    for (const b of [ui.use, ui.equip, ui.unequip, ui.drop, ui.confirm, ui.buy, ui.sell, ui.store, ui.fetch, ui.put, ui.take, ...ui.quick]) b.disabled = !!pending;
    ui.quick.forEach((b, i) => b.setAttribute("aria-pressed",
      String(!!picked && (call("_wyd_field_quick_slot", i, 0) ?? 0) === picked.item)));
    if (question) {
      const amount = read(picked.place, picked.slot, 1);
      const what = `${ui.name.textContent}${amount > 1 ? ` (${amount} unidades)` : ""}`;
      ui.confirm.textContent = mode === SHOP ? "Vender" : "Descartar";
      ui.question.textContent = mode === SHOP ? `Vender ${what}?` : `Descartar ${what}? Não dá para desfazer.`;
    }
    if (mode === BANK && !picked) {
      const money = [`Na bolsa: ${number(carriedGold())}`, `No banco: ${number(storedGold())}`];
      if (ui.lines.textContent !== money.join("")) ui.lines.replaceChildren(...money.map(t => el("p", { textContent: t })));
    }
    if (gold) {
      ui.goldTitle.textContent = `${gold.out ? "Retirar do banco" : "Guardar no banco"} (até ${number(goldLimit())})`;
      ui.goldValue.textContent = number(Number(gold.digits));
      ui.goldSend.textContent = gold.out ? "Retirar" : "Guardar";
      ui.goldSend.disabled = !Number(gold.digits) || !!pending;
    }
  }

  function render() {
    renderCells();
    renderDetail();
  }

  // Chamado pelo laço de client.js.
  function update() {
    if (!ui) return;
    const now = inField() ? counter() : 0;
    if (now === 0) original = false;
    const blocked = !inField() || busy(now ? COUNTER_PANELS : PARTY_PANEL);
    if (ui.root.hidden) {
      if (now && !original && !blocked) show(now);
      return;
    }
    // O jogo abriu uma janela ou caixa (portal, confirmação): ela precisa aparecer.
    if (blocked || (mode && !now)) return hide();
    if (mode !== now) return show(now);
    let answer = "";
    if (pending && pending.read() !== pending.key) {
      answer = pending.done;
      pending = null;
    } else if (pending && performance.now() > pending.until) {
      pending = null;
      if (!ui.note.textContent) say("Nada mudou: o servidor não aceitou ou ainda não respondeu.", true);
    }
    if (picked && read(picked.place, picked.slot, 0) !== picked.item) pick(null);
    if (answer) say(answer);
    const spoken = gameSays();
    if (spoken !== gameNote) {
      gameNote = spoken;
      if (spoken) say(spoken);
    }
    render();
  }

  function show(next = 0) {
    const same = mode === next && place !== SALE && place !== STORED;
    mode = next;
    gold = null;
    if (mode) [place, page] = [mode === SHOP ? SALE : STORED, 0];
    else if (!same || (place === CARRIED && !((call("_wyd_bag_pages") ?? 0) & (1 << page)))) [place, page] = [CARRIED, 0];
    ui.root.setAttribute("aria-label", ["Inventário", "Loja", "Banco"][mode]);
    ui.root.classList.toggle("wyd-bag-counter", mode !== 0);
    ui.grid.scrollTop = 0;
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

  // Botão do HUD. Volta para esta tela quando a loja ou o banco originais estão
  // abertos; com outra janela do jogo, quem serve é o inventário original.
  function press() {
    const now = ui && inField() ? counter() : 0;
    if (now && ui.root.hidden && !busy(COUNTER_PANELS)) {
      original = false;
      return show(now);
    }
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
