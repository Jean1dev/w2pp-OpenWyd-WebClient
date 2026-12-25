"use strict";
// Formulário de login do layout mobile (ADR 026). Aparece quando não há login
// automático do portal (app aberto pela Tela de Início), quando ele falha e
// quando o jogador volta ao login. Só preenche o painel original do jogo
// (wyd_selectserver_login, patch 0026): quem valida e responde é o servidor.
//
// A senha fica no campo e, por no máximo alguns segundos, na fila de envio. Não
// vai para clientEvidence, log nem URL. Com "Lembrar conta e senha" marcado, as
// duas ficam no localStorage deste aparelho, só depois de um login aceito.
window.WydLogin = (() => {
  const STORAGE_KEY = "wyd.account.v1";
  const PASSWORD_KEY = "wyd.password.v1";
  const PASSWORD = /^[\x20-\x7e\xa0-\xff]{4,11}$/;
  const SELECTCHAR_STATE = 5;   // ObjectManager::TM_SELECTCHAR_STATE
  const SELECTSERVER_STATE = 7; // ObjectManager::TM_SELECTSERVER_STATE
  const QUEUE_MS = 8000;   // painel original ainda não pronto
  const ANSWER_MS = 20000; // servidor sem responder
  const NO_CONNECTION = "Não foi possível conectar ao servidor. Tente de novo.";
  const NOT_READY = "O jogo ainda não está pronto. Tente de novo.";

  let call = () => null;
  let canvas = null;
  let ui = null;
  let onOpen = () => {};
  let listSkipped = false; // o painel de login já abriu ao menos uma vez
  let original = false;    // o jogador pediu a tela original
  let queued = null;       // { account, password, until } até o painel aceitar
  let waiting = null;      // { text, until, account } depois do envio
  const evidence = { shown: 0, submits: 0, last: null };

  function savedAccount() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return v && /^[!-~]{4,12}$/.test(v) ? v : "";
    } catch {
      return "";
    }
  }

  function savedPassword() {
    try {
      const v = localStorage.getItem(PASSWORD_KEY);
      return v && PASSWORD.test(v) ? v : "";
    } catch {
      return "";
    }
  }

  // Sem argumentos, esquece as duas.
  function saveLogin(account = "", password = "") {
    try {
      for (const [key, value] of [[STORAGE_KEY, account], [PASSWORD_KEY, password]]) {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
      }
    } catch {
      // Armazenamento bloqueado: a conta só não fica lembrada.
    }
  }

  // Texto do jogo na memória do runtime: Latin-1/1252, não UTF-8.
  function readText(pointer) {
    const ptr = pointer >>> 0;
    const heap = window.Module?.HEAPU8;
    if (!ptr || !heap) return "";
    let end = ptr;
    while (heap[end] && end - ptr < 256) end++;
    return new TextDecoder("windows-1252").decode(heap.slice(ptr, end)).trim();
  }

  // Aviso visível do jogo.
  function gameMessage() {
    return call("_wyd_scene_message_visible") === 1 ? readText(call("_wyd_scene_message_text")) : "";
  }

  // Bytes Latin-1 com terminador, como o teclado do jogo envia.
  function bytes(s) {
    return Uint8Array.from([...s].map(c => c.codePointAt(0)).concat(0));
  }

  // 1 enviado, 0 painel ainda não pronto, -1 recusado.
  function submitToGame(account, password) {
    if (typeof window.Module?._wyd_selectserver_login !== "function") return -1;
    const secret = bytes(password);
    try {
      return window.Module.ccall("wyd_selectserver_login", "number", ["array", "array"], [bytes(account), secret]);
    } finally {
      secret.fill(0);
    }
  }

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function build(portalUrl) {
    const input = (id, props) => {
      const i = el("input", { id, name: id === "wyd-account" ? "username" : "password", required: true, spellcheck: false, ...props });
      i.setAttribute("autocapitalize", "none");
      i.setAttribute("autocorrect", "off");
      return i;
    };
    const account = input("wyd-account", { type: "text", autocomplete: "username", enterKeyHint: "next" });
    const password = input("wyd-password", { type: "password", autocomplete: "current-password", enterKeyHint: "go" });
    const reveal = el("button", { type: "button", className: "wyd-login-reveal", textContent: "Mostrar" });
    reveal.setAttribute("aria-label", "Mostrar a senha");
    const setReveal = on => {
      password.type = on ? "text" : "password";
      reveal.textContent = on ? "Ocultar" : "Mostrar";
      reveal.setAttribute("aria-label", on ? "Ocultar a senha" : "Mostrar a senha");
    };
    reveal.addEventListener("click", () => setReveal(password.type === "password"));
    const remember = el("input", { type: "checkbox", id: "wyd-remember", checked: savedPassword() !== "" });
    // Desmarcar esquece na hora, sem depender de outro login.
    remember.addEventListener("change", () => { if (!remember.checked) saveLogin(); });
    // A senha lembrada é da conta lembrada: não segue para outra.
    account.addEventListener("input", () => {
      if (password.value && password.value === savedPassword() && account.value.trim() !== savedAccount()) password.value = "";
    });
    const message = el("p", { className: "wyd-login-message" });
    message.setAttribute("role", "status");
    const submit = el("button", { type: "submit", className: "wyd-login-submit", textContent: "Entrar" });
    const links = el("div", { className: "wyd-login-links" });
    if (portalUrl) {
      const portal = el("button", { type: "button", textContent: "Entrar pelo site" });
      portal.addEventListener("click", () => location.assign(portalUrl));
      links.append(portal);
    }
    const classic = el("button", { type: "button", textContent: "Usar a tela original" });
    classic.addEventListener("click", () => { original = true; hide(); });
    links.append(classic);

    const field = (label, control, ...extra) => el("div", { className: "wyd-login-field" },
      el("label", { htmlFor: control.id, textContent: label }), el("div", { className: "wyd-login-input" }, control, ...extra));
    const form = el("form", { className: "wyd-login-form", method: "post", noValidate: true },
      el("h2", { textContent: "Entrar no WYD" }),
      el("div", { className: "wyd-login-fields" }, field("Conta", account), field("Senha", password, reveal)),
      message,
      el("div", { className: "wyd-login-actions" },
        el("label", { className: "wyd-login-remember" }, remember, "Lembrar conta e senha"), submit),
      links);
    const root = el("section", { id: "wyd-login", className: "wyd-login", hidden: true }, form);
    root.setAttribute("aria-label", "Login");
    // Tocar num botão não tira o foco do campo: o teclado fecharia e o botão
    // sairia de baixo do dedo antes do clique.
    for (const b of [reveal, submit]) b.addEventListener("mousedown", e => e.preventDefault());
    account.addEventListener("keydown", e => {
      if (e.key !== "Enter" || password.value) return;
      e.preventDefault();
      password.focus();
    });
    form.addEventListener("submit", onSubmit);
    document.body.append(root);
    ui = { root, account, password, remember, message, submit, setReveal };
  }

  // iOS não encolhe a página com o teclado: o formulário acompanha a área visível.
  function onViewport() {
    const vv = window.visualViewport;
    if (!vv || !ui) return;
    ui.root.style.setProperty("--wyd-login-top", `${Math.round(vv.offsetTop)}px`);
    ui.root.style.setProperty("--wyd-login-height", `${Math.round(vv.height)}px`);
    ui.root.classList.toggle("wyd-login-compact", vv.height < 300);
    document.documentElement.toggleAttribute("data-login-compact", !ui.root.hidden && vv.height < 300);
  }

  function say(text, error = true) {
    ui.message.textContent = text;
    ui.message.classList.toggle("wyd-login-error", error && !!text);
  }

  function busy(on) {
    ui.submit.disabled = on;
    ui.submit.textContent = on ? "Entrando…" : "Entrar";
    ui.account.readOnly = ui.password.readOnly = on;
  }

  function show() {
    if (!ui.root.hidden) return;
    ui.root.hidden = false;
    document.documentElement.toggleAttribute("data-login", true);
    ui.account.value ||= savedAccount();
    if (ui.account.value === savedAccount()) ui.password.value ||= savedPassword();
    say(gameMessage());
    evidence.shown++;
    onViewport();
    onOpen();
  }

  function hide() {
    queued = waiting = null;
    if (ui.root.hidden) return;
    if (ui.root.contains(document.activeElement)) document.activeElement.blur();
    ui.root.hidden = true;
    ui.password.value = "";
    ui.setReveal(false);
    busy(false);
    document.documentElement.removeAttribute("data-login");
    onViewport();
    canvas?.focus({ preventScroll: true });
  }

  function fail(text) {
    queued = waiting = null;
    evidence.last = "refused";
    busy(false);
    say(text);
  }

  function onSubmit(event) {
    event.preventDefault();
    if (queued || waiting) return;
    const account = ui.account.value.trim();
    const password = ui.password.value;
    // Limites do painel 7662: conta de 4 a 12, senha de 4 a 11 (12 bytes com o terminador).
    if (!/^[!-~]{4,12}$/.test(account)) {
      say("A conta tem de 4 a 12 letras ou números, sem espaços.");
      ui.account.focus();
      return;
    }
    if (!PASSWORD.test(password)) {
      say("A senha do jogo tem de 4 a 11 caracteres.");
      ui.password.focus();
      return;
    }
    evidence.submits++;
    evidence.last = "queued";
    queued = { account, password, until: performance.now() + QUEUE_MS };
    say("Conectando…", false);
    busy(true);
  }

  // Chamado pelo laço de client.js. `skipped`: resultado de wyd_selectserver_auto
  // neste passo (1: a lista foi pulada e o painel de login abriu agora).
  // `automatic`: o login do portal ainda está em andamento.
  function update({ state, skipped, automatic }) {
    if (!ui) return;
    if (state !== SELECTSERVER_STATE) {
      if (waiting?.account && state === SELECTCHAR_STATE) {
        evidence.last = "accepted";
        if (ui.remember.checked) saveLogin(waiting.account, ui.password.value);
        else saveLogin();
      }
      hide();
      return;
    }
    if (skipped === 1) listSkipped = true;
    // Uma caixa do jogo espera OK: o jogador precisa vê-la.
    const blocked = (call("_wyd_scene_msgbox_message") ?? 0) !== 0;
    if (!listSkipped || original || automatic || blocked) {
      if (waiting === null || original || blocked) { hide(); return; }
    }
    const now = performance.now();
    if (queued) {
      const { account, password, until } = queued;
      const result = submitToGame(account, password);
      if (result === 1) {
        queued = null;
        evidence.last = "sent";
        waiting = { account, text: gameMessage(), until: now + ANSWER_MS };
      } else if (result === -1) {
        fail(gameMessage() || NO_CONNECTION);
      } else if (now > until) {
        fail(NOT_READY);
      }
      return;
    }
    if (waiting) {
      const text = gameMessage();
      const refused = text !== "" && text !== waiting.text;
      // A cena de login recriada (skipped) é a conexão que caiu.
      if (!refused && skipped !== 1 && now <= waiting.until) return;
      const shown = !ui.root.hidden;
      waiting = null;
      if (shown) fail(refused ? text : NO_CONNECTION);
      else {
        show();
        say(refused ? text : NO_CONNECTION);
      }
      return;
    }
    show();
  }

  // O login automático do portal foi enviado: espera a resposta sem abrir o
  // formulário; ele só aparece se o servidor recusar.
  function automaticSent() {
    if (ui) waiting = { account: null, text: gameMessage(), until: performance.now() + ANSWER_MS };
  }

  function attach(options) {
    call = options.call;
    canvas = options.canvas;
    onOpen = options.onOpen ?? onOpen;
    if (typeof window.Module?._wyd_selectserver_login !== "function") return;
    build(/^https?:\/\//.test(options.portalUrl ?? "") ? options.portalUrl : null);
    window.visualViewport?.addEventListener("resize", onViewport);
    window.visualViewport?.addEventListener("scroll", onViewport);
    window.addEventListener("pagehide", () => { ui.password.value = ""; });
  }

  return { attach, update, automaticSent, gameMessage, readText, evidence };
})();
