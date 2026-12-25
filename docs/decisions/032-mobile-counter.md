# ADR 032 — Loja e banco no celular

Data: 25/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0042. Falta o jogo real e o aparelho.** Continuação do inventário ([ADR 031](031-mobile-inventory.md)), aprovada pelo dono do projeto.

## Decisão

- Falar com o NPC abre a mesma tela da bolsa (`web/bag.js`), por cima da janela original:
  - **Loja:** abas **Loja** (27 espaços) e **Bolsa**. Comprar é um toque no item e outro em **Comprar**, com o preço do jogo à vista. **Vender** pergunta antes.
  - **Banco:** abas **Banco** (três páginas de 40) e **Bolsa**, com **Guardar** e **Retirar**. O gold usa um teclado numérico da página, com **Tudo**; o do celular cobriria a tela.
- Fechar a tela fecha também a janela do jogo. **Janela original** esconde a tela até a loja fechar, e o botão da bolsa a traz de volta.
- Nada de regra própria: `wyd_bag_*` (patch 0042) chamam os tratadores originais, e o servidor decide. Os botões esperam a resposta ou 1,5 s. "Comprado", "Vendido" e semelhantes só aparecem quando a bolsa ou o gold mudam.

## Fatos usados (confirmado em fonte)

- **Comprar:** `SGridControl::BuyItem` (`0x0379`) tenta a página atual e depois as outras, sem conferir se estão liberadas. A exportação vira a bolsa para uma página liberada com espaço antes de chamar.
- **Vender:** `SellItem` na grade da loja e caixa 890 (`0x037A`). Com Ctrl, o original ignora a página da bolsa; por isso o Ctrl é desligado.
- **Guardar e retirar:** `automove` (o Ctrl + clique do original, `0x0376`), também depois de escolher uma página com espaço.
- **Gold:** os botões `B_MONEY`/`B_CARGO_MONEY` e a caixa de valor (`0x0388`/`0x0387`).
- **Preço:** o do balão do jogo, última linha, com o imposto.
- `SetVisibleCargo(0)` mostra um painel de loja vazio. A loja só conta como aberta com a bolsa visível em `GRID_SELL`.

## Limites

- *Hipótese:* compra, venda, banco e preços corretos com o servidor real a partir desta tela. Os mesmos pacotes já foram provados com mouse ([ADR 008](008-shop-cargo-chat-dialect.md)).
- Ficam na janela original: recompra de itens vendidos, bilhete da Toto (item 4147 abre a janela dele), arrumar o banco e mover itens entre espaços.
- Mestre de skills, troca entre jogadores e loja pessoal continuam nas janelas originais.
