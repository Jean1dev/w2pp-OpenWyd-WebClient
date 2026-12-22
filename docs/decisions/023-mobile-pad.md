# ADR 023 — Tela larga por padrão no celular, direcional e botão de ataque

Data: 22/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0034. Não testado com o jogo real, o servidor nem um aparelho.**

## Contexto

O dono do projeto pediu tela cheia e controles próprios para o celular e autorizou tornar a tela larga o padrão, com volta para 4:3. Isso antecipa a condição do [ADR 022](022-runtime-viewport.md), que esperava o roteiro em aparelho real.

## Decisões

1. **Tela larga é o padrão no celular.** O painel tem "Tela: Larga / Clássica (4:3)", salvo em `wyd.settings.v1` e aplicado ao recarregar. `?view=wide|classic` vale mais que a preferência. O desktop não muda. Se o runtime recusar o modo largo, a página usa 4:3. O canvas vai até a borda, atrás do entalhe; os botões respeitam a área segura.
2. **O pad só posiciona o cursor e aperta botões que o desktop já tem** (`web/pad.js`). Nenhum pacote, regra ou resultado é criado na página.
   - *Direcional:* cursor no chão à frente do personagem, com o botão esquerdo segurado.
   - *Ataque:* clique esquerdo no monstro atacável mais próximo (até 14 células). Segurar repete; soltar para. Não há combate automático e jogadores nunca são alvo.
   - *Skills:* tecla do slot e clique direito, no monstro se a skill é ofensiva ou no chão se não é. Slot vazio ou passiva só seleciona.
3. **Todo clique espera o hover do próprio jogo.** O pad move o cursor, espera dois ticks e só aperta se o jogo disser que o alvo é o esperado (ou que não há ninguém, ao andar).
4. **O pad não clica** com janela aberta (exceto a do grupo), caixa de mensagem ou item no cursor, e solta tudo ao perder o foco ou sair do Field.
5. **Patch 0034**, só leitura: `wyd_field_human_attackable` e `wyd_field_short_skill_aggressive`.

## Fatos usados (confirmado em fonte, `TMFieldScene.cpp`)

- Com o botão segurado no chão, `m_bMoveing` impede ataque e abertura de NPC; o risco fica em apertar e em soltar (`MouseClick_NPC`).
- `MobAttack` exige o alvo sob o cursor, limita a um ataque por segundo e anda até o alvo se ele estiver longe.
- As teclas 1–0 só selecionam a skill; quem lança é o clique direito.

## Limites e pendências

- *Hipótese:* os pontos de mira e as distâncias do direcional servem para a câmera real. Só o jogo real confirma.
- *Hipótese:* os botões não cobrem partes importantes da interface original no modo largo.
- `inside()` ignora alvos nas bordas da tela, onde fica a interface original.
- HP/MP cortados e janelas pequenas continuam como no ADR 022. Barras próprias são a próxima parte.
