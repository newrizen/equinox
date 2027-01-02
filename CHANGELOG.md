# Mudanças

## 2.2.0
- Tradução de comentários, descrições de publicações e conversas de propostas: cada texto ganha "🌐 Traduzir" (e "Ver original" para voltar); na conversa da proposta há também "Traduzir conversa" para todas as mensagens de uma vez. Traduz para o idioma do app; links e imagens continuam funcionando no texto traduzido.
- Em Ajustes, nova seção "Tradução" (recolhida) para escolher entre LibreTranslate e Lingva ("usa google"). Sem pagamento e sem conta: usa instâncias públicas gratuitas, com lista de reserva; dá para informar a sua própria instância (e, no LibreTranslate, uma chave de API opcional).
- Fatura: o pedido, a data e hora logo abaixo dele e, se houver texto adicional, ele vem depois da data.

## 2.1.9
- Na publicação, a ordem dos botões agora é "🤝 Propor", "Engajar" e "Reagir".
- Nas propostas, links de imagem e de vídeo mostram o link e abrem o conteúdo logo abaixo dele.
- Fatura: a data e a hora ficam na linha logo abaixo do pedido e a situação (aguardando, pago ou cancelado) sempre embaixo. Quando a fatura é recusada, quem a enviou vê "✕ Cancelado" em vermelho no lugar de "Aguardando pagamento"; "✕ Fatura cancelada" virou "✕ Cancelado", também em vermelho.
- Em Ajustes, Conteúdo, Relays, Carteira Lightning e Receptor de TV começam recolhidos e abrem ao tocar no título.

## 2.1.8
- Conversa de proposta com balões de fala: o último balão de uma sequência de quem escreve ganha uma pontinha embaixo, no canto direito, e o primeiro balão de uma sequência do outro ganha uma pontinha em cima, no canto esquerdo.
- Para mandar uma fatura, quem recebeu a proposta marca a caixa "Enviar uma fatura" no mesmo campo de resposta (o texto vira a observação) e informa o valor. Saiu o formulário de cobrança separado.
- A fatura recebida passa a mostrar "Pedido: N sats" (antes "💸 Cobrança"). O botão "Marcar como pago" foi trocado por "Recusar", centralizado: a fatura é cancelada e os dois lados veem "Fatura cancelada", sem botões de pagar.

## 2.1.7
- Conversas de propostas visíveis para os dois lados: o app passa a ler também os relays de mensagens da própria conta (kind 10050), que é onde outros apps e o Equinox entregam DMs. Antes, respostas entregues só ali não apareciam. As conversas se atualizam sozinhas a cada 20 s enquanto estão abertas.
- Em Propostas, um aviso oferece "Ativar recebimento de mensagens", que publica os relays de mensagens da conta quando ela ainda não os tem.
- Com o Amber, as mensagens (que pedem aprovação) são abertas quando você toca em "Ler mensagens com o Amber" ou em "Atualizar" na conversa.
- Cobrança como no Amethyst: quem recebeu a proposta digita o valor (e uma observação) e o Equinox cria uma fatura Lightning (BOLT-11) no endereço Lightning dela, enviada na conversa. Quem foi cobrado vê "⚡ Pagar N sats" (carteira conectada ou carteira do aparelho) e "Copiar fatura"; outros apps também reconhecem a fatura no texto. Quem cobrou vê "Pago" quando o serviço da carteira confirma o pagamento.

## 2.1.6
- Publicação: a descrição aparece reduzida a 5 linhas; "Ler mais" mostra o texto inteiro e "Ler menos" volta a recolher (o botão só aparece se o texto passar de 5 linhas).
- Novo botão "🤝 Propor", logo abaixo de "Engajar", na publicação e no perfil do usuário. Abre uma área de escrita para enviar uma proposta por mensagem privada (DM), com a opção de mandar um zap junto. Na publicação, o título aparece marcado como "Conteúdo base" acima da proposta, para quem envia e para quem recebe.
- Quem recebe pode responder e cobrar um valor em sats, que a outra pessoa paga como zap para o endereço Lightning de quem cobrou. As conversas ficam em Notas → 🤝 Propostas (e as novas aparecem nas Notas).
- Observação: a conversa completa só é lida no Equinox por contas com nsec; com Amber aparecem as propostas enviadas na sessão (a DM continua chegando a outros apps).

## 2.1.5
- Relays padrão: saem relay.damus.io e nostr.wine; entram relay.libernet.app e nexus.libernet.app (os da LiberNet/LiberMedia). Quem já tem uma lista salva a mantém; "Restaurar relays padrão" aplica a nova.
- Busca: "✓", "(v)" e "(✓)" (além de "()") listam o conteúdo autoral, de domínio público ou de licença livre.
- Hashtags de década: #anos1900, #anos1890 e #anos1880 (em inglês, #1900s, #1890s e #1880s) sempre aparecem entre as sugestões de Publicar, e essas décadas aparecem em "Produções por década" mesmo com um único título.

## 2.1.4
- Publicação: botão Seguir no canto direito, na altura da foto de quem publicou; o texto agora é "Publicado por:" com o nome do usuário logo abaixo, em destaque.
- Seguidos agora são guardados (cifrados) no Nostr e voltam ao reinstalar o app e entrar na mesma conta. Quem já seguia perfis no aparelho os envia na primeira sincronização, sem apagar o que já existir no Nostr.
- Favoritos: o que os relays não devolveram numa consulta é procurado de novo a cada abertura (antes ficava escondido para sempre), e uma mudança feita durante a sincronização não é mais sobrescrita.
- Editar: uma publicação que não é série pode virar série (escolha "Série" e as caixas de episódios aparecem, com o link atual já no primeiro episódio); e uma série com episódios pode voltar a ser filme ou outro formato (o primeiro episódio fica e os demais são apagados, depois de confirmar).

## 2.1.3
- **Nova logo** no app e no ícone do Android: um vórtice laranja e roxo, em cores mais sóbrias, em volta do play.
- Início: o título "Produções por década" passou a ser "Produções por Década".
- Início: em "Produções por País", cada linha mostra só o nome do país ("Brasil" no lugar de "Produções do Brasil").

## 2.1.2
- Tocar numa nota não lida na página Notas (e ser levado ao post ou ao perfil) marca só aquela nota como checada.
- Publicar → Tipo: nova opção "Live-action", logo abaixo de Animação.
- Início: as linhas de décadas saíram de "Categorias" e ganharam a seção "Produções por década", acima de "Produções por país".

## 2.1.1
- Notas: depois de apertado, o botão agora diz **"✓ Todos checados"**.
- **Interações no Equinox** e **Fora do Equinox** viraram chaves que abrem e fecham, como as do Início (o estado fica guardado).
- Notas ganharam o **botão flutuante de voltar ao topo**, igual ao do Início: dentro de uma chave aberta, o primeiro toque sobe ao topo dela e o segundo vai ao topo da página.
- Notas de fora do Equinox: tocar na nota não abre mais o perfil de quem interagiu. Agora leva ao post: reações e zaps abrem o seu post que recebeu a interação; respostas, citações e impulsos abrem o post de quem interagiu (no Jumble, que o app já usa nos links compartilhados). O perfil só abre tocando na **foto**. Também passaram a aparecer na lista os **impulsos** (reposts) dos seus posts.

## 2.1.0
- Notas: o botão **Todos vistos** virou **Checar todos**, e, depois de apertado, **Todos checados**.
- **Spoiler nos comentários e respostas:** ao comentar ou responder, dá para marcar a caixa "Spoiler". Quem lê vê só "⚠ Spoiler — toque para ler" e o texto aparece depois que a pessoa toca para confirmar. A marca segue o padrão do Nostr (aviso de conteúdo "spoiler", NIP-36), então outros apps também escondem o texto. Na página de Notas, o texto de um spoiler também fica escondido.
- Notas fora do Equinox: as **mensagens privadas** abrem no **Makoré** (makore.libernet.app) e as demais notas abrem no **LiberMedia** (media.libernet.app), no perfil de quem enviou.
- **Imagens na descrição:** links https de imagem (jpg, png, gif, webp, avif, bmp) colocados na descrição de uma publicação agora aparecem como imagem (até 8; tocar abre no navegador; se a imagem não carregar, volta a ser um link). Nos comentários, links de imagem continuam como links.

## 2.0.9
- **PeerTube no player do Equinox:** vídeos do PeerTube (inclusive tankie.tube e os itens de playlist) agora tocam no player do próprio app, usando os arquivos que a instância oferece pela API pública (MP4 da resolução mais próxima de 1080p para baixo, e HLS quando a instância não tem MP4). Com isso eles ganham **o botão de transmitir para a TV**, as legendas da instância no menu CC e a memória de onde você parou. Se a instância não responder, bloquear o acesso, o vídeo for ao vivo ou privado, o app volta ao player incorporado de antes.

## 2.0.8
- Textos: "Recomendado: a chave privada nunca vai ao Equinox." e "Nsec cifrada com Android Keystore, só fica neste aparelho."; em Publicar, "Sinopse" virou "Descrição (nome original, ano, sinopse e dados)" e "Hashtags" virou "Hashtags (dê preferência aos botões abaixo)".
- Hashtags em Publicar: ao dar espaço (ou vírgula, ou Enter), o termo é corrigido para o formato padrão (minúsculo, sem acento, pontuação nem hífen) e vira uma pílula na barra, com × para remover (Backspace com a barra vazia também remove a última). "ficção científica" e "baseado em fatos reais" viram uma pílula só.
- Tocar num botão de sugestão completa o termo que está sendo escrito e a barra não volta mais para o começo: o botão vira pílula e o cursor continua no campo.

## 2.0.7
- **Contador só de notas novas:** as mensagens privadas do Nostr têm a data embaralhada em até 2 dias, e o app não sabia dizer quais eram novas, então muitas antigas entravam na conta da pílula vermelha e do botão Notas. Agora, com conta de chave local (nsec), o app abre cada mensagem para ler a data real e o remetente: só conta como nova a que chegou depois da última vez que você marcou "Todos vistos". Com o Amber, as mensagens privadas só contam pela data do embrulho, para não pedir aprovação a cada uma.
- Notas: as mensagens privadas agora mostram quem enviou e o começo do texto.
- **Todos vistos** fica bem visível depois de apertado: vira verde, com "✓ Todos vistos" e um aviso na tela. Ele fica assim sempre que não há nada novo.
- Notas separadas em duas seções com título, cor e traço lateral próprios: **Interações no Equinox** (laranja) e **Fora do Equinox** (roxo), cada uma com o número de novas.

## 2.0.6
- "Toque de novo para excluir" virou **"Clique para excluir"**, com o mesmo visual de "Clique para parar": o botão fica vermelho com texto branco e volta ao normal depois de 4 segundos. Vale para excluir a publicação e para excluir um comentário.
- Menu Contas: o botão **Notas** agora é um botão separado, do mesmo tipo do botão do perfil, só que mais estreito, ao lado dele.
- Notas: as interações dentro do Equinox (em títulos publicados nele) ficam no topo da lista, e as outras (como menções em outros apps e mensagens privadas) vêm depois. Tocar numa nota leva ao lugar da interação: comentários e respostas abrem o título já na mensagem, destacada; reações e zaps abrem a área de reações dele.
- Notas: botão **Todos vistos** no topo da página, do lado oposto ao título. Ele marca tudo como visto e zera o contador; a pílula vermelha some e só volta, contando a partir de zero, quando chegarem notas novas. Abrir a página sozinho não zera mais o contador.

## 2.0.5
- **Notas:** nova lista com o que chega a cada conta: comentários, respostas e menções, reações, zaps recebidos (com a quantia) e mensagens privadas (só o aviso, sem abrir o conteúdo). Mostra os últimos 14 dias, com as novas destacadas; tocar numa nota abre o título.
- **Sininho nos Ajustes**, onde fica o botão de contas no topo das outras telas: abre as notas da conta ativa. Ele mostra uma pílula no canto inferior esquerdo, de 1 a 9+, com as notas novas dela.
- **Botão de contas** (no topo de Início, Buscar, Publicar e Favoritos): a pílula mostra as notas novas somando todas as contas, para você ver se alguma outra recebeu algo.
- **Menu Contas:** à direita de cada conta há "Notas", com o número de novas logo abaixo (sem número, só "Notas", quando não há nenhuma). Tocar leva às notas daquela conta.
- As notas são buscadas ao abrir o app, ao trocar de conta, ao voltar para o app e a cada 3 minutos com ele aberto; abrir as notas de uma conta as marca como lidas. Nada de aviso fora do app nesta versão.

## 2.0.4
- **Playlists do PeerTube (inclusive tankie.tube):** links `/w/p/ID`, `/videos/watch/playlist/ID` e `/video-playlists/ID`, de qualquer instância, agora mostram os vídeos em lista, no lugar da lista de arquivos do Internet Archive. Tocar num item abre o vídeo no player da própria instância. A lista vem da API pública da instância, 100 vídeos por vez (até cerca de 1000), pulando vídeos apagados. Se a instância não responder, abre o player da playlist dela.

## 2.0.3
- Busca reformulada: os resultados agora vêm por relevância. O que casa no título vem primeiro (e mais ainda a frase inteira, como "dan da dan"), depois a série, as hashtags e, por último, a sinopse, o idioma e o país. Antes vinha tudo por data, e a obra buscada ia para o fim.
- Busca por palavra inteira: "anos" deixa de trazer "anos90". Só quando ninguém casa com a palavra inteira, a busca aceita o começo ou um pedaço dela (para quem está digitando).
- Publicar: mais espaço, com uma linha, entre o aviso dos episódios e o "Cole links de arquivos…". Os dois textos foram reescritos: os links dos episódios vêm sempre como primeiro servidor e as outras fontes de vídeo à direita dele; e a lista de onde colar links agora cita Nostr, YouTube, Vimeo, Dailymotion, OK.ru, BitChute, Rumble, PeerTube, Odysee, Internet Archive e Pomf.

## 2.0.2
- **Playlists do YouTube:** um link com `list=` (por exemplo `watch?v=…&list=PL…` ou `playlist?list=PL…`) agora mostra todos os vídeos em lista, no mesmo lugar da lista de arquivos do Internet Archive. Tocar num item abre o vídeo no player do YouTube, já com a playlist (o do `v=` vem marcado). Playlists automáticas (mix, RD…) e privadas continuam tocando só o vídeo.
- A lista vem da InnerTube, a API interna do próprio YouTube, sem chave, lida pelo Android (até cerca de 1000 vídeos, pulando os removidos ou privados). Se ela falhar, o app usa o feed RSS da playlist (só os 15 mais recentes, com um aviso), e, sem nenhum dos dois, abre o player da playlist.
- Aviso: a InnerTube não é documentada e o YouTube pode mudar a resposta; não foi possível testá-la neste ambiente de desenvolvimento.

## 2.0.1
- Busca: "+18", "18+" e ">18" listam as publicações marcadas como adultas ou sensíveis (só aparecem com o conteúdo adulto ligado nos Ajustes); "()" lista as marcadas como autorais, de domínio público ou de licença livre. Dá para combinar com outras palavras.
- Publicar: o idioma alvo (com "Qual idioma?") fica logo acima do nome da série.
- Início: botão flutuante de voltar ao topo, no canto inferior direito. Dentro de "Produções por país", "Categorias" ou "Todas as publicações" abertas, o primeiro toque sobe ao topo da seção e o segundo, ao topo da página.

## 2.0.0
- Hashtags de década primeiro: em português e espanhol são as "anos…"; nos demais idiomas (como o inglês) são as "…0s" (2020s, 2010s, 2000s, 90s … 10s). Vale no Início e nas sugestões do Publicar.
- Publicar: os botões de sugestão de hashtag ficam numa linha só, que rola de lado.
- Capas: conteúdo adulto ganha o símbolo 18+ no canto inferior direito; conteúdo autoral, de domínio público ou de licença livre ganha um selo no canto superior direito.

## 1.9.10
- Publicar: "ficção científica" (e variantes sem acento) vira sempre `ficcaocientifica`; "baseado em fatos reais" vira `baseadoemfatosreais`; "educar", "educação" e "educativo" viram `educacional`.
- Publicar: botões abaixo das hashtags sugerem as já existentes (as "anos…" primeiro); tocar numa a adiciona ao campo.
- Publicar: a sinopse aceita o triplo (12 linhas, 12000 caracteres).
- Publicar: o campo "Idioma" agora é "Idioma alvo (voz original, dublagem ou legenda)".
- "a", "o", "de", "da", "do", "em", "na" e "no" deixam de ser hashtags.
- Início: as hashtags de década vêm primeiro (anos2020 … anos10), depois uma linha divisória e as demais em ordem aleatória.

## 1.9.9

- **Rumble:** links `rumble.com/embed/…` tocam direto. Para links da página do vídeo (`rumble.com/v…-titulo.html`), o Equinox descobre o player incorporado (o Rumble usa um código diferente na página e no player) pelo oEmbed do Rumble, ou pela própria página, buscado pelo Android.
- **PeerTube e tankie.tube:** qualquer instância PeerTube, reconhecida pelo caminho do link (`/w/ID`, `/videos/watch/ID` e `/videos/embed/ID`), toca no player da própria instância. "Rumble" e "PeerTube" também viram botões na busca por fonte.
- **Início:** novo botão **Todos (A-Z)**, antes de Usuários, com todos os títulos na ordem de "Todas as publicações". Uma barra **|** separa Usuários das abas do Internet Archive.
- **Segurança:** como existem milhares de instâncias PeerTube, a política de segurança passou a aceitar qualquer endereço https em player incorporado. O player continua isolado (sandbox) e só abre com links reconhecidos.

## 1.9.8

- **Lista de arquivos do Internet Archive:** passa a ficar no mesmo lugar da lista de episódios (logo abaixo de Transmitir), e não mais acima dele.
- **Série com episódios:** a lista de episódios só aparece com o primeiro botão de servidor (o dos episódios). Ao escolher outro botão, ela some e dá lugar à lista de arquivos do Internet Archive (se o link for de lá) ou a nada (se a fonte não tiver lista). Voltar ao primeiro botão traz os episódios de volta.
- **Internet Archive sem MP4:** quando o item não tem MP4, M4V, WebM nem OGV, o Equinox passa a tocar os arquivos **MKV**, com lista quando houver mais de um.
- **Legendas:** as legendas do item (`.srt` e `.vtt`, com o idioma tirado do nome, como `filme.pt-BR.srt`) entram no player, e dá para escolher e trocar no menu de legendas (CC) do player. Vale também para links diretos do Archive. Legendas embutidas dentro do arquivo MKV não são expostas pelo navegador do Android e não aparecem.

## 1.9.7

- **Publicar, categoria:** nova opção **Outro**, logo abaixo de Curta (também vira a aba/fileira "Outros" no início; hashtags outro, outros, other e others; títulos sem classificação caem aí).
- **Parar transmissão:** ao ficar vermelho, o botão passa a dizer **Clique para parar**.
- **Internet Archive:** o endereço colado não é mais trocado. Um link `archive.org/details/ID/arquivo.mp4` continua `details` (só a reprodução usa o link de download); antes ele era gravado como `download` e alguns quebravam.
- **Servidores do Internet Archive:** links como `https://dn123456.us.archive.org/…/items/ID/arquivo.mp4` (seis dígitos e país de duas letras, também `ia123456`) são reconhecidos como Internet Archive e tocam no Equinox.

## 1.9.6

- **Transmissão em segundo plano:** enquanto transmite, o app roda como serviço em primeiro plano (mídia) com uma notificação "Transmitindo para …", com o título do vídeo e botões de pausar/tocar e parar. A página deixa de ser pausada ao sair do app, mesmo sem miniatura (PiP). No Android 13+ o app pede a permissão de notificações na primeira transmissão.
- **Barra da transmissão:** no lugar de "Parar a transmissão" fica **Pular abertura** (+1m30s), com o volume à direita. Na linha de baixo, **Retomar (x)**, que volta à última posição conhecida (x em 0:00, 00:00 ou 0:00:00), e à direita **Parar transmissão**.
- **Retomar após queda:** se a TV parar o vídeo, a conexão cair ou o vídeo for fechado na TV, a barra fica com "Transmissão interrompida em …" e **Retomar** recomeça a transmissão na última posição, no mesmo aparelho. Uma volta ao zero feita pela própria TV não apaga a última posição.
- **Mudo:** com o mudo ligado, o botão fica laranja (lido da TV nas TVs DLNA e Chromecast).
- **Parar transmissão:** o primeiro toque deixa o botão vermelho (volta ao normal em 4 s); o segundo fecha a transmissão e devolve o vídeo ao celular. O botão da notificação para direto.

## 1.9.5

- **Controles da transmissão:** o ícone de pausar/tocar fica centralizado no botão, e "10" fica com o mesmo espaço do ícone tanto em voltar quanto em avançar.
- **Volume da TV:** ao lado de "Parar a transmissão", um pouco afastados, três botões só com símbolo: silenciar, diminuir e aumentar o volume (passos de 5%). Funciona em TVs DLNA (controle de volume da própria TV), Chromecast e na TV com o Equinox (volume do player). Se a TV não deixar, aparece um aviso.

## 1.9.4

- **Transmissão para TV (DLNA, ex.: Samsung UN46FH6203):** se a fonte do vídeo derrubar a conexão no meio do arquivo, o celular agora pede só o que faltou (Range) e continua do mesmo byte, sem a TV perceber. Antes, a TV recebia o arquivo cortado e parava depois de algumas dezenas de segundos.
- **Aviso na tela:** se a TV parar o vídeo antes do fim, o Equinox mostra "A TV parou o vídeo antes do fim…" em vez de encerrar a transmissão calado.

## 1.9.3

- **Busca por fonte:** o botão **Pomf** (agora escrito assim, em todo o app) fica logo à direita de Internet Archive.
- **Publicar, links:** os links só são separados por quebra de linha (Enter). Espaços dentro do endereço não quebram o link nem criam outros links (viram %20).
- **Publicar, tipo:** "Curta-metragem" virou **Curta**; nova opção **Entrevista** logo abaixo de Documentário (também aparece como aba/fileira "Entrevistas" no início; classificada pelas hashtags entrevista, entrevistas, interview e interviews).
- **Hashtags:** pontos saem ("." sozinho some; ".acao", "ac.ao" e "acao." viram "acao") e "ficção científica", com ou sem acento, vira "ficcaocientifica".

## 1.9.2

- **Player de transmissão:** os emojis ▶, ⏸, ⏪ e ⏩ foram trocados por ícones simples (tocar, pausar, voltar e avançar 10 s).
- **Foto da conta** um pouco mais alta no topo (em todas as páginas), para ficar centralizada com a logo e o botão de conexão com a TV.
- **Busca por fonte:** abaixo da barra de pesquisa, uma linha rolável com os botões Nostr, Internet Archive, BitChute e as demais fontes aceitas (YouTube, Odysee, Vimeo, Dailymotion, OK.ru, pomf e AnonDrop). Tocar em um mostra na hora tudo o que o Equinox tem com link daquela fonte, sem digitar; o texto, se houver, filtra ainda mais; tocar em outro troca a fonte e tocar no mesmo tira o filtro.
- "Buscar também no Internet Archive" virou "Buscar mais do Internet Archive".

## 1.9.1

- **Servidores de mídia:** o primeiro da lista (e o padrão) agora é o "Primal Blossom". "Pomf - Lain.la (Externo)" e "AnonDrop (Externo)" ficam logo acima de "Outro servidor". A nota do Primal Blossom informa que a estimativa é de suporte a uploads de mais de 3 GB por vídeo e que o armazenamento total por conta não pôde ser determinado. A nota do AnonDrop foi reescrita: não reproduz vídeos e imagens, é só para upload e download.
- **BitChute:** links `bitchute.com/video/...` (e `/embed/...`) são aceitos e abrem no player incorporado oficial do BitChute dentro do Equinox. Não foi possível abrir o BitChute neste ambiente de desenvolvimento, então a reprodução real depende de o BitChute permitir a exibição incorporada, como a página de ajuda dele descreve.
- **Espelho no ngit:** novo workflow `ngit mirror` copia a `main` e as tags do GitHub para o ngit a cada push, de forma automática. Configuração única descrita em `docs/NGIT.md`; sem ela, o trabalho avisa e termina sem erro.

## 1.9.0

- **Hashtags sem acentos:** ao navegar, as hashtags perdem os acentos ("ação" e "acao" viram a mesma, "àquele" vira "aquele"), então as variações deixam de gerar fileiras repetidas no Início e passam a aparecer juntas. A hashtag publicada não muda: o evento guarda o texto original e a edição da publicação o mostra como foi escrito.
- **Hashtags de uma letra só** ("e", "é", "è", "E"...) deixam de aparecer (fileiras, botões da publicação e busca por hashtag).

## 1.8.9

- **Idioma detectado na primeira abertura:** o app lê o idioma do aparelho (o navegador do app o repassa) e já abre em português, espanhol ou inglês, o que combinar com a primeira preferência aceita. Idiomas sem tradução abrem em inglês. A escolha fica gravada e a seleção de idioma em Ajustes já mostra o idioma detectado; depois disso, vale sempre o que a pessoa escolher em Ajustes. Quem já tinha escolhido o idioma antes não muda.
- Na tela do receptor de TV, "Sair do modo receptor" virou "Cancelar".

## 1.8.8

- **Receptor de TV pareado por código.** Uma TV ou caixa Android com o Equinox instalado agora pode receber o que o celular transmite, sem depender de Chromecast nem de DLNA. Funciona para qualquer conteúdo baseado em link (arquivos de vídeo, HLS, YouTube, Odysee, Vimeo, Dailymotion, OK.ru, Internet Archive): o celular manda só o link e a TV o abre com o próprio player.
  - **Na TV:** o app abre sozinho como receptor quando o aparelho se apresenta como TV. Em caixas que não se apresentam assim, use "Usar este aparelho como receptor de TV" (na tela de entrada ou em Ajustes). A tela mostra um código de 8 letras e números.
  - **No celular:** botão de TV do Início, "Parear com código" e digitar o código. A TV pareada fica na lista e o celular transmite de novo sem código. O botão "Transmitir" da publicação passa a aparecer também para players de terceiros (YouTube etc.) quando a TV conectada é uma TV com Equinox; o player do celular é desligado enquanto a TV toca.
  - **Controle remoto:** OK toca/pausa, esquerda e direita voltam e avançam 10 s, Voltar para o vídeo. A tela fica acesa e o vídeo começa sozinho.
  - **Como funciona:** mensagens efêmeras e cifradas (NIP-44) pelos relays Nostr, com chaves próprias de cada aparelho (não a sua conta). Não precisa de domínio nem de servidor. O código vale um pareamento só e muda sozinho a cada 10 minutos (ou depois de 5 tentativas erradas); quem não está pareado é ignorado pela TV. Os celulares pareados podem ser esquecidos na tela da TV.
  - Chromecast e DLNA continuam como antes; o código é uma terceira opção na lista do botão de TV.
  - O app agora aparece na tela inicial de Android TV e não exige tela de toque.
  - Aviso: não foi possível testar em uma TV ou caixa de verdade (nem na STV-2000); a ponta a ponta foi testada no navegador, com a TV e o celular falando por relays simulados.

## 1.8.7

- Correção da 1.8.6: o teste de interface falhou no GitHub Actions porque as linhas do Início fora da tela deixavam de ser desenhadas (otimização `content-visibility`), e o teste não conseguia ler os cartões delas. A otimização foi retirada; o carregamento continua leve porque os 20 primeiros títulos de cada linha aparecem na hora e os demais entram quando o aparelho está livre.

## 1.8.6

- **50 títulos por linha no Início** (eram 20). Os 20 primeiros aparecem na hora e os outros entram logo depois, quando o aparelho está livre, então a página não abre mais devagar.
- **Nova seção "Todas as Publicações"**, depois de "Categorias": todos os títulos em ordem de A a Z (números e símbolos antes das letras, sem diferenciar maiúsculas nem acentos). Ela começa fechada e só monta os cartões quando é aberta.
- **Nova aba "Usuários"** na barra do Início, antes de "Internet": lista de quem publicou, no mesmo formato dos perfis seguidos, de quem tem mais títulos para quem tem menos (uma série conta como um título), com a quantidade ao lado.
- Em Ajustes, "Minha página" virou "Meu perfil".

## 1.8.5

- **Miniplayer só com vídeo tocando:** ao sair da publicação, a faixa ou a janela flutuante só aparecem se o vídeo estiver tocando no app ou sendo transmitido para a TV. Vídeo parado é descartado e não deixa mais miniplayer. Em players de terceiros (YouTube, etc.), que não informam o estado, o app usa o áudio do aparelho para saber se está tocando; por isso, um player de terceiros mudo ou recém-aberto pode ser descartado ao sair.
- **Transmissão para caixas Android (como a Aquário STV-2000):** o Chromecast agora tolera receptores que não são do Google (aceita o aplicativo que a caixa abrir, ignora a tela de descanso, aceita status sem `media` e manda o PLAY se a caixa ficar parada), espera mais pela caixa (abertura e carregamento) e a busca de dispositivos não trava mais se uma resposta da rede não chegar. Quando a TV recusa, o aviso agora mostra o motivo técnico entre parênteses, para facilitar entender o que acontece.
- **Aviso honesto:** esta correção não pôde ser testada na STV-2000. Se a caixa não tiver um receptor de transmissão (Google Cast/DLNA), é preciso instalar nela um aplicativo receptor (por exemplo AirScreen ou Kodi com o renderizador UPnP ligado).

## 1.8.4

- **Botão de conexão com a TV sem brilho:** quando está ativo, continua laranja, mas sem o brilho (e sem o fundo suave) ao redor.
- **Transmitir pela publicação liga a conexão:** escolher a TV no botão "Transmitir" de uma publicação agora também liga o botão de conexão ao lado da foto de perfil (laranja, e com a opção de desligar por ele, como no padrão). Quando a transmissão termina na publicação, a conexão continua ligada, e as próximas transmissões vão direto para essa TV.
- O rótulo do campo de links extras na publicação de séries passou de "Outras fontes de vídeo, somadas a todos os episódios (opcional)" para "Outros links para os episódios (opcional)".

## 1.8.3

- **Conexão com a TV no início:** o botão de atualizar (↻) ao lado da foto de perfil saiu (atualizar continua pelo logo/nome Equinox e puxando a página para baixo). No lugar entrou o botão de conexão, com o símbolo de transmissão. Tocar nele procura as TVs e conecta à escolhida: o botão **acende** (laranja, com brilho) e a conexão **fica ligada**, inclusive depois de fechar e abrir o app. Tocar no botão aceso abre uma janela com "Desativar conexão" e "Fechar"; ao desativar, o botão **apaga**.
- Com a conexão ligada, o botão "Transmitir" do player vai **direto para a TV conectada**, sem perguntar qual. Sem conexão, ele continua perguntando, como antes.
- **Terminar o vídeo não desliga a conexão:** o fim do conteúdo, "Parar a transmissão", uma falha da TV ou fechar o player encerram só a transmissão. Só o botão desliga a conexão; desligá-la com um vídeo na TV também encerra essa transmissão.
- O botão só aparece no app Android (no navegador não há transmissão).
- **Voltar da miniatura (Picture-in-Picture) sem "zoom in":** ao maximizar, o app conferia a escala da página (e a refaz se estiver ampliada) algumas vezes enquanto a janela do Android recupera o tamanho, e de novo ao retomar. Além disso, a janela flutuante do player deixou de ser encolhida e deslocada para sempre quando a tela ainda mede o tamanho pequeno da miniatura: o tamanho e o lugar escolhidos são mantidos e só desenhados encaixados.

## 1.8.2

- **Sair de publicar ou editar sem perder o que foi digitado:** se a tela tem conteúdo adicionado ou alterado que ainda não foi enviado, tocar em outra opção da barra inferior ou em voltar (inclusive o botão voltar do Android) mostra uma janela "Sair mesmo assim?" com os botões **Sim** e **Não**, nessa ordem. "Não" (ou tocar fora, ou Esc) fica na tela com tudo como estava; "Sim" sai. Tela sem mudança, ou só com espaços, sai direto. Vale para publicar, editar uma publicação, editar a série inteira e editar um episódio.
- Limite: um envio de arquivo em andamento (upload) ainda não conta como conteúdo adicionado.

## 1.8.1

- **Transmissão para a TV refeita (Chromecast e DLNA), no modelo do vega-app:** a TV não abre mais o link original do vídeo. O celular busca a fonte e a entrega à TV em `http`, na rede local, com os cabeçalhos que as TVs exigem (CORS, `Range`, tipo do arquivo). Isso resolve os dois motivos mais comuns de a transmissão "não funcionar": TVs DLNA que não abrem `https` e Chromecasts que recusam fontes sem CORS. Listas HLS (`.m3u8`) também funcionam: trechos, chaves e sublistas passam pelo celular.
- **Erros que dizem o que fazer:** sem Wi-Fi ("Conecte o celular à mesma rede Wi-Fi da TV"), fonte que o celular não consegue abrir ("Tente outra fonte") ou TV que recusa o vídeo. O vídeo continua de onde estava no celular, em vez de voltar ao início.
- **DLNA mais compatível:** a TV é parada antes de carregar o vídeo; o erro 701 ("transição não permitida") é repetido uma vez; o Play espera até 30 s (TVs LG só confirmam depois de encher o buffer); o vídeo é descrito com `DLNA.ORG_OP` (avançar e voltar). O relógio, o fim do vídeo e o "parei pelo controle remoto" agora vêm da própria TV (consulta a cada 2 s), não de estimativa.
- **Busca de TVs mais ampla:** o SSDP procura por `MediaRenderer`, `AVTransport` e `ssdp:all`, duas vezes, com o socket amarrado ao Wi-Fi (com dados móveis ligados, a busca podia sair pela interface errada); as descrições dos aparelhos são lidas em paralelo.
- **Segurança:** o servidor do celular só atende a rede local e quem sabe o código do vídeo, escuta só no endereço Wi-Fi e só aceita fontes `https` públicas (nunca endereços da rede de casa). Novas permissões: `WAKE_LOCK` (manter o celular acordado enquanto a TV puxa o vídeo) e `ACCESS_NETWORK_STATE` (achar a rede Wi-Fi).
- **Limite conhecido:** sem um serviço em primeiro plano, o Android pode suspender o app se você o deixar em segundo plano por muito tempo; mantenha o Equinox aberto durante a transmissão.

## 1.8.0

- **Incentivar e Se Promover:** o endereço de recebimento do projeto agora é `equinox@blitzwalletapp.com` (um só lugar, `EQUINOX_DONATION`, vale para os dois).
- **Janelinha de agradecimento:** quando a conta ativa ganha uma medalha (ou sobe de faixa), o app mostra uma vez uma janela com agradecimento, os níveis de doação (🥉 1–9, 🥈 10–99, 🥇 100–999, 🏅 1.000–9.999, 🎖️ 10.000–99.999, 🏆 100.000 ou mais sats), a medalha recebida e o botão "Entendi". Quem já tinha medalha a vê uma única vez depois da atualização.
- Removida, dos Ajustes, a linha de diagnóstico "Medalhas — serviço de pagamento…": o problema era a carteira de recebimento anterior, que não emitia recibos de zap, e já foi resolvido com a Wallet of Satoshi. O aviso "este serviço não emite recibos de zap" no painel de pagamento continua, caso o serviço volte a não suportar.

## 1.7.13

- **Se promover pagando ao Equinox:** na própria publicação, o botão Engajar deixa de pagar a quem publicou (você mesmo) e vira "Se Promover Pagando ao Equinox:", com a carteira do Incentivar. O endereço é um só no código (`EQUINOX_DONATION`, em `src/core/links.js`), então trocá-lo muda os dois ao mesmo tempo.
- **Quem pode engajar uma publicação:** visitantes (sem conta Nostr) veem "Entre para reagir, engajar ou comentar" ao tocar em Engajar ou Reagir. Contas sem nome e sem foto de perfil veem "É preciso ter nome e foto de perfil para promover a publicação". Na página do perfil, o Engajar continua aberto a todos.

## 1.7.12

- **Incentivar:** a doação ao projeto agora vai para `daygeorge21@walletofsatoshi.com`.
- **Início:** o topo (Equinox, atualizar, foto da conta e as abas Tudo, Filmes, Séries…) fica fixo durante a rolagem; mais espaço entre "Mais Engajados" e a primeira seção de categorias, e entre a última categoria e "Produções por País".
- **Contas:** tocar na conta ativa abre o perfil dela. A foto da conta, que leva às contas, agora também aparece no topo de Buscar, Publicar e Favoritos.

## 1.7.11

- **Medalha na foto grande do perfil:** a foto de 76 px da página de perfil não recebia a medalha; agora recebe como as outras.
- **Ajustes mostra o estado das medalhas:** uma linha logo abaixo de "Incentivar" informa se o serviço de pagamento do Equinox aceita zap (NIP-57) e quantos recibos foram achados nos relays. Sem zap não há recibo público, e pagamentos por carteira externa (como a Wallet of Satoshi) não rendem medalha.
- **Confirmação pelo serviço (LUD-21):** se o serviço de pagamento oferece o endereço `verify`, o app confirma o pagamento do Incentivar e dá a medalha a quem pagou, mesmo sem recibo. Nesse caso a medalha aparece só neste aparelho, pois outros não têm como ver a confirmação.
- **Mais países de origem:** Rússia, Canadá, Índia, Suécia, Noruega, Finlândia, Polônia, Países Baixos, Irlanda, Suíça, Áustria, Grécia, Turquia, Irã, Israel, Hong Kong, Taiwan, Tailândia, Nigéria, Egito, África do Sul, Colômbia, Chile, Nova Zelândia, Hungria, Tchéquia, Romênia e Ucrânia. No Início, cada país ganha a seção "Produções …" quando há títulos dele.

## 1.7.10

- **Incentivar:** se o pagamento não vai gerar recibo de zap (o serviço de pagamento do Equinox não anuncia suporte a Nostr, ou você não está logado), o painel avisa na hora que ele não rende medalha. Antes ficava sem explicação.

## 1.7.9

- **Incentivar / Engajar com 1 sat:** quando o WebView não conseguia falar com o serviço de pagamento (bloqueio de CORS), o app entregava só o endereço à carteira, que sugere 1 sat. Agora a consulta LNURL é refeita pelo Android, sem CORS (só https, sem redirecionar, sem endereços da rede local, resposta de até 64 KB), e a fatura sai com o valor escolhido. O mesmo vale para a checagem das medalhas e do Mais Engajados.
- **Medalhas:** ao voltar de uma carteira externa, o app procura o recibo do pagamento duas vezes (2 s e 15 s depois). A medalha só aparece se o serviço de pagamento do Equinox emitir recibo de zap (NIP-57).
- **Editar série, hashtags:** quando a hashtag digitada já é aplicada pelo app (a categoria, o Tipo escolhido, como "anime" numa série do tipo Anime, ou "equinox"), o aviso agora diz isso em vez de "Nada mudou".

## 1.7.8

- **Editar série ("Nada mudou"):** ao salvar, o app agora relê o texto de todos os campos (alguns teclados do Android só confirmam o que foi digitado ao sair do campo) e marca como mexido o que você alterou. Se a única mudança foi uma hashtag que o app descarta por ser sinônimo de outra categoria (como "anime", "documentário" ou "filme" numa série), o aviso agora diz quais hashtags foram ignoradas e por quê, em vez de "Nada mudou".
- Rótulos em português: "Mais Engajados⚡", "Produções por País" e "Enviar Sugestão".

## 1.7.7

- **Mais Engajados** agora ordena só por doação: o título com maior total doado (zaps, em sats) fica mais à esquerda; títulos sem pagamento saem da seção; em empate de valor, vem primeiro o de pagamento mais recente. Séries somam os episódios. Só contam recibos emitidos pelo serviço de pagamento do autor, para ninguém subir um título com recibo falso.
- **Editar série:** um campo mexido na tela (hashtags, sinopse, adulto, +18, etc.) agora vale para todos os episódios, mesmo quando o valor digitado coincide com o do primeiro episódio e os demais estavam diferentes (por exemplo, depois de edições de episódios avulsos, que não têm esses campos). Antes isso podia resultar em "Nada mudou".
- **Tela acesa durante o vídeo:** enquanto um vídeo toca (ou um player incorporado está aberto), o app mantém a tela ligada (`FLAG_KEEP_SCREEN_ON`), então o limite de "duração da luz de fundo" do aparelho, como os 30 min do Galaxy A30, não apaga mais a reprodução. Pausado, o tempo normal volta. No navegador usa a Screen Wake Lock API quando disponível.

## 1.7.6

- **Nomes dos botões (em português):** "Doar bitcoin" virou **Engajar** e "Doar ao Equinox" virou **Incentivar**. A janela de pagamento abre com "Promover com Bitcoin:" no topo e o endereço aparece como "Carteira: nome@domínio".
- **Mais Engajados** (Início, logo abaixo de "Publicações Recentes"): títulos do mais para o menos engajado. A pontuação é uma escolha do app: reação 1 ponto (uma por pessoa), comentário 2 (até 5 por pessoa), zap 3 pontos mais 1 a cada 100 sats; séries somam os episódios; o próprio autor e silenciados não contam. Só aparecem títulos com pontos. Os números são buscados nos relays em segundo plano e guardados no aparelho.
- **Medalhas do Incentivar:** quem pagou pelo botão Incentivar ganha um emoji no canto da foto, pelo total em sats: 1–9 🥉, 10–99 🥈, 100–999 🥇, 1 000–9 999 🏅, 10 000–99 999 🎖️, 100 000 ou mais 🏆. Vale em toda foto (exceto as miniaturas de 18 px). Os recibos (NIP-57) são conferidos como nos zaps e a medalha nunca diminui por um relay devolver menos.
- **Seguir:** no perfil, "Seguir/Seguindo" fica à esquerda de "⧉ npub" (que substitui "Copiar npub"). Cada perfil seguido vira um botão na lista "Perfis seguidos", logo abaixo dos favoritos. A lista é guardada só neste aparelho, por conta (não mexe na sua lista de contatos do Nostr).
- **Novos idiomas e países:** Dinamarca entre os países de origem; **espanhol** em "Idioma do app" (tradução automática, ainda sem revisão de falante nativo).
- Em português, todo "ID da nota" agora é **Note ID**.

## 1.7.5

- **Doar bitcoin** passou para logo abaixo de "Reagir", no mesmo formato do botão. À esquerda dele fica o total de zaps em sats (⚡ 870) com até 3 miniaturas dos doadores; tocando, abre a lista completa com a foto, o nome e o valor de cada doador, do maior para o menor, somando as várias doações da mesma pessoa. O pagamento feito numa publicação agora leva a referência dela na zap request (NIP-57), então conta como zap daquela publicação.
- **Compartilhar** (ícone de setas em ciclo) ocupa o lugar antigo do "Doar bitcoin" e republica o título (NIP-18: kind 6 para notas, kind 16 para o resto).
- **Botões de largura igual**, ocupando a largura da caixa de comentário: Favoritar + Compartilhar, ID da nota + Naddr + Link, e Silenciar autor + Denunciar (e Editar + Excluir nos seus posts).
- Os recibos de zap só contam se a zap request dentro deles tem assinatura válida, o valor da fatura bate com o pedido, são para aquele autor e vêm do serviço de pagamento do autor (quando o app consegue consultá-lo).

## 1.7.4

- **Pagamentos com valor à escolha.** Antes o app entregava só o endereço Lightning à carteira, e a Wallet of Satoshi ficava com 1 sat. Agora o painel de doação tem os valores 21, 100, 500, 1000 e 5000 sats e um campo para outro valor. O app gera a fatura (LNURL-pay) no valor pedido, confere que a fatura tem esse valor e a abre na carteira (`lightning:<fatura>`), ou copia a fatura se não houver carteira. Quem está logado envia também a zap request (NIP-57), como o Amethyst, para o pagamento aparecer como zap. Se o serviço não puder ser consultado, cai no jeito antigo (endereço para a carteira).
- **Nostr Wallet Connect (NWC, NIP-47)** em Ajustes → "Carteira Lightning (NWC)": cole o link `nostr+walletconnect://…` e os pagamentos saem pela carteira conectada, sem sair do Equinox e sem tela de confirmação (conecte uma carteira com limite de gastos). O link fica guardado criptografado, por conta. Suporta NIP-44 e NIP-04, conforme a carteira anuncia.
- **Reações mais rápidas.** Publicar agora confirma assim que o primeiro relay aceita, em vez de esperar todos (um relay lento segurava a confirmação por até 8 s). Reações e comentários confirmam na hora; as demais publicações esperam até 1,2 s para contar os relays.

## 1.7.3

- **Publicar:** o aviso "Cole links…" e o envio de arquivos ficam logo acima da capa, e a capa logo acima dos links do vídeo. Na edição de um episódio (sem capa), o aviso e o envio ficam logo acima dos links.
- **Editar série (ou episódio):** o campo de idioma vem logo acima do nome da série.
- **Início:** o destaque do topo agora troca sozinho a cada 20 s entre títulos diferentes, respeitando o filtro de idioma e o de conteúdo +18 (a ordem é embaralhada a cada abertura do app; atualizar o Início não a reinicia). Logo abaixo vem "Publicações Recentes", ordenada pelo lançamento ou atualização mais recente.

## 1.7.2

- **Excluir:** "Toque de novo para excluir" ficou com texto laranja sobre fundo cinza; ao confirmar, o botão passa a mostrar "Excluindo..." em vermelho até terminar.
- **Publicar:** o botão mostra "Publicando..." enquanto envia (e "Salvando..." ao editar).
- **Reações:** o emoji tocado reage na hora (aumenta e fica translúcido até os relays responderem) e o emoji que você já usou aparece marcado no seletor.
- **Ajustes → "Enviar sugestão":** botão largo, acima de "Código-fonte no GitHub", que abre uma caixa de texto e envia a mensagem como DM privada (NIP-17) ao perfil do Equinox, para os relays de mensagem dele (kind 10050). A mensagem leva a sua conta; não é anônima. Com o Amber, pede duas aprovações.
- **Cache de títulos:** os títulos vistos (até 1500) ficam guardados no aparelho (IndexedDB). Ao abrir, o app mostra o que já tinha e atualiza pelos relays em segundo plano; trocar de relays limpa o cache.

## 1.7.1

- **AnonDrop (gcc.anondrop.net)** é o primeiro servidor da lista de envio, com aviso de que não é do Nostr, é de terceiros, guarda arquivos gratuitos só enquanto são usados e verifica os envios. Serve para o vídeo e para a imagem de capa. O envio é `POST /upload` (campo `file`, sem conta nem assinatura) e a resposta é lida em JSON ou texto. **O formato de resposta não está documentado e não pôde ser testado; se falhar, "Detalhes técnicos" mostra o que o servidor respondeu.**
- Links do `anondrop.net` são aceitos na lista de vídeos e tocados como vídeo mesmo sem extensão (a imagem não entra como vídeo). Aparecem como "AnonDrop".
- O AnonDrop passa a ser o servidor padrão quando a pessoa não escolheu outro.

## 1.7.0

- **Novo logo**, sempre redondo: o app usa um disco (PNG com cantos transparentes) no cabeçalho e no login, e o ícone adaptativo do Android é um disco com fundo transparente dentro da zona segura, então não vira quadrado em nenhum launcher. `scripts/make-icons.py` gera os tamanhos a partir de `src/ui/logo.png`.
- **Excluir post, de verdade:** o registro vazio que substitui o post agora leva a tag `t=equinox`, então os relays o devolvem nas buscas do catálogo. O catálogo passou a entender esse registro (some o post e recusa cópias antigas vindas de outros relays), e o post excluído é bloqueado neste aparelho, mesmo que algum relay ainda o tenha.
- **Categorias do Início:** com um idioma aplicado, some a seção de hashtag cujos títulos têm todos outro idioma declarado.

## 1.6.9

- **Excluir um post agora também o tira do Equinox.** Além do pedido NIP-09 (kind 5), o app publica antes um evento de substituição vazio (mesmo `d`, sem conteúdo) por cima do post, porque muitos relays ignoram o kind 5. Vale para posts do Equinox (endereçáveis); posts kind 1 do Stremstr só ganham o pedido de exclusão. Com o Amber, excluir pede duas aprovações.
- **Primal** passou para logo abaixo do pomf2 na lista de servidores de mídia.
- **Editar um episódio individual** ficou enxuto: Título, Temporada/Episódio, Links do vídeo, depois estilo, país e idioma. Saem categoria, fonte, link oficial, capa, sinopse e hashtags. Na lista de episódios o botão mostra "T1E2 · Título", sem o "Episódio N" repetido.
- **Início: "Produções por país"** é uma seção retrátil (toque no título para recolher/abrir).
- **Início: "Categorias"**, retrátil, com uma linha por hashtag que tenha ao menos dois títulos. A ordem das hashtags muda a cada vez que o app abre, mas não ao atualizar o Início nem ao voltar do segundo plano.

## 1.6.8

- **Corrigido: links embaralhados e duplicados na lista de episódios.** O editor tratava como "outras fontes em comum" endereços que eram episódios de outros itens, e cada salvamento os copiava para todos. Agora só entram fontes realmente em comum, a lista usa só o primeiro endereço de cada linha como episódio, e episódios afetados pelo erro antigo são limpos ao salvar a série de novo.
- **Uma caixa por temporada:** "Essa temporada", "O primeiro episódio" e "Links dos episódios (um por linha)". O botão "Adicionar outra temporada" abre outra caixa (e "Remover esta temporada" tira uma). O formulário não usa mais "linha em branco" para separar temporadas.
- **Repetir o nome da série atualiza a que já existe** (mesma temporada e mesmo número), em vez de criar episódios duplicados. Na edição do conjunto, episódios que ficarem de fora da lista são apagados (pedido NIP-09) depois de uma segunda confirmação em "Salvar alterações".
- **Botão ✎ de cada episódio agora fica à direita.**
- **Corrigido:** o botão "Salvar/Publicar" ficava travado depois de um aviso como "Nada mudou".
- **naddr sem janela:** quando o título não é encontrado, o texto vira a pílula "@naddr1abcdef…" (7 caracteres depois de "naddr"), que abre o título no Jumble (`jumble.social/notes/<naddr>`), em vez de "Título indisponível".
- **Link de compartilhamento** agora é `https://jumble.social/notes/<naddr>` (links do njump.me e do Jumble colados em textos continuam entendidos).

## 1.6.7

- **Séries já publicadas** agora abrem o espaço de episódios: "Editar" numa série abre o conjunto inteiro, com a lista de episódios já preenchida (a primeira fonte de cada episódio, com uma linha em branco entre temporadas), o nome da série, as fontes extras em comum e os demais campos. Só os episódios que mudaram são reenviados (mesmo endereço, nova versão); linhas a mais viram episódios novos. Episódios retirados da lista não são apagados.
- **A lista de episódios é sempre a prioritária e não anula as outras fontes:** o campo "Links do vídeo" virou "Outras fontes de vídeo, somadas a todos os episódios" e entra depois do link do episódio, em todos eles.
- **Posição:** na página da obra, a lista de episódios fica logo abaixo do vídeo, no mesmo lugar da lista de arquivos do Internet Archive (antes ficava no fim da página).
- **Edição individual:** cada episódio tem um botão ✎ à esquerda dele, que edita só aquele episódio (com "Temporada" e "Episódio" no singular).
- **"Temporadas" e "Episódios"** no formulário da série: são os primeiros números; uma linha em branco na lista começa a temporada seguinte (a numeração dos episódios recomeça a cada temporada).

## 1.6.6

- **Publicar série com vários episódios:** ao escolher "Série", aparece o campo "Links dos episódios (um por linha, em ordem)". Cada linha vira um episódio (numerado a partir do campo Episódio, ou do 1, na temporada informada), com o título "Título · Episódio N". O campo "Links do vídeo" pode ficar vazio e não é usado quando a lista é preenchida. Todos os links são validados antes de enviar; no máximo 100 por vez.
- Não incluído: suporte ao site tomatobrasil.cc e o nome "AnimesBR" (veja a conversa: o site não pôde ser analisado).

## 1.6.5

- **Filtros por colchete removidos:** textos como `[filme]`, `[serie]` ou `[curta]` não selecionam mais posts, e as buscas NIP-50 por essas palavras saíram do Início e das páginas de autor. Continuam valendo os posts com `#kinostr` (imagem e vídeo) e as publicações do Equinox. (A detecção de idioma ainda reconhece siglas como `[en]` no texto; avise se quiser tirá-la também.)
- **Favoritos:** a aba "Minha lista" virou "Favoritos", o botão "☆ Minha lista" virou "☆ Favoritar" e "★ Na minha lista" virou "★ Favoritado". O comportamento (salvo em privado no Nostr, restauração automática, ✕, "Publicar no Nostr") é o mesmo.
- **Países em ordem alfabética**, na seleção do Publicar e nas seções do Início.
- **Hashtags:** aparecem como `#nome` na página de cada título (tocar abre a busca) e `nome` e `#nome` valem como a mesma hashtag. Na busca, `#nome` filtra só as hashtags.
- **Busca mais ampla:** passa a olhar a sinopse inteira, o idioma e o país do título, além de título, série e hashtags; várias palavras funcionam em conjunto.

## 1.6.4

- **Mais países de origem**, no Publicar e como seções do Início (depois das categorias): Itália, Portugal, Argentina, México, Alemanha, Bélgica, Austrália, França, Coreia do Sul e China.
- **Zapstore:** o job do workflow agora roda `zsp check` e `zsp publish` sem o modo silencioso, para que o motivo de uma recusa apareça no log; `docs/ZAPSTORE.md` ganhou um roteiro de diagnóstico. A descrição da listagem cita a lista privada.

## 1.6.3

- **Mais países de origem:** Japão, Espanha e Reino Unido entram no Publicar (junto com Brasil e EUA) e viram seções no Início ("Produções do Japão", "da Espanha", "do Reino Unido").
- **Início, aba "Tudo":** as seções por país agora vêm no fim, depois das categorias (e de Documentários).
- **Minha lista salva em privado no Nostr, por padrão** (quando há conta): cada mudança vira, após ~2 s, um conjunto NIP-51 (kind 30003, `d=equinox-lista-privada`) com os itens cifrados com NIP-44 para você mesmo, como faz o Amethyst. Quem olha o evento vê só o texto cifrado. Com Amber, a cifra passa pelo próprio Amber (`nip44_encrypt`/`nip44_decrypt`; o app pede essas permissões no login, então contas Amber antigas podem ter de entrar de novo para autorizá-las).
- **Minha lista restaura sozinha** ao abrir a tela; o botão "Restaurar do Nostr" saiu. Itens que os relays não responderam na hora são mantidos na cópia, para uma falha momentânea não apagar nada.
- **"Salvar no Nostr" virou "Publicar no Nostr":** cria também a cópia pública (`d=equinox-lista`), visível a todos; é um retrato e não acompanha mudanças.
- **Botão ✕ em cada título** da lista para retirá-lo (sincroniza a cópia privada).
- Limite de 400 itens na lista no Nostr.

## 1.6.2

- **Publicação automática na Zapstore:** novo `zapstore.yaml` na raiz e um job `zapstore` no workflow, que depois da release de cada tag `v*` roda o `zsp publish` (versão 2.1.0, baixada com SHA-256 fixado). Precisa do segredo `ZAPSTORE_SIGN_WITH` (veja `docs/ZAPSTORE.md`); sem ele, o job só avisa e termina.
- **País de origem** no Publicar, logo depois de "Tipo (opcional)": Brasil e Estados Unidos (a lista pode crescer). É gravado como rótulo NIP-32 (`["L","ISO-3166-1"]` e `["l","BR","ISO-3166-1"]`) e preservado ao editar, inclusive códigos de outros países vindos de outros clientes.
- **Início, aba "Tudo":** seções "Produções do Brasil" e "Produções dos EUA", logo abaixo do destaque e acima das categorias. Elas só aparecem se houver títulos com o país informado. Os botões de cima não mudaram.

## 1.6.1

- Início: o nome ao lado da logo aparece em maiúsculas (EQUINOX). Tocar na logo ou no nome atualiza a página, e puxar a tela para baixo, a partir do topo, também.
- Comentários, sinopses e biografias: links `https` ficam clicáveis; `npub`/`nprofile` viram a pílula "@nome" (toque abre o perfil); `naddr` vira uma janela com a capa e o título (toque abre). Um texto mostra no máximo 12 pílulas e 3 janelas, e uma `nsec` colada nunca vira nada além de texto.
- Ajustes: "Editar dados da conta" virou "Editar conta"; "Minha página" e "Editar conta" têm a mesma largura e preenchem a linha; "Trocar ou adicionar conta" e o botão de sair também ocupam a largura toda. "Sair e apagar este login do aparelho" virou "Sair e retirar este login do app".
- "Doar para o Equinox" virou "Doar ao Equinox", com ao lado um botão com a foto e o nome do perfil do Equinox, que abre o perfil no LiberMedia. Os dois têm a mesma largura e ficam na mesma linha.

## 1.6.0

- Botão de transmitir: ícone branco de TV (com a tela vazada) e o texto "Transmitir".
- "Abrir na fonte original" virou **Abrir na Fonte**, e ao lado há o botão **Link Oficial**. Na publicação há dois campos separados: "Link da fonte (opcional)" (tag `origin`) e "Link oficial (opcional)" (tag nova `official`). O botão Link Oficial só aparece quando o campo foi preenchido.
- Os botões de copiar agora têm o ícone de copiar (branco, vazado) e ficam numa linha só, abaixo de "Minha lista": ID da nota, Naddr e Link. "⚡ Doar Bitcoin" fica ao lado de "Minha lista".
- Janela flutuante do Android: botão central de tocar/pausar (para arquivos de vídeo; players de terceiros não podem ser controlados de fora).
- A faixa pequena só aparece quando um arquivo de vídeo está tocando. O ícone de pausa agora é desenhado (branco), e antes dele há o botão de expandir o vídeo em janela.
- A janela do player (única forma de miniatura do YouTube e de outros players de terceiros, e opcional para arquivos de vídeo) pode ser movida e redimensionada, com tamanho mínimo de 200 px para os players de terceiros. Para arquivos, há um botão de minimizar de volta para a faixa. Posição e tamanho ficam salvos.

## 1.5.9

- Ícone girado 45° no sentido anti-horário, com dourado mais alaranjado (`#e8900c`) e o triângulo branco em destaque. O mesmo tom vale para os amarelos do app.
- **Miniplayer dentro do app:** o vídeo continua tocando ao navegar. Arquivos de vídeo viram uma faixa acima das abas, com play/pausa e fechar; players incorporados (YouTube etc.) viram um cartão de 200 px. Tocar no título volta ao vídeo.
- **Miniatura fora do app (Android 8+):** ao apertar Home ou trocar de app com um vídeo tocando, o Android mostra a janela flutuante. Fechar a janela para o vídeo. Sem vídeo tocando, o app pausa como antes.
- **Transmitir para a TV** sem SDK do Google: Chromecast (protocolo Cast V2) e TVs DLNA/UPnP na mesma rede Wi-Fi. Só arquivos de vídeo diretos e do Internet Archive; players incorporados mostram um aviso.
- Nova permissão `CHANGE_WIFI_MULTICAST_STATE` (procurar TVs na rede local).
- O build agora usa um `android.jar` da API 34 ou mais nova (necessário para a janela flutuante); o `scripts/build-apk.sh` o procura sozinho ou aceita `ANDROID_JAR`. O app continua rodando no Android 7+.

## 1.5.7

- pomf2.lain.la é o primeiro servidor de envio, com aviso: não exagerar, limite de 1 GB por arquivo, e não é um servidor do Nostr.
- LiberMedia passa para o penúltimo lugar, antes de "Outro servidor".
- Na publicação, a Categoria tem Filme, Série e Curta-metragem. Anime, Animação e Documentário passam para a seleção "Tipo (opcional)".
- Nova aba Curtas e marcadores `[curta]`, `[curta-metragem]` e `[short film]`.
- Nos cartões, um ponto separa a conta e o serviço do link; tocar na foto ou no nome abre o perfil.

## 1.5.6

Correção do envio de arquivos.

- No Android, a leitura do arquivo e o envio passam a ser feitos pelo código nativo, sem as restrições de CORS da WebView.
- Blossom vem antes do NIP-96, que está marcado como obsoleto.
- Pré-checagem do BUD-06: recusas por tamanho, tipo, conta ou pagamento aparecem antes do envio, quando o servidor oferece a checagem.
- A codificação da autorização é testada antes de o arquivo ser enviado.
- Os servidores da lista do usuário (kind 10063) aparecem como opções.
- Erros mostram o motivo dado pelo servidor, com "Detalhes técnicos" para copiar e botão "Tentar de novo".
- A tela fica ligada durante o envio.
- Testes novos executam o transporte em Java contra um servidor HTTP local.

## 1.5.5

- Links do Vimeo, Dailymotion e OK.ru aceitos, com reprodução em player incorporado.
- Envio de vídeos, capas, foto e capa de perfil a servidores de mídia do Nostr (Blossom e NIP-96), com escolha do servidor, progresso e cancelamento. LiberMedia é a primeira opção, com saída pelo site se ele recusar.
- Nova categoria Documentários depois de Animação, no catálogo e na publicação. A aba junta os títulos do Nostr e os do Internet Archive.
- Marcadores `[documentario]` e `[documentary]` entram na seleção.
- Fotos JPEG enviadas pelo app perdem os metadados.

## 1.5.0

- Reações com emoji e comentários nos títulos do Nostr, com respostas, reações aos comentários e exclusão dos próprios.
- Fotos de perfil nos cartões, nos títulos, nos comentários e nas contas.
- Página de usuário com capa, foto, descrição e os títulos publicados por ele.
- Foto e capa na área da conta em Ajustes, com prévia na edição do perfil.
- Busca de usuários por npub, `@nome` e identificador NIP-05, e de títulos pelo ID da nota.
- Botão para copiar o ID da nota.
- Várias contas com troca rápida. "Minha lista" passa a ser separada por conta.
- Sair agora pede dois toques.

## 1.4.0

- Interface em inglês, agora o idioma principal, com opção de português em Ajustes.
- Passo a passo para criar conta com o Amber.
- Edição dos dados da conta (perfil kind 0).
- Doação em bitcoin a quem publicou e ao Equinox.
- Link do repositório no fim dos Ajustes.
- A fonte "Mídia Nostr" passa a se chamar "Nostr".

## 1.3.0

- Filtro "Idioma do conteúdo" em Ajustes, aplicado ao Nostr, à busca e ao Internet Archive.
- Posts de texto passam a respeitar o rótulo de idioma NIP-32.

## 1.2.0

- Conteúdo do Nostr selecionado pela regra do Stremstr, por marcadores entre colchetes e pelas publicações do Equinox.
- Removida a opção de mostrar vídeos sem categoria.
- Nova categoria Animação.
- "Acervo" agora é "Clássicos", com as novas seções "Documentário" e "Internet".
- Filtro adulto também nas consultas ao Internet Archive.

## 1.1.0

- A fonte pomf2.lain.la aparece como "pomf".
- Escolha da fonte preferida na publicação e numeração de fontes repetidas no player.
- Link opcional e separado para "Abrir na fonte original".
- Seleção de idioma, incluindo "Universal" e "Outro".
- Edição das próprias publicações (mesmo endereço no Nostr).
- Botões para copiar o `naddr` e o link de compartilhamento.

## 1.0.1

- A marcação de direitos deixou de ser obrigatória para publicar.
- Nova marcação opcional "Conteúdo autoral, de domínio público ou licença livre", que exibe um selo na descrição.
- O botão "Assinar e publicar" agora se chama "Publicar".

## 1.0.0 (não lançada)

- Primeira versão: login Amber e nsec, catálogo de filmes, séries e anime, cinco tipos de fonte de vídeo, Acervo do Internet Archive, publicação NIP-71 e lista pessoal.
