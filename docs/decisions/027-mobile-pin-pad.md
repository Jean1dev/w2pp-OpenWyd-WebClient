# ADR 027 — Teclado do PIN no celular

Data: 23/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0037. Falta o jogo real e o aparelho.** Pedido do dono do projeto ([issue #53](https://github.com/Jean1dev/w2pp-OpenWyd-WebClient/issues/53)).

## Decisão

Teclado numérico em HTML (`web/pin.js`, `web/pin.css`), só no layout mobile, sobre o original.

- **Quando aparece:** `wyd_selchar_pin_state` diz que o teclado original espera o PIN. Uma caixa do jogo que espera OK esconde o teclado.
- **Envio:** `wyd_selchar_pin_submit` procura cada dígito em `keybuf` (embaralhado) e chama os botões originais (66437 a 66446 e o OK 66433). A cena envia `0x0FDE` e limpa os dígitos; o servidor confere. Sem mudança de protocolo.
- **Resposta:** `0x0FDE` libera e fecha o teclado; `0x0FDF` volta a pedir, e a página mostra o aviso do jogo ou "PIN incorreto". Sem resposta em 20 s, a página avisa que é preciso recarregar, porque o jogo continua esperando.
- **Limites, confirmados em fonte:** de 4 a 6 números.
- **Primeiro acesso:** o primeiro PIN enviado por uma conta nova passa a ser o PIN dela (confirmado em execução em 29/09). A tela sempre avisa isso, porque o cliente não sabe se a conta já tem PIN.
- **Troca de PIN:** continua no teclado original, aberto por "Trocar o PIN ou usar o teclado original". Vale até voltar ao login.

## PIN

Fica só em memória até o envio, e os vetores são zerados depois. A cópia que o `ccall` faz na pilha do WASM é sobrescrita pelo uso, não apagada. Não vai para `localStorage`, `clientEvidence`, log ou URL, e a tela mostra apenas pontos.

As teclas têm posição fixa. O original embaralha, o que dificulta deduzir o PIN pela posição do toque; aqui a leitura rápida pesou mais.

O `wyd_debug_selchar_pin` dos testes continua fora do build público. O novo export é público, mas só faz o que o jogador já faz tocando nos botões, e só com o teclado aberto.

## Limites

- Recusa de PIN, bloqueio por tentativas e troca de PIN não foram vistos neste teclado com o servidor real.
