# ADR 021: layout mobile e controles por toque (etapa 7.3)

Data: 18/12/2026. Estado: **implementado na camada web e testado com runtime falso em emulação Chromium; runtime real e dispositivos reais pendentes**.

## Contexto

No celular a página era injogável: o canvas 4:3 ficava pequeno entre o título, as margens e o chat; o toque gerava só um clique emulado, sem arrastar, sem botão direito, sem roda e sem câmera; não havia como mandar F1–F4, a barra 0–9, as letras das janelas, Enter/Esc; e o canvas não abre o teclado virtual, então o login era impossível. Esta é a base da futura versão mobile.

Decisões do usuário (18/12/2026): só paisagem, com aviso para girar em retrato; primeira entrega só na camada web, sem patch C++; detecção automática com escolha manual nas configurações e `?ui=`; testes em Android/Chrome e iPhone/Safari reais, além da emulação.

## Decisão

1. **O toque não cria ação nova.** Cada gesto vira a mesma sequência de mensagens que o jogador faria com mouse ou teclado (`_wyd_mouse_event`/`_wyd_key_event`); o runtime e o servidor decidem o resultado como no desktop. Nenhum opcode, nenhuma mudança no dialeto ou no servidor.
2. **Detecção por capacidade, não por user-agent** (`web/device.js`): `?ui=mobile|desktop` → preferência salva (`wyd.layout.v1`) → `(pointer: coarse) and (hover: none)` com menor lado da tela ≤ 600 px. Notebook com tela de toque continua desktop. O layout é decidido no carregamento; trocar recarrega, como a resolução.
3. **Layout** (`web/mobile.css`, só sob `:root[data-ui="mobile"]`): palco na tela inteira com áreas seguras, escala sempre "ajustar" (sem gravar sobre a preferência do desktop), resolução padrão 640×480 sem preferência salva, sem o chat da página (decisão do usuário, 18/12/2026: no celular fica só o chat interno do jogo, aberto com Enter/↵; o painel do ADR 018 fica escondido e `WydChat.start` nem abre a conexão `/chat/ws`), configurações na barra do topo, aviso de girar em retrato (o runtime e a rede continuam). Tela cheia pelo HUD; no Android tenta `screen.orientation.lock("landscape")`. Manifest mínimo (`display: fullscreen`, `orientation: landscape`) com ícone próprio (`web/icon.svg`, o emblema da tela de carregamento).
4. **Gestos** (`web/touch.js`, Pointer Events, só `pointerType` touch/pen):

| Gesto | Mensagens |
|---|---|
| toque curto | `MOUSEMOVE`, `LBUTTONDOWN` e, após ≥ 2 quadros e 60 ms, `LBUTTONUP` no ponto (o runtime lê o botão por nível, uma vez por quadro; ver [ADR 022](022-runtime-viewport.md), item 5) |
| arrastar (> 8 px) | `LBUTTONDOWN` no início, `MOUSEMOVE` com `MK_LBUTTON`, `LBUTTONUP` |
| toque longo (450 ms parado) | `RBUTTONDOWN` … `RBUTTONUP` |
| pinça | `MOUSEWHEEL` ±120 a cada 40 px (afastar = +120, como rolar para cima) |
| dois dedos juntos | `MBUTTONDOWN`, `MOUSEMOVE` com `MK_MBUTTON`, `MBUTTONUP` |

   **Confirmado em fonte** (OpenWyd `beb9f69`): a câmera gira com `button[2] || Alt+button[1]` em `EventTranslator.cpp:300`; no shim WASM, `button[2]` é o botão do meio (`WydDInputMouseEvent`, `kWydMButtonDown` → índice 2, `win32_emscripten_stubs.cpp`). O botão direito é usado em `SControl.cpp:373/2703` e no menu de grupo (`TMFieldScene.cpp:5513`).
   Pinça e giro são decididos pelo movimento dominante nos primeiros 12 px. O segundo dedo cancela o gesto de um dedo sem clique; aba escondida, `blur` ou `pointercancel` soltam o que estiver pressionado.

   **Tela cheia no iPhone (revisão de 21/12/2026):** o iOS só dá a API de tela cheia a vídeos, e isso vale para Safari e Chrome (o Chrome do iOS usa WebKit). Sem a API, o botão ⛶ e o do painel abrem uma ajuda com o caminho "Adicionar à Tela de Início"; aberto pelo ícone (`navigator.standalone` ou `display-mode`), os dois botões somem. O manifest é pedido com `crossorigin="use-credentials"`, porque o gate do portal responde 401 sem cookie, e o `apple-touch-icon` é PNG.

5. **HUD** (`web/mobile-hud.js`): botões que mandam `KEYDOWN`/`CHAR`/`KEYUP` com os mesmos códigos do teclado físico. Tabela **confirmada em fonte** (`TMFieldScene::OnCharEvent`, `TMFieldScene.cpp:5726` e handlers):

| Botão | Tecla | Handler |
|---|---|---|
| Inv | `I` | `OnKeyVisibleInven` (`:17572`, também `G`) |
| Skill | `S` | `OnKeyVisibleSkill` (`:17549`) |
| Pers | `C` | `OnKeyVisibleCharInfo` (`:17591`) |
| Mapa | `M` | `OnKeyVisibleMinimap` (`:17612`) |
| Grupo | `P` | `OnKeyVisibleParty` (`:17621`) |
| Missão | `X` | `OnKeyQuestLog` (`:17363`) |
| Q/W/E | `Q`/`W`/`E` | `UseQuickSloat` (`:15970`) e poções (`:17325`) |
| 1–0 | `1`…`0` | `OnKeyShortSkill` (`:17412`) |
| Pág | `Z` | `OnKeySkillPage` (`:17350`) |
| ↵ | Enter (13) | `OnKeyReturn` (`:17630`) |
| Esc | Esc (27) | `OnCharEvent` |

   Janelas e barra só aparecem no Field (`_wyd_field_has_my_human`); Esc, Enter, teclado, tela cheia e configurações valem em todas as cenas. F1–F4 (páginas do inventário, `OnKeyDownEvent`) não entraram: o inventário já tem botões de página (patch 0022).

6. **Teclado virtual:** um `<input>` invisível (1 px, opacidade 0) recebe o foco dentro do gesto do usuário — toque no canvas ou botão Enter/⌨ — quando `_wyd_text_input_active()` é 1; sem gesto o iOS não abre o teclado. `beforeinput` vira `CHAR` (Latin-1, mesma regra do desktop), Backspace e Enter viram teclas. O campo fica sempre na sentinela de dois espaços: **nada do que foi digitado (inclusive senha e PIN) fica no `value`, no DOM ou em log**; `autocomplete`, `autocapitalize`, `autocorrect` e `spellcheck` desligados. Quando o jogo fecha o campo, o teclado fecha. No iOS o palco sobe metade da altura escondida pelo teclado (`visualViewport`).

## Consequências

- O desktop não muda: sem `data-ui`, nenhum módulo mobile liga listeners nem cria elementos (`npm run settings:ui`, `loading:ui` e `chat:ui` continuam passando).
- A UI original continua desenhada para mouse em 640×480; os botões dela ficam pequenos no celular. Melhorar isso exige o runtime (fase 4).
- **Hipóteses / pendente:** clique duplo por toque (dois toques < 300 ms) depende do tratamento de tempo do runtime, não verificado; a sensibilidade do giro (0,0049 rad por pixel lógico) e o passo da pinça precisam de ajuste em aparelho; o deslocamento do palco com o teclado no iOS não foi visto em aparelho.

## Fase 4 (próxima, sem entrega aqui)

Medir com o runtime real: resolução não 4:3 (854×480, 960×540) no boot e onde a UI se ancora; se há escala de UI ou se é preciso um patch `patches/openwyd/0034-*`; câmera e toque longo no Field real. O resultado vira um novo ADR.
