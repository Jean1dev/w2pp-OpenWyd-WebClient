"use strict";
// HUD do layout mobile (ADR 021): botões que enviam as mesmas teclas do
// teclado físico e um campo oculto que abre o teclado virtual quando o jogo
// tem um campo de texto ativo (login, senha, chat do jogo).
//
// Teclas confirmadas em fonte (OpenWyd beb9f69, Projects/TMProject/TMFieldScene.cpp,
// OnCharEvent → handlers): I/G inventário (OnKeyVisibleInven), S skills
// (OnKeyVisibleSkill), C personagem (OnKeyVisibleCharInfo), M mapa
// (OnKeyVisibleMinimap), P grupo (OnKeyVisibleParty), X missões (OnKeyQuestLog),
// Q/W/E atalhos rápidos (UseQuickSloat), 0–9 barra de skills (OnKeyShortSkill),
// Z página da barra (OnKeySkillPage), Enter chat (OnKeyReturn), Esc fecha.
// Nada aqui decide resultado: o runtime trata a tecla como no desktop.
window.WydMobileHud = (() => {
  const WM = { KEYDOWN: 0x0100, KEYUP: 0x0101, CHAR: 0x0102 };
  const ESC = { label: "Esc", vk: 0x1b, ch: 0x1b, title: "Fechar / voltar" };
  const ENTER = { label: "↵", vk: 0x0d, ch: 0x0d, title: "Enter (chat do jogo)" };
  const letter = (c, label, title) => ({ label, vk: c.toUpperCase().charCodeAt(0), ch: c.charCodeAt(0), title });
  const digit = d => ({ label: d, vk: d.charCodeAt(0), ch: d.charCodeAt(0), title: `Skill ${d}` });

  const WINDOWS = [
    letter("i", "Inv", "Inventário (I)"),
    letter("s", "Skill", "Skills (S)"),
    letter("c", "Pers", "Personagem (C)"),
    letter("m", "Mapa", "Mapa (M)"),
    letter("p", "Grupo", "Grupo (P)"),
    letter("x", "Missão", "Missões (X)")
  ];
  const QUICK = [letter("q", "Q", "Atalho Q"), letter("w", "W", "Atalho W"), letter("e", "E", "Atalho E")];
  const SKILLS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map(digit);
  const PAGE = letter("z", "Pág", "Página da barra (Z)");
  // Sentinela: o campo nunca fica vazio, para o Backspace do teclado virtual
  // gerar evento mesmo sem texto. Não guarda nada do que foi digitado.
  const SENTINEL = "  ";

  let call = () => null;
  let canvas = null;
  let root = null;
  let keyboard = null;
  let ui = null;
  let inFieldNow = null;
  const evidence = { keys: 0, chars: 0, keyboardOpens: 0 };

  function sendKey(k) {
    call("_wyd_key_event", WM.KEYDOWN, k.vk >>> 0, 0);
    if (k.ch) call("_wyd_key_event", WM.CHAR, k.ch >>> 0, 0);
    call("_wyd_key_event", WM.KEYUP, k.vk >>> 0, 0);
    evidence.keys++;
  }

  function textActive() {
    return call("_wyd_text_input_active") === 1;
  }

  // ---- teclado virtual ----
  function sendChar(cp) {
    // Mesma regra de charCode() do desktop: Latin-1, o resto vira "?".
    const ch = (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) ? cp : 0x3f;
    const vk = ch >= 0x61 && ch <= 0x7a ? ch - 0x20 : ch;
    call("_wyd_key_event", WM.KEYDOWN, vk >>> 0, 0);
    call("_wyd_key_event", WM.CHAR, ch >>> 0, 0);
    call("_wyd_key_event", WM.KEYUP, vk >>> 0, 0);
    evidence.chars++;
  }

  function sendText(text) {
    for (const c of text) sendChar(c.codePointAt(0));
  }

  const BACKSPACE = { vk: 0x08, ch: 0x08 };

  function resetField() {
    keyboard.value = SENTINEL;
    keyboard.setSelectionRange?.(SENTINEL.length, SENTINEL.length);
  }

  function openKeyboard() {
    if (!keyboard) return;
    resetField();
    keyboard.focus({ preventScroll: true });
    evidence.keyboardOpens++;
  }

  function closeKeyboard() {
    if (document.activeElement === keyboard) keyboard.blur();
  }

  function buildKeyboard() {
    keyboard = document.createElement("input");
    keyboard.id = "wyd-keyboard";
    keyboard.className = "wyd-keyboard";
    keyboard.type = "text";
    keyboard.setAttribute("autocomplete", "off");
    keyboard.setAttribute("autocapitalize", "off");
    keyboard.setAttribute("autocorrect", "off");
    keyboard.setAttribute("spellcheck", "false");
    keyboard.setAttribute("enterkeyhint", "done");
    keyboard.setAttribute("aria-label", "Teclado do jogo");
    let composing = false;

    keyboard.addEventListener("compositionstart", () => { composing = true; });
    keyboard.addEventListener("compositionend", e => {
      composing = false;
      sendText(e.data ?? "");
      resetField();
    });
    keyboard.addEventListener("beforeinput", e => {
      if (composing || !e.cancelable) return;
      if (e.inputType === "insertText" && e.data) {
        e.preventDefault();
        sendText(e.data);
      } else if (e.inputType === "deleteContentBackward") {
        e.preventDefault();
        sendKey(BACKSPACE);
      } else if (e.inputType === "insertLineBreak") {
        e.preventDefault();
        sendKey(ENTER);
      }
    });
    // Teclados que não deixam cancelar o beforeinput (alguns IMEs Android):
    // compara com a sentinela e devolve o campo ao estado neutro.
    keyboard.addEventListener("input", () => {
      if (composing) return;
      const v = keyboard.value;
      if (v.length < SENTINEL.length) {
        for (let i = v.length; i < SENTINEL.length; i++) sendKey(BACKSPACE);
      } else if (v !== SENTINEL) {
        sendText(v.startsWith(SENTINEL) ? v.slice(SENTINEL.length) : v.trim());
      }
      resetField();
    });
    keyboard.addEventListener("keydown", e => {
      // Teclado físico/Bluetooth ligado ao celular.
      if (e.key === "Enter") {
        e.preventDefault();
        sendKey(ENTER);
        if (!textActive()) closeKeyboard();
      } else if (e.key === "Escape") {
        e.preventDefault();
        sendKey(ESC);
        closeKeyboard();
      } else if (e.key === "Tab") {
        e.preventDefault();
        sendKey({ vk: 0x09, ch: 0x09 });
      }
    });
    keyboard.addEventListener("blur", () => {
      document.documentElement.style.removeProperty("--wyd-kb-shift");
    });
    resetField();
    document.body.append(keyboard);
  }

  // iOS não encolhe o layout quando o teclado abre: sobe o palco para o
  // centro do jogo ficar na parte visível.
  function onViewport() {
    const vv = window.visualViewport;
    if (!vv) return;
    const hidden = window.innerHeight - vv.height;
    const shift = document.activeElement === keyboard && hidden > 80 ? Math.round(hidden / 2) : 0;
    if (shift) document.documentElement.style.setProperty("--wyd-kb-shift", `${-shift}px`);
    else document.documentElement.style.removeProperty("--wyd-kb-shift");
  }

  // ---- HUD ----
  function button(k, onPress = () => sendKey(k)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wyd-hud-btn";
    b.textContent = k.label;
    b.title = k.title ?? k.label;
    b.setAttribute("aria-label", k.title ?? k.label);
    // pointerdown e não click: resposta imediata e sem roubar o foco do canvas.
    b.addEventListener("pointerdown", e => {
      e.preventDefault();
      e.stopPropagation();
      onPress();
      b.classList.add("wyd-hud-pressed");
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) {
      b.addEventListener(type, () => b.classList.remove("wyd-hud-pressed"));
    }
    // O teclado virtual precisa de um "click" de verdade no iOS.
    b.addEventListener("click", e => e.preventDefault());
    return b;
  }

  function group(className, label) {
    const g = document.createElement("div");
    g.className = `wyd-hud-group ${className}`;
    g.setAttribute("role", "toolbar");
    g.setAttribute("aria-label", label);
    return g;
  }

  // Tecla que pode abrir um campo de texto (Enter abre o chat do jogo): o
  // teclado só abre dentro do mesmo gesto.
  function keyThenKeyboard(k) {
    return () => {
      sendKey(k);
      if (textActive()) openKeyboard();
    };
  }

  function build(options) {
    root = document.createElement("div");
    root.id = "wyd-hud";
    root.className = "wyd-hud";

    const top = group("wyd-hud-top", "Página");
    const full = button({ label: "⛶", title: "Tela cheia" }, () => options.toggleFullscreen?.());
    const kb = button({ label: "⌨", title: "Teclado" }, () => openKeyboard());
    const chat = button({ label: "Chat", title: "Chat dos jogadores" }, () => options.toggleChat?.());
    chat.hidden = !options.chatEnabled?.();
    // A gaveta fecha com toque fora dela; este botão não conta como "fora".
    chat.dataset.chatToggle = "";
    const collapse = button({ label: "‹›", title: "Mostrar ou esconder os botões" }, () => {
      root.classList.toggle("wyd-hud-collapsed");
    });
    top.append(full, kb, chat, collapse);
    if (options.settings) top.append(options.settings);

    const left = group("wyd-hud-left", "Janelas");
    for (const k of WINDOWS) left.append(button(k));

    const right = group("wyd-hud-right", "Ações");
    const skills = document.createElement("div");
    skills.className = "wyd-hud-skills";
    for (const k of SKILLS) skills.append(button(k));
    const quick = document.createElement("div");
    quick.className = "wyd-hud-quick";
    for (const k of QUICK) quick.append(button(k));
    quick.append(button(PAGE));
    right.append(skills, quick);

    // Sempre visíveis: também servem nas telas de login e seleção.
    const system = group("wyd-hud-system", "Sistema");
    system.append(button(ESC), button(ENTER, keyThenKeyboard(ENTER)));

    root.append(top, left, right, system);
    document.body.append(root);
    ui = { root, chat, full, left, right };
  }

  function attach(options) {
    call = options.call;
    canvas = options.canvas;
    buildKeyboard();
    build(options);
    window.visualViewport?.addEventListener("resize", onViewport);
    window.visualViewport?.addEventListener("scroll", onViewport);
    keyboard.addEventListener("focus", onViewport);
    update({ inField: false });
  }

  // Toque curto no canvas (WydTouch.onTap), ainda dentro do gesto.
  function onCanvasTap() {
    if (textActive()) openKeyboard();
    else closeKeyboard();
  }

  // Chamado pelo laço de client.js a cada probe.
  function update(state) {
    if (!ui) return;
    const field = state.inField === true;
    if (field !== inFieldNow) {
      inFieldNow = field;
      root.classList.toggle("wyd-hud-field", field);
    }
    if (state.chatEnabled !== undefined) ui.chat.hidden = !state.chatEnabled;
    // O jogo fechou o campo (Enter enviou, Esc): fecha o teclado também.
    if (document.activeElement === keyboard && state.textActive === 0) closeKeyboard();
  }

  return { attach, update, onCanvasTap, openKeyboard, evidence, keys: { WINDOWS, QUICK, SKILLS, PAGE, ESC, ENTER } };
})();
