# ADR 036 — Mapa no celular

Data: 27/12/2026. Estado: **implementado e testado com runtime falso em emulação; runtime compilado com o patch 0046. Falta o jogo real e o aparelho.** Proposto na sessão anterior e aprovado pelo dono do projeto.

## Problema

O mapa original abre com `M`, em 137 px ou 400 px de uma tela de 640×480, com alvos pequenos, sem arrastar e sem destino. No celular os nomes ficam ilegíveis.

## Decisão

- **Minimapa:** no canto direito, sempre à vista, com posição. Some em telas com menos de 330 px de altura, onde o arco de skills ocupa o lugar, e pode ser escondido (lembrado no aparelho).
- **Mapa grande:** botão "Mapa" ou toque no minimapa. Arrasta, aproxima e lista os lugares com nome, por distância.
- **Marca:** tocar em um lugar ou no mapa mostra a distância e, fora da vista, uma seta na borda. **Não move o personagem:** andar sozinho exigiria desviar de obstáculos e NPCs, e não existe no original.
- **Patch 0046, só leitura:** imagem de um bloco, `minimap.dat`, ângulo da câmera e se o mapa original está à vista. Nada é enviado; o desktop não muda. O mapa original continua em "Mapa do jogo".

## Fatos usados (confirmado em fonte)

- `TMGround::SetMiniMapData` monta 3×3 imagens `UI\mXXYY.wyt` de 128 px, uma por bloco de 128 unidades, com o norte para cima. A página lê cada imagem em vez da textura montada (índice 4), que o jogo pode liberar quando o mapa está fechado.
- `TMGround::FrameMove` recua 4 px na vertical; a página repete esse recuo.
- A câmera olha para `(cos, sin)` de `m_fHorizonAngle`. A 45° o resultado é igual ao giro fixo do original; com a câmera girada, o mapa acompanha.
- `m_fAngle` do personagem é `atan2(dx, dy) + 90°`.
- O alfa das imagens só serve à mistura do original; a página o ignora.

## Limites

- Monstros, NPCs e jogadores aparecem só quando o servidor já os enviou ao cliente. Jogadores ocultos ficam de fora (`wyd_social_next`).
- Membro do grupo longe não aparece: o servidor não manda a posição dele.
- Só os 9 blocos em volta são mostrados. Blocos podem não ter imagem (o original usa um fundo vazio); a tela avisa.
