# Equinox

Cliente **Nostr** para Android no formato de plataforma de **filmes, séries e anime**. Software livre, sem servidor próprio, sem anúncios e sem analytics.

*Equinox is an open source Android Nostr client for movies, series and anime. The UI is in English (default) and Brazilian Portuguese.*

> **Estado do projeto: versão inicial (1.5.5).** O núcleo tem testes automatizados e a interface é testada no Chromium com rede e ponte Android simuladas. O app **ainda não foi validado em aparelho nem em emulador**. Veja o [checklist de teste](#checklist-em-aparelho).

## Recursos

- Login com **Amber** (NIP-55) ou **nsec**, e modo visitante
- Várias contas no mesmo aparelho, com troca rápida pela foto no topo do Início
- Reações com emoji e comentários em cada título do Nostr, com respostas e reações aos comentários ([formato](docs/PROTOCOL.md#reações-e-comentários))
- Fotos de perfil e página de cada usuário, com capa e os títulos dele no Equinox
- Busca de usuários por npub, `@nome` ou `nome@domínio`, e de títulos pelo ID da nota, `nevent` ou `naddr`
- Início com destaque e fileiras de Filmes, Séries, Curtas, Anime, Animação e Documentários; foto e nome no cartão abrem o perfil de quem publicou
- Séries com temporadas e episódios agrupados por autor
- Seção **Documentários** (Nostr e Internet Archive) e seções **Internet** e **Clássicos**, com busca ao vivo no Internet Archive
- Envio dos seus vídeos e imagens ao AnonDrop ou pomf2.lain.la (fora do Nostr) ou a um servidor de mídia do Nostr ([detalhes](docs/PROTOCOL.md#envio-de-arquivos))
- Seleção do Nostr: regra do [Stremstr](https://github.com/silencesoft/stremstr) e publicações do Equinox ([detalhes](docs/PROTOCOL.md#seleção-do-catálogo))
- Seções do Início por país de origem (Brasil e EUA), escolhido ao publicar
- Comentários, sinopses e biografias com links clicáveis, @pessoas (npub) e janelas de títulos (naddr)
- Miniplayer: o vídeo segue tocando ao navegar pelo app (faixa pequena ou janela que se move e se redimensiona) e, no Android, em janela flutuante, com tocar/pausar, ao sair dele
- Transmissão para a TV (Chromecast e DLNA) sem serviços do Google ([detalhes](docs/ARCHITECTURE.md#transmissão-e-miniatura))
- Várias fontes por título, com escolha da preferida, troca durante a reprodução e espelhos (`fallback`)
- Link separado para "Abrir na fonte original"
- Idioma do conteúdo, incluindo "Universal" e "Outro"
- Filtro por idioma em Ajustes ("Geral" mostra tudo) ([regras](docs/PROTOCOL.md#filtro-por-idioma))
- Edição das próprias publicações e cópia do `naddr` ou do link
- Continuar de onde parou em arquivos de vídeo diretos (não vale para players incorporados)
- Favoritos salvos em **privado** no Nostr (NIP-51 + NIP-44, restaurada sozinha) e cópia pública opcional
- Publicação e exclusão de títulos (NIP-71 e NIP-09)
- Selo opcional de conteúdo autoral, de domínio público ou licença livre (declarado por quem publica, sem verificação)
- Conteúdo adulto marcado fica oculto por padrão; silenciar autor e denunciar (NIP-56)
- Relays configuráveis
- Interface em inglês (padrão) ou português
- Passo a passo para criar conta no Amber e edição do perfil (kind 0)
- Doação em bitcoin (Lightning) a quem publicou, pelo endereço do perfil, e ao projeto (`equinox@blitzwalletapp.com`)

## Fontes de vídeo

| Fonte | Como toca |
|---|---|
| YouTube | Player oficial incorporado |
| Odysee | Player incorporado |
| Vimeo (inclusive não listado) | Player incorporado; o dono do vídeo pode bloquear a exibição em outros apps |
| Dailymotion | Player incorporado |
| OK.ru | Player incorporado; vídeos privados ou bloqueados não tocam |
| BitChute | Player incorporado oficial (`/embed/`); o dono pode bloquear a exibição em outros apps |
| Internet Archive | `<video>` com o arquivo escolhido pela API de metadados; player incorporado como reserva |
| pomf (pomf2.lain.la) | `<video>` com o link direto |
| AnonDrop (anondrop.net) | `<video>` com o link direto |
| Nostr (nostr.build, Blossom etc.) | `<video>` com link https direto; HLS via hls.js quando necessário |

Formatos que tocam dependem do WebView do aparelho. MP4 (H.264/AAC) e WebM são as escolhas seguras. MKV, MOV e OGV podem falhar.

## Instalar

Baixe o APK na página de *Releases* (ou nos artefatos do GitHub Actions) e permita a instalação. Requer **Android 7.0+** com o Android System WebView atualizado. Para o login recomendado, instale o [Amber](https://github.com/greenart7c3/Amber).

## Compilar

Em Ubuntu 24.04, com Node.js 20 ou mais novo. Não precisa de Android Studio nem de Gradle.

```bash
sudo apt-get install aapt apksigner zipalign dalvik-exchange default-jdk zip
# mais um android.jar da API 34 ou mais nova (plataforma android-34 do SDK, ou ANDROID_JAR=/caminho/android.jar)
npm ci
npm test
npm run apk        # gera dist/equinox-<versão>.apk
```

O app compila contra um `android.jar` da API 34 ou mais nova (a janela flutuante só existe nessas APIs). `scripts/build-apk.sh` procura em `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `/usr/lib/android-sdk` e `/usr/local/lib/android/sdk`, ou use `ANDROID_JAR`. O app declara `minSdk 24` e `targetSdk 34`; em aparelhos antigos a janela flutuante simplesmente não existe. Para publicar na Play Store será preciso migrar para o SDK oficial e um `targetSdk` mais novo.

Teste de interface (opcional): requer `ffmpeg` e o Playwright para Python.

```bash
pip install playwright && playwright install --with-deps chromium
npm run web && npm run test:ui
```

## Assinatura e releases

Sem configuração, o APK é assinado com uma chave de desenvolvimento criada em `~/.equinox/dev.keystore`. O Android só atualiza um app assinado com a **mesma chave**, então crie a sua antes de distribuir e guarde uma cópia segura:

```bash
keytool -genkeypair -keystore equinox.keystore -alias equinox -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 equinox.keystore
```

No GitHub, em *Settings → Secrets and variables → Actions*, crie `KEYSTORE_BASE64`, `KEYSTORE_PASS` (use a mesma senha para o keystore e a chave) e `KEY_ALIAS`. Depois, uma tag `v1.0.0` publica a release. **Nunca faça commit do keystore.**

## Segurança da chave

- **Amber:** a nsec nunca entra no Equinox. Cada assinatura devolvida é verificada (autor, conteúdo, tags e assinatura).
- **nsec:** é cifrada em repouso (AES-GCM com chave no Android Keystore). Durante o uso, fica na memória do WebView e é lá que os eventos são assinados. É menos seguro que o Amber.

Detalhes e limites em [SECURITY.md](SECURITY.md).

## Checklist em aparelho

Itens que os testes automatizados **não** cobrem:

- [ ] Instalação e abertura no Android 7 e em uma versão recente
- [ ] Login por nsec, fechar o app e reabrir (Android Keystore)
- [ ] Login com Amber, assinatura com pedido de confirmação, recusa e assinatura automática
- [ ] Reagir e comentar com Amber e com nsec; conferir em outro app Nostr
- [ ] Atualizar da 1.4.0 mantendo o login; adicionar, trocar e remover contas (incluindo duas contas do Amber)
- [ ] Reprodução real de YouTube (sem erro 153), Odysee, Archive, pomf2 e um servidor de mídia Nostr
- [ ] Reprodução real de Vimeo, Dailymotion e OK.ru, inclusive tela cheia
- [ ] Envio de foto e de vídeo (pequeno e grande) pelo seletor do Android, com Amber e com nsec; cancelar um envio
- [ ] Envio ao LiberMedia (confirmar se ele aceita)
- [ ] Em cada servidor que falhar, copiar os "Detalhes técnicos"
- [ ] Foto JPEG tirada na vertical chega em pé e sem localização
- [ ] HLS (`.m3u8`)
- [ ] Tela cheia, rotação e botão voltar
- [ ] Pausa ao sair do app sem vídeo tocando
- [ ] Publicar com país de origem; ver a seção no Início; editar sem perder o país
- [ ] Zapstore: criar a tag e conferir o job `zapstore` e a atualização na loja
- [ ] Miniplayer: navegar com um arquivo de vídeo e com o YouTube tocando; voltar pelo título
- [ ] Apertar Home com vídeo tocando abre a janela flutuante; o botão central toca/pausa; fechá-la para o vídeo; a tela cheia segue funcionando
- [ ] Janela do player: mover, redimensionar com o dedo, minimizar para a faixa (arquivos) e tamanho mínimo com o YouTube
- [ ] Transmitir para um Chromecast e para uma TV DLNA: iniciar, pausar, ±10 s, parar, retomar no celular
- [ ] Transmitir um vídeo `https` para uma TV DLNA e para um Chromecast (o celular serve o vídeo em `http`; a TV mostra o relógio andando e o app percebe quando você para pelo controle da TV)
- [ ] Transmitir um vídeo em lista HLS (`.m3u8`) e avançar/voltar 10 s; transmitir com a tela do celular apagada por alguns minutos
- [ ] Conexão com os relays padrão

## Conteúdo e direitos

O Equinox é um cliente: não hospeda, envia nem distribui vídeos. Ele mostra links publicados por terceiros nos relays e resultados de serviços públicos. Publique somente o que você tem direito de compartilhar. Estar no Internet Archive não significa que a obra é de domínio público. Cada serviço tem seus próprios termos.

## Documentação

- [Formato dos eventos](docs/PROTOCOL.md)
- [Arquitetura](docs/ARCHITECTURE.md)
- [Como contribuir](CONTRIBUTING.md)

## Licença

[GPL-3.0-or-later](LICENSE). Bibliotecas: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
