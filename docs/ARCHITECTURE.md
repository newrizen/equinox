# Arquitetura

App híbrido: uma casca Android pequena em Java, sem AndroidX, e a interface em JavaScript empacotada dentro do APK. Nada da interface é carregado da rede.

```
src/core/      lógica pura, testada com node --test
  sources.js        reconhece e valida links de vídeo
  video-event.js    NIP-71 <-> item do catálogo
  catalog.js        versões, exclusões, filtros e séries
  signers.js        nsec e NIP-55
  relays.js, archive-search.js
src/ui/        telas, player e ponte com o Android
android/       MainActivity, NativeBridge (NIP-55), SecureStore
test/          testes do núcleo e apoio ao teste de interface
scripts/       bundle, APK, ícones e teste de ponta a ponta
```

Bibliotecas: [nostr-tools](https://github.com/nbd-wtf/nostr-tools) (eventos, assinatura, relays) e [hls.js](https://github.com/video-dev/hls.js).

## Origem da interface

`MainActivity` responde `https://io.github.equinoxnostr/` com os arquivos do APK. O domínio é o ID do app porque o YouTube exige que players em WebView se identifiquem assim no cabeçalho `Referer`. O Equinox também não desenha nada sobre os players incorporados.

Se mudar o ID do app, altere juntos: o manifesto, o pacote Java, `HOST` em `MainActivity` e `ORIGIN` em `scripts/e2e.py`.

## Transmissão e miniatura

**Miniplayer.** `src/ui/dock.js` guarda o vídeo num elemento fora de `#app`. Esse elemento nunca muda de pai (mudar recarregaria o iframe e interromperia o som): só é reposicionado por CSS entre quatro modos: `full` (sobre o espaço da tela do item), `strip` (faixa pequena, só com um arquivo de vídeo tocando), `window` (janela que se move e se redimensiona; é a única opção para players de terceiros, que exigem 200x200 px, e opcional para arquivos) e `pip` (janela flutuante do Android, tela inteira). O Android é avisado do que toca por `setPlayback("none"|"video"|"video-paused"|"embed")`. Posição e tamanho da janela ficam em `localStorage` (`equinox:dockWindow`).

**Botão central da janela flutuante.** É uma `RemoteAction` do Android (a janela não recebe toques), que dispara um broadcast interno; o `MainActivity` o repassa para `window.__equinoxPipToggle()`. O ícone troca entre tocar e pausar conforme o estado informado por `setPlayback`. Só existe para arquivos de vídeo. `MainActivity.onUserLeaveHint` entra em picture-in-picture se há arquivo tocando ou, para players incorporados, se `AudioManager.isMusicActive()` é verdadeiro; `onPictureInPictureModeChanged` chama `window.__equinoxPip(on)`. Se a janela é fechada (`onStop` ainda em PiP), o vídeo é pausado.

**TV.** O Java só abre sockets e procura aparelhos (`CastService`, `CastTransport`); os protocolos ficam em `src/core/cast.js` e são testados sem rede:

- Chromecast: Cast V2 (TLS na porta 8009, mensagens protobuf com *length prefix*), receptor genérico `CC1AD845`, namespaces de conexão, heartbeat, receptor e mídia. Descoberta por mDNS (`_googlecast._tcp`).
- DLNA/UPnP: SSDP (alvos `MediaRenderer`, `AVTransport` e `ssdp:all`, enviados duas vezes e com o socket amarrado à rede Wi-Fi) e SOAP `AVTransport` (`Stop`, `SetAVTransportURI` com DIDL-Lite e `DLNA.ORG_OP=01`, `Play`, `Pause`, `Seek`, `GetPositionInfo`, `GetTransportInfo`). O código de erro UPnP volta à interface: `701` (transição não permitida) faz o app parar e tentar de novo. A cada 2 s o app pergunta à TV a posição e o estado; assim o relógio, o fim do vídeo e o "parei pelo controle remoto" vêm da TV.
- **A TV não abre a fonte: o celular a entrega.** Entregar o link original quase nunca funciona (o Chromecast exige CORS, muitas TVs DLNA só abrem `http`, algumas fontes recusam quem não tem User-Agent de navegador). `CastProxy` sobe um servidor `http` na rede local, no endereço Wi-Fi do celular (descoberto por um UDP "conectado" ao IP da TV), com um código aleatório por vídeo (`/v/<código>.mp4`). Ele busca a fonte (https, redirecionamentos, `Range`, sem compressão), responde `206`/`416`/`HEAD`/`OPTIONS` com CORS e cabeçalhos DLNA e, para HLS (`.m3u8`), reescreve a lista para que trechos, chaves e sublistas (`/s/<código>/<n>`) também passem por ele. Antes de falar com a TV, `serve` pede 1 byte à fonte: se ela recusa ou devolve uma página, o erro aparece na hora. Enquanto serve, o app mantém o processador e o Wi-Fi acordados (`WAKE_LOCK`).
- Segurança do servidor: só atende endereços da rede local e quem sabe o código; escuta só no endereço Wi-Fi; a fonte só pode ser `https` e nunca um endereço privado (as fontes vêm de eventos de outras pessoas: sem isso o servidor serviria de ponte para a rede de casa). O teste está em `test/cast-proxy.test.mjs`.
- Players incorporados (YouTube, Vimeo etc.) não podem ser transmitidos por protocolos abertos; use o app do serviço.

## Ideias para as próximas versões

- Login remoto NIP-46
- Envio de arquivos para servidores Blossom ou NIP-96
- Modelo de relays NIP-65
- Legendas (`text-track` do NIP-71)
- Listas de curadoria e filtro por rede de contatos
- Android TV
