# ADR 026 — Formulário de login no celular

Data: 22/12/2026. Estado: **implementado e testado com runtime falso em emulação; falta o jogo real e o iPhone.**

## Problema

Pelo portal, o login é automático ([ADR 017](017-portal-auto-login.md)). Aberto pela Tela de Início, o app usa a sessão do gateway (12 h) sem passar pelo portal: não há código de uso único, e o jogador cai no painel original, desenhado para mouse e teclado.

## Decisão

Formulário HTML (`web/login.js`, `web/login.css`), só no layout mobile, aprovado pelo dono do projeto.

- **Quando aparece:** sem login automático, quando ele é recusado e quando o jogador volta ao login. Só depois de a lista de servidores ser pulada; com mais de um destino, fica a tela original.
- **O que faz:** preenche o painel original por `wyd_selectserver_login` (patch 0026) e lê o aviso do jogo (`wyd_scene_message_*`). Não há patch C++ novo nem mudança de protocolo; o servidor decide.
- **Fim da espera:** troca para a seleção de personagem (aceito), aviso diferente do que o envio deixou (recusado), cena de login recriada (conexão caiu) ou 20 s.
- **Limites, confirmados em fonte:** conta de 4 a 12, senha de 4 a 11 caracteres. O texto vai em Latin-1, como o teclado do jogo envia.
- **Saídas:** "Entrar pelo site" vai para `<portal>/jogar`, lido de `portalLogin` no `config.json` (o mesmo endereço do redirecionamento do gate, sem segredo). "Usar a tela original" vale até recarregar. Uma caixa do jogo que espera OK também esconde o formulário.

## Senha

- Fica no campo até o login ser aceito ou o formulário fechar, e na fila de envio por no máximo 8 s. O vetor de bytes é zerado depois da chamada; a cópia que o `ccall` faz na pilha do WASM é sobrescrita pelo uso, não apagada.
- Nunca vai para `clientEvidence`, log ou URL.
- Os campos usam `autocomplete` (`username`, `current-password`), para o gerenciador de senhas do aparelho.
- **Revisão de 25/12/2026, a pedido do dono do projeto:** com "Lembrar conta e senha" marcado, a conta (`wyd.account.v1`) e a senha (`wyd.password.v1`) ficam no `localStorage` do aparelho, só depois de um login aceito. É uma exceção consciente à regra do `AGENTS.md` de credenciais apenas transitórias em memória; vale só para este formulário, e o PIN continua nunca guardado.
  - A opção começa desmarcada; desmarcá-la apaga as duas na hora. A senha lembrada não é usada com outra conta.
  - Risco aceito: o texto fica sem cifra. Quem usa o aparelho desbloqueado, ou um script injetado na página, pode lê-la. Cifrar com uma chave guardada no mesmo aparelho não mudaria isso. O CSP só permite scripts da própria origem.

## Limites

- *Hipótese:* o iOS oferece salvar e preencher a senha no app da Tela de Início. O domínio do jogo é diferente do portal, então a senha salva lá não aparece sozinha.
- *Hipótese:* "Entrar pelo site" pode abrir o portal numa janela separada no iPhone e não voltar para o app.
- O PIN ganhou teclado próprio na [ADR 027](027-mobile-pin-pad.md).
