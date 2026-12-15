# Espelho no ngit

O [ngit](https://ngit.dev) guarda repositórios Git no Nostr. O workflow `.github/workflows/ngit-mirror.yml` copia
o Equinox do GitHub para o ngit sozinho: a branch `main` a cada push e as tags `v*` a cada versão.

O GitHub continua sendo a origem. O espelho só recebe; ninguém precisa mexer nele à mão.

## Configurar uma vez

1. **Instale o ngit no seu computador** (`curl -fsSL https://ngit.dev/install.sh | bash`) e entre com a sua conta
   Nostr (`ngit account login`).
2. **Anuncie o repositório** a partir da pasta do Equinox, mantendo o GitHub como clone adicional:

   ```
   ngit init --name equinox --additional-clone https://github.com/newrizen/equinox.git
   ```

   O `ngit init` pergunta os servidores (GRASP) e mostra o endereço do repositório no formato
   `nostr://<npub>/<relay>/<identificador>`. Se preferir, use `ngit init --help` para ver as opções.
3. **Crie uma chave só para o espelho** (um nsec novo, que não seja a sua conta). Adicione a npub dela como
   mantenedora do repositório no ngit (`ngit repo edit`, campo de mantenedores): sem isso os servidores recusam o envio.
4. **No GitHub**, em Settings > Secrets and variables > Actions:
   - Secrets > New repository secret: `NGIT_NSEC` = o nsec da chave do espelho.
   - Variables > New repository variable: `NGIT_REMOTE` = o endereço `nostr://...` do passo 2.
5. Em Actions > "ngit mirror" > Run workflow, para testar sem esperar o próximo push.

Enquanto o segredo e a variável não existirem, o trabalho só mostra um aviso e termina sem erro.

## Como funciona

O workflow instala o ngit (`danconwaydev/setup-ngit`), entra com a chave do segredo (guardada em arquivo temporário,
apagado em seguida, e armazenamento `file` do ngit, sem chaveiro do sistema), adiciona o endereço como remoto `nostr`
e envia `origin/main` e as tags. Dois envios seguidos esperam um ao outro (`concurrency`), e o espelho só roda em push ou
em disparo manual, nunca em pull request.

## Cuidados

- A chave do espelho tem poder de publicar no repositório do ngit. Use uma chave dedicada, nunca a sua conta.
- Se o repositório do ngit receber mudanças por lá (por exemplo, um PR aceito no ngit), traga-as ao GitHub antes do próximo
  push, ou o envio da `main` será recusado por não ser um avanço simples.
- Este fluxo segue a documentação pública do ngit e não foi executado de ponta a ponta fora do GitHub. Se o primeiro
  envio falhar, o registro da etapa mostra a mensagem do ngit; os nomes dos comandos podem mudar entre versões.
