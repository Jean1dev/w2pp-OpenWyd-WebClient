"use strict";
// Escolhe o layout da página: "desktop" (o de sempre) ou "mobile" (paisagem,
// toque e HUD; ADR 021). Ordem: ?ui=mobile|desktop, preferência salva em
// localStorage, detecção. A detecção usa as capacidades do aparelho (ponteiro
// grosso, sem hover, tela pequena), nunca o user-agent. O layout é decidido
// uma vez no carregamento: trocar recarrega a página, porque o input do canvas
// é ligado no boot.
window.WydDevice = (() => {
  const STORAGE_KEY = "wyd.layout.v1";
  const LAYOUTS = ["auto", "desktop", "mobile"];
  const root = document.documentElement;

  function saved() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return LAYOUTS.includes(v) ? v : "auto";
    } catch {
      return "auto";
    }
  }

  function forced() {
    const v = new URLSearchParams(location.search).get("ui");
    return v === "mobile" || v === "desktop" ? v : null;
  }

  // Celular ou tablet pequeno: o dedo é o ponteiro principal e o menor lado
  // da tela cabe num aparelho de mão. Notebook com tela de toque continua
  // desktop (tem hover pelo mouse/touchpad).
  function detect() {
    const touchOnly = matchMedia("(pointer: coarse) and (hover: none)").matches;
    const shortSide = Math.min(screen.width, screen.height);
    return touchOnly && shortSide <= 600 ? "mobile" : "desktop";
  }

  const preference = saved();
  const source = forced() ? "query" : preference !== "auto" ? "saved" : "detected";
  const layout = forced() ?? (preference !== "auto" ? preference : detect());
  const mobile = layout === "mobile";
  if (mobile) root.dataset.ui = "mobile";

  function portrait() {
    return mobile && matchMedia("(orientation: portrait)").matches;
  }

  function updateOrientation() {
    if (mobile) root.dataset.orientation = portrait() ? "portrait" : "landscape";
  }
  updateOrientation();
  window.addEventListener("resize", updateOrientation);
  window.addEventListener("orientationchange", updateOrientation);

  function setPreference(value) {
    if (!LAYOUTS.includes(value)) return false;
    try {
      localStorage.setItem(STORAGE_KEY, value);
      return true;
    } catch {
      return false;
    }
  }

  return {
    mobile,
    layout,
    source,
    preference,
    LAYOUTS,
    portrait,
    setPreference,
    snapshot: () => ({ layout, source, preference, portrait: portrait(), detected: detect() })
  };
})();
