"use strict";
// Fluidez no celular (ADR 037): limite de quadros por segundo e medidor.
// O jogo calcula tempo pelo relógio, então menos quadros não o deixam mais
// lento; só gastam menos processador e bateria. Tudo fica no aparelho: as
// preferências no localStorage e as medidas na memória desta página.
window.WydPerf = (() => {
  const STORAGE_KEY = "wyd.perf";
  const RATES = [[60, "Fluida (até 60)"], [30, "Economia (30)"]];
  const SLACK_MS = 3;        // a tela não entrega os quadros em intervalos exatos
  const GAP_MS = 1000;       // pausa (aba escondida, carregamento): não conta
  const SECOND = 1000, MINUTE = 60000;

  const prefs = load();
  let next = 0;              // quando o próximo quadro pode rodar
  let last = 0;              // último quadro rodado
  let began = 0;
  let second = { ms: 0, frames: 0, work: 0 };
  let minute = { ms: 0, frames: 0 };
  let played = 0;            // ms medidos no mundo
  const evidence = { cap: prefs.cap, fps: null, work: null, first: null, recent: null, minutes: 0, skipped: 0 };
  let badge = null;
  let select = null;

  function load() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"); } catch { /* vale o padrão */ }
    return { cap: saved?.cap === 30 ? 30 : 60, meter: saved?.meter === true };
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch { /* vale só nesta sessão */ }
  }

  // Este quadro da tela vira quadro do jogo? Avança pelo intervalo ideal, e não
  // pelo instante real: numa tela de 90 Hz a média ainda fecha em 60.
  function due(now) {
    const step = 1000 / prefs.cap;
    if (now < next - SLACK_MS) {
      evidence.skipped++;
      return false;
    }
    next = now - next > step ? now + step : next + step;
    began = performance.now();
    return true;
  }

  // Depois do quadro. "counting": no mundo, onde a medida interessa.
  function done(now, counting) {
    const gap = now - last;
    last = now;
    if (!counting || gap <= 0 || gap > GAP_MS) return;
    second.ms += gap;
    second.frames++;
    second.work += performance.now() - began;
    minute.ms += gap;
    minute.frames++;
    played += gap;
    if (second.ms >= SECOND) {
      evidence.fps = Math.round(second.frames * 1000 / second.ms);
      evidence.work = Math.round(second.work / second.frames);
      evidence.minutes = Math.floor(played / MINUTE);
      second = { ms: 0, frames: 0, work: 0 };
      draw();
    }
    if (minute.ms >= MINUTE) {
      evidence.recent = Math.round(minute.frames * 1000 / minute.ms);
      evidence.first ??= evidence.recent;
      minute = { ms: 0, frames: 0 };
    }
  }

  // O quadro é o do jogo: 60 → 30 dobra o tempo entre as leituras da página.
  const every = frames => Math.max(1, Math.round(frames * prefs.cap / 60));

  function setCap(cap) {
    if (cap === prefs.cap) return;
    prefs.cap = evidence.cap = cap;
    save();
    // Começo e agora só se comparam com o mesmo limite.
    evidence.first = evidence.recent = evidence.fps = evidence.work = null;
    second = { ms: 0, frames: 0, work: 0 };
    minute = { ms: 0, frames: 0 };
    played = 0;
    evidence.minutes = 0;
    draw();
  }

  function draw() {
    if (!badge) return;
    badge.hidden = !prefs.meter;
    if (badge.hidden) return;
    const parts = [`FPS ${evidence.fps ?? "…"}`];
    if (evidence.work !== null) parts.push(`${evidence.work} ms`);
    if (evidence.first !== null) parts.push(`início ${evidence.first}`);
    parts.push(`${evidence.minutes} min`);
    badge.textContent = parts.join(" · ");
  }

  // Linhas do painel ⚙ (settings.js).
  function rows() {
    const row = document.createElement("div");
    row.className = "wyd-settings-row";
    const label = document.createElement("label");
    label.htmlFor = "wyd-fps";
    label.textContent = "Fluidez";
    select = document.createElement("select");
    select.id = "wyd-fps";
    for (const [value, text] of RATES) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      select.append(option);
    }
    select.value = prefs.cap;
    select.addEventListener("change", () => setCap(Number(select.value) === 30 ? 30 : 60));
    row.append(label, select);

    const meter = document.createElement("button");
    meter.type = "button";
    meter.id = "wyd-fps-meter";
    meter.className = "wyd-settings-wide";
    const text = () => { meter.textContent = prefs.meter ? "Esconder medidor de FPS" : "Mostrar medidor de FPS"; };
    meter.addEventListener("click", () => {
      prefs.meter = !prefs.meter;
      save();
      text();
      draw();
    });
    text();
    return [row, meter];
  }

  function attach(hud) {
    badge = document.createElement("div");
    badge.className = "wyd-fps";
    hud.append(badge);
    draw();
  }

  return { due, done, every, rows, attach, evidence };
})();
