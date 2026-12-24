# ADR 029 — Seleção de personagem no celular

Data: 24/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0039. Falta o jogo real, o servidor e o aparelho.** Pedido do dono do projeto.

## Decisão

Tela em HTML (`web/select.js`, `web/select.css`), só no layout mobile, sobre a cena 3D original: lista à esquerda, atributos e "Conectar" à direita, e o meio livre para o personagem do jogo. Visual próprio, sem imagens.

- **Quando aparece:** depois do PIN, na seleção e na criação (`wyd_selchar_view`). Uma caixa do jogo que espera resposta esconde a tela.
- **Painéis originais:** `wyd_selchar_set_hidden` os esconde a cada quadro, porque a cena os mostra de novo sozinha. Avisos, caixas, PIN e senha não são tocados.
- **Escolher:** `wyd_selchar_pick` faz na cena o mesmo que o clique no personagem, com som e câmera. Enquanto a câmera de abertura anda, a página tenta de novo.
- **Conectar, criar e voltar ao login:** apertam os botões originais (4612, 1545 e 5673). A cena valida e envia, e o servidor decide. Sem mudança de protocolo.
- **Dados:** os mesmos do painel original (`m_stSelCharData`), inclusive nível + 1 e nomes de classe, cidade e maestrias vindos dos textos do jogo.
- **Começo:** abre no último espaço usado (`wyd.slot.v1`, só o número de 0 a 3) ou no primeiro ocupado.
- **Excluir:** continua na tela original, aberta por "Excluir ou tela original" até voltar ao login. É irreversível e pede a senha da conta; não foi refeito.

## Fatos usados (confirmado em fonte)

- Nome de 4 a 12 caracteres: letras sem acento, números ou hífen (`BASE_CheckValidString` e o botão 1545).
- Os atributos iniciais por classe são fixos no código da cena; a tela repete os mesmos números.
- A cena reabilita "entrar" depois de 3 s. A tela espera até 20 s antes de avisar que não houve resposta.

## Limites

- Nada disto foi visto com o jogo real nem com o servidor, inclusive o enquadramento da câmera entre os dois painéis.
- Os painéis foram escondidos pelos ids usados no código. Se o arquivo de interface tiver outro enfeite na cena, ele continua aparecendo.
