# Fase 4: resolução fora de 4:3 e escala da UI no runtime (18/12/2026)

Decisão: [ADR 022](../../decisions/022-runtime-viewport.md). Continuação de [ADR 021](../../decisions/021-mobile-input.md) e da [evidência mobile](2026-12-18-mobile.md).

## Ambiente

- Runtime real linkado em `external/OpenWyd/webclient/client-wasm/build/link` do checkout principal (`tmproject_startup.1792670616136414800.wasm`, OpenWyd `beb9f69` com os patches 0001–0033), mais o pacote de dados local (`openwyd_assets.*`, `music/`).
- Site montado fora do repositório com `python tools/assemble_site.py --out <site> --link-dir <link> --index local-scene.html`, mais os dados copiados.
- Cena offline `local-scene.html`, sem servidor, sem login e sem credenciais. `?state=0` carrega a fixture de Field; `?state=7`, a seleção de servidor.
- Chromium headless (Playwright 1.54.2) com SwiftShader: 2–4 quadros por segundo. As medições servem para layout e entrada, não para desempenho.
- Ferramenta: `tools/probe_runtime_viewport.mjs` (uso no cabeçalho). As capturas têm arte do jogo e ficaram locais, fora do Git.

## Medições (confirmado em execução)

| Caso | Resultado |
|---|---|
| legado 640×480 | referência; janelas cabem |
| legado 1040×480 | HUD e texto esticados na horizontal: inviável |
| Optimized 1040×480, UI 80% | mundo na largura toda, HUD ancorado; inventário, personagem e skills cabem; clique no chão e no X do inventário funcionam |
| Optimized 1300×600, UI 100% | HUD ancorado nas bordas, mundo largo |
| Optimized 844×390, UI 80% | HUD cabe; inventário perde a linha do gold, personagem cobre HP e chat: altura pequena demais |
| Optimized 800×600, UI 100% | igual ao legado 800×600 |
| `local-scene.html?view=wide` em 1400×700 | o próprio `settings.js` liga o modo: canvas 1200×600, `optimized=1`, UI 100%; clique no chão move o personagem |
| `?view=wide` com layout mobile em 844×390 | canvas 1038×480, `optimized=1`, UI 80%, exibido em 570×264; inventário cabe; clique no chão move o personagem |
| seleção de servidor, Optimized 1040×480 | lista e botões centralizados; o fundo 2D clássico é trocado pela cena 3D (divergência) |

Em todos os casos Optimized, os números de HP e MP aparecem cortados ("320/ 32C").

### Toque curto (antes e depois)

Toque de 40 ms via CDP com `web/touch.js` ligado ao runtime real. Para isolar o toque curto, o limite do toque longo foi elevado só no teste (`LONGPRESS=10000`); a explicação está no ADR 022, item 6.

| `touch.js` | Modo | Toque no chão | Toque no X do inventário |
|---|---|---|---|
| PR #50 (`LUP` imediato) | legado 640×480 | não move | janela continua aberta |
| corrigido (`LUP` após 2 quadros e ≥ 60 ms) | legado 640×480 | move (2096,5 → 2092,5) | fecha |
| corrigido | Optimized 1040×480 | move | fecha |

Com o mouse, um clique instantâneo (`page.mouse.click`) também se perdeu no modo legado. Segurado por 150 ms ou 1 s, o clique funcionou nos dois modos. A 2–4 quadros por segundo, 150 ms não bastaram no modo Optimized, e 1 s bastou.

## Regressão (runtime falso)

- `npm run mobile:ui`: 71/71. O caso novo "toque segura o botão até o próximo quadro" exige só `MOVE, LDOWN` logo após o toque, e `LUP` depois.
- `npm run settings:ui`: 52/52.
- `npm run loading:ui`: 66/66.
- `npm run chat:ui`: 50/50, com o Go 1.25.13 fixado no PATH.

## Não executado

- Servidor real, login, duas sessões e relogin em qualquer um dos modos.
- Aparelhos reais e WebKit. O desempenho do modo Optimized no celular é desconhecido.
- Causa do fundo da seleção de servidor e correção do campo de HP e MP.

## Arquivos

- `web/touch.js`: `LBUTTONUP` adiado no toque curto.
- `web/settings.js`: `?view=wide`.
- `tools/verify_mobile_ui.mjs`: caso de segurar o botão.
- `tools/probe_runtime_viewport.mjs`: novo.
- ADR 022, esta evidência, ADR 021 e `docs/PROGRESS.md`.
