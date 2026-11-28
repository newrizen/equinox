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

## Ideias para as próximas versões

- Login remoto NIP-46
- Envio de arquivos para servidores Blossom ou NIP-96
- Modelo de relays NIP-65
- Legendas (`text-track` do NIP-71)
- Listas de curadoria e filtro por rede de contatos
- Android TV
