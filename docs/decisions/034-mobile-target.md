# ADR 034 — Alvo no celular

Data: 26/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0044. Falta o jogo real e o aparelho.** Completa o [ADR 023](023-mobile-pad.md); aprovado pelo dono do projeto.

## Decisão

- **Barra do alvo** sob os botões do topo: nome e vida em porcentagem, e um círculo sobre o monstro. Não recebem toque.
- **Botão "Alvo":** passa pelos monstros visíveis a até 14 células, do mais próximo ao mais distante, e recomeça. Só escolhe; quem ataca é o botão de ataque ou a skill ofensiva, que vão no escolhido.
- Tocar no monstro também o torna alvo. Com o macro ligado ([ADR 028](028-mobile-auto-macro.md)), a barra mostra o alvo dele.
- O alvo some quando o monstro morre, sai do alcance ou uma janela do jogo abre. Jogadores continuam nunca sendo alvo.
- **Patch 0044**, só leitura: `wyd_field_human_life` e `wyd_field_auto_target`.

## Fatos usados (confirmado em fonte)

- Chefes guardam a vida real em `m_BigHp`/`m_MaxBigHp`; a barra original usa esses campos (`TMHuman::UpdateScore`), e a exportação também.
- A vida é a do cliente: a da criação do monstro menos o dano que o servidor informa. Por isso aparece em porcentagem.
- `m_pAutoTarget` não é limpo quando o monstro é apagado: a exportação só o compara com os vivos. No modo mágico o macro o descarta a cada passagem, e a barra pode mudar de alvo com frequência.

## Limites

- *Hipótese:* a posição do círculo e o espaço da barra com a câmera e os avisos do jogo real.
- Se o cursor não alcança o alvo escolhido (atrás de outro monstro), o ataque vai para o próximo possível, e a barra mostra a troca.
