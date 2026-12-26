"use strict";
// Direcional, botão de ataque e skills do celular (ADR 023). Não cria ação
// nova: tudo vira o mouse e as teclas do desktop, com o cursor posicionado
// pela página. O runtime decide o que o clique significa e o servidor decide
// o resultado.
//
//   direcional  cursor no chão, à frente do personagem, com o botão esquerdo
//               segurado. Enquanto anda (m_bMoveing) o TMFieldScene não ataca
//               nem abre NPC; o risco está em apertar e em soltar, então os
//               dois só acontecem com o cursor livre (hover = 0).
//   ataque      clique esquerdo no monstro atacável mais próximo, só depois de
//               o próprio jogo dizer que é ele sob o cursor.
//   skill       tecla do slot e clique direito: no monstro, se a skill é
//               ofensiva; no chão perto do personagem, se não é.
//
// frame() roda uma vez por quadro, depois do tick: o jogo lê o botão por nível
// e calcula o hover no tick, por isso toda decisão espera SETTLE quadros.
window.WydPad = (() => {
  const WM = { MOUSEMOVE: 0x0200, LBUTTONDOWN: 0x0201, LBUTTONUP: 0x0202, RBUTTONDOWN: 0x0204, RBUTTONUP: 0x0205 };
  const MK = { LBUTTON: 0x0001, RBUTTON: 0x0002 };
  const SETTLE = 2;           // ticks entre mover o cursor e confiar no hover
  const HOLD_MS = 60;         // tempo mínimo do clique, como em touch.js
  const SEEN_MS = 4000;       // trocando de alvo: depois disso, recomeça do mais próximo
  const REPEAT_MS = 250;      // novo clique com o ataque segurado (o jogo limita a 1/s)
  const SEARCH_MS = 300;      // sem alvo: tempo até procurar de novo
  const STEER_FRAMES = 4;     // andando, recalcula o ponto a cada N quadros
  const RANGE = 14;           // alcance da busca de alvo, em células do mapa
  const PARTY_PANEL = 1 << 9; // lista do grupo: fica aberta durante o jogo
  // Pontos à frente do personagem: [fração da altura do canvas, desvio em rad].
  const AHEAD = [[0.24, 0], [0.17, 0], [0.3, 0], [0.24, 0.25], [0.24, -0.25], [0.12, 0], [0.17, 0.5], [0.17, -0.5]];
  // A projeção do peito fica acima do centro do volume de seleção.
  const AIM = [[0, 0], [0, 20], [0, 40], [-14, 20], [14, 20], [-14, 40], [14, 40]];

  let call = () => null;
  let canvas = null;
  let takeOver = () => {};
  let onMiss = () => {};
  let sendKey = () => {};

  let stick = null;           // ângulo na tela (rad) ou null
  let attackHeld = false;
  let attackTap = false;      // toque curto: pelo menos um ataque
  let skillKey = null;        // tecla da skill pedida
  let mode = "idle";          // idle | walk-aim | walk | release | aim | press | cool
  let angle = 0;              // última direção
  let wait = 0;
  let tries = 0;
  let since = 0;
  let pressed = null;         // "L" | "R"
  let cursor = { x: 0, y: 0 };
  let act = null;             // { kind, button, id, excluded }
  let through = 0;            // quadros até o chat voltar a receber cliques
  let locked = 0;             // alvo atual: mantém enquanto for válido
  let seen = new Set();       // já oferecidos por nextLock()
  let seenAt = 0;
  let look = 0;               // quadros até ler quem o toque no mundo escolheu
  const evidence = { walks: 0, attacks: 0, casts: 0, misses: 0, blockedReleases: 0, switches: 0 };

  function mouse(msg, flags) {
    call("_wyd_mouse_event", msg, flags, cursor.x | 0, cursor.y | 0, 0);
  }

  function moveTo(p) {
    cursor = p;
    mouse(WM.MOUSEMOVE, pressed === "L" ? MK.LBUTTON : pressed === "R" ? MK.RBUTTON : 0);
    wait = SETTLE;
  }

  function down(button) {
    pressed = button;
    since = performance.now();
    wait = SETTLE;
    if (button === "L") mouse(WM.LBUTTONDOWN, MK.LBUTTON);
    else mouse(WM.RBUTTONDOWN, MK.RBUTTON);
  }

  function up() {
    if (!pressed) return;
    const msg = pressed === "L" ? WM.LBUTTONUP : WM.RBUTTONUP;
    pressed = null;
    mouse(msg, 0);
  }

  const settled = () => wait <= 0;
  const inside = p => p.x >= canvas.width * 0.05 && p.x <= canvas.width * 0.95
    && p.y >= canvas.height * 0.12 && p.y <= canvas.height * 0.82;

  // Janela, caixa de mensagem ou item no cursor: um clique cairia neles (ou
  // largaria o item no chão).
  function blocked() {
    return call("_wyd_field_has_my_human") !== 1
      || ((call("_wyd_field_open_panels") ?? 0) & ~PARTY_PANEL) !== 0
      || (call("_wyd_scene_msgbox_message") ?? 0) !== 0
      || (call("_wyd_field_cursor_item") ?? 0) !== 0;
  }

  function me() {
    const id = call("_wyd_field_myhuman_id") >>> 0;
    const x = call("_wyd_field_human_screen", id, 0) ?? -1, y = call("_wyd_field_human_screen", id, 1) ?? -1;
    return x < 0 || y < 0 ? { x: canvas.width / 2, y: canvas.height / 2 } : { x, y: y + canvas.height * 0.04 };
  }

  // Primeiro ponto de chão válido à frente, a partir do candidato "from".
  function ahead(from) {
    const c = me();
    for (let i = from; i < AHEAD.length; i++) {
      const [r, turn] = AHEAD[i];
      const p = { x: Math.round(c.x + Math.cos(angle + turn) * r * canvas.height),
        y: Math.round(c.y + Math.sin(angle + turn) * r * canvas.height) };
      if (inside(p) && call("_wyd_field_pick_at", p.x, p.y) === 1) return { p, next: i + 1 };
    }
    return null;
  }

  function screenOf(id) {
    return { x: call("_wyd_field_human_screen", id, 0), y: call("_wyd_field_human_screen", id, 1) };
  }

  function distance(id) {
    return Math.hypot(call("_wyd_field_human_x", id) - call("_wyd_field_myhuman_x"),
      call("_wyd_field_human_y", id) - call("_wyd_field_myhuman_y"));
  }

  function valid(id) {
    return call("_wyd_field_human_attackable", id) === 1 && distance(id) <= RANGE && inside(screenOf(id));
  }

  function pickTarget(excluded) {
    if (locked && !excluded.has(locked) && valid(locked)) return locked;
    let best = 0, bestD = Infinity;
    for (let id = call("_wyd_field_human_next", 999) >>> 0; id; id = call("_wyd_field_human_next", id) >>> 0) {
      if (excluded.has(id) || !valid(id)) continue;
      const d = distance(id);
      if (d < bestD) { best = id; bestD = d; }
    }
    return best;
  }

  // Trocar de alvo: o mais próximo ainda não visto; no fim, recomeça. Só
  // escolhe: quem ataca continua sendo o botão de ataque ou a skill.
  function nextLock() {
    if (blocked()) return;
    if (performance.now() - seenAt > SEEN_MS) seen.clear();
    seenAt = performance.now();
    if (locked) seen.add(locked);
    const keep = locked;
    locked = 0;
    let next = pickTarget(seen);
    if (!next) {
      seen = new Set(keep ? [keep] : []);
      next = pickTarget(seen) || (keep && valid(keep) ? keep : 0);
    }
    locked = next;
    if (!next) return onMiss("target");
    if (next !== keep) evidence.switches++;
    // Já mirando no anterior: segue para o novo.
    if (mode === "aim" && act?.id && act.id !== next) {
      act.id = next;
      act.excluded.clear();
      tries = 0;
      aimAt(screenOf(next));
    }
  }

  // Alvo para mostrar: o do pad ou, com o macro ligado, o do macro.
  function target() {
    const auto = call("_wyd_field_auto_target") >>> 0;
    if (auto) locked = auto;
    if (locked && (call("_wyd_field_human_attackable", locked) !== 1 || distance(locked) > RANGE)) locked = 0;
    return locked;
  }

  function idle() {
    mode = "idle";
    act = null;
  }

  function miss() {
    evidence.misses++;
    onMiss(act?.kind);
    locked = 0;
    act = null;
    mode = "cool";
    since = performance.now() + SEARCH_MS - REPEAT_MS;
  }

  function aimAt(p) {
    moveTo({ x: Math.round(p.x), y: Math.round(p.y) });
    mode = "aim";
  }

  function nextTarget() {
    act.id = pickTarget(act.excluded);
    tries = 0;
    if (!act.id) return miss();
    aimAt(screenOf(act.id));
  }

  function nextGround() {
    const spot = ahead(tries);
    if (!spot) return miss();
    tries = spot.next;
    aimAt(spot.p);
  }

  function startAct() {
    if (skillKey) {
      const key = skillKey;
      skillKey = null;
      sendKey(key);
      const need = call("_wyd_field_short_skill_aggressive", call("_wyd_field_selected_short_skill"));
      act = { kind: "skill", button: "R", id: 0, excluded: new Set() };
      if (need !== 0 && need !== 1) return miss();   // slot vazio ou passiva
      tries = 0;
      if (need === 1) nextTarget();
      else nextGround();
      return;
    }
    attackTap = false;
    act = { kind: "attack", button: "L", id: 0, excluded: new Set() };
    nextTarget();
  }

  function aim() {
    if (!settled()) return;
    if (act.id) {
      if ((call("_wyd_field_hover_human_id") >>> 0) === act.id && valid(act.id)) {
        locked = act.id;
      } else if (++tries < AIM.length && valid(act.id)) {
        const s = screenOf(act.id);
        return aimAt({ x: s.x + AIM[tries][0], y: s.y + AIM[tries][1] });
      } else {
        act.excluded.add(act.id);
        return nextTarget();
      }
    } else if (call("_wyd_field_hover_entity") !== 0) {
      return nextGround();
    }
    if (act.kind === "attack") evidence.attacks++;
    else evidence.casts++;
    down(act.button);
    mode = "press";
  }

  function wantsAct() {
    return skillKey !== null || attackHeld || attackTap;
  }

  function startWalk() {
    const spot = ahead(tries);
    if (!spot) { tries = 0; return; }   // só céu ou borda: tenta no próximo quadro
    tries = spot.next;
    moveTo(spot.p);
    mode = "walk-aim";
  }

  function frame() {
    if (look > 0 && --look === 0 && mode === "idle") {
      const id = call("_wyd_field_hover_human_id") >>> 0;
      if (id && call("_wyd_field_human_attackable", id) === 1) locked = id;
    }
    if (mode === "idle" && stick === null && !wantsAct()) {
      // Só depois de o jogo ler o botão solto; senão o chat recebe esse clique.
      if (through > 0 && --through === 0) call("_wyd_field_set_chat_click_through", 0);
      return;
    }
    through = SETTLE + 1;
    if (wait > 0) wait--;
    if (blocked()) {
      up();
      skillKey = null;
      attackTap = false;
      idle();
      return;
    }
    switch (mode) {
      case "idle":
        tries = 0;
        if (wantsAct()) startAct();
        else startWalk();
        break;
      case "walk-aim":
        if (stick === null || wantsAct()) { idle(); break; }
        if (!settled()) break;
        if (call("_wyd_field_hover_entity") !== 0) {
          if (tries >= AHEAD.length) tries = 0;
          startWalk();
          break;
        }
        evidence.walks++;
        down("L");
        wait = STEER_FRAMES;
        mode = "walk";
        break;
      case "walk":
        if (stick === null || wantsAct()) { mode = "release"; tries = 0; wait = 0; release(); break; }
        if (settled()) {
          const spot = ahead(0);
          if (spot && (spot.p.x !== cursor.x || spot.p.y !== cursor.y)) moveTo(spot.p);
          wait = STEER_FRAMES;
        }
        break;
      case "release":
        release();
        break;
      case "aim":
        aim();
        break;
      case "press":
        if (settled() && performance.now() - since >= HOLD_MS) {
          up();
          since = performance.now();
          act = null;
          mode = "cool";
        }
        break;
      case "cool":
        if (skillKey !== null || (!attackHeld && !attackTap) || performance.now() - since >= REPEAT_MS) idle();
        break;
    }
  }

  // Soltar sobre um NPC abriria a loja dele: procura um ponto livre antes.
  function release() {
    if (!settled()) return;
    if (call("_wyd_field_hover_entity") !== 0) {
      const spot = ahead(tries);
      if (spot) {
        tries = spot.next;
        moveTo(spot.p);
        return;
      }
      evidence.blockedReleases++;
    }
    up();
    idle();
  }

  function begin() {
    if (mode === "idle") takeOver();
    // O chat do jogo fica no meio do caminho: os cliques do pad o atravessam.
    if (through === 0) call("_wyd_field_set_chat_click_through", 1);
    through = SETTLE + 1;
  }

  // Aba escondida ou foco perdido: nada fica pressionado.
  function stop() {
    stick = null;
    attackHeld = attackTap = false;
    skillKey = null;
    up();
    idle();
  }

  function attach(options) {
    ({ call, canvas, takeOver, onMiss, sendKey } = { takeOver, onMiss, ...options });
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
    window.addEventListener("blur", stop);
  }

  return {
    attach, frame, stop, evidence,
    // dx, dy: deslocamento do polegar na tela; null solta.
    setStick(dx, dy) {
      if (dx === null) { stick = null; return; }
      begin();
      angle = stick = Math.atan2(dy, dx);
    },
    attackDown() { begin(); attackHeld = attackTap = true; },
    attackUp() { attackHeld = false; },
    nextLock, target,
    // Toque curto no mundo: o jogo ataca sozinho; aqui só vira o alvo mostrado.
    tapped() { look = SETTLE; },
    cast(key) { begin(); skillKey = key; },
    // O cursor do jogo é um só: enquanto o pad age, o toque no canvas espera.
    busy: () => mode !== "idle" || stick !== null || wantsAct(),
    state: () => ({ mode, target: locked })
  };
})();
