"use strict";
// Teclado do PIN do layout mobile (ADR 027). Só aparece enquanto o teclado
// original espera o PIN e aperta os botões dele (wyd_selchar_pin_submit, patch
// 0037): quem confere é o servidor. A troca de PIN fica no teclado original.
//
// O PIN existe só em `digits`, até o envio ou o fechamento. Não vai para
// localStorage, clientEvidence, log nem URL, e a tela mostra apenas pontos.
window.WydPin = (() => {
  const MIN = 4, MAX = 6;
  const ASKING = 1, WAITING = 2; // wyd_selchar_pin_state
  const ANSWER_MS = 20000;
  const HINT = "De 4 a 6 números. No primeiro acesso da conta, o número digitado vira o seu PIN.";

  let call = () => null;
  let canvas = null;
  let onOpen = () => {};
  let ui = null;
  let digits = [];
  let original = false; // o jogador pediu o teclado original
  let sent = null;      // { text, until } à espera da resposta
  const evidence = { shown: 0, submits: 0, last: null };

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function build() {
    const dots = el("div", { className: "wyd-pin-dots" }, ...Array.from({ length: MAX }, () => el("i")));
    dots.setAttribute("role", "img");
    const message = el("p", { className: "wyd-pin-message" });
    message.setAttribute("role", "status");
    const classic = el("button", { type: "button", className: "wyd-pin-original", textContent: "Trocar o PIN ou usar o teclado original" });
    classic.addEventListener("click", () => { original = true; hide(); });

    const keys = el("div", { className: "wyd-pin-keys" });
    const key = (label, name, onClick) => {
      const b = el("button", { type: "button", textContent: label });
      b.setAttribute("aria-label", name);
      b.addEventListener("click", onClick);
      keys.append(b);
      return b;
    };
    const digit = d => key(String(d), String(d), () => {
      if (digits.length >= MAX) return;
      digits.push(d);
      say("");
      render();
    });
    for (let d = 1; d <= 9; d++) digit(d);
    const erase = key("⌫", "Apagar", () => { digits.pop(); render(); });
    digit(0);
    const ok = key("OK", "Confirmar", submit);
    ok.classList.add("wyd-pin-ok");

    const root = el("section", { id: "wyd-pin", className: "wyd-pin", hidden: true },
      el("div", { className: "wyd-pin-info" }, el("h2", { textContent: "Digite o PIN" }), dots, message, classic), keys);
    root.setAttribute("aria-label", "PIN");
    document.body.append(root);
    ui = { root, dots, message, keys, erase, ok };
  }

  function render() {
    [...ui.dots.children].forEach((dot, i) => dot.classList.toggle("wyd-pin-on", i < digits.length));
    ui.dots.setAttribute("aria-label", `${digits.length} de até ${MAX} números digitados`);
    for (const b of ui.keys.children) b.disabled = sent !== null;
    if (sent) return;
    ui.erase.disabled = digits.length === 0;
    ui.ok.disabled = digits.length < MIN;
  }

  function say(text, error = false) {
    ui.message.textContent = text || HINT;
    ui.message.classList.toggle("wyd-pin-error", error);
  }

  function clear() {
    digits.fill(0);
    digits = [];
  }

  function submit() {
    if (sent || digits.length < MIN) return;
    const bytes = Uint8Array.from(digits.map(d => 0x30 + d).concat(0));
    clear();
    let result = 0;
    try {
      result = window.Module.ccall("wyd_selchar_pin_submit", "number", ["array"], [bytes]);
    } finally {
      bytes.fill(0);
    }
    evidence.submits++;
    if (result === 1) {
      evidence.last = "sent";
      sent = { text: window.WydLogin.gameMessage(), until: performance.now() + ANSWER_MS };
      say("Verificando…");
    } else {
      evidence.last = "not-ready";
      say("O jogo ainda não está pronto. Tente de novo.", true);
    }
    render();
  }

  function show() {
    if (!ui.root.hidden) return;
    ui.root.hidden = false;
    document.documentElement.toggleAttribute("data-pin", true);
    clear();
    say("");
    render();
    evidence.shown++;
    onOpen();
  }

  function hide() {
    sent = null;
    clear();
    if (ui.root.hidden) return;
    ui.root.hidden = true;
    render();
    document.documentElement.removeAttribute("data-pin");
    canvas?.focus({ preventScroll: true });
  }

  // Chamado pelo laço de client.js.
  function update() {
    if (!ui) return;
    if (call("_wyd_selchar_initialized") !== 1) original = false;
    const state = call("_wyd_selchar_pin_state");
    const blocked = (call("_wyd_scene_msgbox_message") ?? 0) !== 0;
    if (state === WAITING && sent) {
      if (performance.now() > sent.until) {
        sent.until = Infinity;
        evidence.last = "timeout";
        say("O servidor não respondeu. Recarregue a página e entre de novo.", true);
      }
      return;
    }
    if (state !== ASKING || original || blocked) {
      if (sent && state === 0) evidence.last = "accepted";
      hide();
      return;
    }
    if (sent) {
      // De volta ao pedido depois do envio: 0x0FDF, PIN recusado.
      const text = window.WydLogin.gameMessage();
      const reason = text && text !== sent.text ? text : "PIN incorreto. Tente de novo.";
      sent = null;
      evidence.last = "refused";
      say(reason, true);
      render();
      return;
    }
    show();
  }

  function attach(options) {
    call = options.call;
    canvas = options.canvas;
    onOpen = options.onOpen ?? onOpen;
    if (typeof window.Module?._wyd_selchar_pin_submit !== "function") return;
    build();
    window.addEventListener("pagehide", () => { clear(); render(); });
  }

  return { attach, update, evidence };
})();
