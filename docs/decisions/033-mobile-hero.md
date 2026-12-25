# ADR 033 — Personagem e skills no celular

Data: 25/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0043. Falta o jogo real e o aparelho.** Continuação de [ADR 031](031-mobile-inventory.md) e [ADR 032](032-mobile-counter.md), aprovada pelo dono do projeto.

## Decisão

- Os botões **Personagem** e **Skills** do HUD abrem uma tela própria (`web/hero.js`); com outra janela do jogo aberta, continuam valendo as teclas originais.
  - **Personagem:** atributos, maestrias e números de combate. O "+" só **marca** pontos (segurar repete), **Desfazer** tira a última marca e **Confirmar** envia. Ponto gasto não volta, por isso o toque não envia nada.
  - **Skills:** as aprendidas em grupos, a descrição do jogo e os 10 botões da barra, em duas páginas. Toque na skill e depois no botão; **Tirar do botão** libera. Passivas não vão para botão.
  - **Aprender:** abre sozinha no mestre de skills, mostra o custo e pergunta antes.
- Nada de regra própria: `wyd_hero_*` (patch 0043) apertam os tratadores originais, e o servidor decide. O envio é de um ponto por vez, espera a queda dos pontos livres e para se nada mudar em 1,5 s ou se o gasto for outro.

## Fatos usados (confirmado em fonte, servidor fixado em 98286fdf)

- Com 300 pontos de atributo livres ou mais, cada pedido gasta **100**; abaixo disso, 1. A tela avisa e marca de 100 em 100.
- Maestria: 1 ponto por pedido, até o limite que o jogo mostra.
- A 8ª skill de uma árvore exige as sete anteriores, é única entre as três árvores e custa 50.000.000 de gold.
- A barra (`0x0378`) não tem resposta, mas é gravada: volta no próximo login.

## Loja e banco cortados

Relato do usuário, com print do iPhone: a quarta linha da loja aparecia pela metade. Era de propósito ([ADR 032](032-mobile-counter.md)), para sugerir que a lista rola, mas parecia defeito. O arraste funciona na emulação; se falhava no aparelho não se sabe.

- A loja passa a 9 colunas (27 itens) e o banco a 10 (40 espaços): cabem inteiros em um iPhone com entalhe.
- Onde ainda não cabe (banco em telas estreitas, listas de skills), um botão **▼** rola a lista (`web/more.js`).

## Limites

- *Hipótese:* pontos, barra e aprendizado com o servidor real a partir desta tela.
- Resistências e o restante dos números ficam na janela original.
