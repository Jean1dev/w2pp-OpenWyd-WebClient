# ADR 022: resolução fora de 4:3 e escala da UI no runtime (fase 4 da etapa 7.3)

Data: 18/12/2026. Estado: **investigação concluída. Modo largo disponível como experimento (`?view=wide`), desligado por padrão. Sem patch C++.**

## Pergunta

O ADR 021 deixou o runtime sem mudanças. No celular, o jogo 4:3 sobra com faixas pretas nas laterais, e a UI original (desenhada para 800×600) fica pequena. A fase 4 precisava responder três perguntas:
1. O runtime aceita uma resolução fora de 4:3?
2. Dá para aumentar a UI?
3. É preciso um patch `patches/openwyd/0034-*`?

## Achados

Fonte: OpenWyd fixado em `beb9f69`, com os patches 0001–0033. Execução: runtime real linkado (`tmproject_startup.1792670616136414800.wasm`), dataset local e cena offline (`local-scene.html`) com a fixture de Field e com a seleção de servidor, sem servidor. Chromium headless com SwiftShader. Comando e capturas: [evidência](../evidence/07-web/2026-12-18-runtime-viewport.md).

1. **Modo legado fora de 4:3: inviável.** *Confirmado em execução.* `WasmApplyCanvasResolution` (`NewApp.cpp:66`) aceita qualquer tamanho de canvas. Porém a UI legada escala largura e altura por fatores diferentes (`width/800`, `height/600`), e o tamanho da fonte segue a largura. Em 1040×480 o HUD fica esticado na horizontal e o texto, desproporcional.
2. **O upstream já tem um modo largo: `Optimized`.** *Confirmado em fonte e em execução.*
   - O código está em `OpenWydOptimized.cpp`, compilado no nosso runtime, com `_wyd_configure_optimized_view` e as consultas `_wyd_optimized_*` exportadas. Até agora a nossa página nunca o ligava.
   - Esse modo aceita proporção livre (320–16384 px). Mantém a UI em pixels lógicos e ancora cada controle raiz pelo centro do retângulo original (esquerda, centro ou direita; topo, meio ou base). A tela de login fica centralizada em bloco.
   - Medido em 1040×480, 1300×600, 844×390 e 1200×600:
     - HUD de HP no canto superior esquerdo, barra de skills e botões C.C/MENU centralizados embaixo, chat à esquerda;
     - o mundo ocupa a largura inteira;
     - inventário, personagem e skills abrem ancorados;
     - o ponteiro acerta o alvo (aparece a dica "Fechar");
     - o clique fecha a janela, e o clique no chão, inclusive na faixa que só existe em widescreen, move o personagem.
3. **A UI não pode crescer além de 100%.** *Confirmado em fonte.* `wyd_configure_optimized_view` limita a escala a 80–100% ("never enlarges the authored font/control metrics"). O limite físico também impede: as janelas originais têm cerca de 480 px lógicos de altura com a UI a 80%.
   - Altura lógica de 390 px (a tela de um iPhone 14 em paisagem): o inventário perde a linha do gold, e a janela de personagem cobre o HP e o chat. *Confirmado em execução.*
   - Altura lógica de 480 px: tudo cabe. *Confirmado em execução.*
   No celular, a UI na tela fica então em cerca de 0,8 × 390/480 ≈ 65% do desenho original, o mesmo tamanho do 640×480 atual. Uma UI maior exigiria refazer o layout das janelas RC, ou seja, uma interface nova. Isso está fora do escopo e iria contra o "visual clássico". A compensação continua sendo o HUD HTML do ADR 021.
4. **Divergências visuais do modo Optimized.** *Confirmado em execução.*
   - Os números de HP e MP aparecem cortados ("320/ 32C"), a 80% e a 100%. A fonte de 12 px é fixa nesse modo (`NewApp.cpp`), e o campo RC é estreito.
   - Na seleção de servidor, o fundo 2D clássico (soldados nas laterais) não aparece; fica a cena 3D por trás. A causa ainda é hipótese. A tela é rara, porque o patch 0025 seleciona o servidor sozinho.
   - O modo também troca a rasterização de fontes e o atlas (`win32_emscripten_stubs.cpp`, `atlas_scale`). Nenhum dos patches 0001–0033 foi validado nele.
5. **Defeito no toque do ADR 021, corrigido.** *Confirmado em fonte e em execução.*
   - Os botões do mouse chegam ao jogo por um DirectInput emulado que guarda só o **nível** do botão (`WydSetMouseButtonLocked`). `EventTranslator::ReadInputEventData` lê esse nível uma vez por quadro. Um `LBUTTONDOWN` seguido de `LBUTTONUP` no mesmo instante não gera clique.
   - O `touch.js` do PR #50 fazia exatamente isso no toque curto, e o clique se perdia nos dois modos:
     - antes: o toque no X do inventário não fechava a janela, e o toque no chão não movia o personagem;
     - depois: o toque fecha a janela e move o personagem.
   - Correção: o `LBUTTONUP` do toque curto espera 2 quadros (`requestAnimationFrame`) e pelo menos 60 ms, como um clique de mouse. Um novo gesto, aba escondida ou `blur` soltam o botão na hora.
   - Teclas, roda, toque longo, arrasto e giro não mudam: as teclas chegam por evento, a roda acumula, e os demais gestos já seguram o botão.
6. **Toque longo com quadros lentos.** *Hipótese.* A 2–4 quadros por segundo (SwiftShader), o temporizador de 450 ms disparou antes de o navegador entregar o `pointerup` de um toque de 40 ms. O toque curto virou botão direito. Num aparelho real, a 30–60 quadros por segundo, isso não deve ocorrer, mas precisa ser observado no roteiro em aparelho real.

## Decisão

- **Não há patch C++.** O que a fase 4 procurava (proporção livre com a UI ancorada) já existe no runtime. Aumentar a UI acima de 100% não cabe na tela do celular.
- **Modo largo experimental na página** (`web/settings.js`), ligado só com `?view=wide`:
  - tamanho lógico: altura 480 no layout mobile (UI a 80%) e 600 no desktop (UI a 100%). A largura segue a proporção da tela em paisagem, entre 4:3 e 2,4:1, e fica fixa até recarregar;
  - `_wyd_configure_optimized_view` é chamado depois de `onRuntimeInitialized` e antes de `_wyd_boot_client`. Assim `NewApp` já sobe com o viewport largo;
  - o seletor de resolução some nesse modo;
  - o `snapshot()` informa `view` (pedido, ativo, `optimized`, `uiScalePercent`).
- **Revisto pelo [ADR 023](023-mobile-pad.md) em 22/12/2026: no celular o modo largo é o padrão, por decisão do dono, antes do roteiro em aparelho.** O texto abaixo é o original.
- **O padrão continua sendo o legado 4:3.** O modo largo só vira padrão no mobile depois do roteiro em aparelho real com o servidor, e com o HP cortado e a seleção de servidor avaliados ou aceitos.

## Próximos passos

1. Roteiro em aparelho real ([evidência do ADR 021](../evidence/07-web/2026-12-18-mobile.md#roteiro-para-aparelho-real)) duas vezes, com `client.html` e com `client.html?view=wide`. Comparar quadros por segundo, nitidez, toque curto e longo, e janelas.
2. Com o servidor local: login, seleção de personagem, Field, duas sessões e relogin, no modo largo.
3. Se o modo largo for aprovado: torná-lo padrão no mobile (sem `?view=`) e avaliar um patch só para o campo de HP e MP.
