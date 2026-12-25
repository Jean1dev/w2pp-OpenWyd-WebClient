"use strict";
// Ataque automático do layout mobile (ADR 028): configura e liga o macro do
// próprio jogo (TMFieldScene::GameAuto), que no desktop fica na janela "CC
// mode". Cada escolha aperta o botão original (wyd_field_auto_set, patch 0038).
// A página não escolhe alvo nem ataca: quem age é o macro, e o servidor decide.
//
// Única ajuda da página: no modo mágico o macro usa a skill selecionada, mas
// ao renovar um buff deixa o buff selecionado. update() volta para a skill de
// ataque com a tecla do slot, como o jogador faria.
window.WydAuto = (() => {
  const MODE = 0, MOVE = 1, POTION = 2, FEED = 3; // wyd_field_auto_get/set
  const MAGIC = 2;
  const KEY = "wyd.auto.v1";
  const MODES = [[1, "Físico"], [2, "Mágico"], [3, "Só buffs"]];
  const MOVES = [[0, "Perseguir"], [1, "Voltar"], [2, "Parado"]];
  const HINTS = {
    1: ["Ataca os monstros por perto e anda até eles.", "Ataca os monstros por perto e volta ao ponto onde você ligou.", "Ataca só o que estiver ao alcance, sem andar."],
    2: "Lança a skill escolhida nos monstros ao alcance, sem andar até eles.",
    3: "Só renova os buffs da barra e usa poções. Não ataca."
  };
  const DEFAULTS = { mode: 1, move: 0, potion: 50, feed: 30 };

  let call = () => null;
  let sendKey = () => {};
  let onOpen = () => {};
  let ui = null;
  let btn = null;
  let config = load();
  let slot = -1;      // skill de ataque do modo mágico (0–19)
  let mode = 0;       // o que o jogo diz
  let lock = null;    // Wake Lock: com a tela apagada o navegador para o jogo
  let locking = false;
  const evidence = { starts: 0, stops: 0, reselects: 0, mode: 0, last: null };

  function load() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* sem armazenamento */ }
    const pick = (k, ok) => ok(saved[k]) ? saved[k] : DEFAULTS[k];
    return {
      mode: pick("mode", v => [1, 2, 3].includes(v)),
      move: pick("move", v => [0, 1, 2].includes(v)),
      potion: pick("potion", v => v % 10 === 0 && v >= 0 && v <= 90),
      feed: pick("feed", v => v % 10 === 0 && v >= 30 && v <= 90)
    };
  }

  const get = which => call("_wyd_field_auto_get", which) ?? -1;
  const set = (which, value) => call("_wyd_field_auto_set", which, value) === 1;
  const selected = () => call("_wyd_field_selected_short_skill") ?? -1;
  const offensive = s => call("_wyd_field_short_skill_aggressive", s) === 1;
  const digit = s => { const c = 0x30 + (s + 1) % 10; return { vk: c, ch: c }; };
  const typing = () => call("_wyd_text_input_active") === 1;

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function choice(label, options, onPick) {
    const row = el("div", { className: "wyd-auto-row" }, el("span", { textContent: label }));
    const box = el("div", { className: "wyd-auto-choice" });
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", label);
    const buttons = options.map(([value, text]) => {
      const b = el("button", { type: "button", textContent: text });
      b.addEventListener("click", () => onPick(value));
      box.append(b);
      return [value, b];
    });
    row.append(box);
    return { row, show: value => { for (const [v, b] of buttons) b.setAttribute("aria-pressed", String(v === value)); }, buttons };
  }

  function stepper(label, key, min, off) {
    const value = el("output");
    const step = (text, name, by) => {
      const b = el("button", { type: "button", textContent: text });
      b.setAttribute("aria-label", `${label}: ${name}`);
      b.addEventListener("click", () => change(key, Math.min(90, Math.max(min, config[key] + by))));
      return b;
    };
    const less = step("−", "diminuir", -10), more = step("+", "aumentar", 10);
    const row = el("div", { className: "wyd-auto-row" }, el("span", { textContent: label }),
      el("div", { className: "wyd-auto-step" }, less, value, more));
    return { row, show: v => { value.textContent = v === 0 ? off : `${v}%`; less.disabled = v <= min; more.disabled = v >= 90; } };
  }

  function build() {
    const modes = choice("Modo", MODES, v => change("mode", v));
    const moves = choice("Movimento", MOVES, v => change("move", v));
    const skills = choice("Skill", Array.from({ length: 10 }, (_, i) => [i, String((i + 1) % 10)]), i => {
      slot = page() + i;
      say("");
      if (mode === MAGIC) select();
      render();
    });
    skills.row.classList.add("wyd-auto-skills");
    skills.art = new Map();
    for (const [i, b] of skills.buttons) {
      const art = el("canvas", { width: 1, height: 1 });
      b.prepend(art);
      b.setAttribute("aria-label", `Skill ${(i + 1) % 10}`);
      skills.art.set(i, art);
    }
    const potion = stepper("Poção de HP/MP abaixo de", "potion", 0, "Não usar");
    const feed = stepper("Ração da montaria abaixo de", "feed", 30, "");
    const hint = el("p", { className: "wyd-auto-hint" });
    hint.setAttribute("role", "status");
    const go = el("button", { type: "button", className: "wyd-auto-go" });
    go.addEventListener("click", () => mode > 0 ? stop() : start());
    const close = el("button", { type: "button", className: "wyd-auto-close", textContent: "✕" });
    close.setAttribute("aria-label", "Fechar");
    close.addEventListener("click", hide);
    const root = el("section", { id: "wyd-auto", className: "wyd-auto", hidden: true },
      el("h2", { textContent: "Ataque automático" }), close,
      modes.row, moves.row, skills.row, potion.row, feed.row, hint, go);
    root.setAttribute("aria-label", "Ataque automático");
    document.body.append(root);
    ui = { root, modes, moves, skills, potion, feed, hint, go, note: "" };
  }

  const page = () => selected() >= 10 ? 10 : 0;

  function say(text) {
    ui.note = text;
  }

  function render() {
    ui.modes.show(config.mode);
    ui.moves.show(config.move);
    ui.moves.row.hidden = config.mode !== 1;
    ui.skills.row.hidden = config.mode !== MAGIC;
    ui.skills.show(slot - page());
    for (const [i, b] of ui.skills.buttons) {
      b.disabled = !offensive(page() + i);
      b.classList.toggle("wyd-auto-art", window.WydIcons.draw(ui.skills.art.get(i), call("_wyd_field_belt_item", page() + i) ?? 0));
    }
    ui.potion.show(config.potion);
    ui.feed.show(config.feed);
    const base = HINTS[config.mode];
    ui.hint.textContent = ui.note || `${Array.isArray(base) ? base[config.move] : base} Não ataca na cidade e para se você sair do jogo.`;
    ui.hint.classList.toggle("wyd-auto-error", !!ui.note);
    ui.go.textContent = mode > 0 ? "Parar" : "Iniciar";
    ui.go.classList.toggle("wyd-auto-stop", mode > 0);
  }

  function chooseSlot() {
    if (slot >= 0 && Math.floor(slot / 10) * 10 === page() && offensive(slot)) return;
    slot = offensive(selected()) ? selected() : -1;
    for (let i = page(); slot < 0 && i < page() + 10; i++) if (offensive(i)) slot = i;
  }

  function change(key, value) {
    config = { ...config, [key]: value };
    try { localStorage.setItem(KEY, JSON.stringify(config)); } catch { /* sem armazenamento */ }
    say("");
    if (config.mode === MAGIC) chooseSlot();
    // Ligado: vale na hora.
    if (mode > 0) apply();
    render();
  }

  // Seleciona a skill de ataque pela tecla do slot, na página atual da barra.
  function select() {
    if (slot < 0 || slot === selected() || Math.floor(slot / 10) * 10 !== page() || typing()) return;
    sendKey(digit(slot));
  }

  function apply() {
    if (config.mode === MAGIC && slot < 0) {
      if (mode > 0) stop();
      say("Coloque uma skill de ataque na barra e tente de novo.");
      return false;
    }
    // O modo por último: o macro só age com tudo já configurado.
    const ok = set(POTION, config.potion) && set(FEED, config.feed)
      && (config.mode !== 1 ? true : set(MOVE, config.move));
    // Fora do físico, "Voltar" e "Perseguir" não se aplicam: fica parado.
    if (ok && config.mode !== 1) set(MOVE, 2);
    if (ok && config.mode === MAGIC) select();
    if (!ok || !set(MODE, config.mode)) {
      say("O jogo ainda não está pronto. Tente de novo.");
      return false;
    }
    sync();
    return true;
  }

  function start() {
    say("");
    if (config.mode === MAGIC) chooseSlot();
    if (apply()) {
      evidence.starts++;
      evidence.last = "started";
      hide();
    }
    render();
  }

  function stop() {
    set(MODE, 0);
    evidence.stops++;
    evidence.last = "stopped";
    sync();
    render();
  }

  function show() {
    say("");
    if (config.mode === MAGIC) chooseSlot();
    render();
    ui.root.hidden = false;
    window.WydPad.stop();
    onOpen();
  }

  function hide() {
    ui.root.hidden = true;
  }

  // Botão do HUD: ligado, para na hora; desligado, abre a configuração.
  function press() {
    if (!ui) return;
    if (mode > 0) stop();
    else if (ui.root.hidden) show();
    else hide();
  }

  function keepAwake() {
    const wanted = mode > 0 && !document.hidden;
    if (!wanted) {
      lock?.release().catch(() => {});
      lock = null;
    } else if (!lock && !locking && navigator.wakeLock) {
      locking = true;
      navigator.wakeLock.request("screen").then(l => {
        lock = l;
        l.addEventListener("release", () => { if (lock === l) lock = null; });
        if (mode === 0) keepAwake();
      }).catch(() => { evidence.last = "no-wake-lock"; }).finally(() => { locking = false; });
    }
  }

  // O jogo desliga o macro sozinho ao trocar de cena.
  function sync() {
    const now = Math.max(0, get(MODE));
    if (now !== mode) {
      mode = evidence.mode = now;
      btn.setAttribute("aria-pressed", String(mode > 0));
      btn.textContent = mode > 0 ? "Parar" : "Auto";
      if (!ui.root.hidden) render();
      keepAwake();
    }
  }

  // Chamado pelo laço de client.js.
  function update() {
    if (!ui) return;
    if (get(MODE) < 0 && !ui.root.hidden) hide();
    sync();
    if (mode === MAGIC && slot >= 0 && selected() !== slot) {
      // O jogador trocou para outra skill de ataque: passa a ser ela.
      if (offensive(selected())) slot = selected();
      else if (offensive(slot) && !typing()) {
        select();
        evidence.reselects++;
      }
    }
  }

  function attach(options) {
    ({ call, sendKey } = options);
    onOpen = options.onOpen ?? onOpen;
    btn = document.getElementById("wyd-auto-btn");
    if (typeof window.Module?._wyd_field_auto_set !== "function") {
      btn.hidden = true;
      return;
    }
    btn.setAttribute("aria-pressed", "false");
    build();
    document.addEventListener("visibilitychange", keepAwake);
  }

  return { attach, update, press, evidence };
})();
