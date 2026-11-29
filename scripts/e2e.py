"""Teste de ponta a ponta da interface no Chromium, com relays, sites de vídeo e ponte Android simulados.

Não substitui o teste em aparelho: não exercita o código Java nem os players reais.
Uso: npm run web && npm run test:ui   (requer playwright e ffmpeg)
"""
import json, subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
ORIGIN = "https://io.github.equinoxnostr"
SHOTS = ROOT / "build" / "screenshots"
SHOTS.mkdir(parents=True, exist_ok=True)
TYPES = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml"}

def node(*args):
    return json.loads(subprocess.check_output(["node", "test/e2e-helper.mjs", *args], cwd=ROOT))

fx = node("fixtures")
clip = Path(tempfile.mkdtemp()) / "clip.webm"
subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=10",
                "-t", "3", "-c:v", "libvpx", str(clip)], check=True)
published, requested, errors = [], [], []

def relay(ws):
    def on_message(raw):
        msg = json.loads(raw)
        if msg[0] == "REQ":
            sub, filters = msg[1], msg[2:]
            for ev in fx["events"] + published:
                for f in filters:
                    if "search" in f and f["search"].lower() not in ev["content"].lower(): continue
                    if "kinds" in f and ev["kind"] not in f["kinds"]: continue
                    if "authors" in f and ev["pubkey"] not in f["authors"]: continue
                    if "ids" in f and ev["id"] not in f["ids"]: continue
                    if "#d" in f and not any(t[0] == "d" and t[1] in f["#d"] for t in ev["tags"]): continue
                    if "#t" in f and not any(t[0] == "t" and t[1] in f["#t"] for t in ev["tags"]): continue
                    ws.send(json.dumps(["EVENT", sub, ev])); break
            ws.send(json.dumps(["EOSE", sub]))
        elif msg[0] == "EVENT":
            published.append(msg[1])
            ws.send(json.dumps(["OK", msg[1]["id"], True, ""]))
    ws.on_message(on_message)

def route(r):
    url = r.request.url
    requested.append(url)
    cors = {"Access-Control-Allow-Origin": "*"}
    if url.startswith(ORIGIN):
        f = ROOT / "build/web" / url[len(ORIGIN) + 1:]
        if not f.is_file(): return r.fulfill(status=404)
        body = f.read_bytes()
        if f.name == "index.html": body = body.replace(b"__EQUINOX_TOKEN__", b"token-de-teste")
        return r.fulfill(body=body, content_type=TYPES.get(f.suffix, "text/plain"))
    if url.startswith("https://archive.org/metadata/"):
        return r.fulfill(json={"files": [{"name": "ep1.webm"}, {"name": "ep2.webm"}]}, headers=cors)
    if url.startswith("https://archive.org/advancedsearch.php"):
        return r.fulfill(json={"response": {"docs": [{"identifier": "classico", "title": "Clássico do Acervo", "year": "1920"}]}}, headers=cors)
    if "quebrado.webm" in url: return r.fulfill(status=404)
    if url.endswith(".webm"): return r.fulfill(body=clip.read_bytes(), content_type="video/webm", headers=cors)
    if any(h in url for h in ("youtube.com/embed", "odysee.com/$/embed", "archive.org/embed")):
        return r.fulfill(body="<body style='background:#222;color:#999;font:14px sans-serif;text-align:center;padding-top:80px'>player externo (simulado)", content_type="text/html")
    return r.abort()

def start(browser, init=None, ui="pt"):
    context = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    context.grant_permissions(["clipboard-read", "clipboard-write"], origin=ORIGIN)
    context.route("**/*", route)
    context.route_web_socket("**/*", relay)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and "Content Security Policy" in m.text and errors.append(m.text))
    if init: init(page)
    # ui=None testa o padrão do app (inglês); "pt" simula quem já escolheu português.
    if ui: page.add_init_script("""try { if (localStorage.getItem('equinox:uiLanguage') === null)
        localStorage.setItem('equinox:uiLanguage', '"%s"'); } catch {}""" % ui)
    page.goto(f"{ORIGIN}/index.html")
    return context, page

def ok(text): print("✓", text)
def nav(page, name): page.locator("#nav button", has_text=name).click()
def card(page, title): page.locator(".card", has_text=title).first.click()
def playing(page):
    page.wait_for_function("() => document.querySelector('video')?.readyState >= 2", timeout=10000)

with sync_playwright() as p:
    browser = p.chromium.launch()

    # ---------- Sessão com nsec ----------
    context, page = start(browser)
    page.screenshot(path=SHOTS / "1-login.png")
    box = page.get_by_label("Chave privada nsec")
    box.fill("nsec1invalida"); page.get_by_role("button", name="Entrar com nsec").click()
    expect(page.locator("#toast")).to_contain_text("inválida"); ok("nsec inválida é recusada")
    box.fill(fx["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    expect(page.locator(".card", has_text="Série Teste")).to_contain_text("2 episódios")
    expect(page.locator(".card", has_text="Anime Direto")).to_be_visible()
    expect(page.get_by_text("ADULTO ESCONDIDO")).to_have_count(0)
    page.wait_for_timeout(600)
    assert not page.evaluate("window.pwned"), "XSS"
    assert fx["nsec"] not in page.evaluate("JSON.stringify(localStorage)")
    ok("login, catálogo, séries agrupadas, adulto oculto, HTML hostil inerte, nsec fora do localStorage")
    page.screenshot(path=SHOTS / "2-inicio.png")

    card(page, "Série Teste")
    expect(page.locator("iframe")).to_have_attribute("src", "https://www.youtube.com/embed/dQw4w9WgXcQ?playsinline=1&rel=0")
    page.get_by_role("button", name="T1 E2 · Segundo").click()
    expect(page.locator("iframe")).to_have_attribute("src", "https://odysee.com/$/embed/@canal:a/video:b")
    assert "allow-top-navigation" not in page.locator("iframe").get_attribute("sandbox")
    ok("YouTube, Odysee, troca de episódio e iframe em sandbox")
    page.evaluate("window.__equinoxBack()")
    expect(page.locator(".card", has_text="Série Teste")).to_be_visible(); ok("botão voltar")

    card(page, "Espelho Nostr")
    expect(page.get_by_text("Publicado por Autor Teste")).to_be_visible()
    donate = page.get_by_role("button", name="Doar bitcoin para quem publicou")
    expect(page.get_by_text("autor@carteira.example")).to_be_hidden()
    donate.click(); expect(page.get_by_text("autor@carteira.example")).to_be_visible()
    page.screenshot(path=SHOTS / "12-doar-autor.png", full_page=True)
    page.get_by_role("button", name="Copiar endereço").click()
    expect(page.locator("#toast")).to_have_text("Endereço copiado.")
    assert page.evaluate("navigator.clipboard.readText()") == "autor@carteira.example"
    page.evaluate("window.__equinoxBack()")
    ok("doação ao autor com o endereço do perfil")

    card(page, "Anime Direto"); playing(page)
    page.screenshot(path=SHOTS / "3-player.png")
    page.get_by_role("button", name="YouTube", exact=True).click()
    expect(page.locator("video")).to_have_count(0); expect(page.locator("iframe")).to_have_count(1)
    ok("arquivo direto do pomf2 carrega e a troca de fonte funciona")
    page.get_by_role("button", name="☆ Minha lista").click()
    nav(page, "Minha lista"); expect(page.locator(".card", has_text="Anime Direto")).to_be_visible()
    page.get_by_role("button", name="Salvar no Nostr").click()
    expect(page.locator("#toast")).to_contain_text("Lista salva")
    assert published[-1]["kind"] == 30003 and node("verify", json.dumps(published[-1])); ok("minha lista local e cópia NIP-51 assinada")

    nav(page, "Início"); card(page, "Filme do Arquivo"); playing(page)
    expect(page.locator(".files button")).to_have_count(2)
    page.locator(".files button", has_text="ep2").click(); playing(page)
    assert page.locator("video").get_attribute("src").endswith("/item-teste/ep2.webm"); ok("Internet Archive: arquivos resolvidos e tocando")

    nav(page, "Início"); card(page, "Espelho Nostr")
    expect(page.locator(".player-msg")).to_contain_text("Não foi possível tocar"); ok("link fora do ar mostra erro legível")

    nav(page, "Início")
    expect(page.locator(".card", has_text="Post Kinostr")).to_have_count(1)
    expect(page.locator(".card", has_text="Post Marcado")).to_have_count(1)
    for hidden in ("Kinostr sem imagem", "Post Adulto", "NIP-71 Alheio"):
        expect(page.get_by_text(hidden)).to_have_count(0)
    ok("seleção: #kinostr com imagem e vídeo, marcadores, filtro adulto")
    tabs = page.locator("#app > div > .chips").first.locator("button")
    expect(tabs).to_have_text(["Tudo", "Filmes", "Séries", "Anime", "Animação", "Documentário", "Internet", "Clássicos"])
    for name in ("Documentário", "Internet", "Clássicos"):
        page.get_by_role("button", name=name, exact=True).click()
        expect(page.locator(".card", has_text="Clássico do Acervo")).to_be_visible()
    expect(page.get_by_role("button", name="Animação clássica")).to_be_visible()
    expect(tabs.filter(has_text="Clássicos")).to_be_in_viewport(ratio=0.9)
    page.screenshot(path=SHOTS / "9-classicos.png")
    ok("seções Documentário, Internet e Clássicos")

    def choose_language(label):
        nav(page, "Ajustes"); page.get_by_label("Idioma do conteúdo").select_option(label=label); nav(page, "Início")
    nav(page, "Ajustes")
    expect(page.get_by_label("Idioma do conteúdo").locator("option").first).to_have_text("Geral")
    page.screenshot(path=SHOTS / "10-ajustes-idioma.png", full_page=True)
    choose_language("Português")
    expect(page.get_by_text("Filtro de idioma ativo: Português")).to_be_visible()
    for shown in ("Comédia PT-BR", "Mudo Universal"):
        expect(page.locator(".card", has_text=shown)).to_have_count(1)
    for hidden in ("Série Teste", "Post Kinostr", "Anime Direto"):
        expect(page.locator(".card", has_text=hidden)).to_have_count(0)
    page.screenshot(path=SHOTS / "11-filtro-portugues.png")
    page.get_by_role("button", name="Internet", exact=True).click()
    expect(page.get_by_text("Nada encontrado no Internet Archive neste idioma.")).to_be_visible()
    assert "language%3A%28por+OR+pt" in [u for u in requested if "advancedsearch" in u][-1]
    nav(page, "Minha lista"); expect(page.locator(".card", has_text="Anime Direto")).to_be_visible()
    assert page.evaluate("Object.values(localStorage).includes(JSON.stringify('pt'))")
    choose_language("Geral")
    expect(page.locator(".card", has_text="Série Teste")).to_have_count(1)
    page.get_by_role("button", name="Internet", exact=True).click()
    expect(page.locator(".card", has_text="Clássico do Acervo")).to_be_visible()
    ok("filtro por idioma: termos, universal, Internet Archive, Minha lista e volta ao Geral")

    nav(page, "Buscar"); page.get_by_label("Buscar", exact=True).fill("serie")
    expect(page.locator(".card", has_text="Série Teste")).to_be_visible(); ok("busca sem acento")

    nav(page, "Publicar")
    page.get_by_label("Título").fill("Meu Curta")
    page.get_by_label("Links do vídeo").fill("https://example.com/pagina")
    expect(page.locator(".detected .bad")).to_have_count(1)
    page.get_by_label("Links do vídeo").fill("https://video.nostr.build/curta.webm")
    expect(page.locator(".detected .ok")).to_have_text("✓ 1. Nostr (preferido)")
    expect(page.get_by_label("Conteúdo autoral")).not_to_be_checked()
    page.get_by_label("Conteúdo autoral").check()
    page.get_by_label("Sinopse").fill("Um curta de teste.")
    page.screenshot(path=SHOTS / "4-publicar.png")
    page.get_by_role("button", name="Publicar", exact=True).and_(page.locator("[type=submit]")).click()
    expect(page.locator("h2.title")).to_have_text("Meu Curta")
    expect(page.locator(".description .seal")).to_be_visible()
    first_event = published[-1]
    page.locator(".seal").click()
    expect(page.locator("#toast")).to_contain_text("Declaração de quem publicou")
    page.screenshot(path=SHOTS / "6-selo.png")
    assert ["free-content", "self-declared"] in published[-1]["tags"]
    ev = published[-1]
    assert ev["kind"] == 34235 and ev["pubkey"] == fx["pubkey"] and node("verify", json.dumps(ev)); ok("publicação NIP-71 assinada com nsec")

    # ---------- naddr, link e edição ----------
    clipboard = lambda: page.evaluate("navigator.clipboard.readText()")
    page.get_by_role("button", name="Copiar naddr").click()
    expect(page.locator("#toast")).to_have_text("naddr copiado.")
    naddr = clipboard(); assert naddr.startswith("naddr1"), naddr
    page.get_by_role("button", name="Copiar link").click()
    expect(page.locator("#toast")).to_have_text("Link copiado.")
    assert clipboard() == "https://njump.me/" + naddr; ok("copiar naddr e link")

    page.get_by_role("button", name="Editar", exact=True).click()
    expect(page.get_by_label("Título")).to_have_value("Meu Curta")
    expect(page.get_by_label("Sinopse")).to_have_value("Um curta de teste.")
    expect(page.get_by_label("Conteúdo autoral")).to_be_checked()
    page.get_by_label("Título").fill("Meu Curta Editado")
    page.get_by_label("Idioma", exact=True).select_option("other")
    page.get_by_label("Qual idioma?").fill("Tupi")
    page.get_by_label("Links do vídeo").fill("https://video.nostr.build/curta.webm\nhttps://pomf2.lain.la/f/teste.webm\nhttps://youtu.be/dQw4w9WgXcQ")
    page.get_by_role("button", name="Tornar o link 2 preferido").click()
    expect(page.locator(".detected li").first).to_contain_text("1. pomf (preferido)")
    page.get_by_label("Link da fonte original").fill("https://exemplo.org/obra")
    page.screenshot(path=SHOTS / "7-editar.png", full_page=True)
    page.get_by_role("button", name="Salvar alterações").click()
    expect(page.locator("h2.title")).to_have_text("Meu Curta Editado")
    expect(page.get_by_text("Idioma: Tupi")).to_be_visible()
    edited = published[-1]
    d = lambda ev: [t[1] for t in ev["tags"] if t[0] == "d"]
    assert d(edited) == d(first_event) and edited["created_at"] > first_event["created_at"] and node("verify", json.dumps(edited))
    chips = page.locator(".player .chips button")
    expect(chips).to_have_text(["pomf", "Nostr", "YouTube"])
    playing(page); assert "pomf2.lain.la" in page.locator("video").get_attribute("src")
    chips.nth(2).click(); expect(page.locator("iframe")).to_have_count(1)
    chips.nth(1).click(); playing(page); assert "nostr.build" in page.locator("video").get_attribute("src")
    chips.nth(0).click(); playing(page)
    with context.expect_page() as popup:
        page.get_by_role("button", name="Abrir na fonte original").click()
    popup.value.close()
    assert "https://exemplo.org/obra" in requested
    page.screenshot(path=SHOTS / "8-editado.png", full_page=True)
    page.get_by_role("button", name="Copiar naddr").click(); expect(page.locator("#toast")).to_have_text("naddr copiado.")
    assert clipboard().startswith("naddr1")
    ok("edição no mesmo endereço, fonte preferida, troca de fontes, idioma e link original")
    page.evaluate("window.__equinoxBack()")
    expect(page.locator(".card", has_text="Meu Curta Editado")).to_have_count(1)
    expect(page.get_by_text("Meu Curta", exact=True)).to_have_count(0)
    card(page, "Meu Curta Editado")
    page.get_by_role("button", name="Excluir publicação").click()
    page.get_by_role("button", name="Toque de novo para excluir").click()
    expect(page.locator("#toast")).to_contain_text("exclusão enviado")
    assert published[-1]["kind"] == 5; ok("exclusão NIP-09")

    nav(page, "Ajustes"); page.screenshot(path=SHOTS / "5-ajustes.png")
    page.get_by_role("button", name="Editar dados da conta").click()
    expect(page.get_by_text("Nenhum perfil foi encontrado")).to_be_visible()
    page.get_by_label("Nome de exibição").fill("Pessoa Teste")
    page.get_by_label("Endereço Lightning").fill("sem-arroba")
    before = len(published)
    page.get_by_role("button", name="Salvar perfil").click()
    page.get_by_role("button", name="Toque de novo para criar o perfil").click()
    expect(page.locator("#toast")).to_contain_text("Endereço Lightning inválido"); assert len(published) == before
    page.get_by_label("Endereço Lightning").fill("pessoa@carteira.example")
    page.screenshot(path=SHOTS / "13-perfil.png", full_page=True)
    page.locator("form [type=submit]").click()
    expect(page.locator("#toast")).to_contain_text("Perfil salvo")
    profile = published[-1]
    assert profile["kind"] == 0 and node("verify", json.dumps(profile))
    assert json.loads(profile["content"]) == {"display_name": "Pessoa Teste", "lud16": "pessoa@carteira.example"}
    page.get_by_role("button", name="Editar dados da conta").click()
    expect(page.get_by_label("Nome de exibição")).to_have_value("Pessoa Teste")
    expect(page.get_by_text("Nenhum perfil foi encontrado")).to_have_count(0)
    page.get_by_label("Sobre").fill("Bio de teste.")
    page.get_by_role("button", name="Salvar perfil").click()
    expect(page.locator("#toast")).to_contain_text("Perfil salvo")
    assert json.loads(published[-1]["content"])["about"] == "Bio de teste." and published[-1]["created_at"] > profile["created_at"]
    ok("dados da conta: aviso de perfil não encontrado, validação, criação e edição do kind 0")
    nav(page, "Ajustes")
    page.get_by_label("Novo relay").fill("http://inseguro.com"); page.get_by_role("button", name="Adicionar").click()
    expect(page.locator("#toast")).to_contain_text("wss://")
    page.get_by_role("button", name="Sair e apagar").click()
    expect(page.get_by_role("button", name="Entrar com Amber")).to_be_visible(); ok("relay inseguro recusado e logout")
    context.close()

    # ---------- Sessão com Amber (ponte simulada) ----------
    mode = {"reject": False, "pubkey": fx["pubkey"]}
    def amber_init(page):
        page.expose_function("fakeSign", lambda raw: json.dumps(node("sign", raw, fx["secret"])))
        page.expose_function("rejecting", lambda: mode["reject"])
        page.add_init_script("""
          const reply = (r) => setTimeout(() => window.__equinoxSignerResult(r), 20);
          const check = (t) => { if (t !== 'token-de-teste') throw new Error('token'); };
          window.EquinoxNative = {
            signerAvailable: (t) => (check(t), true),
            signerGetPublicKey: (t, id) => { check(t); reply({ id, result: '%s', package: 'com.greenart7c3.nostrsigner' }); },
            signerSignEvent: async (t, id, json) => { check(t); reply(await window.rejecting() ? { id, error: 'Pedido recusado no signer.' } : { id, event: await window.fakeSign(json) }); },
            loadSession: (t) => (check(t), sessionStorage.getItem('s')),
            saveSession: (t, v) => (check(t), sessionStorage.setItem('s', v), true),
            clearSession: (t) => (check(t), sessionStorage.removeItem('s')),
            setSecureScreen: (t) => check(t), openExternal: (t, url) => (check(t), window.calls.push(['external', url])),
            openSigner: (t) => (check(t), window.calls.push(['signer']), true),
            copyText: (t, text) => (check(t), window.calls.push(['copy', text]), true),
            openLightning: (t, target) => (check(t), window.calls.push(['lightning', target]), window.hasWallet),
          };
          window.calls = []; window.hasWallet = true;""" % mode["pubkey"])
    context, page = start(browser, amber_init)
    page.get_by_role("button", name="Entrar com Amber").click()
    expect(page.locator(".card", has_text="Anime Direto")).to_be_visible()
    assert "nsec" not in page.evaluate("sessionStorage.getItem('s')").replace('"nsec"', "")
    page.reload(); expect(page.locator(".card", has_text="Anime Direto")).to_be_visible(); ok("login Amber e sessão restaurada")
    nav(page, "Publicar")
    page.get_by_label("Título").fill("Via Amber")
    page.get_by_label("Links do vídeo").fill("https://youtu.be/dQw4w9WgXcQ")
    mode["reject"] = True; before = len(published)
    page.locator("form [type=submit]").click()
    expect(page.locator("#toast")).to_contain_text("recusado"); assert len(published) == before
    mode["reject"] = False
    page.locator("form [type=submit]").click()
    expect(page.locator("h2.title")).to_have_text("Via Amber")
    expect(page.locator(".seal")).to_have_count(0)
    assert not any(t[0] == "free-content" for t in published[-1]["tags"]); ok("publicação sem marcar a caixa sai sem selo")
    assert node("verify", json.dumps(published[-1])); ok("assinatura via ponte Amber: recusa e aprovação")
    nav(page, "Ajustes")
    expect(page.get_by_text("equinox@libernet.app")).to_be_hidden()
    page.get_by_role("button", name="Doar para o Equinox").click()
    page.get_by_role("button", name="Abrir carteira Lightning").click()
    assert page.evaluate("window.calls.at(-1)") == ["lightning", "equinox@libernet.app"]
    page.evaluate("window.hasWallet = false")
    page.get_by_role("button", name="Abrir carteira Lightning").click()
    expect(page.locator("#toast")).to_contain_text("Nenhuma carteira Lightning")
    page.get_by_role("button", name="Código-fonte no GitHub").click()
    assert page.evaluate("window.calls.at(-1)") == ["external", "https://github.com/newrizen/equinox"]
    assert page.locator("#app > div > :last-child").inner_text() == "https://github.com/newrizen/equinox"
    page.screenshot(path=SHOTS / "14-ajustes-final.png", full_page=True)
    ok("doação ao Equinox, carteira ausente e link do repositório no fim dos Ajustes")
    context.close()

    # ---------- Conta nova criada no Amber ----------
    mode["pubkey"] = fx["newcomer"]
    context, page = start(browser, amber_init)
    page.get_by_role("button", name="Criar conta com Amber").click()
    expect(page.get_by_text("Há um signer Nostr instalado")).to_be_visible()
    page.get_by_role("button", name="Abrir o Amber").click()
    assert page.evaluate("window.calls.at(-1)") == ["signer"]
    page.screenshot(path=SHOTS / "15-criar-conta.png", full_page=True)
    page.get_by_role("button", name="Entrar com a conta nova").click()
    expect(page.get_by_text("Nenhum perfil foi encontrado")).to_be_visible(timeout=10000)
    ok("conta nova: passo a passo, abrir o Amber, entrar e cair no perfil")
    context.close()

    # ---------- Inglês é o padrão ----------
    context, page = start(browser, ui=None)
    expect(page.get_by_role("button", name="Sign in with Amber")).to_be_visible()
    assert page.evaluate("document.documentElement.lang") == "en"
    page.screenshot(path=SHOTS / "16-login-en.png")
    page.get_by_role("button", name="Create account with Amber").click()
    expect(page.get_by_text("Amber was not found")).to_be_visible()
    page.get_by_role("button", name="Open Amber").click()
    expect(page.locator("#toast")).to_have_text("Amber only works in the Android app.")
    page.get_by_role("button", name="Back").click()
    page.get_by_role("button", name="Browse without signing in").click()
    expect(page.locator("#nav button")).to_contain_text(["Home", "Search", "Publish", "My list", "Settings"])
    expect(page.locator("#app > div > .chips").first.locator("button")).to_have_text(
        ["All", "Movies", "Series", "Anime", "Animation", "Documentary", "Internet", "Classics"])
    card(page, "Espelho Nostr")
    expect(page.get_by_text("Published by Autor Teste")).to_be_visible()
    expect(page.get_by_role("button", name="Donate bitcoin to the publisher")).to_be_visible()
    expect(page.get_by_role("button", name="Open at the original source")).to_be_visible()
    page.screenshot(path=SHOTS / "17-video-en.png", full_page=True)
    nav(page, "My list"); expect(page.locator("h1")).to_have_text("My list")
    nav(page, "Publish"); expect(page.get_by_role("button", name="Sign in")).to_be_visible()
    nav(page, "Search"); expect(page.get_by_role("button", name="Also search the Internet Archive")).to_be_visible()
    nav(page, "Settings")
    labels = page.locator("#app label:has(select)")
    expect(labels).to_have_count(2)
    assert [labels.nth(i).locator("select").get_attribute("aria-label") for i in range(2)] == ["App language", "Content language"]
    expect(page.get_by_label("App language").locator("option")).to_have_text(["English", "Português"])
    expect(page.get_by_label("Content language").locator("option").first).to_have_text("All languages")
    page.screenshot(path=SHOTS / "18-ajustes-en.png", full_page=True)
    page.get_by_label("App language").select_option("pt")
    expect(page.locator("h1")).to_have_text("Ajustes")
    expect(page.locator("#nav button").first).to_contain_text("Início")
    page.reload(); expect(page.get_by_role("button", name="Entrar com Amber")).to_be_visible()
    ok("inglês por padrão, seletor antes do filtro de conteúdo e português persistente")
    context.close()

    # ---------- Visitante ----------
    context, page = start(browser)
    page.get_by_role("button", name="Explorar sem entrar").click()
    expect(page.locator(".card", has_text="Anime Direto")).to_be_visible()
    nav(page, "Publicar"); expect(page.get_by_role("button", name="Fazer login")).to_be_visible(); ok("modo visitante")
    context.close()
    browser.close()

assert not errors, errors
print("\nTodos os fluxos passaram. Capturas em build/screenshots/")
