# ADR 031 — Inventário próprio no celular

Data: 25/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0041. Falta o jogo real e o aparelho.** Pedido do dono do projeto, no mesmo PR dos ícones (ADR 030).

## Decisão

- O botão da bolsa abre uma tela em HTML (`web/bag.js`): quatro páginas de 15 espaços e a aba **Equipados**. Tocar em um item mostra a descrição do jogo e só as ações que servem para ele: **Usar**, **Equipar** ou **Retirar**, atalhos **Q/W/E** e **Descartar**.
- **Descartar** pergunta antes, com o nome e a quantidade. A caixa 740 do jogo é respondida só depois dessa confirmação.
- **Janela original** continua a um toque. Com loja, banco ou outra janela aberta, o botão da bolsa manda a tecla original.
- Se uma ação abre janela ou caixa do jogo (portal, confirmação), a tela sai da frente.
- Nada de regra própria: as ações (`wyd_bag_*`, patch 0041) chamam os tratadores originais, e o servidor decide. Cada ação leva o índice do item mostrado; se o espaço mudou, nada é enviado. Depois de enviar, os botões esperam a resposta ou 1,5 s, porque repetir uma troca a desfaria.

## Fatos usados (confirmado em fonte)

- **Leitura** pelas grades, e não por `Carry`: `UseItem` limpa `Carry[SourPos]` sem somar a página, então a cópia local pode divergir nas páginas 2 a 4.
- **Usar:** `SGridControl::RButton`, com a página certa em `m_pGridInv`. **Equipar/retirar:** `CanChangeItem` e `SwapItem` (`0x0376`), escolhendo primeiro um espaço livre. **Descartar:** `SellItem` na lixeira e caixa 740 (`0x02E4`). **Atalho:** `SellItem` em `GRID_QUICKSLOAT1` a `3`, sem pacote.
- **Descrição:** o próprio balão do jogo (`MouseOver`), preenchido e escondido na mesma chamada.
- As páginas 3 e 4 exigem o item 3467 em `Carry[60]` e `Carry[61]`.

## Limites

- *Hipótese:* descrições, ícones e ações corretos com o dataset e o servidor reais. Aqui a bolsa e as respostas são simuladas.
- Ficam na janela original: refinar ou combinar arrastando sobre outro item, separar pilhas, mover itens entre espaços e gold.
- O jogo não guarda os atalhos Q/W/E entre sessões; a tela também não.
- `deleteItem` do servidor não confere o índice do item (ADR 007).
