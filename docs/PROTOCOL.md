# Eventos usados pelo Equinox

| Uso | Kind | Especificação |
|---|---|---|
| Vídeo (leitura) | 21, 22, 34235, 34236 | NIP-71 |
| Publicação pelo app | 34235 | NIP-71 |
| Exclusão | 5 | NIP-09 |
| Cópia da lista | 30003, `d` = `equinox-lista` | NIP-51 |
| Denúncia | 1984 | NIP-56 |
| Nome do autor | 0 | NIP-01 |
| Signer externo | n/a | NIP-55 |

## Categoria

Definida pelas tags `t`, nesta ordem de prioridade: `anime`, `serie`/`series`, `filme`/`movie`. A lista completa de sinônimos está em `src/core/video-event.js`. Sem nenhuma delas, o vídeo só aparece se o usuário ativar "vídeos sem categoria". Vídeos curtos sem categoria não aparecem.

## Extensões do Equinox

O NIP-71 não define séries. O Equinox usa tags adicionais, que outros clientes podem ignorar:

```json
["series", "Nome da série"], ["season", "1"], ["episode", "3"]
```

Episódios são agrupados por **autor + nome da série**, para que ninguém insira episódios na série de outra pessoa.

## Selo de conteúdo livre

Marcação opcional "Conteúdo autoral, de domínio público ou licença livre":

```json
["free-content", "self-declared"]
```

É uma extensão do Equinox. O selo mostra uma declaração de quem publicou, sem verificação, e não identifica qual é a licença.

## Fontes

Cada fonte vai em uma tag `imeta`. O NIP-71 prevê em `url` o arquivo de vídeo. Para YouTube, Odysee e páginas do Internet Archive, o Equinox coloca o link da página em `url`, sem `m`, e repete o link em uma tag `r`. **Isso é uma convenção do Equinox:** outros clientes podem não tocar esses itens.

Na leitura, o app também aceita a tag `url`, tags `r` e, se nada disso existir, links no texto. Um arquivo sem extensão só é aceito quando o `imeta` informa um tipo de vídeo em `m`.

## Exemplo (antes de assinar)

```json
{
  "kind": 34235,
  "content": "Sinopse do episódio.",
  "tags": [
    ["d", "9f2c1a7b4e0d"],
    ["title", "O começo"],
    ["published_at", "1795870000"],
    ["alt", "Vídeo: O começo"],
    ["imeta", "url https://video.exemplo.org/ep1.mp4", "m video/mp4"],
    ["t", "anime"], ["t", "equinox"],
    ["series", "Minha Série"], ["season", "1"], ["episode", "1"]
  ]
}
```
