# ADR 028 — Ataque automático no celular (macro do jogo)

Data: 24/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0038. Falta o jogo real, o servidor e o aparelho.** Pedido do dono do projeto. Substitui, só neste ponto, o "não há combate automático" do [ADR 023](023-mobile-pad.md).

## Decisão

Botão "Auto" no HUD mobile, com um painel (`web/auto.js`, `web/auto.css`) que configura e liga o **macro que o jogo já tem** (`TMFieldScene::GameAuto`). A página não escolhe alvo nem ataca, e o servidor continua decidindo o resultado.

- **Ligar e parar:** desligado, o botão abre o painel; ligado, para na hora. Nunca liga sozinho.
- **Configuração:** fica em `wyd.auto.v1` no aparelho. Não contém dado de conta.
- **`wyd_field_auto_set`** (patch 0038) põe o contador um passo antes e aperta o botão original da janela "CC mode" (66818 a 66821), para a cena atualizar estado, ícone e ponto inicial como num clique.
- **Tela acesa:** Wake Lock enquanto ligado, porque o navegador para o jogo com a tela apagada ou em segundo plano.

## Fatos usados (confirmado em fonte)

- Modos: 1 físico, 2 mágico, 3 só buffs. Os três usam poções e renovam os buffs da página atual da barra. O jogo zera o modo ao trocar de cena.
- Posição: 0 persegue até 8 células, 1 também e volta ao ponto inicial, 2 não anda. O modo mágico não anda até o alvo.
- Um só percentual vale para HP e MP (0 desliga); a ração vai de 30% a 90%.
- O macro não ataca na cidade. O modo físico ignora jogadores.
- No modo mágico vale a skill selecionada, e renovar um buff troca a seleção. A página volta para a skill de ataque com a tecla do slot, menos com o chat aberto.
- Os controles antigos `B_CCATTACK` e `B_CCPOTION` usam `m_pSGameAutoBtn`, que este build nunca preenche: não podem ser usados.

## Teclado (⌨)

O botão abria o teclado sem um campo de texto ativo no jogo, e o laço da página o fechava em até 15 quadros. Agora ele abre o chat do jogo antes (Enter), e o laço só fecha depois que o campo esteve ativo ou após 1 s sem campo.

## Limites

- Nada disto foi visto com o jogo real nem com o servidor, inclusive o efeito das poções e o retorno à skill após um buff.
- Wake Lock depende do navegador; sem ele, a tela pode apagar e o macro para.
