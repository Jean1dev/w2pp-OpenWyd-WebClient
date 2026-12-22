# ADR 025 — Correções do primeiro teste em iPhone

Data: 22/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0036. As correções ainda não foram vistas no aparelho.**

## Evidência

Captura do dono do projeto, em produção (`77f4dae`), num iPhone com tela de 874×402 pontos a 3×, aberto pela Tela de Início, em paisagem. A captura tem arte do jogo e fica fora do Git.

*Confirmado em execução:* a tela larga abre; o painel original de nome/HP/MP some; as barras mostram nível, nome, HP, MP, EXP e montaria. A captura não prova o movimento, o ataque nem as skills.

## Problemas e correções

1. **Faixas pretas dos lados.** O jogo estava em 2,02:1 e a tela tem 2,17:1. A largura equivale a 812 pontos: a altura da tela em retrato (874) menos a barra de status (62). O app abriu em retrato e o tamanho lógico, fixo até recarregar, foi medido ali. Agora, em retrato, a página baixa os dados, espera girar e só então mede e inicia o jogo.
2. **Direcional sobre o chat.** O chat original vai para a direita do direcional (`wyd_field_set_chat_left`), e os avisos do sistema, para cima dele.
   - Enquanto o pad age, os cliques dele atravessam o texto do chat (`wyd_field_set_chat_click_through`); senão, andar para baixo ou para a esquerda clicaria no chat.
   - `TMFieldScene` só andava com o cursor à direita da posição do chat (`m_pChatBack`). Com o chat movido, a esquerda da tela deixaria de responder. O patch usa a mesma margem como constante; sem mover o chat, o valor é idêntico.
3. **"Pág" sobre a barra original.** Os botões "6–0" e "Pág" subiram 48 px.

## Limites

- *Hipótese:* os botões pequenos ao lado do chat são filhos diretos da raiz e o acompanham.
- Com o celular travado em retrato, o jogo não inicia; antes ele iniciava atrás do aviso de girar.
