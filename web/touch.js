"use strict";
// Toque no canvas → as mesmas mensagens de mouse do desktop (ADR 021). Não
// inventa ação: cada gesto vira uma sequência que o jogador também faria com
// o mouse, e o runtime decide o que ela significa.
//
//   toque curto        MOUSEMOVE, LBUTTONDOWN e, após ≥ 2 quadros, LBUTTONUP.
//                      O runtime lê o botão por nível, uma vez por quadro
//                      (EventTranslator::ReadInputEventData, rgbButtons[0]):
//                      descer e subir no mesmo instante não gera clique.
//   arrastar (1 dedo)  LBUTTONDOWN no início, MOUSEMOVE com MK_LBUTTON, LBUTTONUP
//   toque longo        RBUTTONDOWN … RBUTTONUP (usar item, menus)
//   pinça              MOUSEWHEEL ±120 (zoom da câmera)
//   arrastar 2 dedos   MBUTTONDOWN, MOUSEMOVE com MK_MBUTTON, MBUTTONUP: o
//                      EventTranslator gira a câmera com o botão do meio
//                      (EventTranslator.cpp:300, rgbButtons[2]).
//
// Só trata pointerType "touch"/"pen"; o mouse continua nos listeners do desktop.
window.WydTouch = (() => {
  const WM = { MOUSEMOVE: 0x0200, LBUTTONDOWN: 0x0201, LBUTTONUP: 0x0202, RBUTTONDOWN: 0x0204,
    RBUTTONUP: 0x0205, MBUTTONDOWN: 0x0207, MBUTTONUP: 0x0208, MOUSEWHEEL: 0x020a };
  const MK = { LBUTTON: 0x0001, RBUTTON: 0x0002, MBUTTON: 0x0010 };
  const TUNING = {
    dragSlop: 8,        // px na tela antes de um toque virar arrasto
    longPressMs: 450,   // segurar parado vira botão direito
    twoFingerSlop: 12,  // px antes de decidir entre pinça e giro
    pinchStep: 40,      // px de variação da distância por passo da roda
    tapFrames: 2,       // quadros (rAF) com o botão pressionado no toque curto
    tapMinMs: 60        // e pelo menos este tempo, como um clique de mouse
  };

  let canvas = null;
  let send = () => {};
  let point = () => ({ x: 0, y: 0 });
  let onTap = () => {};
  let gameFrames = null;       // contador de quadros do jogo; sem ele, conta os da tela
  let busy = () => false;      // o pad (pad.js) está usando o cursor
  const pointers = new Map();   // pointerId → {x, y} em coordenadas da tela
  let one = null;               // gesto de um dedo
  let two = null;               // gesto de dois dedos
  let blocked = false;          // depois de 2 dedos, ignora até soltar todos
  let tapUp = null;             // LBUTTONUP adiado do último toque curto
  const evidence = { taps: 0, drags: 0, longPresses: 0, pinchSteps: 0, rotates: 0, cancels: 0 };

  function mouse(msg, flags, clientX, clientY, wheel = 0) {
    const p = point(clientX, clientY);
    send(msg, flags, p.x, p.y, wheel);
  }

  // Solta o botão do toque curto agora (novo gesto, aba escondida) ou quando o
  // runtime já viu o botão pressionado em pelo menos TUNING.tapFrames quadros.
  function flushTapUp() {
    if (!tapUp) return;
    const { x, y } = tapUp;
    if (tapUp.raf) cancelAnimationFrame(tapUp.raf);
    if (tapUp.timer) clearTimeout(tapUp.timer);
    tapUp = null;
    mouse(WM.LBUTTONUP, 0, x, y);
  }

  function scheduleTapUp(x, y) {
    const pending = { x, y, frames: 0, from: gameFrames?.() ?? 0, elapsed: false, raf: 0, timer: 0 };
    const done = () => { if (tapUp === pending && pending.elapsed && pending.frames >= TUNING.tapFrames) flushTapUp(); };
    const tick = () => {
      if (tapUp !== pending) return;
      // Com limite de quadros (perf.js), nem todo quadro da tela roda o jogo.
      pending.frames = gameFrames ? gameFrames() - pending.from : pending.frames + 1;
      pending.raf = pending.frames < TUNING.tapFrames ? requestAnimationFrame(tick) : 0;
      done();
    };
    pending.raf = requestAnimationFrame(tick);
    pending.timer = setTimeout(() => { pending.timer = 0; pending.elapsed = true; done(); }, TUNING.tapMinMs);
    tapUp = pending;
  }

  function centroid() {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  function clearLongPress() {
    if (one?.timer) clearTimeout(one.timer);
    if (one) one.timer = 0;
  }

  // Solta o que estiver pressionado no runtime, sem gerar clique.
  function releaseOne(x, y) {
    if (!one) return;
    clearLongPress();
    if (one.mode === "drag") mouse(WM.LBUTTONUP, 0, x, y);
    if (one.mode === "right") mouse(WM.RBUTTONUP, 0, x, y);
    one = null;
  }

  function releaseTwo() {
    if (two?.mode === "rotate") mouse(WM.MBUTTONUP, 0, two.lastX, two.lastY);
    two = null;
  }

  function onDown(e) {
    if (e.pointerType === "mouse") return;
    e.preventDefault();
    if (busy()) return;
    canvas.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    flushTapUp();
    if (blocked) return;

    if (pointers.size === 1) {
      one = { id: e.pointerId, x0: e.clientX, y0: e.clientY, mode: "pending", timer: 0 };
      // Sem hover no toque: o MOUSEMOVE antes do botão posiciona o cursor do jogo.
      mouse(WM.MOUSEMOVE, 0, e.clientX, e.clientY);
      one.timer = setTimeout(() => {
        if (!one || one.mode !== "pending") return;
        one.mode = "right";
        one.timer = 0;
        evidence.longPresses++;
        mouse(WM.RBUTTONDOWN, MK.RBUTTON, one.x0, one.y0);
        navigator.vibrate?.(15);
      }, TUNING.longPressMs);
      return;
    }

    if (pointers.size === 2) {
      // Segundo dedo: o gesto de um dedo termina sem clique.
      const first = pointers.get(one?.id) ?? { x: e.clientX, y: e.clientY };
      releaseOne(first.x, first.y);
      const c = centroid();
      two = { x0: c.x, y0: c.y, d0: c.d, dLast: c.d, lastX: c.x, lastY: c.y, mode: "pending" };
      return;
    }

    // Três dedos ou mais: cancela tudo.
    releaseTwo();
    blocked = true;
  }

  function onMove(e) {
    if (e.pointerType === "mouse" || !pointers.has(e.pointerId)) return;
    e.preventDefault();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (blocked) return;

    if (one && one.id === e.pointerId) {
      if (one.mode === "pending") {
        if (Math.hypot(e.clientX - one.x0, e.clientY - one.y0) < TUNING.dragSlop) return;
        clearLongPress();
        one.mode = "drag";
        evidence.drags++;
        mouse(WM.LBUTTONDOWN, MK.LBUTTON, one.x0, one.y0);
      }
      const flags = one.mode === "right" ? MK.RBUTTON : MK.LBUTTON;
      mouse(WM.MOUSEMOVE, flags, e.clientX, e.clientY);
      return;
    }

    if (two && pointers.size === 2) {
      const c = centroid();
      if (two.mode === "pending") {
        const moved = Math.hypot(c.x - two.x0, c.y - two.y0);
        const spread = Math.abs(c.d - two.d0);
        if (Math.max(moved, spread) < TUNING.twoFingerSlop) return;
        if (spread > moved) {
          two.mode = "pinch";
          two.dLast = two.d0;
        } else {
          two.mode = "rotate";
          evidence.rotates++;
          mouse(WM.MBUTTONDOWN, MK.MBUTTON, two.x0, two.y0);
          two.lastX = two.x0;
          two.lastY = two.y0;
        }
      }
      if (two.mode === "pinch") {
        // Afastar os dedos = rolar para cima no desktop (+120): aproxima.
        while (c.d - two.dLast >= TUNING.pinchStep) {
          two.dLast += TUNING.pinchStep;
          evidence.pinchSteps++;
          mouse(WM.MOUSEWHEEL, 0, c.x, c.y, 120);
        }
        while (two.dLast - c.d >= TUNING.pinchStep) {
          two.dLast -= TUNING.pinchStep;
          evidence.pinchSteps++;
          mouse(WM.MOUSEWHEEL, 0, c.x, c.y, -120);
        }
      } else {
        two.lastX = c.x;
        two.lastY = c.y;
        mouse(WM.MOUSEMOVE, MK.MBUTTON, c.x, c.y);
      }
    }
  }

  function onUp(e) {
    if (e.pointerType === "mouse" || !pointers.has(e.pointerId)) return;
    e.preventDefault();
    const cancelled = e.type === "pointercancel";
    pointers.delete(e.pointerId);

    if (!blocked && one && one.id === e.pointerId) {
      if (cancelled) {
        evidence.cancels++;
        releaseOne(e.clientX, e.clientY);
      } else if (one.mode === "pending") {
        clearLongPress();
        evidence.taps++;
        mouse(WM.LBUTTONDOWN, MK.LBUTTON, one.x0, one.y0);
        scheduleTapUp(one.x0, one.y0);
        one = null;
        // Ainda dentro do gesto: o iOS só abre o teclado a partir daqui.
        onTap();
      } else {
        releaseOne(e.clientX, e.clientY);
      }
    } else if (two) {
      if (cancelled) evidence.cancels++;
      releaseTwo();
      blocked = pointers.size > 0;
    }
    if (pointers.size === 0) blocked = false;
  }

  // Aba escondida ou foco perdido no meio do gesto: nada fica pressionado.
  function reset() {
    const last = [...pointers.values()][0] ?? { x: one?.x0 ?? 0, y: one?.y0 ?? 0 };
    flushTapUp();
    releaseOne(last.x, last.y);
    releaseTwo();
    pointers.clear();
    blocked = false;
  }

  function attach(options) {
    canvas = options.canvas;
    send = options.send;
    point = options.point;
    onTap = options.onTap ?? (() => {});
    busy = options.busy ?? (() => false);
    gameFrames = options.gameFrames ?? null;
    canvas.addEventListener("pointerdown", onDown, { passive: false });
    canvas.addEventListener("pointermove", onMove, { passive: false });
    canvas.addEventListener("pointerup", onUp, { passive: false });
    canvas.addEventListener("pointercancel", onUp, { passive: false });
    // Safari ainda gera eventos de mouse e zoom por toque duplo sem isto.
    for (const type of ["touchstart", "touchmove", "touchend"]) {
      canvas.addEventListener(type, e => e.preventDefault(), { passive: false });
    }
    document.addEventListener("visibilitychange", () => { if (document.hidden) reset(); });
    window.addEventListener("blur", reset);
  }

  return { attach, reset, evidence, TUNING };
})();
