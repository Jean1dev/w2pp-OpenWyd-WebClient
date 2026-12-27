# ADR 035 — Grupo e troca no celular

Data: 26/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0045. Falta o jogo real, com duas contas, e o aparelho.** Usa os fatos dos ADRs [009](009-party-dialect-and-trade-block.md) e [010](010-server-trade-forwarding.md); aprovado pelo dono do projeto.

## Problema

No original, o menu de outro jogador (convidar, trocar) abre com Ctrl + clique direito, e tirar alguém do grupo pede Ctrl + clique. Nada disso existe no toque.

## Decisão

- **Botão "Grupo":** tela própria com os membros (nível, líder, vida de quem está perto) e os jogadores à vista, do mais perto ao mais longe, com "Convidar" e "Trocar". "Tirar" e "Sair" perguntam antes. A lista original continua disponível.
- **Convite recebido:** cartão que não para o jogo e espera o jogador sair das outras telas. **Pedido de troca:** a mesma pergunta em tela cheia, porque a caixa 601 original já bloqueia o jogo.
- **Troca:** abre sozinha, com os dois lados, as páginas da bolsa e o gold.
  - "Confirmar" só existe na aba que mostra os dois lados e resume o que sai e o que entra.
  - Se o outro muda a oferta, a pergunta fecha, a tela avisa e o botão espera os 2 s do original. O toque compara a oferta com a última desenhada.
- **Patch 0045:** leituras e chamadas aos tratadores originais (controles 641, 643, 475138, 617, `TradeItem`, caixa de gold, caixas 601 e 50001). Sem mudança de protocolo, servidor ou desktop.

## Fatos usados (confirmado em fonte)

- O servidor só aceita acréscimos: item ou gold já oferecido não muda, senão a troca é cancelada. Por isso a tela não oferece "tirar da troca".
- Item com `EF_NOTRADE` cancela a troca inteira no servidor, e o original não verifica: a exportação recusa antes de enviar.
- `removeParty` de quem não é líder, com o ID de outro, tira o próprio remetente: a exportação exige ser líder.
- Convite recusado não tem resposta. "Sair" sem grupo dispensaria as invocações do jogador, então recusar só limpa a lista local, com o mesmo tratador do pacote "grupo encerrado".
- O botão de confirmar original ignora toques até 2 s depois de qualquer mudança, e o toque adiantado recomeça a contagem: a página espera.
- A troca aceita reenvia a bolsa, e `OnPacketCarry` deixa o inventário original aberto; a cancelada não. É assim que a página distingue as duas e fecha a janela.
- Jogadores ocultos (`m_cHide`, `m_cShadow`) não entram na lista.

## Limites

- Convite sem efeito (outro grupo, nível, grupo cheio) não gera aviso do servidor; a tela só diz que foi enviado.
- Se o outro desmarca e marca de novo, o servidor esquece a minha confirmação e as duas ficam marcadas. Depois de 4 s a tela pede para desmarcar e confirmar.
- Aceite automático de grupo, loja pessoal e guilda continuam só nas janelas originais.
