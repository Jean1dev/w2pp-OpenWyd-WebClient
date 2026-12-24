"use strict";
// Ícones de skills e itens (ADR 030): copia para um <canvas> os pixels da
// textura que o jogo já carregou. Nada é baixado, gravado ou enviado.
window.WydIcons = (() => {
  let call = () => null;
  let heap = () => null;
  const cache = new Map();   // índice do item → ImageData ou null (sem ícone)
  const RETRY_MS = 5000;     // sem ícone: a textura pode ainda não ter chegado
  const failed = new Map();
  const evidence = { read: 0, missing: 0 };

  function read(item) {
    if (cache.has(item)) return cache.get(item);
    if (performance.now() < (failed.get(item) ?? 0)) return null;
    const p = call("_wyd_item_icon", item) >>> 0;
    const w = p ? call("_wyd_item_icon_size", 0) : 0, h = p ? call("_wyd_item_icon_size", 1) : 0;
    const bytes = heap();
    if (!(w > 0 && h > 0 && bytes)) {
      failed.set(item, performance.now() + RETRY_MS);
      evidence.missing++;
      return null;
    }
    const image = new ImageData(new Uint8ClampedArray(bytes.slice(p, p + w * h * 4)), w, h);
    cache.set(item, image);
    failed.delete(item);
    evidence.read++;
    return image;
  }

  // Desenha o item no canvas. Devolve false (e limpa) quando não há ícone.
  function draw(target, item) {
    const image = item > 0 ? read(item) : null;
    if (!image) {
      target.width = target.height = 1;
      return false;
    }
    target.width = image.width;
    target.height = image.height;
    target.getContext("2d").putImageData(image, 0, 0);
    return true;
  }

  function attach(options) {
    call = options.call;
    heap = options.heap;
  }

  return { attach, draw, evidence };
})();
