# ADR 024 — Barras próprias de HP, MP e EXP no celular

Data: 22/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0035. Não testado com o jogo real, o servidor nem um aparelho.**

## Contexto

No modo largo, os números de HP e MP do painel original aparecem cortados ([ADR 022](022-runtime-viewport.md)). O dono do projeto pediu barras próprias.

## Decisões

1. **A página desenha as barras** no canto superior esquerdo (`web/mobile-hud.js`): nível, nome, HP, MP, EXP em % do nível e, montado, HP da montaria. A borda do HP pisca com 25% ou menos. A área não recebe toque.
2. **Só exibição.** Os valores são os que o runtime já recebeu do servidor, lidos a cada 5 quadros.
3. **O painel original some só no celular** (patch 0035, `wyd_field_set_vitals_hidden`), e apenas depois que há dados para as barras. O desktop não chama essa função.
4. **EXP** usa as tabelas e a fórmula de `UpdateScoreUI` (`wyd_field_my_exp_percent`), arredondada para baixo.
5. **A EXP original continua** na barra inferior: ela fica no mesmo painel das skills, e escondê-la deixaria a moldura vazia.

## Fatos usados (confirmado em fonte)

- `m_pHPBar`, os textos de HP/MP e a montaria são controles separados de `m_pMainInfo1` (skills).
- Um painel invisível não é desenhado nem recebe clique, junto com os filhos (`SControlContainer`).
- `SPanel::SetVisible(0)` zera o contêiner da cena se o painel estiver selecionado; por isso o patch muda só a marca de visibilidade.

## Limites e pendências

- *Hipótese:* o painel de HP é um filho direto da raiz, separado das skills. O arquivo de layout não está no Git. Se não for, a função não esconde nada e os dois aparecem.
- *Hipótese:* as barras não cobrem ícones de efeito nem a lista do grupo.
