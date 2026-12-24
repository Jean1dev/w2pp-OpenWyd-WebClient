"use strict";
// Seleção de personagem do layout mobile (ADR 029). Desenha a lista, os
// atributos e a criação por cima da cena 3D original e aperta os controles dela
// (wyd_selchar_*, patch 0039): a cena valida e envia, o servidor decide.
// Excluir personagem e trocar de servidor ficam na tela original.
window.WydSelect = (() => {
  const STORAGE_KEY = "wyd.slot.v1"; // só o número do espaço, 0 a 3
  const SLOTS = 4;
  const SELECT = 1, CREATE = 2;      // wyd_selchar_view
  const ANSWER_MS = 20000;
  const NOT_READY = "O jogo ainda não está pronto. Tente de novo.";
  const NO_ANSWER = "O servidor não respondeu. Tente de novo.";
  // Atributos iniciais que a cena mostra em cada classe (TMSelectCharScene).
  const BASE = [[8, 4, 7, 6], [5, 8, 5, 5], [6, 6, 9, 5], [8, 9, 13, 6]];
  const ATTRIBUTES = ["FOR", "INT", "DES", "CON"];

  let call = () => null;
  let canvas = null;
  let onOpen = () => {};
  let ui = null;
  let original = false; // o jogador pediu a tela original
  let hiding = false;   // painéis originais escondidos por esta tela
  let view = 0;
  let list = [];        // [{ name, cls, level }] ou null por espaço
  let listKey = "";
  let slot = -1;
  let cls = 0;
  let aimed = -1;       // o que a câmera já mostra na vista atual
  let sent = null;      // { kind, name, text, until } à espera da resposta
  const evidence = { shown: 0, enters: 0, creates: 0, last: null };

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  const text = (name, ...args) => window.WydLogin.readText(call(name, ...args)).replaceAll("_", " ");
  const number = v => /^-?\d+$/.test(v) ? BigInt(v).toLocaleString("pt-BR") : v;

  function savedSlot() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return /^[0-3]$/.test(v ?? "") ? Number(v) : -1;
    } catch {
      return -1;
    }
  }

  function saveSlot() {
    try {
      localStorage.setItem(STORAGE_KEY, String(slot));
    } catch {
      // Armazenamento bloqueado: a lista só começa no primeiro personagem.
    }
  }

  function build() {
    const button = (label, className, onClick) => {
      const b = el("button", { type: "button", className, textContent: label });
      b.addEventListener("click", onClick);
      return b;
    };
    const slots = el("div", { className: "wyd-select-list" });
    const classes = el("div", { className: "wyd-select-list" });
    const back = button("Voltar ao login", "wyd-select-link", leave);
    const classic = button("Excluir ou tela original", "wyd-select-link", useOriginal);
    const cancel = button("Voltar", "wyd-select-link", () => {
      if (call("_wyd_selchar_open_create", 0) === 1) update();
    });

    const title = el("h2");
    const subtitle = el("p", { className: "wyd-select-subtitle" });
    const details = el("dl", { className: "wyd-select-details" });
    const enter = button("Conectar", "wyd-select-main", submitEnter);
    const name = el("input", { id: "wyd-char-name", type: "text", maxLength: 12, spellcheck: false, autocomplete: "off", enterKeyHint: "done" });
    name.setAttribute("autocapitalize", "none");
    name.setAttribute("autocorrect", "off");
    const create = el("button", { type: "submit", className: "wyd-select-main", textContent: "Criar" });
    create.addEventListener("mousedown", e => e.preventDefault()); // não fecha o teclado antes do toque
    const form = el("form", { className: "wyd-select-form", noValidate: true },
      el("label", { htmlFor: name.id, textContent: "Nome do personagem" }), name, create);
    form.addEventListener("submit", submitCreate);
    const message = el("p", { className: "wyd-select-message" });
    message.setAttribute("role", "status");

    const left = el("div", { className: "wyd-select-side wyd-select-left" }, slots, classes,
      el("div", { className: "wyd-select-links" }, back, classic, cancel));
    const right = el("div", { className: "wyd-select-side wyd-select-right" }, form, title, subtitle, details, message, enter);
    const root = el("section", { id: "wyd-select", className: "wyd-select", hidden: true }, left, right);
    root.setAttribute("aria-label", "Seleção de personagem");
    document.body.append(root);
    ui = { root, slots, classes, back, classic, cancel, title, subtitle, details, enter, form, name, create, message };

    for (let i = 0; i < SLOTS; i++) {
      slots.append(button("", "wyd-select-item", () => list[i] ? choose(i) : openCreate()));
      classes.append(button("", "wyd-select-item", () => { cls = i; aim(); render(); }));
    }
  }

  // iOS não encolhe a página com o teclado: a tela acompanha a área visível.
  function onViewport() {
    const vv = window.visualViewport;
    if (!vv || !ui) return;
    ui.root.style.setProperty("--wyd-select-top", `${Math.round(vv.offsetTop)}px`);
    ui.root.style.setProperty("--wyd-select-height", `${Math.round(vv.height)}px`);
  }

  function readList() {
    return Array.from({ length: SLOTS }, (_, i) => {
      const c = call("_wyd_selchar_class", i);
      return c === null || c < 0 ? null
        : { name: text("_wyd_selchar_name", i), cls: c, level: call("_wyd_selchar_level", i) + 1 };
    });
  }

  function item(node, head, sub, on) {
    node.replaceChildren(el("b", { textContent: head }), el("span", { textContent: sub }));
    node.classList.toggle("wyd-select-on", on);
    node.setAttribute("aria-pressed", String(on));
    node.disabled = sent !== null;
  }

  function rows(pairs) {
    ui.details.replaceChildren(...pairs.map(([k, v, wide]) =>
      el("div", { className: wide ? `wyd-select-wide wyd-select-${wide}` : "" }, el("dt", { textContent: k }), el("dd", { textContent: v }))));
  }

  function render() {
    const creating = view === CREATE;
    ui.root.classList.toggle("wyd-select-creating", creating);
    for (const n of [ui.slots, ui.back, ui.classic]) n.hidden = creating;
    for (const n of [ui.classes, ui.cancel, ui.form]) n.hidden = !creating;
    for (const b of [ui.back, ui.classic, ui.cancel]) b.disabled = sent !== null;
    ui.name.readOnly = ui.create.disabled = sent !== null;
    ui.create.textContent = sent?.kind === "create" ? "Criando…" : "Criar";
    if (creating) {
      [...ui.classes.children].forEach((b, i) =>
        item(b, text("_wyd_selchar_class_name", i), ATTRIBUTES.map((a, k) => `${a} ${BASE[i][k]}`).join(" "), i === cls));
      ui.title.textContent = ui.subtitle.textContent = "";
      ui.enter.hidden = true;
      rows([]);
      return;
    }
    [...ui.slots.children].forEach((b, i) => list[i]
      ? item(b, list[i].name, `${text("_wyd_selchar_class_name", list[i].cls)} · Nível ${list[i].level}`, i === slot)
      : item(b, "+ Criar personagem", "Espaço vazio", false));
    const me = list[slot];
    ui.enter.hidden = !me;
    ui.enter.disabled = sent !== null;
    ui.enter.textContent = sent?.kind === "enter" ? "Conectando…" : "Conectar";
    if (!me) {
      ui.title.textContent = "Nenhum personagem";
      ui.subtitle.textContent = "Toque em um espaço vazio para criar o primeiro.";
      rows([]);
      return;
    }
    const score = field => String(call("_wyd_selchar_score", slot, field));
    const info = which => text("_wyd_selchar_info", slot, which);
    ui.title.textContent = me.name;
    ui.subtitle.textContent = `${text("_wyd_selchar_class_name", me.cls)} · Nível ${me.level} · ${info(0)}`;
    rows([
      ...ATTRIBUTES.map((a, i) => [a, score(4 + i)]),
      ["HP", number(score(0)), "half"], ["MP", number(score(2)), "half"],
      ...[0, 1, 2, 3].map(i => [info(3 + i), info(7 + i), "half"]),
      ["Ouro", number(info(1)), "full"], ["Exp", number(info(2)), "full"]
    ]);
  }

  function say(message, error = true) {
    ui.message.textContent = message;
    ui.message.classList.toggle("wyd-select-error", error && !!message);
  }

  // A câmera pode ainda estar na abertura: o laço tenta de novo.
  function aim() {
    const wanted = view === CREATE ? cls : slot;
    if (wanted < 0 || wanted === aimed || sent) return;
    if (call("_wyd_selchar_pick", wanted) === 1) aimed = wanted;
  }

  function choose(i) {
    slot = i;
    say("");
    aim();
    render();
  }

  function openCreate() {
    if (call("_wyd_selchar_open_create", 1) === 1) update();
    else say(NOT_READY);
  }

  function leave() {
    if (call("_wyd_selchar_leave") !== 1) say(NOT_READY);
    update(); // a confirmação é a caixa do jogo
  }

  function useOriginal() {
    original = true;
    update();
  }

  function submitEnter() {
    if (sent || !list[slot]) return;
    const before = window.WydLogin.gameMessage();
    if (call("_wyd_selchar_enter", slot) !== 1) {
      evidence.last = "not-ready";
      return say(NOT_READY);
    }
    evidence.enters++;
    evidence.last = "enter-sent";
    saveSlot();
    sent = { kind: "enter", text: before, until: performance.now() + ANSWER_MS };
    say("");
    render();
  }

  function submitCreate(event) {
    event.preventDefault();
    if (sent) return;
    const name = ui.name.value.trim();
    // Mesma regra da cena (BASE_CheckValidString e os limites do botão).
    if (!/^[A-Za-z0-9-]{4,12}$/.test(name)) {
      say("Use de 4 a 12 letras sem acento, números ou hífen.");
      ui.name.focus();
      return;
    }
    const before = window.WydLogin.gameMessage();
    if (window.Module.ccall("wyd_selchar_create", "number", ["number", "string"], [cls, name]) !== 1) {
      evidence.last = "not-ready";
      const reason = window.WydLogin.gameMessage();
      return say(reason && reason !== before ? reason : NOT_READY);
    }
    evidence.creates++;
    evidence.last = "create-sent";
    sent = { kind: "create", name, text: before, until: performance.now() + ANSWER_MS };
    say("");
    render();
  }

  function show() {
    if (!ui.root.hidden) return;
    ui.root.hidden = false;
    document.documentElement.toggleAttribute("data-select", true);
    evidence.shown++;
    onViewport();
    onOpen();
  }

  function hide() {
    if (ui.root.hidden) return;
    if (ui.root.contains(document.activeElement)) document.activeElement.blur();
    ui.root.hidden = true;
    document.documentElement.removeAttribute("data-select");
    canvas?.focus({ preventScroll: true });
  }

  function reset() {
    if (sent?.kind === "enter") evidence.last = "entered";
    original = hiding = false;
    view = 0;
    slot = aimed = -1;
    listKey = "";
    sent = null;
    ui.name.value = "";
    say("");
    hide();
  }

  function changeView(next) {
    view = next;
    aimed = -1;
    ui.name.blur();
    if (view === SELECT) {
      if (sent?.kind === "create") {
        slot = list.findIndex(c => c?.name === sent.name);
        evidence.last = "created";
        ui.name.value = "";
      }
    } else cls = 0;
    sent = null;
    say("");
  }

  // Todo quadro: a cena volta a mostrar os próprios painéis sozinha.
  function frame() {
    if (hiding) call("_wyd_selchar_set_hidden", 1);
  }

  // Chamado pelo laço de client.js.
  function update() {
    if (!ui) return;
    if (call("_wyd_selchar_initialized") !== 1) return reset();
    const now = original ? 0 : call("_wyd_selchar_view");
    if (!now) {
      if (hiding && original) call("_wyd_selchar_set_hidden", 0);
      hiding = false;
      view = 0;
      sent = null;
      return hide();
    }
    hiding = true;
    frame();
    // Uma caixa do jogo espera resposta: o jogador precisa vê-la.
    if ((call("_wyd_scene_msgbox_message") ?? 0) !== 0) return hide();

    list = readList();
    const key = JSON.stringify(list);
    const changed = key !== listKey || now !== view || ui.root.hidden;
    listKey = key;
    if (now !== view) changeView(now);
    if (!list[slot]) {
      const last = savedSlot();
      slot = list[last] ? last : list.findIndex(Boolean);
      aimed = view === SELECT ? -1 : aimed;
    }
    if (sent) {
      const notice = window.WydLogin.gameMessage();
      const refused = notice !== "" && notice !== sent.text;
      if (refused || performance.now() > sent.until) {
        evidence.last = refused ? "refused" : "timeout";
        sent = null;
        say(refused ? notice : NO_ANSWER);
        render();
      }
    }
    aim();
    if (changed) render();
    show();
  }

  function attach(options) {
    call = options.call;
    canvas = options.canvas;
    onOpen = options.onOpen ?? onOpen;
    if (typeof window.Module?._wyd_selchar_view !== "function") return;
    build();
    window.visualViewport?.addEventListener("resize", onViewport);
    window.visualViewport?.addEventListener("scroll", onViewport);
  }

  return { attach, update, frame, evidence };
})();
