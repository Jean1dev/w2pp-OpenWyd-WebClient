# Harness online no GitHub Actions

O workflow [`world-harness.yml`](../.github/workflows/world-harness.yml) roda `tools/verify_world.mjs` num runner do GitHub, contra o tm-server do operador no Railway. Ele resolve a falta de memória da [issue #6](https://github.com/Jean1dev/w2pp-OpenWyd-WebClient/issues/6): o runner `ubuntu-24.04` de repositório público tem 16 GB de RAM e 4 vCPUs. No PC de desenvolvimento havia cerca de 1,9 GB livres, e cada página mantém o pacote `openwyd_assets.data` inteiro (305 MiB).

Ele só roda por disparo manual (`workflow_dispatch`), por quem tem permissão de escrita. Uma execução por vez (`concurrency: world-harness`), porque os cenários compartilham as mesmas duas contas de teste.

## O que o job faz

1. Confere se os secrets existem e valida os inputs. Uma falta aparece pelo nome, nunca pelo valor.
2. Gera o env-file do harness em `$RUNNER_TEMP/world.env`, fora do workspace e com permissão 0600. Antes, aplica `::add-mask::` em cada valor e nos nomes derivados `<char>c1..c3`.
3. Faz o checkout fixado do servidor e do upstream (`tools/fetch_pinned.py`) e aplica os patches.
4. Compila o runtime **dev** no `emscripten/emsdk:6.0.0`, no mesmo digest do `Dockerfile`. Os passos são os da imagem, mas sem `--public`: o harness usa os exports `wyd_debug_*`, que o build publicado remove. O resultado (`build/link`) fica no cache do Actions, com chave nos hashes de lock, patches e dialeto. Ele só contém código público, sem dados do jogo. Com o cache, a compilação é pulada.
5. Monta `.cache/local-scene` com `tools/assemble_site.py` e confere que o runtime tem `_wyd_net_set_client_version` e `_wyd_debug_selchar_enter`.
6. Baixa a versão publicada dos assets do bucket privado com `tools/fetch_assets_s3.py`. O script lê o `manifest.json` do prefixo e confere tamanho e SHA-256 de cada arquivo. Os assets não entram em cache nem em artefato e são apagados ao fim.
7. Instala o Playwright fixado (`npm ci`) e o Chromium. Roda cada cenário num processo separado, em série, e para na primeira falha, como `verify_world_suite.mjs`.
8. Publica o artefato `world-evidence-<run>-<tentativa>` (30 dias).

O artefato contém só:
- `summary.json`: inputs, commit, código de saída e lista de execuções;
- `<run-id>/evidence.json`: a evidência que o harness já grava redigida, com contas mascaradas e credenciais trocadas por `<redacted>`.

Antes do upload, o job procura cada valor do env-file nesses arquivos. Se algum aparecer, apaga a pasta e falha sem publicar nada.

Capturas de tela, `gateway.json`, `opened-files.json`, o env-file e os assets **nunca** são publicados. O repositório é público, então os artefatos também são legíveis por terceiros.

## Secrets

Defina os secrets em *Settings → Environments → `world-harness`* (recomendado: permite exigir aprovação ou restringir branches) ou em *Settings → Secrets and variables → Actions*. O nome do environment é fixo no workflow; se ele não existir, o GitHub o cria vazio na primeira execução, e só os secrets do repositório valem.

| Secret | Conteúdo |
|---|---|
| `W2PP_TEST_ACCOUNT`, `W2PP_TEST_PASSWORD`, `W2PP_TEST_PIN`, `W2PP_TEST_CHAR` | conta A, a mesma do `.env` local |
| `W2PP_TEST_ACCOUNT2`, `W2PP_TEST_PASSWORD2`, `W2PP_TEST_PIN2`, `W2PP_TEST_CHAR2` | conta B |
| `WYD_ASSET_S3_ENDPOINT` | ex.: `https://t3.storageapi.dev` |
| `WYD_ASSET_S3_BUCKET` | nome interno do bucket (`railway bucket credentials`) |
| `WYD_ASSET_S3_ACCESS_KEY_ID`, `WYD_ASSET_S3_SECRET_ACCESS_KEY` | credencial do bucket. Prefira uma só de leitura, se o provedor permitir |
| `WYD_ASSET_S3_PREFIX` | versão ativa, ex.: `assets-a457267b6cd82874` (a mesma variável do serviço, em [deploy.md](deploy.md)) |
| `WYD_ASSET_S3_REGION`, `WYD_ASSET_S3_URL_STYLE` | opcionais; padrão `auto` e `virtual-host` |

Exemplo com a CLI, digitando o valor no prompt, sem ecoar e sem histórico:

```powershell
gh secret set W2PP_TEST_PASSWORD --env world-harness -R Jean1dev/w2pp-OpenWyd-WebClient
```

Se a credencial do bucket for rotacionada no Railway (`--reset`), atualize também os dois secrets `WYD_ASSET_S3_*_KEY*`, como no serviço ([issue #40](evidence/08-entrega/2026-10-23-issue-40.md)).

## Disparar

Pela interface: *Actions → World harness (remote) → Run workflow*. Pela CLI:

```powershell
gh workflow run world-harness.yml -R Jean1dev/w2pp-OpenWyd-WebClient -f scenarios="login,enter,second,attack"
gh run watch -R Jean1dev/w2pp-OpenWyd-WebClient
gh run download <run-id> -R Jean1dev/w2pp-OpenWyd-WebClient -n world-evidence-<run-id>-1 -D .cache/remote-evidence
```

Inputs:
- `scenarios`: fases separadas por vírgula numa execução; `;` separa execuções em série. Ex.: `badpass,badpin;login,enter,second,move,logout;login,enter,concurrent`.
- `class`, `grind_level`, `skill`: as opções `--class`, `--grind-level` e `--skill` do harness.
- `target`: padrão `reseau.proxy.rlwy.net:56950`.
- `client_version`: padrão `12000`.

`workflow_dispatch` só aparece depois que o arquivo está no `main`. Antes do merge, o workflow não pode ser disparado.

## Verificar

- Sem nenhum secret, o primeiro passo falha e lista os nomes que faltam (`::error title=Secret ausente::…`).
- No log, procure os valores das contas: eles aparecem como `***`.
- No artefato, `summary.json` traz `exitCode` 0. Cada `evidence.json` traz `ok: true` e `accounts` mascaradas (`abc***`). Uma busca pelas credenciais nos arquivos baixados não deve encontrar nada.
- A série `ev.memory` de cada evidência mostra a RAM livre e o working set do Chromium no runner, para comparar com a medição da issue #6.
- Para registrar o resultado em `docs/evidence/05-gameplay/`, copie o `evidence.json` baixado e cite o run do Actions.

## Limites

- O runner fica nos EUA (Azure), longe do proxy TCP do Railway. A latência é diferente da do PC local, e os prazos do harness (15 a 60 minutos por cenário) valem do mesmo jeito.
- Primeira execução sem cache: a compilação do runtime leva dezenas de minutos, e o job tem limite de 240 minutos.
- Cenários que dependem do operador fora do harness, como `restart` (reiniciar o tm-server) ou `kefra` (toggle de GM), continuam exigindo essa ação manual durante a execução.
