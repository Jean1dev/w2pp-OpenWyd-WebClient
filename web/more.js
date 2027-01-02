"use strict";
// Botão que rola uma lista quando ela não cabe inteira. O arraste continua
// valendo, mas o celular não mostra barra de rolagem: sem o botão, a linha
// cortada parece defeito. update() vem do laço de cada tela.
window.WydMore = scroller => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "wyd-more";
  button.hidden = true;
  const rest = () => { const s = scroller(); return s.scrollHeight - s.clientHeight - s.scrollTop; };
  button.addEventListener("click", () => {
    const s = scroller();
    s.scrollTop = rest() > 2 ? s.scrollTop + Math.max(44, s.clientHeight - 44) : 0;
    update();
  });
  function update() {
    const s = scroller();
    button.hidden = s.scrollHeight - s.clientHeight <= 2;
    const down = rest() > 2;
    button.textContent = down ? "▼" : "▲";
    button.setAttribute("aria-label", down ? "Ver mais" : "Voltar ao começo");
  }
  // Na hora, sem esperar a leitura periódica da página.
  window.addEventListener("resize", () => { if (scroller()) update(); });
  document.addEventListener("scroll", e => { if (e.target === scroller()) update(); }, { capture: true, passive: true });
  return { button, update };
};
