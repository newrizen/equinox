# Segurança

## Medidas

- **Ponte nativa protegida por token.** `addJavascriptInterface` fica visível para todos os frames. Cada método exige um token aleatório, inserido só na página principal. A página é recusada se pedida por um iframe.
- A janela principal não navega para fora da interface do app. Os players ficam em `iframe` com `sandbox`, sem navegação do topo e sem pop-ups.
- CSP restritiva; textos da rede são inseridos como texto, nunca como HTML.
- Somente `https://` e `wss://`.
- nsec cifrada com AES-GCM e chave no Android Keystore; backup do app desativado; captura de tela bloqueada na tela de login.
- Respostas do signer são verificadas antes de publicar.
- Links `lightning:` só são abertos para um endereço Lightning ou LNURL bem formado, no JavaScript e no Java, e por toque do usuário.
- A assinatura de perfil (kind 0) e a de posts de texto (kind 1) não são pré-autorizadas no pedido de login ao signer. Reações (7) e comentários (1111) são. As autorizações de envio de arquivo (24242 e 27235) também não são.
- O seletor de arquivos só abre logo após um toque no botão de envio do app (um player incorporado não consegue abri-lo), e só aceita arquivos `content:` de outros apps.
- Cada envio mostra o arquivo e o destino e pede confirmação.
- A busca nunca envia um texto que pareça uma chave privada.
- Única permissão pedida: internet.

## Limites

- **Não houve auditoria externa.** O código Java ainda não foi testado em aparelho.
- No login por nsec, a chave fica na memória do WebView enquanto o app está aberto. Uma falha de execução de código na interface ou no WebView poderia expô-la. Prefira o Amber.
- A tela de login bloqueia capturas, mas não protege contra teclado malicioso ou área de transferência observada.
- A leitura também conecta aos relays do Stremstr e aos de busca (ver `src/core/selection.js`), mesmo que não estejam na sua lista.
- Relays, sites de vídeo e servidores de imagens veem o seu IP. O app não tem Tor nem proxy próprio.
- A moderação é limitada: conteúdo adulto sem marcação pode aparecer.
- O endereço de doação de um autor vem do perfil dele e não é verificado. Confira o destinatário na carteira.
- A edição do perfil parte do que os relays responderam; uma versão mais nova guardada só em outro relay pode ser substituída.
- Com várias contas, todas as nsec salvas ficam no mesmo registro cifrado e são carregadas na memória. Sair apaga a chave daquela conta; guarde uma cópia antes.
- Contas no mesmo aparelho compartilham a conexão e o IP, o que pode permitir associá-las. Não use esse recurso para separar identidades que não possam ser ligadas.
- Fotos e capas são carregadas dos endereços escolhidos por cada pessoa, e a verificação NIP-05 consulta o domínio dela. Esses servidores veem o seu IP.
- Nomes e fotos podem ser imitados. Confira a npub.
- Um arquivo enviado é público, liga o arquivo à sua chave e ao seu IP no servidor escolhido, e o Equinox não tem como apagá-lo. Vídeos podem conter metadados, inclusive localização.
- Minha lista (separada por conta), silenciados e progresso são preferências do aparelho e não são apagados no logout.

## Relatar uma falha

Use o recurso *Report a vulnerability* (aba **Security** do repositório). Não abra uma issue pública. Quem mantém o repositório precisa ativar o *Private vulnerability reporting* nas configurações.
