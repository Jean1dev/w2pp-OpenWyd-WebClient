# ADR 037 — Fluidez e consumo no celular

Data: 02/01/2027. Estado: **implementado e testado com runtime falso em emulação. Falta medir no aparelho:** nenhum número de fluidez, aquecimento ou bateria de celular real existe ainda.

## Decisão

- **Limite de 60 quadros por segundo no celular.** Telas de 90, 120 e 144 Hz desenhavam o jogo a cada quadro da tela.
- **"Economia (30)"** no painel ⚙, sem recarregar e lembrada no aparelho. Serve a sessões longas, como as do ataque automático.
- **Medidor opcional:** quadros por segundo, tempo de processador por quadro, média do primeiro minuto e minutos jogados. Queda em relação ao início sugere aquecimento. Nada é enviado.
- O desktop não muda. Sem patch no C++.

## Fatos

- Confirmado em fonte: `NewApp::RunTick` usa `timeGetTime` via `TimerManager`, então menos quadros não deixam o jogo mais lento. Abaixo de 30, alguns efeitos de skill (`TMSkillCure`, `TMSkillFire`, `TMSkillHeal`…) soltam menos partículas; em "Economia", a medida oscila em torno desse limite.
- Confirmado em execução (runtime falso, Chromium com processador 6× mais lento): o HUD da página custa cerca de 3% do tempo. Não valia otimizá-lo.
- O jogo lê o botão uma vez por quadro; `touch.js` passou a contar quadros do jogo, e não da tela, para o toque valer em 30.

## Limites

- O tempo por quadro só inclui o processador; o da placa gráfica não é visível para a página.
- No modo de pouca energia, o iPhone pode limitar a própria tela a 30 (hipótese a conferir no aparelho).
