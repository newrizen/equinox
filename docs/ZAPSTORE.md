# Publicação automática na Zapstore

A cada tag `v*`, o workflow `build` gera o APK, cria a release no GitHub e, por fim, roda o job `zapstore`, que executa `zsp publish` (versão 2.1.0, com SHA-256 fixado). O `zsp` lê o `zapstore.yaml` da raiz, baixa o APK da release e publica os eventos nos relays da Zapstore.

## Configuração (uma vez)

1. Rode o assistente `zsp` na sua máquina (à mão; nunca dê a chave, a keystore ou o `.env` a uma ferramenta ou a um agente). Ele registra a sua *claim* de propriedade do app.
2. Adicione à claim uma **chave delegada**: ela só publica e não pode mudar a propriedade do app. Os créditos e zaps continuam indo para a sua chave.
3. Em **Settings → Secrets and variables → Actions** do repositório, crie o segredo `ZAPSTORE_SIGN_WITH` com a `nsec` da chave delegada ou, melhor, uma URL `bunker://` (assinador remoto). A sua chave principal nunca deve entrar no GitHub.

Sem o segredo, o job apenas avisa que ignorou a publicação e termina com sucesso.

## Se a Zapstore não atualizar

1. Abra a execução da tag no GitHub (aba Actions) e veja o job `zapstore`: o log mostra o resultado do `zsp check` e do `zsp publish`, inclusive o motivo de uma recusa.
2. Na sua máquina, rode `zsp check` na pasta do projeto: ele diz qual `versionCode` e qual claim estão ativos.
3. Causas comuns: `versionCode` não maior que o último publicado (por exemplo, uma publicação manual com número alto), claim ausente ou sem a chave delegada, certificado diferente do app já listado, ou a versão ainda aguardando as checagens do relay (alguns minutos).

## Cuidados

- O `versionCode` precisa ser maior que o último publicado. O CI usa `github.run_number`; se alguma versão foi publicada à mão com um número maior, o `zsp` recusa a nova. Veja o código atual na Zapstore (`zsp check`).
- O APK da release tem de ser assinado com a mesma chave de release de sempre (segredo `KEYSTORE_BASE64`); a Zapstore recusa um certificado diferente.
- Para atualizar o `zsp`, troque `ZSP_VERSION` e `ZSP_SHA256` no workflow (o hash vem de `sha256sum` do arquivo `zsp-<versão>-linux-amd64.tar.gz` da release).
- O arquivo `zapstore.yaml` define o nome, o resumo, a descrição e o ícone da listagem; edite-o para mudar a listagem.
