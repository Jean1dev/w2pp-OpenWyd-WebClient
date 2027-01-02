"use strict";
// Painel de configurações da página: volume de música e efeitos, resolução,
// tamanho do canvas na tela e tela cheia. Faz o papel do editor externo do
// Config.bin (o WYD.exe não lê config.txt; só o Config.bin binário).
// Guarda só preferências locais em localStorage; nunca credenciais.
//
// Níveis na escala do Config.bin (0..100; 0 = desligado). O runtime aplica as
// curvas originais (patch 0023). Sem preferência salva vale o Config.bin.
// A resolução é lida pelo runtime no boot (tamanho do canvas), então trocar
// recarrega a página. O tamanho na tela e a tela cheia só mudam a exibição
// (CSS), ao vivo; a tela cheia não é salva, porque o navegador só a aceita
// depois de um gesto do jogador.
window.WydSettings = (() => {
  const STORAGE_KEY = "wyd.settings.v1";
  const RESOLUTIONS = ["640x480", "800x600", "1024x768", "1280x1024", "1600x1200"];
  const DEFAULT_RESOLUTION = "800x600";
  // Layout mobile (web/device.js): sem preferência salva, 640×480 deixa a UI
  // original maior na tela do celular.
  const MOBILE = window.WydDevice?.mobile === true;
  const MOBILE_RESOLUTION = "640x480";
  const LAYOUT_LABELS = [["auto", "Automático"], ["desktop", "Computador"], ["mobile", "Celular (toque)"]];
  // off: tamanho da resolução; integer: o maior múltiplo inteiro que cabe
  // (pixels nítidos); fit: o maior tamanho que cabe, mantendo a proporção.
  const SCALES = [["off", "Original (1:1)"], ["integer", "Múltiplo inteiro (nítido)"], ["fit", "Ajustar à janela"]];
  const GUTTER = 16;
  // Tela larga (ADR 022 e 023): modo Optimized do runtime upstream, que aceita
  // proporção livre e ancora a UI original nas bordas. Altura lógica 480 no
  // celular (as janelas de 600 px com UI a 80% cabem) e 600 no desktop. Padrão
  // no celular; no desktop só com ?view=wide. ?view= vale mais que a preferência.
  const VIEWS = [["wide", "Larga (tela toda)"], ["classic", "Clássica (4:3)"]];
  const VIEW_QUERY = new URLSearchParams(location.search).get("view");
  const WIDE_HEIGHT = MOBILE ? 480 : 600;
  const WIDE_UI_PERCENT = MOBILE ? 80 : 100;

  // Aberto pelo ícone da Tela de Início (web app), sem a barra do navegador.
  // Lido no carregamento: depois, "fullscreen" também casa com a API de tela cheia.
  const INSTALLED = MOBILE && (navigator.standalone === true
    || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches);

  let canvas = null;
  let call = () => null;
  let inField = () => false;
  let booted = false;
  let wideActive = false;
  let prefs = load();
  const VIEW = VIEWS.some(([v]) => v === VIEW_QUERY) ? VIEW_QUERY : MOBILE ? prefs.view : "classic";
  const WIDE = VIEW === "wide";

  function load() {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    } catch {
      saved = null;
    }
    const level = v => Number.isInteger(v) && v >= 0 && v <= 100 ? v : null;
    const audio = saved?.audio && level(saved.audio.music) !== null && level(saved.audio.effects) !== null
      ? { music: saved.audio.music, effects: saved.audio.effects,
          musicMuted: saved.audio.musicMuted === true, effectsMuted: saved.audio.effectsMuted === true }
      : null;
    return {
      audio,
      view: saved?.view === "classic" ? "classic" : "wide",
      resolution: RESOLUTIONS.includes(saved?.resolution) ? saved.resolution
        : MOBILE ? MOBILE_RESOLUTION : DEFAULT_RESOLUTION,
      // Antes havia só o booleano "fit" (ampliar mantendo proporção).
      scale: SCALES.some(([v]) => v === saved?.scale) ? saved.scale : saved?.fit === true ? "fit" : "off"
    };
  }

  function save() {
    try {
      // "fit" continua gravado para uma página antiga ler a mesma preferência.
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...prefs, fit: prefs.scale === "fit" }));
    } catch {
      // Sem armazenamento (aba privada, bloqueio): vale só nesta sessão.
    }
  }

  function size(resolution) {
    const [width, height] = resolution.split("x").map(Number);
    return { width, height };
  }

  function effectiveLevels() {
    const a = prefs.audio;
    return { effects: a.effectsMuted ? 0 : a.effects, music: a.musicMuted ? 0 : a.music };
  }

  function sendLevels() {
    if (!prefs.audio) return;
    const { effects, music } = effectiveLevels();
    call("_wyd_audio_set_levels", effects, music);
  }

  // ---- tamanho na tela e tela cheia ----
  function fullscreenElement() {
    return document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
  }

  function fullscreenSupported() {
    return !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  }

  // Em tela cheia, "Original" ficaria pequeno no meio da tela: vale "Ajustar".
  // No celular o jogo sempre ocupa a tela, sem mudar a preferência do desktop.
  function effectiveScale() {
    if (MOBILE) return "fit";
    return fullscreenElement() && prefs.scale === "off" ? "fit" : prefs.scale;
  }

  // Tamanho exibido calculado em pixels: o retângulo do canvas é exatamente a
  // área desenhada, então logicalPoint() das páginas continua acertando o clique.
  function layout() {
    if (!canvas) return;
    const mode = effectiveScale();
    canvas.classList.toggle("wyd-fit", mode !== "off");
    canvas.classList.remove("wyd-crisp");
    if (mode === "off") {
      canvas.style.width = "";
      canvas.style.height = "";
      return;
    }
    const stage = canvas.closest(".wyd-stage");
    if (MOBILE && stage) {
      // O palco é a tela inteira menos as áreas seguras (mobile.css).
      // Tela larga: o mundo vai até a borda, atrás do entalhe; o HUD da página
      // é que respeita a área segura.
      stage.classList.toggle("wyd-edge", canvas.width / canvas.height > 1.5);
      const st = getComputedStyle(stage);
      const w = stage.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
      const h = stage.clientHeight - parseFloat(st.paddingTop) - parseFloat(st.paddingBottom);
      const fit = Math.max(0.1, Math.min(w / canvas.width, h / canvas.height));
      canvas.style.width = `${Math.floor(canvas.width * fit)}px`;
      canvas.style.height = `${Math.floor(canvas.height * fit)}px`;
      return;
    }
    // Dentro de .wyd-stage, a largura é a que sobra ao lado do chat.
    const availW = stage ? stage.clientWidth : document.documentElement.clientWidth - 2 * GUTTER;
    const top = canvas.getBoundingClientRect().top + window.scrollY;
    const availH = window.innerHeight - top - GUTTER;
    let scale = Math.max(0.1, Math.min(availW / canvas.width, availH / canvas.height));
    // Sem espaço nem para 1×, reduz como "Ajustar" em vez de cortar o canvas.
    if (mode === "integer" && scale >= 1) {
      scale = Math.floor(scale);
      canvas.classList.toggle("wyd-crisp", scale > 1);
    }
    canvas.style.width = `${Math.floor(canvas.width * scale)}px`;
    canvas.style.height = `${Math.floor(canvas.height * scale)}px`;
  }

  // Antes do boot: o runtime adota o tamanho do canvas como resolução.
  // Largura lógica do modo largo: a proporção da tela em paisagem, mesmo que a
  // página abra em retrato. Fica fixa até recarregar; ao girar, o CSS ajusta.
  function wideSize() {
    // Pelo ícone no iPhone a página ocupa a tela toda, mas o iOS pode ainda
    // descontar a barra de status em innerHeight (faixa preta): vale a tela.
    const [w, h] = navigator.standalone === true ? [screen.width, screen.height] : [window.innerWidth, window.innerHeight];
    const long = Math.max(w, h), short = Math.max(1, Math.min(w, h));
    const aspect = Math.min(MOBILE ? 3.2 : 2.4, Math.max(4 / 3, MOBILE ? long / short : window.innerWidth / Math.max(1, window.innerHeight)));
    return { width: 2 * Math.round(WIDE_HEIGHT * aspect / 2), height: WIDE_HEIGHT };
  }

  function applyBeforeBoot(target) {
    canvas = target;
    const { width, height } = WIDE ? wideSize() : size(prefs.resolution);
    canvas.width = width;
    canvas.height = height;
    layout();
    window.addEventListener("resize", layout);
    window.addEventListener("orientationchange", () => setTimeout(layout, 250));
    window.visualViewport?.addEventListener("resize", layout);
    for (const type of ["fullscreenchange", "webkitfullscreenchange"]) {
      document.addEventListener(type, onFullscreenChange);
    }
  }

  function onFullscreenChange() {
    if (!fullscreenElement()) navigator.keyboard?.unlock?.();
    layout();
    if (ui) render();
    canvas?.focus({ preventScroll: true });
  }

  // O iPhone só dá tela cheia a vídeos, em qualquer navegador (todos usam
  // WebKit). O caminho é abrir pela Tela de Início: explica em vez de não
  // fazer nada.
  function showFullscreenHelp() {
    let help = document.getElementById("wyd-fullscreen-help");
    if (!help) {
      help = document.createElement("dialog");
      help.id = "wyd-fullscreen-help";
      help.className = "wyd-help";
      const title = document.createElement("h2");
      title.id = "wyd-fullscreen-help-title";
      title.textContent = "Jogar em tela cheia";
      help.setAttribute("aria-labelledby", title.id);
      const why = document.createElement("p");
      why.textContent = "Este navegador não permite tela cheia pelo botão. Abra o jogo pela Tela de Início:";
      const steps = document.createElement("ol");
      // navigator.standalone só existe no iOS.
      const texts = "standalone" in navigator
        ? ["Toque em Compartilhar (quadrado com a seta para cima).",
           "Escolha “Adicionar à Tela de Início”. Se aparecer “Abrir como App”, deixe ligado.",
           "Abra o WYD pelo novo ícone."]
        : ["Abra o menu do navegador.", "Escolha “Adicionar à tela inicial” ou “Instalar”.", "Abra o WYD pelo novo ícone."];
      for (const text of texts) {
        const li = document.createElement("li");
        li.textContent = text;
        steps.append(li);
      }
      const note = document.createElement("p");
      note.className = "wyd-help-note";
      note.textContent = "Na primeira vez pelo ícone, pode ser preciso entrar de novo e baixar outra vez os dados do jogo. Prefira o Wi-Fi.";
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "Entendi";
      close.addEventListener("click", () => help.close());
      help.addEventListener("close", () => canvas?.focus({ preventScroll: true }));
      help.append(title, why, steps, note, close);
      document.body.append(help);
    }
    if (!help.open) help.showModal();
  }

  async function toggleFullscreen() {
    if (!fullscreenSupported()) {
      if (MOBILE && !INSTALLED) showFullscreenHelp();
      return;
    }
    try {
      if (fullscreenElement()) {
        await (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
        return;
      }
      // A página inteira (jogo, chat e este painel), não só o canvas: em tela
      // cheia o navegador letterboxa o elemento e o clique perderia o mapeamento.
      const root = document.documentElement;
      await (root.requestFullscreen ?? root.webkitRequestFullscreen).call(root);
      // Chrome/Edge: Esc vai para o jogo; segurar Esc sai da tela cheia.
      await navigator.keyboard?.lock?.(["Escape"]).catch(() => {});
      // Android: com tela cheia, o navegador aceita travar em paisagem. O iOS
      // não tem a API; lá vale o aviso de girar (mobile.css).
      if (MOBILE) await screen.orientation?.lock?.("landscape").catch(() => {});
    } catch {
      // Recusado (iframe sem permissão, política do navegador): nada muda.
    }
  }

  // O tamanho lógico fica fixo depois do boot. Em retrato, a barra de status ou
  // a do navegador entra na conta e sobra faixa preta ao girar: espera a
  // paisagem (o aviso de girar já cobre a tela) para medir.
  function whenMeasurable(run) {
    const landscape = () => window.innerWidth > window.innerHeight;
    if (!MOBILE || !WIDE || landscape()) return run();
    const timer = setInterval(() => {
      if (!landscape()) return;
      clearInterval(timer);
      // O iOS ainda ajusta a janela logo depois de girar.
      setTimeout(() => whenMeasurable(run), 300);
    }, 100);
  }

  // Depois do onRuntimeInitialized e antes de _wyd_boot_client.
  function beforeBoot(options) {
    call = options.call;
    inField = options.inField ?? (() => false);
    if (WIDE) {
      // A janela pode ter mudado durante o download.
      ({ width: canvas.width, height: canvas.height } = wideSize());
      layout();
      // Antes do boot: NewApp lê o viewport do modo Optimized no lugar do canvas.
      wideActive = call("_wyd_configure_optimized_view", 1, 0, canvas.width, canvas.height,
        canvas.width, canvas.height, WIDE_UI_PERCENT, 100) === 1;
      if (!wideActive) {
        // Runtime sem o modo largo: 4:3, em vez de esticar a UI legada.
        const { width, height } = size(prefs.resolution);
        canvas.width = width;
        canvas.height = height;
        layout();
      }
    }
    sendLevels();
  }

  function afterBoot() {
    booted = true;
    render();
  }

  function snapshot() {
    return {
      resolution: canvas ? `${canvas.width}x${canvas.height}` : null,
      view: WIDE ? { requested: "wide", active: wideActive, optimized: call("_wyd_optimized_view_enabled"),
        uiScalePercent: call("_wyd_optimized_ui_scale_percent") } : "classic",
      fit: prefs.scale === "fit",
      scale: prefs.scale,
      displayScale: effectiveScale(),
      displayed: canvas ? [canvas.offsetWidth, canvas.offsetHeight] : null,
      fullscreen: !!fullscreenElement(),
      fullscreenSupported: fullscreenSupported(),
      installed: INSTALLED,
      layout: window.WydDevice?.snapshot() ?? null,
      effects: call("_wyd_audio_get_level", 0),
      music: call("_wyd_audio_get_level", 1),
      saved: prefs.audio ? effectiveLevels() : null
    };
  }

  // ---- painel ----
  let ui = null;

  function audioRow(kind, label) {
    const row = document.createElement("div");
    row.className = "wyd-settings-row";
    const name = document.createElement("label");
    name.htmlFor = `wyd-${kind}`;
    name.textContent = label;
    const range = document.createElement("input");
    range.type = "range";
    range.id = `wyd-${kind}`;
    range.min = "0";
    range.max = "100";
    range.step = "1";
    const value = document.createElement("output");
    value.htmlFor = range.id;
    const mute = document.createElement("button");
    mute.type = "button";
    mute.className = "wyd-mute";
    mute.textContent = "Mudo";
    mute.setAttribute("aria-label", `${label}: mudo`);
    row.append(name, range, value, mute);
    return { row, range, value, mute };
  }

  // Sem preferência salva, parte dos níveis que o runtime leu do Config.bin.
  function ensureAudioPrefs() {
    if (prefs.audio) return;
    const level = which => {
      const v = call("_wyd_audio_get_level", which);
      return Number.isInteger(v) && v >= 0 && v <= 100 ? v : 50;
    };
    prefs.audio = { music: level(1), effects: level(0), musicMuted: false, effectsMuted: false };
  }

  function onAudioInput(kind, range) {
    ensureAudioPrefs();
    prefs.audio[kind] = Number(range.value) | 0;
    prefs.audio[`${kind}Muted`] = false;
    commitAudio();
  }

  function onMute(kind) {
    ensureAudioPrefs();
    prefs.audio[`${kind}Muted`] = !prefs.audio[`${kind}Muted`];
    commitAudio();
  }

  function commitAudio() {
    save();
    sendLevels();
    // Gesto do usuário: libera o AudioContext suspenso pela política de autoplay.
    call("_wyd_audio_resume");
    render();
  }

  function build() {
    const details = document.createElement("details");
    details.className = "wyd-settings";
    const summary = document.createElement("summary");
    summary.textContent = "Configurações";
    const panel = document.createElement("div");
    panel.className = "wyd-settings-panel";

    const soundTitle = document.createElement("p");
    soundTitle.className = "wyd-settings-group";
    soundTitle.textContent = "Som";
    const music = audioRow("music", "Música");
    const effects = audioRow("effects", "Efeitos");
    const soundNote = document.createElement("p");
    soundNote.className = "wyd-settings-note";

    const displayTitle = document.createElement("p");
    displayTitle.className = "wyd-settings-group";
    displayTitle.textContent = "Exibição";
    const resRow = document.createElement("div");
    resRow.className = "wyd-settings-row";
    const resLabel = document.createElement("label");
    resLabel.htmlFor = "wyd-resolution";
    resLabel.textContent = "Resolução";
    const resolution = document.createElement("select");
    resolution.id = "wyd-resolution";
    for (const r of RESOLUTIONS) {
      const opt = document.createElement("option");
      opt.value = r;
      opt.textContent = r.replace("x", "×");
      resolution.append(opt);
    }
    resRow.append(resLabel, resolution);

    const confirm = document.createElement("div");
    confirm.className = "wyd-settings-confirm";
    confirm.hidden = true;
    const confirmText = document.createElement("p");
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "wyd-primary";
    apply.textContent = "Aplicar e recarregar";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancelar";
    confirm.append(confirmText, apply, cancel);

    const scaleRow = document.createElement("div");
    scaleRow.className = "wyd-settings-row";
    const scaleLabel = document.createElement("label");
    scaleLabel.htmlFor = "wyd-scale";
    scaleLabel.textContent = "Tamanho";
    const scale = document.createElement("select");
    scale.id = "wyd-scale";
    for (const [value, text] of SCALES) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = text;
      scale.append(opt);
    }
    scaleRow.append(scaleLabel, scale);

    const layoutRow = document.createElement("div");
    layoutRow.className = "wyd-settings-row";
    const layoutLabel = document.createElement("label");
    layoutLabel.htmlFor = "wyd-layout";
    layoutLabel.textContent = "Layout";
    const layoutSel = document.createElement("select");
    layoutSel.id = "wyd-layout";
    for (const [value, text] of LAYOUT_LABELS) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = text;
      layoutSel.append(opt);
    }
    layoutRow.append(layoutLabel, layoutSel);

    const viewRow = document.createElement("div");
    viewRow.className = "wyd-settings-row";
    const viewLabel = document.createElement("label");
    viewLabel.htmlFor = "wyd-view";
    viewLabel.textContent = "Tela";
    const viewSel = document.createElement("select");
    viewSel.id = "wyd-view";
    for (const [value, text] of VIEWS) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = text;
      viewSel.append(opt);
    }
    viewSel.value = VIEW;
    viewRow.append(viewLabel, viewSel);
    viewRow.hidden = !MOBILE;

    const fullscreen = document.createElement("button");
    fullscreen.type = "button";
    fullscreen.id = "wyd-fullscreen";
    fullscreen.className = "wyd-settings-wide";
    const displayNote = document.createElement("p");
    displayNote.className = "wyd-settings-note";

    panel.append(soundTitle, music.row, effects.row, soundNote,
      displayTitle, viewRow, resRow, confirm, scaleRow, layoutRow,
      ...(MOBILE ? window.WydPerf?.rows() ?? [] : []), fullscreen, displayNote);
    // No celular o tamanho é sempre "ajustar à tela".
    scaleRow.hidden = MOBILE;
    // No modo largo a resolução vem da proporção da tela (wideSize).
    resRow.hidden = WIDE;
    details.append(summary, panel);

    for (const [kind, row] of [["music", music], ["effects", effects]]) {
      row.range.addEventListener("input", () => onAudioInput(kind, row.range));
      row.mute.addEventListener("click", () => onMute(kind));
    }
    // Trocar o layout liga outro input no canvas: recarrega, com a mesma
    // confirmação da resolução. "pending" diz o que o botão aplica.
    let pending = null;
    const askReload = what => {
      pending = what;
      confirm.hidden = false;
      confirmText.textContent = inField()
        ? "O jogo será recarregado e você sairá do servidor."
        : "O jogo será recarregado.";
    };
    viewSel.addEventListener("change", () => {
      layoutSel.value = window.WydDevice?.preference ?? "auto";
      resolution.value = canvas ? `${canvas.width}x${canvas.height}` : prefs.resolution;
      if (viewSel.value === VIEW) {
        confirm.hidden = true;
        pending = null;
        return;
      }
      askReload("view");
    });
    layoutSel.addEventListener("change", () => {
      viewSel.value = VIEW;
      if (layoutSel.value === (window.WydDevice?.preference ?? "auto")) {
        confirm.hidden = true;
        pending = null;
        return;
      }
      resolution.value = canvas ? `${canvas.width}x${canvas.height}` : prefs.resolution;
      askReload("layout");
    });
    resolution.addEventListener("change", () => {
      const current = canvas ? `${canvas.width}x${canvas.height}` : prefs.resolution;
      viewSel.value = VIEW;
      layoutSel.value = window.WydDevice?.preference ?? "auto";
      pending = "resolution";
      confirm.hidden = resolution.value === current;
      confirmText.textContent = inField()
        ? "O jogo será recarregado e você sairá do servidor."
        : "O jogo será recarregado.";
    });
    cancel.addEventListener("click", () => {
      resolution.value = canvas ? `${canvas.width}x${canvas.height}` : prefs.resolution;
      layoutSel.value = window.WydDevice?.preference ?? "auto";
      viewSel.value = VIEW;
      confirm.hidden = true;
      pending = null;
    });
    apply.addEventListener("click", () => {
      if (pending === "view") {
        prefs.view = viewSel.value;
        save();
        const url = new URL(location.href);
        url.searchParams.delete("view");
        location.replace(url);
        return;
      }
      if (pending === "layout") {
        window.WydDevice?.setPreference(layoutSel.value);
        // Sem ?ui= forçado, para a preferência valer depois do recarregamento.
        const url = new URL(location.href);
        url.searchParams.delete("ui");
        location.replace(url);
        return;
      }
      if (!RESOLUTIONS.includes(resolution.value)) return;
      prefs.resolution = resolution.value;
      save();
      location.reload();
    });
    scale.addEventListener("change", () => {
      if (!SCALES.some(([v]) => v === scale.value)) return;
      prefs.scale = scale.value;
      save();
      layout();
    });
    fullscreen.addEventListener("click", toggleFullscreen);
    // Teclas só chegam ao jogo pelo canvas; ao fechar o painel, o foco volta.
    details.addEventListener("toggle", () => {
      if (!details.open) canvas?.focus({ preventScroll: true });
    });

    ui = { details, music, effects, soundNote, resolution, confirm, scale, layoutSel, fullscreen, displayNote };
    document.body.prepend(details);
  }

  function render() {
    if (!ui) build();
    const live = booted && typeof call("_wyd_audio_get_level", 0) === "number";
    const levels = prefs.audio ?? {
      music: Math.max(0, call("_wyd_audio_get_level", 1) ?? 0),
      effects: Math.max(0, call("_wyd_audio_get_level", 0) ?? 0),
      musicMuted: false, effectsMuted: false
    };
    for (const kind of ["music", "effects"]) {
      const row = ui[kind];
      const muted = levels[`${kind}Muted`];
      row.range.value = String(levels[kind]);
      row.range.disabled = !live;
      row.value.textContent = muted ? "mudo" : String(levels[kind]);
      row.mute.disabled = !live;
      row.mute.setAttribute("aria-pressed", String(muted));
    }
    ui.soundNote.textContent = live ? "" : "Este runtime não tem controle de volume.";
    ui.soundNote.hidden = live;
    if (ui.confirm.hidden) ui.resolution.value = canvas ? `${canvas.width}x${canvas.height}` : prefs.resolution;
    ui.scale.value = prefs.scale;
    if (ui.confirm.hidden) ui.layoutSel.value = window.WydDevice?.preference ?? "auto";
    const full = !!fullscreenElement();
    const helpOnly = MOBILE && !fullscreenSupported();
    ui.fullscreen.textContent = full ? "Sair da tela cheia" : helpOnly ? "Como jogar em tela cheia" : "Tela cheia";
    ui.fullscreen.disabled = !fullscreenSupported() && !helpOnly;
    ui.fullscreen.hidden = INSTALLED;
    ui.displayNote.textContent = INSTALLED || helpOnly
      ? ""
      : !fullscreenSupported()
      ? "Este navegador não permite tela cheia nesta página."
      : MOBILE
        ? ""
        : navigator.keyboard?.lock
        ? "Em tela cheia, segure Esc para sair."
        : "Em tela cheia, Esc sai da tela cheia antes de chegar ao jogo.";
  }

  // Para o HUD mobile: o mesmo botão de tela cheia e o painel na barra do topo.
  function panelElement() {
    if (!ui) build();
    return ui.details;
  }

  return { applyBeforeBoot, whenMeasurable, beforeBoot, afterBoot, snapshot, toggleFullscreen, panelElement, layout, installed: INSTALLED };
})();
