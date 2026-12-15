# Eventos usados pelo Equinox

| Uso | Kind | Especificação |
|---|---|---|
| Vídeo (leitura) | 21, 22, 34235, 34236 | NIP-71 |
| Publicação pelo app | 34235 | NIP-71 |
| Exclusão | 5 | NIP-09 |
| Cópia da lista | 30003, `d` = `equinox-lista` | NIP-51 |
| Denúncia | 1984 | NIP-56 |
| Reação | 7 | NIP-25 |
| Comentário em vídeo | 1111 | NIP-22 |
| Resposta em post de texto | 1 | NIP-10 |
| Perfil | 0 | NIP-01, NIP-24 |
| Verificação de identificador | n/a | NIP-05 |
| Signer externo | n/a | NIP-55 |

## Seleção do catálogo

Entram:

1. **Regra do Stremstr 0.3.7:** kind 1 com a tag `kinostr`, contendo uma URL de imagem (`jpg`, `jpeg`, `png`, `gif`) **e** um vídeo (`mp4`, `webm`, `youtube.com/watch?v=` ou `youtu.be`). O Equinox só carrega links `https`.
2. **Publicações do Equinox:** NIP-71 com a tag `equinox`. Outros vídeos NIP-71 não entram.

Em posts, a categoria vem das hashtags; sem nenhuma, é Filme. Textos entre colchetes (`[filme]` etc.) não selecionam mais nada desde a 1.6.5. O filtro adulto (`content-warning` ou hashtag adulta) vale para tudo.

### Internet Archive

As consultas estão em `src/core/archive-search.js`, ordenadas por downloads. **Internet** são os itens `mediatype:movies` fora de `feature_films`, `classic_cartoons`, `classic_tv` e dos noticiários de TV. **Documentários** (a parte do Internet Archive nessa seção) exige a palavra "documentary" ou equivalente no assunto ou no título. Itens de acesso restrito ficam fora. O filtro adulto usa a coleção `deemphasize` e palavras-chave, e **não é garantia**.

## Categoria

Cada título tem um **formato** (Filme, Série ou Curta-metragem) e, opcionalmente, um **tipo** (Anime, Animação ou Documentário). Os dois são tags `t`: `["t","serie"]`, `["t","anime"]`.

- Formato, nesta ordem: `serie`/`series`, `curta`/`shortfilm`, `filme`/`movie`. Tipo: `documentario`/`documentary`, `anime`, `animacao`. A lista de sinônimos está em `src/core/video-event.js`.
- Nas abas, o título aparece no formato e no tipo. Em "Tudo", aparece uma vez: no tipo, se tiver, senão no formato.
- Nos posts de texto, a categoria vem das hashtags. Sem formato nem tipo, é Filme.
- Publicações antigas só com o tipo (por exemplo, apenas `anime`) continuam na aba do tipo. Ao editar, o formulário sugere Série se houver série ou episódio, senão Filme.
- Nome da série, temporada e episódio só são gravados no formato Série.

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

## País de origem

Rótulo NIP-32 no espaço `ISO-3166-1`: `["L", "ISO-3166-1"]` e `["l", "BR", "ISO-3166-1"]` (duas letras; o app oferece BR e US). A aba "Tudo" do Início usa esse rótulo para as seções por país. Rótulos `l`/`L` de outros espaços (como o idioma) não são alterados.

## Idioma

Rótulo NIP-32. Idiomas da lista usam o código ISO 639-1:

```json
["L", "ISO-639-1"], ["l", "pt", "ISO-639-1"]
```

"Universal" e "Outro" não são códigos ISO e usam o espaço `equinox-language` (`universal` ou `other`). O nome digitado em "Outro" vai em `["language-name", "..."]`.

## Filtro por idioma

É um filtro local, escolhido em Ajustes. "Geral" mostra tudo. Com um idioma escolhido, o título aparece se:

- estiver marcado (NIP-32) nesse idioma ou como "Universal"; ou
- citar o idioma no título, na série, no texto ou nas hashtags.

Para português, os termos são `portugues`, `português`, `pt` e `br`, sempre como palavra inteira. Endereços de sites e e-mails são ignorados, assim como `pt` usado como "parte" (`Pt. 2`) e `br` em `BR-Rip`. Nos outros idiomas valem os nomes do idioma; siglas ambíguas (`en`, `es`, `de`, `it`) só entre colchetes ou parênteses, ou no formato `en-US`. As listas estão em `src/core/language-filter.js`.

No Internet Archive, a consulta usa o campo `language` (incluindo `zxx`, sem conteúdo linguístico, tratado como Universal) e os termos no título e no assunto. "Favoritos" não é filtrado.

## Perfil e doações

O perfil é o evento kind 0 (NIP-01 e NIP-24). Ao editar, o Equinox parte da versão mais nova encontrada, altera só os campos que a pessoa mudou e mantém os demais campos e as tags. Antes de salvar, busca de novo; se não achar perfil algum, pede uma segunda confirmação.

A doação usa o `lud16` (ou `lud06`) do perfil, validado e entregue à carteira instalada como `lightning:<endereço>`. O Equinox não gera fatura, não envia zap (NIP-57) e não acompanha o pagamento.

## Reações e comentários

Existem só para títulos publicados no Nostr (não para os do Internet Archive). São eventos **públicos**, enviados aos relays do usuário.

- **Vídeos NIP-71:** comentários e respostas são kind 1111 (NIP-22), com a raiz em `A`/`E`, `K` e `P` e o pai em `a`/`e`, `k` e `p`. Respostas kind 1 feitas por outros apps também aparecem.
- **Posts de texto (kind 1):** a resposta é um kind 1 com marcadores `root`/`reply` (NIP-10), como o NIP-22 exige. Ela aparece como resposta comum em outros apps. A notificação (`p`) vai para o autor e até 19 participantes já marcados.
- **Reações:** kind 7 com `e`, `p`, `k` e, em eventos endereçáveis, `a`. `+` e vazio contam como 👍; `-` como 👎. Vale uma contagem por pessoa e emoji. Emojis personalizados (NIP-30) são exibidos.
- **Retirar ou excluir:** primeiro um evento de substituição vazio (mesmo kind e `d`, tags `d`, `t=equinox` e `alt`, conteúdo vazio, `created_at` maior), que o Equinox não indexa; depois kind 5 (NIP-09) com `e`, `a` e `k`. O kind 5 é um pedido, que nem todo relay cumpre; a substituição só vale para posts endereçáveis.
- **Categorias no Início:** uma linha por hashtag com pelo menos dois títulos (fora as de categoria e `equinox`), em ordem embaralhada por abertura do app. Com idioma aplicado, some a hashtag cujos títulos têm todos outro `language` declarado (que não seja `universal`/`other`).

Autores silenciados ficam ocultos, junto com as respostas aos comentários deles. Comentários marcados com `content-warning` seguem o filtro adulto. A lista é consultada de novo a cada 20 segundos enquanto o título está aberto.

## Busca e páginas de usuário

| Entrada | Resultado |
|---|---|
| `npub`, `nprofile` | usuário |
| `nome@domínio` | usuário, pelo NIP-05 (sem seguir redirecionamentos) |
| `@nome` | busca NIP-50 de perfis; nomes **não são únicos** |
| `note`, `nevent`, `naddr` | título |
| 64 caracteres hexadecimais | título e, se não houver, usuário |

O prefixo `nostr:` e links que contêm um desses códigos são aceitos. Um texto com `nsec1` ou `ncryptsec1` é apagado do campo e não é enviado a lugar algum. Dicas de relay do código são usadas só se forem `wss://` (no máximo três). A busca por ID só abre o que faz parte da seleção do catálogo. O ID de uma nota muda quando um vídeo é editado; o `naddr` não muda.

A página de usuário mostra os títulos dele que fazem parte da seleção e que os relays consultados devolveram. O filtro adulto vale; o de idioma, não.

## Envio de arquivos

| Servidor | Protocolo |
|---|---|
| gcc.anondrop.net (primeiro da lista) | AnonDrop |
| pomf2.lain.la | Pomf |
| Servidores da sua lista (kind 10063) | Blossom |
| blossom.band, Primal, nostrcheck.me, Nostrmedia | Blossom |
| LiberMedia | automático |
| Outro (endereço `https` digitado) | automático |

**gcc.anondrop.net não é um servidor do Nostr.** O envio é `POST /upload`, multipart, campo `file`, sem chave, assinatura nem autorização (o que a página pública descreve). O formato da resposta não é documentado: o app aceita JSON com um endereço `https` (`url`, `link`, `file`, `data`…) ou texto com o endereço. O vídeo publicado não leva a tag `x`. Links `anondrop.net` sem extensão tocam como `video/mp4` na ausência do mime no `imeta`. Não foi possível testar contra o serviço real.

**pomf2.lain.la não é um servidor do Nostr.** O envio é `POST /upload.php`, multipart, campo `files[]`, sem assinatura nem autorização; a resposta é `{success, files:[{url}]}`. O app recusa arquivos acima de 1 GiB e avisa para não exagerar nos envios. O arquivo vai com um nome genérico (`equinox.mp4`, por exemplo). O vídeo publicado não leva a tag `x`, porque o servidor não confirma o SHA-256. O formato foi tirado da documentação do software Pomf e de ferramentas de terceiros.

No Android, o arquivo é lido, resumido (SHA-256) e enviado pelo código nativo (`MediaTransport.java`). Assim o envio não depende de CORS, e o app recebe o código HTTP e o motivo da recusa. Em caso de erro, "Detalhes técnicos" mostra cada pedido e resposta, sem o cabeçalho de autorização.

- **Modo automático:** primeiro Blossom (`HEAD /upload`); o NIP-96 só é procurado se o servidor não responder como Blossom. Se nenhum responder, nada é assinado nem enviado. O envio do site do LiberMedia (`/api/upload`, com sessão própria) **não** é usado; o suporte do LiberMedia aos protocolos abertos não foi confirmado.
- **Lista do usuário (BUD-03, NIP-B7):** os servidores do `kind:10063` aparecem logo depois do primeiro item (AnonDrop). Sem uma escolha anterior, o primeiro da lista do usuário vem selecionado; sem lista, o AnonDrop. O Equinox não cria nem altera essa lista.
- **Pré-checagem (BUD-06):** `HEAD /upload` com hash, tipo e tamanho. Respostas 402, 403, 413 e 415 encerram o envio antes de o arquivo sair do aparelho.
- **Autorização (BUD-11):** kind 24242 limitada ao hash, ao servidor e a uma hora. **Desvio consciente:** a especificação exige base64url, mas há servidores em uso que só leem o base64 comum (no código do servidor do Primal, por exemplo). O app testa o base64 comum e, se recusado, o base64url.
- **Envio (BUD-02):** `PUT /upload` com `Content-Type`, `Content-Length` e `X-SHA-256`.
- **NIP-96 (`unrecommended`, mantido para servidores antigos):** `POST` com autorização NIP-98 (kind 27235). O endereço anunciado precisa ser do mesmo domínio (ou subdomínio). Delegação e processamento posterior não são acompanhados.
- O vídeo publicado leva `m`, `x` (hash devolvido pelo servidor) e `size` na tag `imeta` (NIP-92).
- Fotos JPEG são redesenhadas antes do envio, o que remove os metadados. Vídeos, PNG, GIF e WebP vão sem alteração.
- Os limites e planos mostrados no app podem mudar. O Equinox não apaga arquivos já enviados.

Não implementado: espelhar o arquivo em outros servidores da lista (BUD-04) e procurar em outros servidores um arquivo que saiu do ar (parte de leitura do NIP-B7).

## Link da fonte e link oficial

Usa a tag `origin` do NIP-71, `["origin", "<plataforma>", "<id>", "<url>"]`. Ela só define a página que o botão "Abrir na Fonte" abre (se faltar, abre a página do próprio vídeo) e não entra na lista de reprodução.

O botão "Link Oficial" usa uma tag própria do Equinox, `["official", "<url>"]` (https), com o site oficial da obra. Clientes que não a conhecem a ignoram, e uma edição feita por eles a mantém, pois tags desconhecidas são preservadas.

## Edição e compartilhamento

Editar publica uma nova versão de um evento endereçável (34235 ou 34236) com o mesmo `d`, `published_at` preservado e `created_at` maior. Tags que o formulário não conhece são mantidas. O `naddr` continua apontando para o título, mas relays que não receberem a edição podem entregar a versão antiga. Kinds 21 e 22 não são editáveis.

O link copiado é `https://jumble.social/notes/<naddr>` (links do njump.me e do Jumble colados em textos também são entendidos) (ver `src/core/share.js`).

## Fontes

A primeira tag `imeta` é a fonte preferida.


Cada fonte vai em uma tag `imeta`. O NIP-71 prevê em `url` o arquivo de vídeo. Para YouTube, Odysee, Vimeo, Dailymotion, OK.ru, BitChute e páginas do Internet Archive, o Equinox coloca o link da página em `url`, sem `m`, e repete o link em uma tag `r`. **Isso é uma convenção do Equinox:** outros clientes podem não tocar esses itens.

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

## Séries: vários episódios de uma vez e edição do conjunto

No Publicar, com a categoria Série, cada caixa de temporada ("Essa temporada", "O primeiro episódio", links um por linha) gera um evento 34235 por linha (`d` aleatório, `series`, `season`, `episode` em sequência, título "Título · Episódio N"). O primeiro endereço da linha é a fonte principal; endereços seguintes na mesma linha e as "Outras fontes de vídeo" entram depois dele. Repetir o nome da série (mesmo autor) atualiza os episódios de mesma temporada e número em vez de duplicá-los. "Editar" numa série abre todos os episódios do mesmo autor e série: a linha N atualiza o N-ésimo (mesmo `d`), só se algo mudou; linhas extras criam episódios, e os que ficarem de fora são apagados com um evento kind 5 (NIP-09) depois de uma confirmação. Cada evento continua independente e pode ser editado sozinho (✎).

## Hashtags e busca

`nome` e `#nome` no campo de hashtags (e em tags `t` de outros clientes) são a mesma hashtag: gravada em minúsculas e sem o `#` (`["t","nome"]`) e exibida como `#nome` na página do título. Na busca, `#nome` casa só com hashtags (início da hashtag); as demais palavras casam com título, série, hashtags, a sinopse inteira, o idioma e o país do título (nomes em inglês e no idioma do app). Todas as palavras precisam aparecer.

## Sugestões por mensagem direta (NIP-17)

"Enviar sugestão" (Ajustes) monta um rumor kind 14 (`p` = perfil do Equinox), o fecha num selo kind 13 (NIP-44, assinado pela pessoa; no Amber, `nip44_encrypt` com a chave do Equinox como par) e o embrulha num gift wrap kind 1059 (NIP-44, chave descartável, datas embaralhadas até 2 dias no passado). O embrulho vai para os relays kind 10050 do Equinox, ou para os relays padrão se não houver lista. Não há cópia para o remetente.

## Cache de títulos

Os eventos do catálogo (até 1500, os mais recentes) são gravados em IndexedDB (`equinox-cache`) 4 s depois do último evento novo e restaurados na abertura, antes da resposta dos relays. Exclusões (kind 5 e registros vazios) continuam vindo da rede, e posts excluídos neste aparelho ficam bloqueados.

## Início: destaque e recentes

O destaque sorteia (semente por abertura do app) entre os títulos visíveis com capa, já filtrados por idioma e +18, e troca a cada 20 s sem redesenhar a tela. "Publicações Recentes" (só em "Tudo") lista até 20 títulos pela data de lançamento ou atualização mais recente (nas séries, a do episódio mais novo).

## Pagamentos Lightning

- **Valor e fatura:** `nome@domínio` → `GET https://domínio/.well-known/lnurlp/nome` (ou `lnurl1…` decodificado, só https). Limites vêm de `minSendable`/`maxSendable`. O callback recebe `amount` (msats) e, se o serviço tem `allowsNostr`, `nostr` com a zap request (kind 9734: `relays`, `amount`, `lnurl`, `p`). A fatura é recusada se o valor dela não for o pedido.
- **Entrega:** sem NWC, `lightning:<fatura>` para a carteira instalada (ou copiar). Com NWC, o app paga sozinho.
- **NWC (NIP-47):** o link guarda a chave da carteira, os relays e um segredo do cliente. O app lê o kind 13194 da carteira para saber se ela aceita `nip44_v2` (senão usa NIP-04), envia `pay_invoice` em kind 23194 e espera o kind 23195 (tag `e` = pedido) por até 60 s. Erro ou falta de resposta nunca é tratado como pago.
- **Armazenamento:** o link NWC fica no armazenamento cifrado da sessão (junto das contas), um por conta, e some ao sair da conta.
- **Publicação:** `publish` resolve no primeiro relay que aceitar; os demais seguem em segundo plano.

## Zaps e republicação na página da obra

- **Recibos (kind 9735):** buscados por `#e` (id) e `#a` (endereço) da publicação. Um recibo vale se a zap request em `description` tem assinatura válida, `p` aponta para o autor, o valor da fatura (`bolt11`) é o do `amount` pedido e, se a chave do serviço (`nostrPubkey` do LNURL do autor) é conhecida, foi ele quem assinou o recibo. Zaps da mesma pessoa somam; a lista vai do maior total para o menor.
- **Pagar a partir de uma publicação:** a zap request leva `e`, `k` e, em eventos endereçáveis, `a`.
- **Compartilhar:** `kind 6` (notas, kind 1) ou `kind 16` (demais), `e`, `p`, `k`/`a` e o evento original em `content`.

## Medalhas, engajamento e seguidos (1.7.6)

- **Medalhas:** recibos kind 9735 com `#p` = chave do Equinox, validados como os zaps (assinatura da zap request, `p`, valor da fatura, chave do serviço do LNURL do Equinox). Soma por `pubkey` da zap request; faixas 1/10/100/1 000/10 000/100 000 sats → 🥉🥈🥇🏅🎖️🏆. O total guardado só aumenta.
- **Mais Engajados:** kinds 7, 1111, 1 e 9735 por `#e`/`#a` dos 300 títulos mais novos, em blocos de 100. Pontos: reação 1 (uma por pessoa e título), comentário 2 (até 5), zap 3 + ⌊sats/100⌋; autor e silenciados excluídos. Atualiza no máximo a cada 10 min.
- **Seguidos:** lista local `follows:<pubkey>`; nenhum evento (kind 3) é publicado.

## Mais Engajados por doação (1.7.7)

Substitui a pontuação da 1.7.6: só recibos kind 9735 (`#e`/`#a` dos 300 títulos mais novos) válidos como nos zaps e emitidos pela chave de serviço do LNURL do autor (sem chave conhecida, o recibo não conta). Total em sats por título (séries somam episódios), ordem decrescente, desempate pelo `created_at` do recibo mais recente; sem doação, o título fica de fora.
