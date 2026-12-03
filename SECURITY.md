# Segurança

## Medidas

- **Ponte nativa protegida por token.** `addJavascriptInterface` fica visível para todos os frames. Cada método exige um token aleatório, inserido só na página principal. A página é recusada se pedida por um iframe.
- A janela principal não navega para fora da interface do app. Os players ficam em `iframe` com `sandbox`, sem navegação do topo e sem pop-ups.
- CSP restritiva; textos da rede são inseridos como texto, nunca como HTML.
- Somente `https://` e `wss://`.
- Links em comentários, sinopses e biografias só ficam clicáveis se forem `https`, abrem pelo navegador do sistema (nunca dentro do app) e o texto é montado com nós do DOM. Cada texto mostra no máximo 12 @pessoas e 3 janelas de título, para um comentário hostil não disparar centenas de buscas; as dicas de relay de um `naddr` só valem se forem `wss` e no máximo três.
- nsec cifrada com AES-GCM e chave no Android Keystore; backup do app desativado; captura de tela bloqueada na tela de login.
- Respostas do signer são verificadas antes de publicar.
- Links `lightning:` só são abertos para um endereço Lightning ou LNURL bem formado, no JavaScript e no Java, e por toque do usuário.
- A assinatura de perfil (kind 0) e a de posts de texto (kind 1) não são pré-autorizadas no pedido de login ao signer. Reações (7) e comentários (1111) são. As autorizações de envio de arquivo (24242 e 27235) também não são.
- O seletor de arquivos só é aberto pela ponte protegida por token, e só aceita arquivos `content:` de outros apps. A interface recebe um identificador sorteado, não o endereço do arquivo. Campos de arquivo de players incorporados não abrem o seletor.
- O envio é feito pelo código nativo, que não passa pelo CORS nem pela CSP. Por isso ele aceita apenas `https`, não segue redirecionamentos, envia arquivo só em `PUT` e `POST` e só o arquivo escolhido pela pessoa, aceita `GET` apenas para o documento do NIP-96, limita os cabeçalhos a cinco e lê no máximo cerca de 64 KB da resposta. O endereço não é restrito a uma lista de domínios (o servidor pode ser digitado), então uma falha de execução de código na interface poderia usar essa ponte para fazer pedidos a outros endereços `https`, inclusive da rede local.
- Cada envio mostra o arquivo e o destino e pede confirmação.
- A busca nunca envia um texto que pareça uma chave privada.
- **Transmissão para a TV.** A busca (mDNS e SSDP) e os sockets ficam no código nativo e só são acionados pela ponte com token. Conexões com o Chromecast e comandos DLNA só são feitos para endereços da rede local (privados ou link-local); o Chromecast usa certificado autoassinado, então a verificação TLS é desligada **apenas** nessa conexão. Os comandos DLNA são `http` para o endereço de controle que a própria TV anunciou, e a TV busca o vídeo diretamente na fonte.
- O botão central da janela flutuante usa um broadcast interno do app. Em Android 12 ou anterior, outro app instalado poderia enviá-lo e apenas alternar tocar/pausar; a partir do Android 13 o receptor não é exportado.
- **Publicação na Zapstore.** O job do workflow usa o segredo `ZAPSTORE_SIGN_WITH` (chave delegada, nunca a principal; de preferência `bunker://`), só em tags `v*`, com `contents: read`. O `zsp` é baixado numa versão fixa e o SHA-256 é verificado antes de executar. Quem puder criar tags no repositório pode disparar uma publicação; proteja as tags e a branch.
- Permissões pedidas: internet e `CHANGE_WIFI_MULTICAST_STATE` (procurar TVs).

## Limites

- Qualquer aparelho da sua rede Wi-Fi pode se anunciar como "TV". Ao transmitir, a URL do vídeo é enviada a ele e ele passa a ver o IP de quem a hospeda; sem autenticação no DLNA, ele também pode comandar o que toca. Use redes de confiança.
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
- Minha lista é enviada ao Nostr cifrada com NIP-44 (para a sua própria chave); só a cópia criada por "Publicar no Nostr" é pública. Com Amber, o app pede ao signer as permissões `nip44_encrypt` e `nip44_decrypt`.
- Minha lista (separada por conta), silenciados e progresso são preferências do aparelho e não são apagados no logout.

## Relatar uma falha

Use o recurso *Report a vulnerability* (aba **Security** do repositório). Não abra uma issue pública. Quem mantém o repositório precisa ativar o *Private vulnerability reporting* nas configurações.
