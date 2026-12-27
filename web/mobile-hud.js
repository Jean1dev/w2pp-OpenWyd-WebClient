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
    { ...letter("i", "Inv", "Inventário (I)"), icon: "M6 9h12l1 11H5zM9 9V7a3 3 0 0 1 6 0v2M9 13h6" },
    { ...letter("s", "Skill", "Skills (S)"), icon: "M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z" },
    { ...letter("c", "Pers", "Personagem (C)"), icon: "M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21c0-5 4-7 8-7s8 2 8 7" },
    { ...letter("m", "Mapa", "Mapa (M)"), icon: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14" },
    { ...letter("p", "Grupo", "Grupo (P)"), icon: "M9 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM2 19c0-4 3-6 7-6s7 2 7 6M16 6a3 3 0 0 1 0 5M18 14c2 1 4 2 4 5" },
    { ...letter("x", "Missão", "Missões (X)"), icon: "M7 3h12v15a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3h11M7 3v15M10 8h6M10 12h6" }
  ];
  // Abrem as telas próprias (web/bag.js, web/hero.js, web/map.js e web/social.js).
  const [INVENTORY, SKILL_WINDOW, CHARACTER, MAP, PARTY] = WINDOWS;
  const OWN = new Map([[INVENTORY, () => window.WydBag.press()], [SKILL_WINDOW, () => window.WydHero.press(window.WydHero.SKILLS)],
    [CHARACTER, () => window.WydHero.press(window.WydHero.STATS)], [PARTY, () => window.WydSocial.press()],
    [MAP, () => window.WydMap.press()]]);
  const QUICK = [letter("q", "Q", "Atalho Q"), letter("w", "W", "Atalho W"), letter("e", "E", "Atalho E")];
  const SKILLS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map(digit);
  const PAGE = letter("z", "Pág", "Página da barra (Z)");
  // Ícone próprio, como os do menu.
  const SWORD = "M20 4l-1 5-9 9-4-4 9-9zM5 13l6 6M8 16l-4 4";
  const SKILLS_SHOWN = 5;
  const STICK_DEAD = 10;   // px do centro sem direção
  const STICK_TRAVEL = 40; // px que o botão do direcional acompanha
  // Sentinela: o campo nunca fica vazio, para o Backspace do teclado virtual
  // gerar evento mesmo sem texto. Não guarda nada do que foi digitado.
  const SENTINEL = "  ";

  let call = () => null;
  let text = () => "";
  let canvas = null;
  let root = null;
  let keyboard = null;
  let ui = null;
  let inFieldNow = null;
  // O campo do jogo já esteve ativo desde que o teclado abriu? Até lá, espera.
  let fieldSeen = false, openedAt = 0;
  const FIELD_WAIT_MS = 1000;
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
    fieldSeen = textActive();
    openedAt = performance.now();
    keyboard.focus({ preventScroll: true });
    evidence.keyboardOpens++;
  }

  // Botão ⌨: sem um campo de texto do jogo não há onde digitar (as letras
  // virariam atalhos), então abre o chat antes, como o Enter.
  function openTyping() {
    if (!textActive()) {
      if (inFieldNow !== true) return onMiss("keyboard");
      sendKey(ENTER);
    }
    openKeyboard();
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
  function icon(path) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", path);
    svg.append(p);
    return svg;
  }

  // onPress: no pointerdown. onClick: tela cheia e teclado virtual, que o
  // navegador só libera quando o dedo sobe (o pointerdown de toque não conta
  // como gesto do usuário).
  function button(k, onPress = () => sendKey(k), onClick = null) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wyd-hud-btn";
    if (k.icon) b.append(icon(k.icon));
    else b.textContent = k.label;
    b.title = k.title ?? k.label;
    b.setAttribute("aria-label", k.title ?? k.label);
    // pointerdown e não click: resposta imediata e sem roubar o foco do canvas.
    b.addEventListener("pointerdown", e => {
      e.preventDefault();
      e.stopPropagation();
      onPress?.();
      b.classList.add("wyd-hud-pressed");
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) {
      b.addEventListener(type, () => b.classList.remove("wyd-hud-pressed"));
    }
    // O teclado virtual precisa de um "click" de verdade no iOS.
    b.addEventListener("click", e => {
      e.preventDefault();
      onClick?.();
    });
    return b;
  }

  function group(className, label) {
    const g = document.createElement("div");
    g.className = `wyd-hud-group ${className}`;
    g.setAttribute("role", "toolbar");
    g.setAttribute("aria-label", label);
    return g;
  }

  // ---- direcional ----
  function buildStick() {
    const base = document.createElement("div");
    base.className = "wyd-stick";
    base.setAttribute("role", "application");
    base.setAttribute("aria-label", "Direcional: arraste para andar");
    const knob = document.createElement("div");
    knob.className = "wyd-stick-knob";
    base.append(knob);
    let id = null;
    const steer = e => {
      const r = base.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy);
      const k = d > STICK_TRAVEL ? STICK_TRAVEL / d : 1;
      knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
      if (d >= STICK_DEAD) window.WydPad.setStick(dx, dy);
      else window.WydPad.setStick(null);
    };
    const end = e => {
      if (e.pointerId !== id) return;
      id = null;
      knob.style.transform = "";
      base.classList.remove("wyd-hud-pressed");
      window.WydPad.setStick(null);
    };
    base.addEventListener("pointerdown", e => {
      e.preventDefault();
      if (id !== null) return;
      id = e.pointerId;
      base.setPointerCapture(id);
      base.classList.add("wyd-hud-pressed");
      steer(e);
    });
    base.addEventListener("pointermove", e => { if (e.pointerId === id) steer(e); });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) base.addEventListener(type, end);
    return base;
  }

  // Segurar repete o ataque; o dedo pode escorregar para fora do botão.
  function buildAttack() {
    const b = button({ label: "Atacar", title: "Atacar o monstro mais próximo", icon: SWORD }, null);
    b.classList.add("wyd-hud-attack");
    b.addEventListener("pointerdown", e => {
      b.setPointerCapture(e.pointerId);
      window.WydPad.attackDown();
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      b.addEventListener(type, () => window.WydPad.attackUp());
    }
    return b;
  }

  // Sem alvo ou slot vazio: o botão avisa.
  function onMiss(kind) {
    const b = kind === "attack" ? ui?.attack : kind === "keyboard" ? ui?.kb : kind === "target" ? ui?.next : ui?.lastSkill;
    if (!b) return;
    b.classList.add("wyd-hud-miss");
    setTimeout(() => b.classList.remove("wyd-hud-miss"), 250);
  }

  // ---- HP, MP e EXP (ADR 024) ----
  // Substitui o painel original de nome/HP/MP, que corta os números no modo
  // largo. Só mostra o que o runtime já tem; o painel original some por
  // wyd_field_set_vitals_hidden (apenas exibição).
  const LOW_HP = 0.25;

  function buildVitals() {
    const box = document.createElement("div");
    box.className = "wyd-vitals";
    box.setAttribute("aria-label", "Personagem");
    const head = document.createElement("div");
    head.className = "wyd-vitals-head";
    const level = document.createElement("b"), name = document.createElement("span");
    head.append(level, name);
    box.append(head);
    const bars = {};
    for (const [id, label] of [["hp", "HP"], ["mp", "MP"], ["exp", "EXP"], ["mount", "Montaria"]]) {
      const bar = document.createElement("div");
      bar.className = `wyd-bar wyd-bar-${id}`;
      const fill = document.createElement("i"), tag = document.createElement("em"), value = document.createElement("span");
      tag.textContent = label;
      bar.append(fill, tag, value);
      box.append(bar);
      bars[id] = { bar, fill, value };
    }
    return { box, level, name, bars, shown: {} };
  }

  // Só escreve no DOM quando o valor muda.
  function put(key, value, write) {
    const { shown } = ui.vitals;
    if (shown[key] === value) return;
    shown[key] = value;
    write(value);
  }

  function setBar(id, ratio, label) {
    const { fill, value } = ui.vitals.bars[id];
    const r = Math.min(1, Math.max(0, ratio || 0));
    put(`${id}-fill`, r.toFixed(3), v => { fill.style.transform = `scaleX(${v})`; });
    put(`${id}-text`, label, v => { value.textContent = v; });
  }

  // ---- alvo (ADR 034) ----
  const PARTY_PANEL = 1 << 9;

  function buildTarget() {
    const box = document.createElement("div"), fill = document.createElement("i"), name = document.createElement("span"), life = document.createElement("b");
    box.className = "wyd-target";
    box.setAttribute("aria-label", "Alvo");
    box.hidden = true;
    box.append(fill, name, life);
    const mark = document.createElement("div");
    mark.className = "wyd-target-mark";
    mark.hidden = true;
    return { box, fill, name, life, mark, id: 0, rect: null };
  }

  function target() {
    const t = ui.target;
    const covered = ((call("_wyd_field_open_panels") ?? 0) & ~PARTY_PANEL) !== 0;
    t.id = covered ? 0 : window.WydPad.target();
    put("target", t.id !== 0, on => { t.box.hidden = !on; if (!on) t.mark.hidden = true; });
    if (!t.id) return;
    t.rect = canvas.getBoundingClientRect();
    const life = call("_wyd_field_human_life", t.id) ?? -1;
    put("target-name", (text("_wyd_field_human_name", t.id) || "Monstro").replaceAll("_", " "), s => { t.name.textContent = s; });
    put("target-fill", (Math.max(0, life) / 100).toFixed(3), v => { t.fill.style.transform = `scaleX(${v})`; });
    // Para cima: 0% só quando morre.
    put("target-life", life < 0 ? "" : `${Math.ceil(life)}%`, s => { t.life.textContent = s; });
  }

  // Marca no mundo, a cada quadro: o monstro e a câmera se movem.
  function marker() {
    const t = ui?.target;
    if (!t?.id || !t.rect || inFieldNow !== true) {
      if (t && !t.mark.hidden) t.mark.hidden = true;
      return;
    }
    const x = call("_wyd_field_human_screen", t.id, 0) ?? -1, y = call("_wyd_field_human_screen", t.id, 1) ?? -1;
    const on = x >= 0 && y >= 0 && x <= canvas.width && y <= canvas.height;
    if (t.mark.hidden === on) t.mark.hidden = !on;
    if (on) t.mark.style.transform = `translate(${(t.rect.left + x * t.rect.width / canvas.width).toFixed(1)}px, ${(t.rect.top + y * t.rect.height / canvas.height).toFixed(1)}px)`;
  }

  // ---- ícones, recarga e quantidade (ADR 030) ----
  // Cada botão ganha um ícone do próprio jogo; sem ícone, fica o rótulo.
  function addSlot(b, label) {
    const art = document.createElement("canvas"), tag = document.createElement("span"), wait = document.createElement("i"), info = document.createElement("b");
    art.width = art.height = 1;
    tag.className = "wyd-slot-tag";
    tag.textContent = label;
    wait.className = "wyd-slot-wait";
    info.className = "wyd-slot-info";
    b.textContent = "";
    b.append(art, wait, tag, info);
    return { b, art, wait, info, item: -1, drawn: false, shown: "", turn: "" };
  }

  // left e whole em ms; count só nas poções.
  function showSlot(s, item, left, whole, count) {
    if (item !== s.item || (item > 0 && !s.drawn)) {
      s.item = item;
      s.drawn = window.WydIcons.draw(s.art, item);
      s.b.classList.toggle("wyd-slot-art", s.drawn);
    }
    s.b.classList.toggle("wyd-slot-empty", item <= 0 || count === 0);
    const turn = left > 0 && whole > 0 ? `${Math.min(360, Math.ceil(left / whole * 360))}deg` : "";
    if (turn !== s.turn) {
      s.turn = turn;
      s.b.classList.toggle("wyd-slot-busy", turn !== "");
      if (turn) s.wait.style.setProperty("--wyd-wait", turn);
    }
    // Recarga de 1 s é o mínimo de toda skill: só a sombra, sem número.
    const text = count !== null ? (item > 0 ? String(Math.min(count, 999)) : "") : turn && whole > 1000 ? String(Math.ceil(left / 1000)) : "";
    if (text !== s.shown) s.info.textContent = s.shown = text;
  }

  function slots() {
    const page = call("_wyd_field_belt_page");
    if (page === null || page < 0) return;
    ui.skillSlots.forEach((s, i) => {
      const slot = page * 10 + i;
      showSlot(s, call("_wyd_field_belt_item", slot) ?? 0, call("_wyd_field_belt_cooldown", slot, 0) ?? 0, call("_wyd_field_belt_cooldown", slot, 1) ?? 0, null);
    });
    ui.quickSlots.forEach((s, i) => showSlot(s, call("_wyd_field_quick_slot", i, 0) ?? 0, 0, 0, call("_wyd_field_quick_slot", i, 1) ?? 0));
  }

  // O chat do jogo nasce no canto do direcional: vai para a direita dele.
  function placeChat() {
    if (!ui.stick.offsetWidth) return;
    const c = canvas.getBoundingClientRect();
    const edge = (ui.stick.getBoundingClientRect().right - c.left) * canvas.width / c.width;
    call("_wyd_field_set_chat_left", Math.max(0, Math.round(edge + 8)));
  }

  // Chamado pelo laço de client.js a cada poucos quadros.
  function vitals() {
    if (!ui || inFieldNow !== true) return;
    const v = ui.vitals;
    const score = i => call("_wyd_field_my_score", i) ?? 0;
    const hp = score(0), maxHp = score(1), mp = score(2), maxMp = score(3);
    // Sem dados ainda: não mostra barras vazias nem esconde o painel original.
    put("ready", maxHp > 0, on => v.box.classList.toggle("wyd-vitals-ready", on));
    if (maxHp <= 0) return;
    // Repetidos porque o jogo recria os painéis a cada entrada no Field.
    call("_wyd_field_set_vitals_hidden", 1);
    placeChat();
    slots();
    target();
    setBar("hp", hp / maxHp, `${hp}/${maxHp}`);
    setBar("mp", maxMp > 0 ? mp / maxMp : 0, `${mp}/${maxMp}`);
    put("low", hp / maxHp <= LOW_HP, on => v.bars.hp.bar.classList.toggle("wyd-bar-low", on));
    // Arredonda para baixo: 100% só quando o nível realmente fecha.
    const exp = call("_wyd_field_my_exp_percent") ?? -1;
    setBar("exp", exp / 100, exp < 0 ? "" : `${(Math.floor(exp * 100) / 100).toFixed(2)}%`);
    const mount = call("_wyd_field_my_mount_hp", 0) ?? -1, maxMount = call("_wyd_field_my_mount_hp", 1) ?? -1;
    put("mount", mount >= 0 && maxMount > 0, on => { v.bars.mount.bar.hidden = !on; });
    if (mount >= 0 && maxMount > 0) setBar("mount", mount / maxMount, `${mount}/${maxMount}`);
    put("level", score(4) + 1, n => { v.level.textContent = `Nv ${n}`; });
    put("name", text("_wyd_field_human_name", call("_wyd_field_myhuman_id") >>> 0) || "", s => { v.name.textContent = s; });
  }

  function build(options) {
    root = document.createElement("div");
    root.id = "wyd-hud";
    root.className = "wyd-hud";

    const top = group("wyd-hud-top", "Página e janelas");
    const full = button({ label: "⛶", title: "Tela cheia" }, null, () => options.toggleFullscreen?.());
    // Aberto pela Tela de Início: já não há barra do navegador para esconder.
    full.hidden = options.installed === true;
    const kb = button({ label: "⌨", title: "Teclado" }, null, openTyping);
    kb.classList.add("wyd-hud-game-only");
    const collapse = button({ label: "‹›", title: "Mostrar ou esconder os botões" }, () => {
      window.WydPad.stop();
      root.classList.toggle("wyd-hud-collapsed");
    });
    collapse.classList.add("wyd-hud-game-only");
    top.append(full, kb);
    if (options.settings) top.append(options.settings);
    top.append(collapse);
    const windows = document.createElement("div");
    windows.className = "wyd-hud-windows";
    for (const k of WINDOWS) windows.append(OWN.has(k) ? button(k, null, OWN.get(k)) : button(k));
    top.append(windows);

    // Ataque no canto; poções no arco de dentro, cinco skills no de fora.
    const right = group("wyd-hud-right", "Ações");
    const attack = buildAttack();
    right.append(attack);
    const quickSlots = QUICK.map((k, i) => {
      const b = button(k);
      b.classList.add("wyd-hud-quick", `wyd-arc-q${i}`);
      right.append(b);
      return addSlot(b, k.label);
    });
    const skillSlots = SKILLS.map((k, i) => {
      const b = button(k, () => {
        ui.lastSkill = b;
        window.WydPad.cast(k);
      });
      b.classList.add("wyd-hud-skill", `wyd-arc-s${i % SKILLS_SHOWN}`);
      b.dataset.set = i < SKILLS_SHOWN ? "1" : "2";
      right.append(b);
      return addSlot(b, k.label);
    });
    const swap = button({ label: "6–0", title: "Mostrar as skills 6 a 0 ou 1 a 5" }, () => {
      const second = right.classList.toggle("wyd-hud-set2");
      swap.textContent = second ? "1–5" : "6–0";
    });
    swap.classList.add("wyd-hud-swap");
    const page = button(PAGE);
    page.classList.add("wyd-hud-page");
    const auto = button({ label: "Auto", title: "Ataque automático" }, null, () => window.WydAuto.press());
    auto.id = "wyd-auto-btn";
    auto.classList.add("wyd-hud-auto");
    const next = button({ label: "Alvo", title: "Trocar de alvo" }, () => window.WydPad.nextLock());
    next.classList.add("wyd-hud-next");
    right.append(swap, page, auto, next);

    const stick = buildStick();

    // Sempre visíveis: também servem nas telas de login e seleção.
    const system = group("wyd-hud-system", "Sistema");
    // Enter pode abrir um campo de texto do jogo (chat): a tecla vai no toque e
    // o teclado virtual abre quando o dedo sobe, ainda no mesmo gesto.
    system.append(button(ESC), button(ENTER, undefined, () => { if (textActive()) openKeyboard(); }));

    const vitalsUi = buildVitals();
    vitalsUi.bars.mount.bar.hidden = true;
    const targetUi = buildTarget();
    root.append(targetUi.mark, vitalsUi.box, targetUi.box, top, right, stick, system);
    document.body.append(root);
    ui = { root, attack, next, target: targetUi, stick, kb, lastSkill: null, skillSlots, quickSlots, vitals: vitalsUi };
  }

  function attach(options) {
    call = options.call;
    text = options.text ?? text;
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
      if (!field) window.WydPad.stop();
    }
    // O jogo fechou o campo (Enter enviou, Esc): fecha o teclado também.
    if (document.activeElement !== keyboard) return;
    if (state.textActive === 1) fieldSeen = true;
    else if (state.textActive === 0 && (fieldSeen || performance.now() - openedAt > FIELD_WAIT_MS)) closeKeyboard();
  }

  return { attach, update, vitals, marker, sendKey, onMiss, onCanvasTap, openKeyboard, closeKeyboard, evidence, keys: { WINDOWS, INVENTORY, SKILL_WINDOW, CHARACTER, MAP, PARTY, QUICK, SKILLS, PAGE, ESC, ENTER } };
})();
