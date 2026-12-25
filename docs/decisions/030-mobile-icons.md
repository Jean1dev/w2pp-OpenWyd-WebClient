# ADR 030 — Ícones, recarga e quantidade nos botões do celular

Data: 24/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0040. Falta o jogo real e o aparelho.** Pedido do dono do projeto, que também aprovou o inventário próprio como etapa seguinte, em outro PR.

## Decisão

- **Ícones:** `wyd_item_icon` (patch 0040) copia os pixels do ícone da textura que o jogo já carregou, e `web/icons.js` os desenha num `<canvas>`. Nada é baixado à parte, gravado no aparelho ou incluído no Git. Cada ícone é lido uma vez por página.
- **Skills:** os botões mostram a página da barra que as teclas de número usam, com sombra de recarga e segundos restantes. Em recarga de 1 s (o mínimo de toda skill), só a sombra.
- **Poções (Q, W, E):** ícone e quantidade na bolsa.
- **Vazio ou acabou:** o botão esmaece, mas continua respondendo. Sem ícone disponível, fica o rótulo antigo.
- **Painel Auto:** os mesmos ícones na escolha da skill.

É só leitura: nenhum pacote, nenhuma mudança no jogo e nenhum comportamento de toque alterado.

## Fatos usados (confirmado em fonte)

- Conjunto e índice da textura iguais aos de `SGridControlItem`: 199 para skills (itens 5000–5102 e 5400–5447) e 526 para os demais.
- O item de cada slot segue `UpdateSkillBelt`. A recarga segue `TMFieldScene::FrameMove`, inclusive os descontos por refino e joia.
- A quantidade é contada nas quatro grades da bolsa, onde `UseQuickSloat` procura o item.
- A leitura da textura não usa `LockRect`/`UnlockRect`, que forçaria um novo envio à GPU.

## Limites

- *Hipótese:* os ícones aparecem corretos com o dataset real. Aqui só foram usados desenhos sintéticos.
- A recarga é a mesma estimativa local da barra original; o servidor decide se a skill sai.
- Colocar skills na barra e poções nos atalhos ainda depende das janelas originais.
