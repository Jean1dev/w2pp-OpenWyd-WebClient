"use strict";
// Grupo e troca do layout mobile (ADR 035). Lê a lista do grupo e a janela de
// troca originais e aperta os caminhos do próprio jogo (wyd_party_*, wyd_trade_*,
// patch 0045). O servidor decide; as telas só releem o resultado.
//
// Na troca, item e gold oferecidos não saem mais (regra do servidor): a saída é
// cancelar. Confirmar só vale na tela que mostra os dois lados e pergunta antes.
window.WydSocial = (() => {
  const CARRIED = 1, MINE = 6, THEIRS = 7;   // "place" de wyd_bag_item (patch 0045)
  const OFFERS = 15, PER_PAGE = 15;
  const PARTY_PANEL = 1 << 9, BAG_PANEL = 1 << 7, TRADE_PANEL = 1 << 5;
  const INVITED = 1, LEADER = 2;             // wyd_field_party_value(linha, 1)
  const COIN = 5;                            // wyd_field_my_score
  const TRADING = 8;                         // wyd_bag_item(.., 3)
  const MAX_GOLD = 2_000_000_000;
  const ANSWER_MS = 1500, STUCK_MS = 4000, TOAST_MS = 5000;
  const NOT_NOW = "O jogo não aceitou agora. Tente de novo.";

  let call = () => null;
  let openOriginal = () => {};
  let onOpen = () => {};
  let ui = null;
  let removing = null;   // { row, id, name } à espera da confirmação
  let pending = null;    // { until, read, key, done }
  let answered = null;   // { id, until } depois de aceitar um convite
  let toastUntil = 0;
  let gameNote = "";
  // Troca aberta: { view: "offer" | "bag" | "gold", page, picked, digits, asking,
  // original, theirs, changed, bothSince, bag }
  let deal = null;
  const evidence = { opens: 0, invites: 0, joins: 0, declines: 0, removes: 0, asks: 0, deals: 0, offers: 0, golds: 0, checks: 0, cancels: 0, done: 0, last: null };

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
  const party = (row, field) => call("_wyd_field_party_value", row, field) ?? -1;
  const trade = field => call("_wyd_field_trade_value", field) ?? -1;
  const inField = () => call("_wyd_field_has_my_human") === 1;
  const panels = () => call("_wyd_field_open_panels") ?? 0;
  const box = () => call("_wyd_scene_msgbox_message") ?? 0;
  const myId = () => call("_wyd_field_myhuman_id") >>> 0;
  const nameOf = id => text("_wyd_field_human_name", id) || "Jogador";
  const gold = () => Math.max(0, call("_wyd_field_my_score", COIN) ?? 0);
  const number = n => n.toLocaleString("pt-BR");
  const gameSays = () => call("_wyd_scene_message_visible") === 1 ? text("_wyd_scene_message_text") : "";
  const itemKey = (place, slot) => [0, 1, 2].map(w => read(place, slot, w)).join();
  const sideKey = (place, field) => `${Array.from({ length: OFFERS }, (_, i) => itemKey(place, i)).join(";")}|${trade(field)}`;
  const bagKey = () => `${Array.from({ length: 60 }, (_, i) => itemKey(CARRIED, i)).join(";")}|${gold()}`;
  const count = place => Array.from({ length: OFFERS }, (_, i) => read(place, i, 0)).filter(i => i > 0).length;

  function members() {
    return Array.from({ length: Math.max(0, call("_wyd_field_party_count") ?? 0) }, (_, row) =>
      ({ row, id: party(row, 0), state: party(row, 1), level: party(row, 2), name: text("_wyd_party_name", row) || "Jogador" }));
  }
  const partyKey = () => members().map(m => `${m.id}:${m.state}`).join();

  function nearby() {
    const list = [], x = call("_wyd_field_myhuman_x"), y = call("_wyd_field_myhuman_y");
    for (let id = call("_wyd_social_next", 0) >>> 0; id; id = call("_wyd_social_next", id) >>> 0) {
      list.push({ id, name: nameOf(id), away: Math.hypot(call("_wyd_field_human_x", id) - x, call("_wyd_field_human_y", id) - y) });
    }
    return list.sort((a, b) => a.away - b.away);
  }

  function say(node, message, error = false) {
    node.textContent = message;
    node.classList.toggle("wyd-bag-error", error);
  }

  function toast(message) {
    ui.toast.textContent = message;
    ui.toast.hidden = false;
    toastUntil = performance.now() + TOAST_MS;
  }

  // ---- tela do grupo ----
  function buildParty() {
    const list = () => el("div", { className: "wyd-social-list" });
    const mine = list(), near = list();
    const moreMine = window.WydMore(() => mine), moreNear = window.WydMore(() => near);
    const note = el("p", { className: "wyd-bag-note" });
    note.setAttribute("role", "status");
    const close = button("✕", "wyd-bag-close", () => { ui.party.hidden = true; });
    close.setAttribute("aria-label", "Fechar");
    const legacy = button("", "wyd-bag-link", () => { ui.party.hidden = true; openOriginal(); });
    const question = el("p"), confirm = button("", "wyd-bag-danger", remove);
    const ask = el("div", { className: "wyd-social-confirm", hidden: true }, question,
      button("Voltar", "", () => { removing = null; renderParty(); }), confirm);
    ask.setAttribute("role", "alertdialog");
    ask.setAttribute("aria-label", "Confirmar");
    const title = el("h3", { textContent: "Meu grupo" });
    const root = el("section", { id: "wyd-social", className: "wyd-bag wyd-social", hidden: true }, el("div", { className: "wyd-bag-box" }, close,
      el("div", { className: "wyd-social-cols" },
        el("div", { className: "wyd-social-col" }, el("div", { className: "wyd-social-head" }, title, moreMine.button), mine),
        el("div", { className: "wyd-social-col" }, el("div", { className: "wyd-social-head" }, el("h3", { textContent: "Jogadores perto" }), moreNear.button), near)),
      ask, el("div", { className: "wyd-social-foot" }, note, legacy)));
    root.setAttribute("aria-label", "Grupo");
    document.body.append(root);
    return { party: root, title, mine, near, moreMine, moreNear, partyNote: note, legacy, ask, question, confirm, partyKey: null, nearKey: null };
  }

  // Refaz a lista só quando ela muda, para não trocar o botão sob o dedo.
  function renderParty() {
    const all = members(), me = myId();
    const invited = all[0]?.state === INVITED;
    const rows = invited ? [] : all;
    const lead = rows.some(m => m.state === LEADER && m.id === me);
    const life = m => {
      const l = call("_wyd_field_human_present", m.id) === 1 ? call("_wyd_field_human_life", m.id) ?? -1 : -1;
      return l < 0 ? "longe" : `${Math.ceil(l)}% de vida`;
    };
    const key = JSON.stringify([rows, lead, !!pending]);
    if (key !== ui.partyKey) {
      ui.partyKey = key;
      ui.mine.replaceChildren(...rows.map(m => {
        const info = el("small");
        info.dataset.row = m.row;
        const row = el("div", { className: "wyd-social-row" }, el("div", {}, el("b", { textContent: m.name }), info));
        if (m.id === me || lead) {
          const b = button(m.id === me ? "Sair" : "Tirar", "", () => { removing = m; say(ui.partyNote, ""); renderParty(); });
          b.setAttribute("aria-label", m.id === me ? "Sair do grupo" : `Tirar ${m.name} do grupo`);
          b.disabled = !!pending;
          row.append(b);
        }
        return row;
      }));
      if (!rows.length) ui.mine.append(el("p", { textContent: "Você não está em um grupo. Convide alguém que esteja perto." }));
    }
    for (const info of ui.mine.querySelectorAll("small")) {
      const m = rows[info.dataset.row];
      const line = [`Nv ${m.level + 1}`, m.state === LEADER ? "líder" : "", m.id === me ? "você" : life(m)].filter(Boolean).join(" · ");
      if (info.textContent !== line) info.textContent = line;
    }
    const others = nearby();
    const canInvite = !invited && (!rows.length || lead);
    const joined = new Set(rows.map(m => m.id));
    const nearKey = JSON.stringify([others.map(o => [o.id, o.name, joined.has(o.id)]).sort((a, b) => a[0] - b[0]), canInvite, !!pending]);
    if (nearKey !== ui.nearKey) {
      ui.nearKey = nearKey;
      ui.near.replaceChildren(...others.map(o => {
        const row = el("div", { className: "wyd-social-row" }, el("div", {}, el("b", { textContent: o.name }), el("small", { textContent: joined.has(o.id) ? "no seu grupo" : "" })));
        const add = (label, spoken, run) => {
          const b = button(label, "", run);
          b.setAttribute("aria-label", spoken);
          b.disabled = !!pending;
          row.append(b);
        };
        if (canInvite && !joined.has(o.id)) add("Convidar", `Convidar ${o.name} para o grupo`, () => invite(o));
        add("Trocar", `Pedir troca a ${o.name}`, () => askTrade(o));
        return row;
      }));
      if (!others.length) ui.near.append(el("p", { textContent: "Nenhum jogador à vista." }));
    }
    if (removing && !rows.some(m => m.row === removing.row && m.id === removing.id)) removing = null;
    ui.ask.hidden = !removing;
    if (removing) {
      const leave = removing.id === me;
      ui.question.textContent = leave ? "Sair do grupo?" : `Tirar ${removing.name} do grupo?`;
      ui.confirm.textContent = leave ? "Sair" : "Tirar";
    }
    ui.legacy.textContent = panels() & PARTY_PANEL ? "Esconder a lista do jogo" : "Mostrar a lista do jogo";
    ui.moreMine.update();
    ui.moreNear.update();
  }

  // Convite e pedido de troca não têm resposta de recusa: só a espera do toque.
  function invite(o) {
    if (pending) return;
    gameNote = "";
    const result = call("_wyd_party_invite", o.id);
    evidence.last = `invite:${result}`;
    if (result === 1) {
      evidence.invites++;
      pending = { until: performance.now() + ANSWER_MS };
      say(ui.partyNote, `Convite enviado a ${o.name}. Quem já tem grupo ou nível muito diferente não recebe.`);
    } else say(ui.partyNote, gameSays() || NOT_NOW, true);
    renderParty();
  }

  function askTrade(o) {
    if (pending) return;
    gameNote = "";
    const result = call("_wyd_trade_ask", o.id);
    evidence.last = `ask:${result}`;
    if (result === 1) {
      evidence.asks++;
      pending = { until: performance.now() + ANSWER_MS };
      say(ui.partyNote, `Pedido enviado. A troca abre quando ${o.name} aceitar.`);
    } else say(ui.partyNote, result === -1 ? `${o.name} está longe. Chegue mais perto.` : gameSays() || "Não dá para trocar agora ou neste lugar.", true);
    renderParty();
  }

  function remove() {
    if (!removing || pending) return;
    const { row, id, name } = removing;
    removing = null;
    gameNote = "";
    const key = partyKey();
    const result = call("_wyd_party_remove", row, id);
    evidence.last = `remove:${result}`;
    if (result === 1) {
      evidence.removes++;
      say(ui.partyNote, "");
      pending = { until: performance.now() + ANSWER_MS, key, read: partyKey, done: id === myId() ? "Você saiu do grupo." : `${name} saiu do grupo.` };
    } else say(ui.partyNote, gameSays() || NOT_NOW, true);
    renderParty();
  }

  // ---- convite e pedido recebidos ----
  function buildPrompt() {
    const title = el("p");
    const note = el("p", { className: "wyd-bag-note" });
    const no = button("Recusar", "", () => reply(0)), yes = button("Aceitar", "wyd-bag-main", () => reply(1));
    const root = el("section", { id: "wyd-social-prompt", className: "wyd-bag wyd-social-prompt", hidden: true },
      el("div", { className: "wyd-social-card" }, title, note, el("div", { className: "wyd-bag-row" }, no, yes)));
    root.setAttribute("role", "alertdialog");
    root.setAttribute("aria-label", "Pedido recebido");
    document.body.append(root);
    return { prompt: root, promptTitle: title, promptNote: note, asked: null };
  }

  function reply(yes) {
    const asked = ui.asked;
    if (!asked) return;
    const result = call(asked.trade ? "_wyd_trade_answer" : "_wyd_party_answer", asked.id, yes);
    evidence.last = `${asked.trade ? "deal" : "join"}:${yes}:${result}`;
    if (result !== 1) return say(ui.promptNote, gameSays() || NOT_NOW, true);
    if (!yes) evidence.declines++;
    else if (asked.trade) evidence.deals++;
    else {
      evidence.joins++;
      answered = { id: asked.id, until: performance.now() + ANSWER_MS };
    }
    update();
  }

  function renderPrompt() {
    const from = call("_wyd_trade_request") >>> 0;
    const invite = !from && party(0, 1) === INVITED ? party(0, 0) : 0;
    let late = false;
    if (answered) {
      if (invite !== answered.id) answered = null;
      else if (performance.now() > answered.until) { answered = null; late = true; }
    }
    // O convite espera o jogador sair das outras telas; o pedido de troca para o jogo.
    const covered = document.querySelector(".wyd-bag:not([hidden]):not(.wyd-social-prompt), .wyd-hero:not([hidden])");
    const id = from || (invite > 0 && !answered && !covered && !box() && !(panels() & ~PARTY_PANEL) ? invite : 0);
    const key = `${from ? "t" : "p"}${id}`;
    if (!id) ui.asked = null;
    else if (ui.asked?.key !== key || late) {
      if (from) { window.WydPad.stop(); onOpen(); }
      ui.asked = { key, id, trade: !!from };
      ui.promptTitle.textContent = from ? `${nameOf(id)} quer fazer uma troca com você.`
        : `${text("_wyd_party_name", 0) || "Um jogador"} (nível ${party(0, 2) + 1}) chamou você para um grupo.`;
      say(ui.promptNote, late ? "O servidor não aceitou ou ainda não respondeu." : "", late);
    }
    ui.prompt.classList.toggle("wyd-social-modal", !!from);
    ui.prompt.hidden = !id;
  }

  // ---- troca ----
  function cells(total, onPick) {
    return Array.from({ length: total }, (_, i) => {
      const art = el("canvas", { width: 1, height: 1 }), name = el("span", { className: "wyd-bag-slot" });
      const refine = el("i", { className: "wyd-bag-refine" }), amount = el("b", { className: "wyd-bag-amount" });
      const b = el("button", { type: "button", className: "wyd-bag-cell" }, art, name, refine, amount);
      b.addEventListener("click", () => onPick(i));
      return { b, art, name, refine, amount, key: null, drawn: false };
    });
  }

  function buildTrade() {
    const pick = (place, slot) => {
      const item = read(place, slot, 0);
      deal.picked = item > 0 ? { place, slot, item } : null;
      deal.asking = false;
      say(ui.dealNote, "");
      renderTrade();
    };
    const go = (view, page = 0) => {
      Object.assign(deal, { view, page, picked: null, digits: "", asking: false });
      say(ui.dealNote, view === "bag" ? "O que entra na troca só sai se você cancelar." : "");
      renderTrade();
    };
    const tab = (label, name, onClick) => {
      const b = button(label, "wyd-bag-tab", onClick);
      if (name) b.setAttribute("aria-label", name);
      return b;
    };
    const offerTab = tab("Troca", "", () => go("offer"));
    const pageTabs = [0, 1, 2, 3].map(i => tab(`${i ? "" : "Bolsa "}${i + 1}`, `Página ${i + 1} da bolsa`, () => go("bag", i)));
    const goldTab = tab("Gold", "", () => go("gold"));
    const side = (place, title) => {
      const list = cells(OFFERS, i => pick(place, i));
      const head = el("h3", { textContent: title }), state = el("b", { className: "wyd-trade-state" }), money = el("p", { className: "wyd-bag-price" });
      return { list, head, state, money, node: el("div", { className: "wyd-trade-side" }, el("div", { className: "wyd-social-head" }, head, money, state), el("div", { className: "wyd-bag-grid" }, ...list.map(c => c.b))) };
    };
    const mine = side(MINE, "Você dá"), theirs = side(THEIRS, "");
    const offer = el("div", { className: "wyd-trade-sides" }, mine.node, theirs.node);
    const bag = cells(PER_PAGE, i => pick(CARRIED, deal.page * PER_PAGE + i));
    const bagGrid = el("div", { className: "wyd-bag-grid wyd-trade-bag" }, ...bag.map(c => c.b));
    const goldTitle = el("p"), goldValue = el("output", { className: "wyd-bag-value" });
    const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "000", "⌫"].map(k => {
      const b = button(k, "", () => {
        const digits = k === "⌫" ? deal.digits.slice(0, -1) : deal.digits + k;
        deal.digits = Number(digits) === 0 ? "" : String(Math.min(Number(digits), goldLimit()));
        renderTrade();
      });
      if (k === "⌫") b.setAttribute("aria-label", "Apagar");
      return b;
    });
    const goldPad = el("div", { className: "wyd-bag-gold wyd-trade-gold" }, goldTitle, goldValue, el("div", { className: "wyd-bag-keys" }, ...keys));
    const art = el("canvas", { width: 1, height: 1 }), name = el("h3"), lines = el("div", { className: "wyd-bag-lines" });
    const detail = el("div", { className: "wyd-bag-detail" }, el("div", { className: "wyd-bag-head" }, art, name), lines);
    const note = el("p", { className: "wyd-bag-note" });
    note.setAttribute("role", "status");
    const put = button("Colocar na troca", "wyd-bag-main", putItem);
    const pay = button("Oferecer gold", "wyd-bag-main", putGold);
    const review = button("Ver a troca", "", () => go("offer"));
    const check = button("Confirmar", "wyd-bag-main", () => {
      if (trade(2) === 1) return setCheck(0);
      deal.asking = true;
      deal.picked = null;
      say(ui.dealNote, "");
      renderTrade();
    });
    const cancel = button("Cancelar troca", "wyd-bag-danger", () => { if (call("_wyd_trade_cancel") === 1) evidence.cancels++; update(); });
    const main = el("div", { className: "wyd-bag-row" }, cancel, put, pay, review, check);
    const question = el("p"), sure = button("Confirmar troca", "wyd-bag-main", () => setCheck(1));
    const ask = el("div", { className: "wyd-bag-ask", hidden: true }, question,
      el("div", { className: "wyd-bag-row" }, button("Voltar", "", () => { deal.asking = false; renderTrade(); }), sure));
    ask.setAttribute("role", "alertdialog");
    ask.setAttribute("aria-label", "Confirmar troca");
    const legacy = button("Janela original", "wyd-bag-link", () => { deal.original = true; ui.trade.hidden = true; });
    const left = el("div", { className: "wyd-bag-left" }, el("div", { className: "wyd-bag-tabs" }, offerTab, ...pageTabs, goldTab), offer, bagGrid, goldPad,
      el("div", { className: "wyd-bag-foot" }, legacy));
    const root = el("section", { id: "wyd-trade", className: "wyd-bag wyd-bag-counter wyd-trade", hidden: true },
      el("div", { className: "wyd-bag-box" }, left, el("div", { className: "wyd-bag-right" }, detail, note, main, ask)));
    root.setAttribute("aria-label", "Troca");
    document.body.append(root);
    return { trade: root, offerTab, pageTabs, goldTab, mineSide: mine, theirSide: theirs, offer, bag, bagGrid, goldPad, goldTitle, goldValue,
      art, name, lines, detail, dealNote: note, put, pay, review, check, main, dealAsk: ask, dealQuestion: question, sure, detailKey: null };
  }

  const goldLimit = () => Math.min(gold(), MAX_GOLD);

  function putItem() {
    const p = deal?.picked;
    if (p?.place !== CARRIED) return;
    gameNote = "";
    const result = call("_wyd_trade_offer", p.slot, p.item);
    evidence.last = `offer:${result}`;
    deal.picked = null;
    if (result === 1) evidence.offers++;
    say(ui.dealNote, result === 1 ? "Colocado na troca." : result === -1 ? "Cabem só 15 itens de cada lado."
      : result === -2 ? "Este item não pode ser trocado." : gameSays() || NOT_NOW, result !== 1);
    renderTrade();
  }

  function putGold() {
    const amount = Number(deal?.digits);
    if (!amount) return;
    gameNote = "";
    const result = call("_wyd_trade_gold", amount);
    evidence.last = `gold:${result}`;
    if (result === 1) {
      evidence.golds++;
      Object.assign(deal, { view: "offer", digits: "" });
    }
    say(ui.dealNote, result === 1 ? "Gold colocado na troca." : gameSays() || NOT_NOW, result !== 1);
    renderTrade();
  }

  function setCheck(on) {
    // A oferta pode ter mudado desde o último desenho: vale o que foi mostrado.
    if (on && (!deal.asking || deal.seen !== `${sideKey(MINE, 4)}#${sideKey(THEIRS, 5)}`)) return update();
    gameNote = "";
    const result = call("_wyd_trade_check", on);
    evidence.last = `check:${on}:${result}`;
    deal.asking = false;
    if (result === 1) {
      evidence.checks++;
      deal.changed = false;
    }
    say(ui.dealNote, result === 1 ? "" : gameSays() || NOT_NOW, result !== 1);
    renderTrade();
  }

  function drawCell(c, place, slot, number) {
    const key = `${place}:${slot}:${itemKey(place, slot)}`, item = read(place, slot, 0);
    c.b.classList.toggle("wyd-bag-on", deal.picked?.place === place && deal.picked.slot === slot);
    c.b.classList.toggle("wyd-bag-trading", place === CARRIED && (read(place, slot, 3) & TRADING) !== 0);
    if (c.key === key && (c.drawn || item === 0)) return;
    c.key = key;
    c.drawn = window.WydIcons.draw(c.art, item);
    const amount = read(place, slot, 1), refine = read(place, slot, 2);
    c.name.textContent = !c.drawn && item > 0 ? "?" : "";
    c.amount.textContent = amount > 1 ? amount : "";
    c.refine.textContent = refine > 0 ? `+${refine}` : "";
    c.b.setAttribute("aria-label", [`Espaço ${number}`, item > 0 ? "com item" : "vazio", refine > 0 ? `+${refine}` : "",
      amount > 1 ? `${amount} unidades` : ""].filter(Boolean).join(", "));
  }

  const summary = (place, field) => {
    const items = count(place), money = Math.max(0, trade(field));
    return [items ? `${items} ${items === 1 ? "item" : "itens"}` : "", money ? `${number(money)} de gold` : ""].filter(Boolean).join(" e ") || "nada";
  };

  function renderTrade() {
    const { view, picked } = deal, who = nameOf(trade(1));
    const press = (b, on) => b.setAttribute("aria-pressed", String(on));
    press(ui.offerTab, view === "offer");
    const open = call("_wyd_bag_pages") ?? 0;
    ui.pageTabs.forEach((b, i) => { b.hidden = !(open & (1 << i)); press(b, view === "bag" && deal.page === i); });
    press(ui.goldTab, view === "gold");
    ui.goldTab.disabled = trade(4) > 0;
    ui.offer.hidden = view !== "offer";
    ui.bagGrid.hidden = view !== "bag";
    ui.goldPad.hidden = view !== "gold";
    const checked = [trade(2) === 1, trade(3) === 1];
    for (const [side, place, field, on] of [[ui.mineSide, MINE, 4, checked[0]], [ui.theirSide, THEIRS, 5, checked[1]]]) {
      side.list.forEach((c, i) => drawCell(c, place, i, i + 1));
      side.money.textContent = `Gold: ${number(Math.max(0, trade(field)))}`;
      side.state.textContent = on ? "✓ OK" : "";
      side.node.classList.toggle("wyd-trade-ok", on);
    }
    ui.theirSide.head.textContent = `${who} dá`;
    ui.theirSide.node.classList.toggle("wyd-trade-changed", deal.changed);
    if (view === "bag") ui.bag.forEach((c, i) => drawCell(c, CARRIED, deal.page * PER_PAGE + i, i + 1));
    if (view === "gold") {
      ui.goldTitle.textContent = `Quanto oferecer (até ${number(goldLimit())})? Só dá para colocar uma vez.`;
      ui.goldValue.textContent = number(Number(deal.digits));
    }
    const key = picked ? `${picked.place}:${picked.slot}:${itemKey(picked.place, picked.slot)}` : `${view}:${who}`;
    if (key !== ui.detailKey) {
      ui.detailKey = key;
      const found = picked ? call("_wyd_bag_describe", picked.place, picked.slot) ?? 0 : 0;
      ui.name.textContent = picked ? (found > 0 ? text("_wyd_bag_line", 0) : "Item") : `Troca com ${who}`;
      window.WydIcons.draw(ui.art, picked?.item ?? 0);
      ui.lines.replaceChildren();
      for (let i = 1; i < found; i++) {
        const line = text("_wyd_bag_line", i);
        if (line) ui.lines.append(el("p", { textContent: line }));
      }
      if (!picked) ui.lines.append(el("p", { textContent: view === "bag" ? "Toque em um item da bolsa para oferecer." : view === "gold" ? "" : "Toque em um item para ver a descrição." }));
      ui.detail.scrollTop = 0;
    }
    const wait = call("_wyd_trade_wait") ?? 0;
    ui.put.hidden = !(view === "bag" && picked && !(read(CARRIED, picked.slot, 3) & TRADING));
    ui.pay.hidden = view !== "gold";
    ui.pay.disabled = !Number(deal.digits);
    ui.review.hidden = view === "offer" || !ui.put.hidden || !ui.pay.hidden;
    ui.check.hidden = view !== "offer";
    ui.check.disabled = wait > 0;
    ui.check.textContent = wait > 0 ? `Aguarde ${Math.ceil(wait / 1000)} s` : checked[0] ? "Desmarcar" : "Confirmar";
    ui.main.hidden = deal.asking;
    ui.dealAsk.hidden = !deal.asking;
    ui.sure.disabled = wait > 0;
    if (deal.asking) ui.dealQuestion.textContent = `Você dá ${summary(MINE, 4)} e recebe ${summary(THEIRS, 5)}. Depois não dá para desfazer.`;
  }

  function updateTrade() {
    const open = inField() && trade(0) === 1;
    if (!open) {
      if (!deal) return;
      const before = deal.bag;
      deal = null;
      ui.trade.hidden = true;
      if (!inField()) return;
      // Só a troca aceita pelo servidor reenvia a bolsa, que fica aberta por trás.
      const finished = call("_wyd_trade_done") === 1;
      if (finished) evidence.done++;
      toast(!finished ? "Troca cancelada." : bagKey() !== before ? "Troca concluída. Confira a bolsa." : "A troca terminou. Confira a bolsa.");
      return;
    }
    if (!deal) {
      deal = { view: "offer", page: 0, picked: null, digits: "", asking: false, original: false, theirs: sideKey(THEIRS, 5), changed: false, bothSince: 0, seen: "", bag: "" };
      ui.party.hidden = ui.toast.hidden = true;
      pending = null;
      ui.detailKey = null;
      gameNote = gameSays();
      say(ui.dealNote, "");
      window.WydPad.stop();
      onOpen();
    }
    deal.bag = bagKey();
    // Caixa ou outra janela do jogo por cima: ela precisa aparecer.
    ui.trade.hidden = deal.original || box() !== 0 || (panels() & ~(PARTY_PANEL | BAG_PANEL | TRADE_PANEL)) !== 0;
    const theirs = sideKey(THEIRS, 5);
    if (theirs !== deal.theirs) {
      deal.theirs = theirs;
      deal.changed = true;
      deal.asking = false;
      say(ui.dealNote, `${nameOf(trade(1))} mudou a oferta. Confira antes de confirmar.`, true);
    }
    if (deal.picked && read(deal.picked.place, deal.picked.slot, 0) !== deal.picked.item) deal.picked = null;
    // O outro desmarcou e marcou de novo: o servidor esqueceu a minha confirmação.
    if (trade(2) !== 1 || trade(3) !== 1) deal.bothSince = 0;
    else if (!deal.bothSince) deal.bothSince = performance.now();
    else if (performance.now() - deal.bothSince > STUCK_MS && !ui.dealNote.textContent) say(ui.dealNote, "O servidor não concluiu. Desmarque e confirme de novo.", true);
    const spoken = gameSays();
    if (spoken !== gameNote) {
      gameNote = spoken;
      if (spoken) say(ui.dealNote, spoken);
    }
    renderTrade();
    deal.seen = `${sideKey(MINE, 4)}#${theirs}`;
  }

  // Chamado pelo laço de client.js.
  function update() {
    if (!ui) return;
    if (!ui.toast.hidden && performance.now() > toastUntil) ui.toast.hidden = true;
    updateTrade();
    renderPrompt();
    if (ui.party.hidden) return;
    if (!inField() || box() || (panels() & ~PARTY_PANEL)) {
      ui.party.hidden = true;
      return;
    }
    if (pending?.read && pending.read() !== pending.key) {
      say(ui.partyNote, pending.done);
      pending = null;
    } else if (pending && performance.now() > pending.until) {
      if (pending.read) say(ui.partyNote, "Nada mudou: o servidor não aceitou ou ainda não respondeu.", true);
      pending = null;
    }
    const spoken = gameSays();
    if (spoken !== gameNote) {
      gameNote = spoken;
      if (spoken) say(ui.partyNote, spoken);
    }
    renderParty();
  }

  // Botão do HUD: volta à troca aberta ou abre o grupo.
  function press() {
    if (!ui || !inField()) return openOriginal();
    if (deal) {
      deal.original = false;
      return update();
    }
    if (box() || (panels() & ~PARTY_PANEL)) return openOriginal();
    if (!ui.party.hidden) { ui.party.hidden = true; return; }
    removing = pending = null;
    ui.partyKey = ui.nearKey = null;
    gameNote = gameSays();
    say(ui.partyNote, "");
    ui.party.hidden = false;
    evidence.opens++;
    window.WydPad.stop();
    onOpen();
    renderParty();
  }

  function attach(options) {
    call = options.call;
    openOriginal = options.openOriginal;
    onOpen = options.onOpen ?? onOpen;
    const toastNode = el("p", { className: "wyd-social-toast", hidden: true });
    toastNode.setAttribute("role", "status");
    document.body.append(toastNode);
    ui = { toast: toastNode, ...buildParty(), ...buildPrompt(), ...buildTrade() };
  }

  return { attach, update, press, evidence };
})();
