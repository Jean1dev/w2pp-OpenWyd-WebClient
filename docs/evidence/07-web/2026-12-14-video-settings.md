# Opções de vídeo: tamanho na tela e tela cheia (14/12/2026)

## Escopo

Pedido de jogador na issue [Jean1dev/w2pp-OpenWYD#350](https://github.com/Jean1dev/w2pp-OpenWYD/issues/350): acesso às configurações do jogo, principalmente a resolução, "nem que por config.txt". A triagem do servidor concluiu que o servidor não controla isso. As opções de vídeo são do cliente.

O painel de 02/10 ([evidência](2026-10-02-settings.md)) já trocava a resolução e ampliava o canvas. Naquele dia, o usuário preferiu ficar sem tela cheia. Esta entrega revê essa escolha por causa da issue e completa as opções de exibição.

## Confirmado em fonte (upstream fixado)

- O 7662 lê só o `Config.bin` binário (`TMPaths.h`: `ConfigFile_Path = "Config.bin"`; `NewApp::Initialize`, `SaveUpdatAndConfig`). Não há leitura de `config.txt`. Suportar um arquivo texto no sistema de arquivos virtual exigiria um patch novo no runtime e não daria nada que o painel já não dê.
- Campos do `Config.bin` e o que o build WASM faz com eles:
  - `Config[0]`, índice da resolução em `stResList`: no WASM, `WasmApplyCanvasResolution` troca o valor pelo tamanho do `#canvas` no boot. O painel controla a resolução por aí.
  - `Config[2]`/`Config[3]`, som e música: já cobertos pelo patch 0023.
  - `Config[1]` (suavização), `Config[9]` (versão da UI) e `Config[13]` (câmera): o próprio `Initialize` os sobrescreve logo depois (`m_nSmooth = 1`, `g_UIVer = 2`, `m_nCameraView = 1`). Não há o que expor.
  - `Config[8]` (janela ou tela cheia): sem efeito no navegador. Aqui, a tela cheia é a Fullscreen API da página.
  - `Config[5]` (brilho), `Config[10]` (rotação da câmera) e `Config[12]` (teclado): ficam fora. Expô-los exige um patch e um rebuild do runtime, além de verificação com o dataset.
- Resoluções aceitas: `stResList` só tem 4:3 e 5:4 (640×480 a 1600×1200). O tamanho da fonte da interface depende da largura (640, 800, 1024, 1280 e "maior"). Um 16:9 não tem fonte nem layout de HUD previstos no modo legado, por isso a lista do painel continua a mesma.

## Alterações

- `web/settings.js`:
  - "Ampliar mantendo proporção" (checkbox) virou o seletor **Tamanho**, com três opções:
    - *Original (1:1)*;
    - *Múltiplo inteiro (nítido)*: o maior 1×, 2×, 3×… que cabe, com `image-rendering: pixelated`. Se nem 1× cabe, reduz como "Ajustar";
    - *Ajustar à janela*: o comportamento antigo.
  - Botão **Tela cheia**:
    - entra em tela cheia com a página inteira (jogo, chat e painel), não só o canvas. Com o canvas sozinho, o navegador acrescentaria faixas pretas, e o clique perderia o mapeamento de `logicalPoint()`;
    - em tela cheia, *Original* passa a valer *Ajustar*;
    - no Chrome e no Edge, `navigator.keyboard.lock(["Escape"])` deixa o Esc com o jogo, e segurar Esc sai da tela cheia;
    - ao entrar e ao sair, o foco volta ao canvas.
  - Preferências:
    - `scale` em `wyd.settings.v1`. O `fit` booleano antigo vira `scale: "fit"` e continua gravado, para uma página antiga ler a mesma preferência;
    - a tela cheia não é salva, porque o navegador exige um gesto do jogador.
  - `snapshot()` ganha `scale`, `displayScale`, `displayed` e `fullscreen`.
- `web/settings.css`: botão largo, `canvas.wyd-crisp` e regras `:root:fullscreen`, que escondem o título e a identidade e reduzem a margem.
- `web/client.js`: a dica da tela de carregamento cita a tela cheia.
- `tools/verify_settings_ui.mjs`: casos novos de múltiplo inteiro (2× e volta a 1×), tela cheia (entrar, clique no centro e sair) e migração do `fit` antigo.
- `tools/verify_world.mjs`: a fase `settings` escolhe `#wyd-scale` = `fit` no lugar do checkbox `#wyd-fit`.

## Confirmado em execução

- `npm run settings:ui`: 52/52 em Chromium e Firefox headless (Playwright 1.54.2), com o runtime **falso** do teste. Entre os resultados:
  - inteiro 2× em 2048×1536 numa janela de 3000×2000, e 1× (1024) numa de 1600×1000;
  - tela cheia com `displayScale` = `fit`, clique no centro mapeado para (512, 384) e volta a 1024×768 ao sair;
  - `{fit: true}` antigo migrado para *Ajustar à janela*.
- `npm run world:checks`: 45/45.

## Não executado / limitações

- Sem runtime real nem dataset nesta sessão. A fase `settings` do `verify_world` não rodou, porque a máquina tem pouca RAM ([issue #6](https://github.com/Jean1dev/w2pp-OpenWyd-WebClient/issues/6)). O teste de UI usa um mock e não vale como evidência de gameplay.
- Sem resoluções widescreen: o 7662 legado não as tem (ver acima).
- No Firefox e no Safari, o primeiro Esc sai da tela cheia e não chega ao jogo, porque eles não têm Keyboard Lock. No iPhone, o Safari não oferece a Fullscreen API para páginas, e o botão fica desabilitado com um aviso.
- Safari não testado. Nenhum deploy.

## Próximo passo

Com o runtime real, rodar `verify_world --phases login,enter,settings` (uma sessão), entrar em tela cheia e testar o modo inteiro no Field: clique no chão, HUD e Esc nas janelas do jogo.
