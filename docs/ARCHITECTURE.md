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
- DLNA/UPnP: SSDP (`MediaRenderer`) e SOAP `AVTransport` (`SetAVTransportURI`, `Play`, `Pause`, `Seek`, `Stop`). Muitas TVs só aceitam `http`.
- A TV busca o vídeo na própria fonte; o celular só manda comandos. Players incorporados (YouTube, Vimeo etc.) não podem ser transmitidos por protocolos abertos; use o app do serviço.

## Ideias para as próximas versões

- Login remoto NIP-46
- Envio de arquivos para servidores Blossom ou NIP-96
- Modelo de relays NIP-65
- Legendas (`text-track` do NIP-71)
- Listas de curadoria e filtro por rede de contatos
- Android TV
