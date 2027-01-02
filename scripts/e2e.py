"""Teste de ponta a ponta da interface no Chromium, com relays, sites de vídeo e ponte Android simulados.

Não substitui o teste em aparelho: não exercita o código Java (o envio é testado em test/transport.test.mjs) nem os players reais.
Uso: npm run web && npm run test:ui   (requer playwright e ffmpeg)
"""
import re, json, urllib.parse, re, subprocess, tempfile, time
EQUINOX_PUB = "e7e6402672d6aee4f99cc11312f30cac80265696fd71fec535141659b2d7d1ba"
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
injected = [fx["profile"]]  # perfis extras servidos pelo relé simulado
clip = Path(tempfile.mkdtemp()) / "clip.webm"
subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=10",
                "-t", "3", "-c:v", "libvpx", str(clip)], check=True)
published, requested, errors, sent, uploads, lnurl_calls = [], [], [], [], [], []
images = {}
for key, spec in {"capa": "gradients=s=600x200:c0=0x40306f:c1=0xffb347", "foto": "color=c=0x2a9d8f:s=96x96"}.items():
    out = clip.parent / f"{key}.png"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", spec, "-frames:v", "1", str(out)], check=True)
    images[key] = out.read_bytes()

live = []   # assinaturas abertas: (socket, id, filtros), para repassar na hora os eventos efêmeros do receptor

def matches(f, ev):
    if "kinds" in f and ev["kind"] not in f["kinds"]: return False
    if "authors" in f and ev["pubkey"] not in f["authors"]: return False
    return not any(k.startswith("#") and not any(t[0] == k[1:] and len(t) > 1 and t[1] in v for t in ev["tags"]) for k, v in f.items())

def relay(ws):
    def on_message(raw):
        sent.append(raw)
        msg = json.loads(raw)
        if msg[0] == "REQ":
            sub, filters = msg[1], msg[2:]
            live.append((ws, sub, filters))
            for ev in fx["events"] + published + injected:
                for f in filters:
                    if "search" in f and f["search"].lower() not in ev["content"].lower(): continue
                    if "kinds" in f and ev["kind"] not in f["kinds"]: continue
                    if "authors" in f and ev["pubkey"] not in f["authors"]: continue
                    if "ids" in f and ev["id"] not in f["ids"]: continue
                    if any(k.startswith("#") and not any(t[0] == k[1:] and len(t) > 1 and t[1] in v for t in ev["tags"])
                           for k, v in f.items()): continue
                    ws.send(json.dumps(["EVENT", sub, ev])); break
            ws.send(json.dumps(["EOSE", sub]))
        elif msg[0] == "CLOSE":
            live[:] = [x for x in live if not (x[0] is ws and x[1] == msg[1])]
        elif msg[0] == "EVENT":
            ev = msg[1]
            if ev["kind"] != 21777: published.append(ev)   # efêmero: não fica guardado, só é repassado
            else:
                for other, sub, filters in list(live):
                    if any(matches(f, ev) for f in filters):
                        try: other.send(json.dumps(["EVENT", sub, ev]))
                        except Exception: pass
            if ev["kind"] == 30777: published.append(ev)
            ws.send(json.dumps(["OK", ev["id"], True, ""]))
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
    if url == "https://traduz.example/translate":
        if r.request.method == "OPTIONS":
            return r.fulfill(status=204, headers={**cors, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "POST"})
        q = json.loads(r.request.post_data)
        return r.fulfill(json={"translatedText": f"[{q['target']}] {q['q']}"}, headers=cors)
    if url == "https://img.example/clip.webm":
        return r.fulfill(body=clip.read_bytes(), content_type="video/webm", headers=cors)
    if url.startswith("https://img.example/"):
        return r.fulfill(body=images["capa" if "capa" in url else "foto"], content_type="image/png", headers=cors)
    if url.startswith("https://autor.example/.well-known/nostr.json"):
        return r.fulfill(json={"names": {"autor": fx["author"]["pubkey"]}}, headers=cors)
    if url == "https://carteira.example/.well-known/lnurlp/autor":
        return r.fulfill(json={"tag": "payRequest", "callback": "https://carteira.example/cb", "minSendable": 1000, "maxSendable": 100000000, "allowsNostr": True, "nostrPubkey": fx["service"]}, headers=cors)
    if url == "https://carteira.example/.well-known/lnurlp/eumesmo":
        return r.fulfill(json={"tag": "payRequest", "callback": "https://carteira.example/cb", "minSendable": 1000, "maxSendable": 100000000, "commentAllowed": 100}, headers=cors)
    if url == "https://blitzwalletapp.com/.well-known/lnurlp/equinox":
        return r.fulfill(json={"tag": "payRequest", "callback": "https://blitzwalletapp.com/cb", "minSendable": 1000, "maxSendable": 100000000, "allowsNostr": True, "nostrPubkey": "a" * 64}, headers=cors)
    if url.startswith("https://carteira.example/cb?"):
        query = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        lnurl_calls.append(query)
        return r.fulfill(json={"pr": f"lnbc{int(query['amount'][0]) // 100}n1" + "q" * 60, "verify": "https://carteira.example/verify/abc"}, headers=cors)
    if url == "https://carteira.example/verify/abc":
        return r.fulfill(json={"settled": False}, headers=cors)
    if url.startswith("https://blitzwalletapp.com/cb?"):
        query = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        lnurl_calls.append(query)
        return r.fulfill(json={"pr": f"lnbc{int(query['amount'][0]) // 100}n1" + "q" * 60}, headers=cors)
    if url == "https://gcc.anondrop.net/upload":
        uploads.append({"headers": r.request.headers, "body": r.request.post_data_buffer, "method": r.request.method})
        return r.fulfill(json={"url": "https://gcc.anondrop.net/f/enviado123"}, headers=cors)
    if url == "https://pomf2.lain.la/upload.php":
        uploads.append({"headers": r.request.headers, "body": r.request.post_data_buffer, "method": r.request.method})
        return r.fulfill(json={"success": True, "files": [{"url": "https://pomf2.lain.la/f/enviado.webm"}]}, headers=cors)
    if url == "https://blossom.band/upload":
        if r.request.method == "OPTIONS": return r.fulfill(status=204, headers=cors)
        if r.request.method == "HEAD": return r.fulfill(status=200, headers=cors)
        uploads.append({"headers": r.request.headers, "body": r.request.post_data_buffer, "method": r.request.method})
        sha = r.request.headers["x-sha-256"]
        extension = "jpg" if r.request.headers["content-type"] == "image/jpeg" else "webm"
        return r.fulfill(json={"url": f"https://blossom.band/{sha}.{extension}", "sha256": sha}, headers=cors)
    if url.startswith("https://blossom.band/") and url.endswith(".jpg"):
        return r.fulfill(body=images["foto"], content_type="image/png", headers=cors)
    if url.startswith("https://media.libernet.app/"): return r.abort()
    if "quebrado.webm" in url: return r.fulfill(status=404)
    if url.endswith(".webm"): return r.fulfill(body=clip.read_bytes(), content_type="video/webm", headers=cors)
    if any(h in url for h in ("youtube.com/embed", "odysee.com/$/embed", "archive.org/embed",
                              "player.vimeo.com/video", "dailymotion.com/embed", "ok.ru/videoembed")):
        return r.fulfill(body="<body style='background:#222;color:#999;font:14px sans-serif;text-align:center;padding-top:80px'>player externo (simulado)", content_type="text/html")
    return r.abort()

def start(browser, init=None, ui="pt", locale=None):
    context = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, **({"locale": locale} if locale else {}))
    context.grant_permissions(["clipboard-read", "clipboard-write"], origin=ORIGIN)
    context.route("**/*", route)
    context.route_web_socket("**/*", relay)
    page = context.new_page()
    page.on("pageerror", lambda e: (print("PAGEERROR", str(e)[:300]), errors.append(str(e))))
    page.on("console", lambda m: m.type == "error" and "Content Security Policy" in m.text and errors.append(m.text))
    if init: init(page)
    # ui=None testa o padrão do app (inglês); "pt" simula quem já escolheu português.
    if ui: page.add_init_script("""try { if (localStorage.getItem('equinox:uiLanguage') === null)
        localStorage.setItem('equinox:uiLanguage', '"%s"'); } catch {}""" % ui)
    page.goto(f"{ORIGIN}/index.html")
    return context, page

def stop_cast(page):
    """'Parar transmissão' pede um segundo toque: o primeiro deixa o botão vermelho."""
    button = page.locator(".cast-row > .btn").last
    expect(button).to_have_text("Parar transmissão")
    button.click()
    assert "danger" in button.get_attribute("class"), "o primeiro toque só deixa o botão vermelho"
    expect(page.get_by_role("button", name="Clique para parar")).to_be_visible()
    expect(page.locator(".cast-bar")).to_be_visible()
    button.click()


def ok(text): print("✓", text)
SETTINGS_CHECKED = []
def use_translation(page):
    # A configuração feita em Ajustes pode ter sido limpa por outro passo: garante a instância de teste.
    page.evaluate("localStorage.setItem('equinox:translation', JSON.stringify({provider: 'libre', libre: {url: 'https://traduz.example', key: ''}, lingva: {url: ''}}))")
TRANSLATION_SET = []
def nav(page, name):
    page.locator("#nav button", has_text=name).click()
    if name in ("Ajustes", "Settings"):
        expect(page.locator("h1")).to_have_text(name)
        toggles = page.locator(".fold-toggle")
        if not SETTINGS_CHECKED:
            # Conteúdo, Relays, Carteira (e Receptor, no Android) começam fechados.
            SETTINGS_CHECKED.append(1)
            assert toggles.count() >= 3, toggles.count()
            assert all(toggles.nth(i).get_attribute("aria-expanded") == "false" for i in range(toggles.count()))
            if name == "Ajustes": assert [toggles.nth(i).inner_text().strip() for i in range(4)] == ["Conteúdo", "Relays", "Tradução", "Carteira Lightning (NWC)"], toggles.all_inner_texts()
            expect(page.locator(".relays")).to_have_count(0)
        for i in range(toggles.count()):
            if toggles.nth(i).get_attribute("aria-expanded") == "false": toggles.nth(i).click()
        if not TRANSLATION_SET and name == "Ajustes":
            # Tradução: dois serviços (Lingva avisa que usa o Google) e uma instância própria do LibreTranslate.
            TRANSLATION_SET.append(1)
            service = page.get_by_label("Serviço de tradução")
            expect(service.locator("option")).to_have_text(["LibreTranslate", "Lingva (usa google)"])
            service.select_option("lingva"); service.select_option("libre")
            box = page.get_by_label("Instância do LibreTranslate")
            box.fill("http://inseguro.example"); box.press("Tab")
            box.fill("https://traduz.example/"); box.press("Tab")
            saved = json.loads(page.evaluate("localStorage.getItem('equinox:translation')"))
            assert saved["provider"] == "libre" and saved["libre"]["url"] == "https://traduz.example", saved
def card(page, title): page.locator(".card", has_text=title).first.click()
def no_dialog(page):
    try: expect(page.get_by_role("dialog")).to_have_count(0)
    except AssertionError: raise AssertionError("janela inesperada: " + page.get_by_role("dialog").first.inner_text())
def leave_yes(page):
    """Confirma a pergunta de sair da publicação, se ela aparecer."""
    if page.get_by_role("dialog").count(): page.get_by_role("dialog").get_by_role("button", name="Sim").click()
def close_dock(page):
    page.wait_for_timeout(150)
    if page.locator('#dock.strip .dock-close, #dock.window .dock-close').count(): page.locator('.dock-close').click()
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
    expect(page.locator(".card", has_text="Série Teste").first).to_contain_text("2 episódios")
    expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible()
    expect(page.get_by_text("ADULTO ESCONDIDO")).to_have_count(0)
    page.wait_for_timeout(600)
    assert not page.evaluate("window.pwned"), "XSS"
    assert fx["nsec"] not in page.evaluate("JSON.stringify(localStorage)")
    ok("login, catálogo, séries agrupadas, adulto oculto, HTML hostil inerte, nsec fora do localStorage")
    page.screenshot(path=SHOTS / "2-inicio.png")

    card(page, "Série Teste")
    expect(page.locator("iframe")).to_have_attribute("src", "https://www.youtube.com/embed/dQw4w9WgXcQ?playsinline=1&rel=0")
    page.get_by_role("button", name="T1E2 · Segundo").click()
    expect(page.locator("iframe")).to_have_attribute("src", "https://odysee.com/$/embed/@canal:a/video:b")
    assert "allow-top-navigation" not in page.locator("iframe").get_attribute("sandbox")
    ok("YouTube, Odysee, troca de episódio e iframe em sandbox")
    page.evaluate("window.__equinoxBack()")
    expect(page.locator(".card", has_text="Série Teste").first).to_be_visible(); ok("botão voltar")

    card(page, "Espelho Nostr")
    expect(page.locator(".publisher")).to_contain_text("Publicado por:"); expect(page.locator(".publisher")).to_contain_text("Autor Teste")
    expect(page.locator(".publisher-row .btn")).to_have_text("Seguir")
    donate = page.get_by_role("button", name="Engajar")
    expect(page.get_by_text("autor@carteira.example")).to_be_hidden()
    donate.click(); expect(page.get_by_text("autor@carteira.example")).to_be_visible()
    # Linhas de largura igual, todas na largura da coluna (a mesma da caixa de comentário): [Favoritar][Compartilhar] e [ID da nota][Naddr][Link].
    box = lambda loc: loc.bounding_box()
    lista = box(page.get_by_role("button", name="Favoritar").first); share = box(page.get_by_role("button", name="Compartilhar"))
    assert abs(lista["y"] - share["y"]) < 2 and share["x"] > lista["x"] and abs(lista["width"] - share["width"]) < 2, (lista, share)
    column = box(page.locator(".social"))
    assert abs(lista["x"] - column["x"]) < 2 and abs(share["x"] + share["width"] - (column["x"] + column["width"])) < 2, (lista, share, column)
    ys = [box(page.locator(".copies .btn").nth(i)) for i in range(3)]
    assert len({round(b["y"]) for b in ys}) == 1 and ys[0]["y"] > lista["y"], ys
    assert max(b["width"] for b in ys) - min(b["width"] for b in ys) < 2 and abs(ys[0]["x"] - column["x"]) < 2 and abs(ys[2]["x"] + ys[2]["width"] - (column["x"] + column["width"])) < 2, ys
    assert page.locator(".copies .btn svg.ico-copy").count() == 3 and page.locator(".copies .btn").all_inner_texts() == ["Note ID", "Naddr", "Link"]
    assert "Copiar" not in page.locator(".copies").inner_text()
    # Zaps: até 3 miniaturas e o total à esquerda de "Doar bitcoin"; a lista soma por doador, do maior para o menor; recibo de outro serviço não conta.
    zaps = page.locator("button.zaps")
    expect(zaps).to_contain_text("870")
    assert zaps.locator(".avatar").count() == 3
    zb = box(zaps); db = box(donate)
    assert abs(zb["y"] - db["y"]) < 2 and zb["x"] < db["x"], (zb, db)
    zaps.click()
    rows = page.locator(".zap-donor")
    expect(rows).to_have_count(4)
    assert [r.split()[-1] for r in rows.all_inner_texts()] == ["500", "300", "50", "20"], rows.all_inner_texts()
    expect(rows.first).to_contain_text("Fã Número Um")
    page.locator(".social").first.screenshot(path=SHOTS / "27-zaps.png")
    ok("zaps: total, 3 miniaturas, lista somada por doador em ordem decrescente")
    # "Doar bitcoin" (Engajar) fica acima de "Reagir", no mesmo formato.
    react = box(page.locator("button.chip.react", has_text="Reagir").first); donate_box = box(donate)
    assert donate_box["y"] < react["y"] and abs(donate_box["height"] - react["height"]) < 2, (react, donate_box)
    assert "chip react" in donate.evaluate("(e) => e.className")
    expect(page.get_by_role("button", name="Abrir na Fonte")).to_be_visible()
    expect(page.get_by_role("button", name="Link Oficial")).to_have_count(0)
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
    page.get_by_role("button", name="☆ Favoritar").click()
    nav(page, "Favoritos"); expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible()
    def list_sent(d):
        for _ in range(60):
            found = [e for e in published if e["kind"] == 30003 and ["d", d] in e["tags"]]
            if found: return found[-1]
            page.wait_for_timeout(100)
        raise AssertionError(f"lista {d} não foi publicada; toast={page.locator('#toast').inner_text()!r} meta={page.evaluate('JSON.stringify(Object.entries(localStorage).filter(([k]) => k.includes(\"mylist\")))')}")
    # Salva sozinha, em privado: só o identificador fica aberto e o conteúdo é cifrado (NIP-44).
    private = list_sent("equinox-lista-privada")
    assert private["tags"] == [["d", "equinox-lista-privada"]] and private["content"] and "Anime" not in private["content"] and node("verify", json.dumps(private))
    assert not [e for e in published if e["kind"] == 30003 and ["d", "equinox-lista"] in e["tags"]], "a cópia pública só sai quando pedida"
    expect(page.get_by_role("button", name="Restaurar do Nostr")).to_have_count(0)
    page.get_by_role("button", name="Publicar no Nostr").click()
    expect(page.locator("#toast")).to_contain_text("Lista publicada")
    public = list_sent("equinox-lista")
    assert any(t[0] in "aer" for t in public["tags"]) and public["content"] == "" and node("verify", json.dumps(public)); ok("favoritos: salva em privado sozinha e cópia pública só ao publicar")

    # Restaura sozinha: apaga a cópia local e reabre a tela.
    page.evaluate("Object.keys(localStorage).filter((k) => k.startsWith('equinox:mylist:')).forEach((k) => localStorage.setItem(k, '[]'))")
    page.evaluate("Object.keys(localStorage).filter((k) => k.startsWith('equinox:mylistmeta:')).forEach((k) => localStorage.removeItem(k))")
    nav(page, "Início"); nav(page, "Favoritos")
    expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible(timeout=15000)
    ok("favoritos restaura sozinha do Nostr")

    # ✕ retira da lista e a cópia privada é atualizada.
    before = len([e for e in published if e["kind"] == 30003 and ["d", "equinox-lista-privada"] in e["tags"]])
    page.locator(".card.saved", has_text="Anime Direto").first.get_by_role("button", name="Retirar dos favoritos").click()
    expect(page.locator(".card.saved", has_text="Anime Direto")).to_have_count(0)
    for _ in range(60):
        if len([e for e in published if e["kind"] == 30003 and ["d", "equinox-lista-privada"] in e["tags"]]) > before: break
        page.wait_for_timeout(100)
    else: raise AssertionError("remoção não foi enviada")
    ok("botão ✕ retira da lista e sincroniza")
    # Volta o título à lista para os testes seguintes.
    nav(page, "Início"); card(page, "Anime Direto")
    page.get_by_role("button", name="☆ Favoritar").click()
    nav(page, "Favoritos"); expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible()

    # ---------- Início: nome em maiúsculas; logo/nome e puxar para baixo atualizam ----------
    nav(page, "Início")
    expect(page.locator(".brand-name")).to_have_css("text-transform", "uppercase")
    assert page.locator(".brand-name").evaluate("e => getComputedStyle(e.querySelector('span')).textTransform") == "uppercase"
    page.evaluate("window.scrollTo(0, 400)")
    page.locator(".brand-btn img").click()
    expect(page.locator("#toast")).to_contain_text("Atualizando"); [page.wait_for_timeout(100) for _ in range(30) if page.evaluate("window.scrollY") >= 5]; assert page.evaluate("window.scrollY") < 5
    page.wait_for_timeout(3000)
    page.locator(".brand-btn span").click(); expect(page.locator("#toast")).to_contain_text("Atualizando")
    def touch(kind, y):
        page.evaluate("""([kind, y]) => { const t = new Touch({ identifier: 1, target: document.body, clientX: 200, clientY: y });
          document.dispatchEvent(new TouchEvent(kind, { touches: kind === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true })); }""", [kind, y])
    page.wait_for_timeout(3000)
    touch("touchstart", 100); touch("touchmove", 140); expect(page.locator("#ptr")).to_be_visible(); touch("touchmove", 300); touch("touchend", 300)
    expect(page.locator("#toast")).to_contain_text("Atualizando"); expect(page.locator("#ptr")).to_be_hidden()
    page.wait_for_function("() => !document.getElementById('toast').classList.contains('show')", timeout=8000)
    touch("touchstart", 100); touch("touchmove", 150); touch("touchend", 150)   # puxão curto demais: não atualiza
    page.wait_for_timeout(300); expect(page.locator("#toast")).not_to_have_class(re.compile("show"))
    ok("início: nome em maiúsculas; logo, nome e puxar para baixo atualizam")

    # Destaque: troca sozinho a cada 20 s entre títulos diferentes.
    hero = page.locator(".hero strong"); first_hero = hero.inner_text()
    page.wait_for_timeout(21500)
    assert hero.inner_text() != first_hero, "o destaque deveria ter trocado"
    ok("destaque do Início rotativo a cada 20 s")
    # Seções por país de origem no Início (os botões de cima não mudam).
    chips = page.locator(".chips").first.all_inner_texts()[0]
    expect(page.get_by_role("heading", name="Brasil", exact=True)).to_be_visible(); expect(page.get_by_role("heading", name="Estados Unidos", exact=True)).to_be_visible()
    expect(page.locator("section:not(.fold)", has=page.get_by_role("heading", name="Brasil", exact=True)).locator(".card")).to_have_text(re.compile("Filme do Arquivo"))
    expect(page.locator("section:not(.fold)", has=page.get_by_role("heading", name="Estados Unidos", exact=True)).locator(".card")).to_have_text(re.compile("Anime Direto"))
    assert page.locator(".chips").first.locator(".chip").all_inner_texts()[:2] == ["Tudo", "Filmes"] and "Brasil" not in chips
    page.locator(".chip", has_text="Filmes").first.click()
    expect(page.get_by_role("heading", name="Brasil", exact=True)).to_have_count(0)
    page.locator(".chip", has_text="Tudo").first.click()
    heads = page.locator("main h2").all_inner_texts()
    assert heads[:6] == ["Publicações Recentes", "Mais Engajados⚡", "Filmes", "Séries", "Anime", "Animação"] and heads[6:10] == ["Produções por País", "Brasil", "Estados Unidos", "Categorias"], heads
    engaged = page.locator("section:not(.fold)", has=page.get_by_role("heading", name="Mais Engajados")).locator(".card")
    assert engaged.count() == 1 and "Espelho Nostr" in engaged.first.inner_text(), engaged.all_inner_texts()  # só quem recebeu zap válido do serviço do autor
    assert sorted(heads[10:12]) == ["#aventura", "#mar"] and heads[12:] == ["Todas as Publicações"], heads  # só hashtags com pelo menos dois títulos
    order = heads[10:12]
    page.locator(".chip", has_text="Filmes").first.click(); page.locator(".chip", has_text="Tudo").first.click()
    assert page.locator("main h2").all_inner_texts()[10:12] == order, "a ordem das hashtags não muda ao navegar"
    toggle = page.get_by_role("button", name="Produções por País")
    toggle.evaluate("(e) => e.click()"); expect(page.get_by_role("heading", name="Brasil", exact=True)).to_be_hidden()
    toggle.evaluate("(e) => e.click()"); expect(page.get_by_role("heading", name="Brasil", exact=True)).to_be_visible()
    page.get_by_role("button", name="Categorias").evaluate("(e) => e.click()"); expect(page.get_by_role("heading", name="#mar")).to_be_hidden()
    page.get_by_role("button", name="Categorias").evaluate("(e) => e.click()"); expect(page.get_by_role("heading", name="#mar")).to_be_visible()
    # Todas as Publicações: começa fechada, abre sob demanda e lista de A a Z.
    expect(page.locator(".fold", has=page.get_by_role("heading", name="Todas as Publicações")).locator(".card")).to_have_count(0)
    page.get_by_role("button", name="Todas as Publicações").evaluate("(e) => e.click()")
    names = page.locator(".fold", has=page.get_by_role("heading", name="Todas as Publicações")).locator(".card-open strong").all_inner_texts()
    assert len(names) >= 3 and names == sorted(names, key=lambda n: n.casefold()), names
    page.get_by_role("button", name="Todas as Publicações").evaluate("(e) => e.click()")
    # Aba Usuários: antes de Internet; quem tem mais títulos aparece primeiro.
    chips_now = page.locator(".chips").first.locator(".chip").all_inner_texts()
    assert chips_now.index("Usuários") == chips_now.index("Internet") - 1, chips_now
    page.locator(".chip", has_text="Usuários").first.click()
    nums = [int(re.search(r"\d+", x).group()) for x in page.locator(".follow-row .user-row > small.muted").all_inner_texts() if re.search(r"\d+", x)]
    assert nums and nums == sorted(nums, reverse=True), nums
    page.locator(".chip", has_text="Tudo").first.click()
    ok("início: seções Brasil e Estados Unidos, sem mexer nos botões")

    card(page, "Filme do Arquivo")
    expect(page.locator(".summary a.ext-link")).to_have_text("https://exemplo.org/obra")   # o ")" final não entra no link
    expect(page.locator(".summary button.mention")).to_have_text("@Autor Teste")
    assert "npub1" not in page.locator(".summary").inner_text()
    use_translation(page)
    page.locator(".description .translate-btn").click()
    expect(page.locator(".summary")).to_contain_text("[pt] ")
    expect(page.locator(".summary a.ext-link")).to_have_text("https://exemplo.org/obra")   # links continuam links na tradução
    page.locator(".description .translate-btn").click()
    expect(page.locator(".summary")).not_to_contain_text("[pt] ")
    with context.expect_page() as popup:
        page.locator(".summary a.ext-link").click()
    popup.value.close(); assert "https://exemplo.org/obra" in requested
    # Descrição recolhida em 5 linhas: "Ler mais" só aparece se passar disso, amplia tudo e pode ser revertida.
    expect(page.locator(".read-more")).to_be_hidden()
    page.evaluate("document.querySelector('.description .summary').insertAdjacentHTML('beforeend', '<br>' + 'linha longa de teste<br>'.repeat(12))")
    expect(page.locator(".read-more")).to_have_text("Ler mais")
    height = lambda: page.evaluate("(() => { const e = document.querySelector('.description .summary'); return [e.clientHeight, e.scrollHeight]; })()")
    assert height()[0] < height()[1] and height()[0] < 5 * 24 + 10, height()
    page.locator(".read-more").click()
    expect(page.locator(".read-more")).to_have_text("Ler menos")
    assert height()[0] >= height()[1] - 1, height()
    page.locator(".read-more").click()
    expect(page.locator(".read-more")).to_have_text("Ler mais")
    assert height()[0] < height()[1]
    ok("descrição recolhida em 5 linhas, com Ler mais e Ler menos")
    page.locator(".summary button.mention").click(); expect(page.locator(".profile-card .profile-name")).to_have_text("Autor Teste")
    expect(page.get_by_role("button", name="🤝 Propor")).to_be_visible()   # também no perfil, abaixo de Engajar
    assert page.get_by_role("button", name="Engajar").bounding_box()["y"] < page.get_by_role("button", name="🤝 Propor").bounding_box()["y"]
    page.evaluate("window.__equinoxBack()")
    ok("sinopse: link clicável e npub como pílula @nome")
    playing(page)
    expect(page.locator(".files button")).to_have_count(2)
    page.locator(".files button", has_text="ep2").click(); playing(page)
    assert page.locator("video").get_attribute("src").endswith("/item-teste/ep2.webm"); ok("Internet Archive: arquivos resolvidos e tocando")

    nav(page, "Início"); card(page, "Espelho Nostr")
    expect(page.locator(".player-msg")).to_contain_text("Não foi possível tocar"); ok("link fora do ar mostra erro legível")

    # ---------- Miniplayer: faixa, janela móvel, minimizar e janela flutuante do Android ----------
    nav(page, "Início"); card(page, "Anime Direto"); playing(page)
    page.evaluate("""() => { const v = document.querySelector('video'); window.__v = v; window.__loads = 0;
      v.addEventListener('loadstart', () => window.__loads++); v.muted = true; return v.play(); }""")
    page.wait_for_function("() => !document.querySelector('video').paused")
    same = "() => document.querySelector('video') === window.__v && window.__loads === 0"
    slot = page.locator(".stage-slot").bounding_box(); box = page.locator("#dock").bounding_box()
    assert abs(slot["x"] - box["x"]) < 1 and abs(slot["y"] - box["y"]) < 1 and abs(slot["width"] - box["width"]) < 1, (slot, box)
    expect(page.locator("#dock")).to_have_class("full")
    page.evaluate("window.__equinoxBack()"); nav(page, "Ajustes")
    expect(page.locator(".medal-status")).to_have_count(0)
    # Faixa pequena: só com o vídeo tocando; expandir, pausar e fechar.
    expect(page.locator("#dock")).to_have_class("strip"); expect(page.locator(".dock-title")).to_have_text("Anime Direto")
    assert page.evaluate(same)
    assert page.locator(".dock-play svg.ico-pause").count() == 1 and "⏸" not in page.locator("#dock").inner_text()
    order = page.evaluate("() => [...document.querySelectorAll('#dock .dock-bar > button')].filter(b => b.offsetParent).map(b => b.className)")
    assert order == ["dock-title", "dock-expand", "dock-play", "dock-close"], order
    page.screenshot(path=SHOTS / "20-miniplayer.png")
    page.locator(".dock-play").click()
    expect(page.locator("#dock")).to_be_hidden(); ok_paused = page.evaluate("document.querySelector('video').paused"); assert ok_paused
    page.evaluate("document.querySelector('video').play()")
    expect(page.locator("#dock")).to_have_class("strip")
    # Expandir em janela, mover, redimensionar e minimizar de volta.
    page.locator(".dock-expand").click()
    expect(page.locator("#dock")).to_have_class("window"); assert page.evaluate(same)
    expect(page.locator(".dock-shrink")).to_be_visible()
    before = page.locator("#dock").bounding_box()
    bar = page.locator(".dock-bar").bounding_box()
    page.mouse.move(bar["x"] + 40, bar["y"] + 20); page.mouse.down(); page.mouse.move(bar["x"] - 60, bar["y"] - 150, steps=5); page.mouse.up()
    moved = page.locator("#dock").bounding_box()
    assert moved["y"] < before["y"] - 100 and moved["x"] < before["x"] - 20 and abs(moved["width"] - before["width"]) < 1, (before, moved)
    page.wait_for_timeout(50)
    assert page.locator("#dock.window").count() == 1  # arrastar não abre a tela do vídeo
    grip = page.locator(".dock-grip").bounding_box()
    page.mouse.move(grip["x"] + 10, grip["y"] + 20); page.mouse.down(); page.mouse.move(grip["x"] - 120, grip["y"] + 100, steps=5); page.mouse.up()
    resized = page.locator("#dock").bounding_box()
    assert resized["width"] < moved["width"] - 100 and resized["height"] > moved["height"] + 60, (moved, resized)
    assert resized["width"] >= 199 and resized["x"] >= 0 and resized["x"] + resized["width"] <= 391
    # Voltar da miniatura do Android: a tela ainda mede o tamanho pequeno por um instante. A janela do player
    # não pode ficar encolhida nem mudar de lugar depois que a tela recupera o tamanho.
    page.set_viewport_size({"width": 240, "height": 150})
    page.evaluate("window.__equinoxPip(true)"); page.evaluate("window.__equinoxPip(false)")
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(900)
    after_pip = page.locator("#dock").bounding_box()
    assert all(abs(after_pip[k] - resized[k]) < 2 for k in ("x", "y", "width", "height")), (resized, after_pip)
    ok("miniatura: ao voltar, a janela do player mantém tamanho e lugar")
    page.mouse.move(grip["x"] + 10, grip["y"] + 20)
    g2 = page.locator(".dock-grip").bounding_box()
    page.mouse.move(g2["x"] + 10, g2["y"] + 20); page.mouse.down(); page.mouse.move(g2["x"] - 500, g2["y"] - 900, steps=4); page.mouse.up()
    tiny = page.locator("#dock").bounding_box(); assert tiny["width"] >= 199 and tiny["height"] >= 129, tiny
    page.screenshot(path=SHOTS / "23-janela-movel.png")
    page.reload() if False else None
    assert page.evaluate("JSON.parse(localStorage.getItem('equinox:dockWindow')).w") >= 200
    assert page.evaluate(same)
    page.locator(".dock-shrink").click(); expect(page.locator("#dock")).to_have_class("strip")
    page.locator(".dock-expand").click(); expect(page.locator("#dock")).to_have_class("window")
    page.locator(".dock-title").click()
    expect(page.locator("#dock")).to_have_class("full"); assert page.evaluate(same)
    page.evaluate("window.__equinoxPip(true)")
    expect(page.locator("#dock")).to_have_class("pip"); expect(page.locator("#nav")).to_be_hidden()
    pip = page.locator("#dock").bounding_box(); view = page.viewport_size
    assert pip["width"] >= view["width"] - 1 and pip["height"] >= view["height"] - 1
    page.screenshot(path=SHOTS / "21-janela-flutuante.png")
    page.evaluate("window.__equinoxPipToggle()")
    assert page.evaluate("document.querySelector('video').paused"), "o botão central da janela flutuante pausa"
    page.evaluate("window.__equinoxPipToggle()")
    page.wait_for_function("() => !document.querySelector('video').paused")
    assert page.evaluate("window.calls?.filter?.(c => c[0] === 'playback').map(c => c[1]) ?? []") is not None
    page.evaluate("window.__equinoxPip(false)")
    expect(page.locator("#dock")).to_have_class("full"); expect(page.locator("#nav")).to_be_visible()
    page.evaluate("window.__equinoxBack()"); page.locator(".dock-close").click()
    expect(page.locator("#dock")).to_be_hidden(); expect(page.locator("video")).to_have_count(0)
    ok("miniplayer: faixa só tocando, janela móvel e redimensionável, minimizar, janela flutuante e botão central")

    # Player de terceiros: não cabe na faixa, então vira janela (sem botão de minimizar nem de tocar/pausar).
    nav(page, "Início"); card(page, "Post Kinostr")
    expect(page.locator("#dock iframe")).to_have_count(1)
    page.evaluate("window.__equinoxBack()"); nav(page, "Ajustes")
    expect(page.locator("#dock")).to_have_class(re.compile(r"window")); expect(page.locator(".dock-shrink")).to_be_hidden(); expect(page.locator(".dock-play")).to_be_hidden()
    emb = page.locator("#dock").bounding_box(); assert emb["height"] >= 239 and emb["width"] >= 199, emb
    page.screenshot(path=SHOTS / "24-janela-youtube.png")
    page.locator(".dock-close").click(); expect(page.locator("#dock")).to_be_hidden()
    ok("miniplayer: players de terceiros viram janela de pelo menos 200 px")

    # Só sobra miniplayer se algo estiver tocando: vídeo parado é descartado ao sair da publicação.
    nav(page, "Início"); card(page, "Anime Direto"); playing(page)
    page.evaluate("document.querySelector('video').pause()")
    page.evaluate("window.__equinoxBack()"); nav(page, "Ajustes")
    expect(page.locator("#dock")).to_be_hidden(); expect(page.locator("video")).to_have_count(0)
    ok("miniplayer: vídeo parado não gera miniplayer")

    nav(page, "Início")
    expect(page.locator(".card", has_text="Post Kinostr").first).to_be_visible()
    expect(page.locator(".card", has_text="Post Marcado").first).to_be_visible()
    for hidden in ("Kinostr sem imagem", "Post Adulto", "NIP-71 Alheio"):
        expect(page.get_by_text(hidden)).to_have_count(0)
    ok("seleção: #kinostr com imagem e vídeo, filtro adulto")
    # Hashtags: aparecem como "#nome" na página do título e "#nome" na busca filtra só elas.
    card(page, "Anime Direto")
    expect(page.locator(".hashtags .hashtag")).to_have_text(["#aventura", "#mar"])
    page.locator(".hashtag", has_text="#mar").click()
    expect(page.get_by_label("Buscar", exact=True)).to_have_value("#mar")
    expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible()
    expect(page.locator(".card", has_text="Piloto")).to_have_count(0)
    expect(page.get_by_role("button", name="Também buscar no Internet Archive")).to_be_hidden()
    page.get_by_label("Buscar", exact=True).fill("Japão"); expect(page.locator(".card")).to_have_count(0)
    page.get_by_label("Buscar", exact=True).fill("Estados Unidos"); expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible()
    page.get_by_label("Buscar", exact=True).fill("Sinopse de teste"); expect(page.locator(".card", has_text="Filme do Arquivo").first).to_be_visible()
    # Botões de fonte: listam tudo o que tem link daquela fonte, sem digitar; o texto filtra mais; outro botão troca a fonte.
    box = page.get_by_label("Buscar", exact=True); box.fill("")
    sources = page.locator(".source-chips .chip")
    assert sources.all_inner_texts()[:4] == ["Nostr", "Internet Archive", "Pomf", "BitChute"], sources.all_inner_texts()
    assert "YouTube" in sources.all_inner_texts() and "Odysee" in sources.all_inner_texts()
    page.locator(".source-chips .chip", has_text="Internet Archive").click()
    expect(page.locator(".card", has_text="Filme do Arquivo").first).to_be_visible()
    expect(page.locator(".card", has_text="Anime Direto")).to_have_count(0)
    expect(page.locator(".source-chips .chip", has_text="Internet Archive")).to_have_attribute("aria-pressed", "true")
    box.fill("zzzz"); expect(page.locator(".card")).to_have_count(0)
    box.fill("Sinopse de teste"); expect(page.locator(".card", has_text="Filme do Arquivo").first).to_be_visible()
    box.fill("")
    page.locator(".source-chips .chip", has_text="Nostr").click()
    expect(page.locator(".card", has_text="Filme do Arquivo")).to_have_count(0)
    expect(page.locator(".source-chips .chip[aria-pressed=true]")).to_have_count(1)
    page.locator(".source-chips .chip", has_text="Nostr").click()
    expect(page.locator(".card")).to_have_count(0)
    expect(page.locator(".source-chips .chip[aria-pressed=true]")).to_have_count(0)
    ok("busca: botões de fonte listam sem digitar, o texto filtra mais e outro botão troca a fonte")
    nav(page, "Início")
    ok("hashtags visíveis como pílulas, busca com # só em hashtags, e busca por sinopse e país")
    tabs = page.locator("#app .sticky-top > .chips").first.locator("button")
    expect(tabs).to_have_text(["Tudo", "Filmes", "Séries", "Curtas", "Outros", "Anime", "Animação", "Live-action", "Documentários", "Entrevistas", "Todos (A-Z)", "Usuários", "Internet", "Clássicos"])
    # "Todos (A-Z)": todos os títulos em ordem alfabética; uma barra separa Usuários das abas do Internet Archive.
    page.get_by_role("button", name="Todos (A-Z)", exact=True).click()
    titles = page.locator("#app .card strong").all_inner_texts()
    assert len(titles) >= 3, titles
    import unicodedata
    fold = lambda x: "".join(c for c in unicodedata.normalize("NFD", x.lower()) if unicodedata.category(c) != "Mn")
    assert [fold(x) for x in titles] == sorted(fold(x) for x in titles), titles
    order = page.evaluate("[...document.querySelectorAll('#app .sticky-top > .chips')[0].children].map((e) => e.className === 'chip-sep' ? '|' : e.textContent)")
    assert order[order.index("Usuários") + 1] == "|" and order[order.index("Todos (A-Z)") + 1] == "Usuários", order
    for name in ("Documentários", "Internet", "Clássicos"):
        page.get_by_role("button", name=name, exact=True).click()
        expect(page.locator(".card", has_text="Clássico do Acervo")).to_be_visible()
    expect(page.get_by_role("button", name="Animação clássica")).to_be_visible()
    expect(tabs.filter(has_text="Clássicos")).to_be_in_viewport(ratio=0.9)
    page.screenshot(path=SHOTS / "9-classicos.png")
    ok("seções Documentários, Internet e Clássicos")

    def choose_language(label):
        nav(page, "Ajustes"); page.get_by_label("Idioma do conteúdo").select_option(label=label); nav(page, "Início")
    nav(page, "Ajustes")
    expect(page.get_by_label("Idioma do conteúdo").locator("option").first).to_have_text("Geral")
    page.screenshot(path=SHOTS / "10-ajustes-idioma.png", full_page=True)
    choose_language("Português")
    expect(page.get_by_text("Filtro de idioma ativo: Português")).to_be_visible()
    for shown in ("Comédia PT-BR", "Mudo Universal"):
        expect(page.locator(".card", has_text=shown).first).to_be_visible()
    for hidden in ("Série Teste", "Post Kinostr", "Anime Direto"):
        expect(page.locator(".card", has_text=hidden)).to_have_count(0)
    page.screenshot(path=SHOTS / "11-filtro-portugues.png")
    page.get_by_role("button", name="Internet", exact=True).click()
    expect(page.get_by_text("Nada encontrado no Internet Archive neste idioma.")).to_be_visible()
    assert "language%3A%28por+OR+pt" in [u for u in requested if "advancedsearch" in u][-1]
    nav(page, "Favoritos"); expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible()
    assert page.evaluate("Object.values(localStorage).includes(JSON.stringify('pt'))")
    choose_language("Geral")
    expect(page.locator(".card", has_text="Série Teste").first).to_have_count(1)
    page.get_by_role("button", name="Internet", exact=True).click()
    expect(page.locator(".card", has_text="Clássico do Acervo")).to_be_visible()
    ok("filtro por idioma: termos, universal, Internet Archive, Favoritos e volta ao Geral")

    nav(page, "Buscar"); page.get_by_label("Buscar", exact=True).fill("serie")
    expect(page.locator(".card", has_text="Série Teste").first).to_be_visible(); ok("busca sem acento")

    nav(page, "Publicar")
    nav(page, "Início"); no_dialog(page)   # tela vazia: sai direto
    nav(page, "Publicar")
    page.get_by_label("Título").fill("   ")                                   # só espaços não contam como conteúdo
    nav(page, "Início"); no_dialog(page)
    nav(page, "Publicar")
    page.get_by_label("Título").fill("Meu Curta")
    nav(page, "Buscar")
    expect(page.get_by_role("dialog")).to_be_visible()
    page.get_by_role("dialog").get_by_role("button", name="Não").click()
    expect(page.get_by_label("Título")).to_have_value("Meu Curta")
    ok("sair de publicar: tela vazia sai direto; com título, pergunta")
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
    assert clipboard() == "https://jumble.social/notes/" + naddr; ok("copiar naddr e link")

    # Sair da edição: sem mudar nada, sai direto; com conteúdo mexido, pergunta (Sim antes de Não) e só sai se confirmar.
    page.get_by_role("button", name="Editar", exact=True).click()
    expect(page.get_by_label("Título")).to_have_value("Meu Curta")
    page.get_by_role("button", name="Voltar", exact=True).click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(page.get_by_role("button", name="Editar", exact=True)).to_be_visible()
    page.get_by_role("button", name="Editar", exact=True).click()
    page.get_by_label("Título").fill("Meu Curta Editado Aqui")
    page.get_by_role("button", name="Voltar", exact=True).click()
    dialog = page.get_by_role("dialog")
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("Sair mesmo assim?")
    expect(dialog).to_contain_text("Esta publicação tem conteúdo adicionado que ainda não foi enviado.")
    assert dialog.get_by_role("button").all_inner_texts() == ["Sim", "Não"], "ordem dos botões: Sim, depois Não"
    page.screenshot(path=SHOTS / "26-sair-da-edicao.png")
    dialog.get_by_role("button", name="Não").click()
    expect(dialog).to_have_count(0)
    expect(page.get_by_label("Título")).to_have_value("Meu Curta Editado Aqui")
    nav(page, "Favoritos")
    expect(dialog).to_be_visible()
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(page.get_by_label("Título")).to_have_value("Meu Curta Editado Aqui")
    page.evaluate("window.__equinoxBack()")        # o botão voltar do Android
    expect(dialog).to_be_visible()
    page.evaluate("window.__equinoxBack()")        # com a pergunta aberta, é o mesmo que "Não"
    expect(dialog).to_have_count(0)
    nav(page, "Favoritos")
    dialog.get_by_role("button", name="Sim").click()
    expect(dialog).to_have_count(0)
    expect(page.get_by_role("heading", name="Favoritos")).to_be_visible()
    nav(page, "Início"); card(page, "Meu Curta")
    ok("sair da edição: pergunta só com conteúdo mexido, Sim e Não, Esc e voltar do Android")
    page.get_by_role("button", name="Editar", exact=True).click()
    expect(page.get_by_label("Título")).to_have_value("Meu Curta")
    expect(page.get_by_label("Sinopse")).to_have_value("Um curta de teste.")
    expect(page.get_by_label("Conteúdo autoral")).to_be_checked()
    page.get_by_label("Título").fill("Meu Curta Editado")
    page.get_by_label("Idioma alvo (voz original, dublagem ou legenda)", exact=True).select_option("other")
    page.get_by_label("Qual idioma?").fill("Tupi")
    page.get_by_label("Links do vídeo").fill("https://video.nostr.build/curta.webm\nhttps://pomf2.lain.la/f/teste.webm\nhttps://youtu.be/dQw4w9WgXcQ")
    page.get_by_role("button", name="Tornar o link 2 preferido").click()
    expect(page.locator(".detected li").first).to_contain_text("1. Pomf (preferido)")
    page.get_by_label("Link da fonte (opcional)").fill("https://exemplo.org/obra")
    page.get_by_label("Link oficial (opcional)").fill("https://oficial.example/obra")
    page.screenshot(path=SHOTS / "7-editar.png", full_page=True)
    page.get_by_role("button", name="Salvar alterações").click()
    expect(page.locator("h2.title")).to_have_text("Meu Curta Editado")
    expect(page.get_by_text("Idioma: Tupi")).to_be_visible()
    edited = published[-1]
    d = lambda ev: [t[1] for t in ev["tags"] if t[0] == "d"]
    assert d(edited) == d(first_event) and edited["created_at"] > first_event["created_at"] and node("verify", json.dumps(edited))
    chips = page.locator(".player .chips button")
    expect(chips).to_have_text(["Pomf", "Nostr", "YouTube"])
    playing(page); assert "pomf2.lain.la" in page.locator("video").get_attribute("src")
    chips.nth(2).click(); expect(page.locator("iframe")).to_have_count(1)
    chips.nth(1).click(); playing(page); assert "nostr.build" in page.locator("video").get_attribute("src")
    chips.nth(0).click(); playing(page)
    with context.expect_page() as popup:
        page.get_by_role("button", name="Abrir na Fonte").click()
    popup.value.close()
    assert "https://exemplo.org/obra" in requested
    with context.expect_page() as popup:
        page.get_by_role("button", name="Link Oficial").click()
    popup.value.close()
    assert "https://oficial.example/obra" in requested
    names = page.locator(".player .actions .btn").all_inner_texts(); assert names == ["Abrir na Fonte", "Link Oficial"], names
    assert any(t[0] == "official" and t[1] == "https://oficial.example/obra" for t in edited["tags"])
    page.screenshot(path=SHOTS / "8-editado.png", full_page=True)
    page.get_by_role("button", name="Copiar naddr").click(); expect(page.locator("#toast")).to_have_text("naddr copiado.")
    assert clipboard().startswith("naddr1")
    ok("edição no mesmo endereço, fonte preferida, troca de fontes, idioma e link original")
    page.evaluate("window.__equinoxBack()")
    expect(page.locator(".card", has_text="Meu Curta Editado").first).to_be_visible()
    expect(page.get_by_text("Meu Curta", exact=True)).to_have_count(0)
    card(page, "Meu Curta Editado")
    page.get_by_role("button", name="Excluir publicação").click()
    armed = page.get_by_role("button", name="Clique para excluir")
    assert armed.evaluate("(e) => getComputedStyle(e).color") == "rgb(255, 255, 255)", "texto branco"
    assert armed.evaluate("(e) => getComputedStyle(e).backgroundColor") == "rgb(211, 47, 47)", "fundo vermelho"
    armed.click()
    expect(page.locator("#toast")).to_contain_text("exclusão enviado")
    assert published[-1]["kind"] == 5
    # Antes do pedido, o título é trocado por um registro vazio no mesmo endereço (some do índice do Equinox).
    tombstones = [e for e in published if e["kind"] == 34235 and [t[0] for t in e["tags"]] == ["d", "t", "alt"]]
    assert tombstones and tombstones[-1]["content"] == "" and ["d", next(t[1] for t in tombstones[-1]["tags"] if t[0] == "d")] in published[-1]["tags"] or any(t[0] == "a" for t in published[-1]["tags"])
    ok("exclusão NIP-09 com registro vazio no lugar")

    nav(page, "Ajustes"); page.screenshot(path=SHOTS / "5-ajustes.png")
    # Botões de conta: "Meu perfil" e "Editar conta" lado a lado, iguais e ocupando a linha; os outros também.
    mine_b = page.get_by_role("button", name="Meu perfil").bounding_box(); edit_b = page.get_by_role("button", name="Editar conta").bounding_box()
    swap_b = page.get_by_role("button", name="Trocar ou adicionar conta").bounding_box(); out_b = page.get_by_role("button", name="Sair e retirar este login do app").bounding_box()
    assert abs(mine_b["y"] - edit_b["y"]) < 2 and abs(mine_b["width"] - edit_b["width"]) < 2, (mine_b, edit_b)
    assert abs(mine_b["x"] - 16) < 2 and abs(edit_b["x"] + edit_b["width"] - 374) < 2, (mine_b, edit_b)
    assert abs(swap_b["x"] - 16) < 2 and abs(swap_b["width"] - 358) < 2 and abs(out_b["width"] - 358) < 2, (swap_b, out_b)
    ok("Ajustes: botões da conta com a mesma largura, preenchendo a linha")
    # Notas: o sininho fica nos Ajustes, e o menu Contas tem "Notas" à direita de cada conta.
    expect(page.get_by_role("button", name="Notas", exact=True).first).to_be_visible()
    page.get_by_role("button", name="Notas", exact=True).first.click()
    expect(page.get_by_text("Nenhuma nota ainda.")).to_be_visible()
    page.evaluate("window.__equinoxBack()")
    page.get_by_role("button", name="Trocar ou adicionar conta").click()
    expect(page.locator(".note-btn").first).to_contain_text("Notas")
    page.evaluate("window.__equinoxBack()")
    ok("Notas: sininho nos Ajustes e \"Notas\" em cada conta do menu")
    injected.clear()  # a conta de teste passa a não ter perfil publicado, para testar a criação
    page.get_by_role("button", name="Editar conta").click()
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
    page.get_by_role("button", name="Editar conta").click()
    expect(page.get_by_label("Nome de exibição")).to_have_value("Pessoa Teste")
    expect(page.get_by_text("Nenhum perfil foi encontrado")).to_have_count(0)
    page.get_by_label("Sobre").fill("Bio de teste.")
    page.get_by_role("button", name="Salvar perfil").click()
    expect(page.locator("#toast")).to_contain_text("Perfil salvo")
    assert json.loads(published[-1]["content"])["about"] == "Bio de teste." and published[-1]["created_at"] > profile["created_at"]
    ok("dados da conta: aviso de perfil não encontrado, validação, criação e edição do kind 0")
    injected.append(fx["profile"])  # daqui em diante a conta de teste tem nome e foto (a mais recente vence)
    nav(page, "Ajustes")
    page.get_by_label("Novo relay").fill("http://inseguro.com"); page.get_by_role("button", name="Adicionar", exact=True).click()
    expect(page.locator("#toast")).to_contain_text("wss://")
    page.get_by_role("button", name="Sair e retirar").click()
    page.get_by_role("button", name="Toque de novo para sair").click()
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
    expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible()
    assert "nsec" not in page.evaluate("sessionStorage.getItem('s')").replace('"nsec"', "")
    page.reload(); expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible(); ok("login Amber e sessão restaurada")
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
    nav(page, "Ajustes"); close_dock(page)
    expect(page.get_by_text("equinox@blitzwalletapp.com")).to_be_hidden()
    donate_b = page.get_by_role("button", name="Incentivar").bounding_box()
    libermedia = page.get_by_role("button", name="Abrir o perfil do Equinox no LiberMedia"); lib_b = libermedia.bounding_box()
    assert abs(donate_b["y"] - lib_b["y"]) < 2 and abs(donate_b["width"] - lib_b["width"]) < 2 and abs(donate_b["x"] - 16) < 2 and abs(lib_b["x"] + lib_b["width"] - 374) < 2, (donate_b, lib_b)
    expect(libermedia.locator(".avatar")).to_have_count(1); expect(libermedia).to_contain_text("Equinox")
    page.locator(".donate").last.scroll_into_view_if_needed(); page.screenshot(path=SHOTS / "26-doar-equinox.png")
    libermedia.click()
    assert page.evaluate("window.calls.at(-1)") == ["external", "https://media.libernet.app/perfil/npub1ulnyqfnj66hwf7vucyf39ucv4jqzv45kl4cla3f4zst9nvkh6xaqgce07u"]
    page.get_by_role("button", name="Incentivar").click()
    expect(page.get_by_role("heading", name="Promover com Bitcoin:")).to_be_visible()
    expect(page.locator(".donate .key").last).to_have_text("Carteira: equinox@blitzwalletapp.com")
    # Valor à escolha (antes só saía 1 sat): a fatura vem no valor pedido, com zap request assinada, e vai para a carteira.
    page.get_by_role("button", name="500", exact=True).click()
    expect(page.get_by_role("button", name="Pagar 500 sats")).to_be_visible()
    page.get_by_role("button", name="Pagar 500 sats").click()
    expect(page.locator(".zap-status")).to_contain_text("Fatura aberta na sua carteira")
    invoice = "lnbc5000n1" + "q" * 60
    assert page.evaluate("window.calls.at(-1)") == ["lightning", invoice]
    asked = lnurl_calls[-1]
    assert asked["amount"] == ["500000"]
    zap = json.loads(asked["nostr"][0])
    assert zap["kind"] == 9734 and ["amount", "500000"] in zap["tags"] and ["p", EQUINOX_PUB] in zap["tags"]
    page.get_by_label("Outro valor (sats)").fill("1234")
    expect(page.get_by_role("button", name="Pagar 1234 sats")).to_be_visible()
    page.evaluate("window.hasWallet = false")
    page.get_by_role("button", name="Pagar 1234 sats").click()
    expect(page.locator("#toast")).to_contain_text("Fatura copiada")
    ok("doação com valor escolhido: fatura no valor pedido, zap request e entrega à carteira")
    # Carteira NWC: conectar, guardar na conta, recusar link inválido e desconectar.
    wallet_link = f"nostr+walletconnect://{'c' * 64}?relay=wss%3A%2F%2Fwallet.example&secret={'d' * 64}"
    page.get_by_label("Link de conexão da carteira").fill("https://exemplo.com")
    page.get_by_role("button", name="Conectar", exact=True).click()
    expect(page.locator("#toast")).to_contain_text("não é um link do Nostr Wallet Connect")
    page.get_by_label("Link de conexão da carteira").fill(wallet_link)
    page.get_by_role("button", name="Conectar", exact=True).click()
    expect(page.get_by_text("Carteira conectada: wallet.example")).to_be_visible()
    assert "walletconnect" in page.evaluate("sessionStorage.getItem('s')")
    page.reload(); nav(page, "Ajustes")
    expect(page.get_by_text("Carteira conectada: wallet.example")).to_be_visible()
    page.get_by_role("button", name="Desconectar carteira").click()
    expect(page.get_by_label("Link de conexão da carteira")).to_be_visible()
    assert "walletconnect" not in page.evaluate("sessionStorage.getItem('s')")
    ok("carteira NWC: conecta, persiste na conta e desconecta")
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
    expect(page.locator("#nav button")).to_contain_text(["Home", "Search", "Publish", "Favorites", "Settings"])
    expect(page.locator("#app .sticky-top > .chips").first.locator("button")).to_have_text(
        ["All", "Movies", "Series", "Short films", "Others", "Anime", "Animation", "Live-action", "Documentaries", "Interviews", "All (A-Z)", "Users", "Internet", "Classics"])
    card(page, "Espelho Nostr")
    expect(page.locator(".publisher")).to_contain_text("Published by:"); expect(page.locator(".publisher")).to_contain_text("Autor Teste")
    expect(page.get_by_role("button", name="Donate Bitcoin")).to_be_visible()
    expect(page.get_by_role("button", name="Open at the Source")).to_be_visible()
    page.screenshot(path=SHOTS / "17-video-en.png", full_page=True)
    nav(page, "Favorites"); expect(page.locator("h1")).to_have_text("Favorites")
    nav(page, "Publish"); expect(page.get_by_role("button", name="Sign in")).to_be_visible()
    nav(page, "Search"); expect(page.get_by_role("button", name="Search more from the Internet Archive")).to_be_visible()
    nav(page, "Settings")
    labels = page.locator("#app label:has(select)")
    expect(labels).to_have_count(3)
    assert [labels.nth(i).locator("select").get_attribute("aria-label") for i in range(3)] == ["App language", "Content language", "Translation service"]
    expect(page.get_by_label("App language").locator("option")).to_have_text(["English", "Português", "Español"])
    expect(page.get_by_label("Content language").locator("option").first).to_have_text("All languages")
    page.screenshot(path=SHOTS / "18-ajustes-en.png", full_page=True)
    page.get_by_label("App language").select_option("pt")
    expect(page.locator("h1")).to_have_text("Ajustes")
    expect(page.locator("#nav button").first).to_contain_text("Início")
    lang = page.locator("#app label:has(select) select").first
    lang.select_option("es")
    expect(page.locator("#nav button").first).to_contain_text("Inicio")
    assert page.evaluate("document.documentElement.lang") == "es"
    lang.select_option("pt")
    expect(page.locator("#nav button").first).to_contain_text("Início")
    page.reload(); expect(page.get_by_role("button", name="Entrar com Amber")).to_be_visible()
    ok("inglês por padrão, seletor antes do filtro de conteúdo, português persistente e espanhol disponível")
    context.close()

    # ---------- Comentários, reações, perfis, busca e contas ----------
    published.clear()
    def stored_amber(page):
        mode["pubkey"] = fx["pubkey"]
        amber_init(page)
    context, page = start(browser)
    page.get_by_label("Chave privada nsec").fill(fx["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    expect(page.locator(".card", has_text="Espelho Nostr").first).to_contain_text("Autor Teste")
    expect(page.locator(".card", has_text="Espelho Nostr").first.locator(".avatar img")).to_have_count(1)
    mirrored = page.locator(".card", has_text="Espelho Nostr").first
    expect(mirrored.locator("small .dot")).to_have_text("·")
    # Foto e nome abrem o perfil; o resto do cartão abre o título.
    for target in (".card-author .avatar", ".card-author .by-name"):
        mirrored.locator(target).click()
        expect(page.locator(".profile-card .profile-name")).to_have_text("Autor Teste")
        page.evaluate("window.__equinoxBack()")
    page.screenshot(path=SHOTS / "30-cartoes.png")
    mirrored.locator(".card-meta").click()
    expect(page.locator("h2.title")).to_have_text("Espelho Nostr")
    page.evaluate("window.__equinoxBack()")
    ok("cartões com ponto entre conta e fonte; foto e nome abrem o perfil")
    card(page, "Espelho Nostr")
    expect(page.locator(".publisher .avatar img")).to_have_count(1)
    comments = page.locator(".comment")
    expect(comments).to_have_count(2)
    root = comments.first
    expect(root.locator("> .comment-text")).to_have_text("Comentário do fã")
    use_translation(page)
    root.locator("> .translate-btn").click()
    expect(root.locator("> .comment-text")).to_have_text("[pt] Comentário do fã")
    expect(root.locator("> .translate-btn")).to_have_text("Ver original")
    root.locator("> .translate-btn").click()
    expect(root.locator("> .comment-text")).to_have_text("Comentário do fã")
    expect(root.locator("> .translate-btn")).to_contain_text("Traduzir")
    expect(root.locator("> .author")).to_contain_text("Fã Número Um")
    expect(root.locator(".replies .comment-text")).to_contain_text("Resposta do autor <img")
    post_bar = page.locator(".social > .reactions")
    expect(post_bar.locator(".reaction")).to_have_text(["🔥 1"])
    expect(root.locator("> .reactions .reaction")).to_have_text(["❤️ 1"])
    page.wait_for_timeout(300)
    assert not page.evaluate("window.pwned"), "XSS em comentário"
    ok("comentários em árvore, reações, fotos de perfil e texto hostil inerte")

    # Links, @pessoas (npub) e janelas de títulos (naddr) dentro de comentários e biografias.
    reply = root.locator(".replies .comment-text")
    expect(reply.locator("a.ext-link")).to_have_text("https://exemplo.org/coment")
    expect(reply.locator("button.mention")).to_have_text("@Fã Número Um")
    expect(reply.locator(".embed-card")).to_contain_text("Anime Direto")
    text = reply.inner_text(); assert "npub1" not in text and "naddr1" not in text and "nostr:" not in text, text
    with context.expect_page() as popup:
        reply.locator("a.ext-link").click()
    popup.value.close(); assert "https://exemplo.org/coment" in requested
    page.screenshot(path=SHOTS / "27-texto-rico.png")
    reply.locator(".embed-card").click(); expect(page.locator("h2.title")).to_have_text("Anime Direto"); page.evaluate("window.__equinoxBack()")
    reply.locator("button.mention").click()
    expect(page.locator(".profile-card .profile-name")).to_have_text("Fã Número Um")
    expect(page.locator(".summary a.ext-link")).to_have_text("https://fa.example/blog")
    expect(page.locator(".summary button.mention")).to_have_text("@Autor Teste")
    page.locator(".summary button.mention").click(); expect(page.locator(".profile-card .profile-name")).to_have_text("Autor Teste")
    page.evaluate("window.__equinoxBack()"); page.evaluate("window.__equinoxBack()")
    expect(page.locator(".comment")).to_have_count(2)
    ok("comentário e bio: links clicáveis, npub como @nome e naddr como janela")

    post_bar.get_by_role("button", name="Reagir").click()
    emoji_button = post_bar.get_by_role("button", name="👍", exact=True)
    expect(emoji_button).to_have_attribute("aria-pressed", "false")
    emoji_button.click()
    mine = post_bar.locator('.reaction[aria-pressed="true"]')
    expect(mine).to_have_text(["👍 1"])
    like = published[-1]
    assert like["kind"] == 7 and like["content"] == "👍" and {t[0] for t in like["tags"]} >= {"e", "a", "p", "k"} and node("verify", json.dumps(like))
    post_bar.get_by_role("button", name="Reagir").click()
    expect(post_bar.get_by_role("button", name="👍", exact=True)).to_have_attribute("aria-pressed", "true")
    post_bar.get_by_role("button", name="Reagir").click()
    mine.click(); expect(mine).to_have_count(0)
    assert published[-1]["kind"] == 5 and ["e", like["id"]] in published[-1]["tags"]
    post_bar.get_by_role("button", name="Reagir").click()
    post_bar.get_by_label("Outro emoji").fill("abc"); post_bar.get_by_role("button", name="Enviar").click()
    expect(page.locator("#toast")).to_contain_text("único emoji")
    post_bar.get_by_label("Outro emoji").fill("🍿"); post_bar.get_by_role("button", name="Enviar").click()
    expect(mine).to_have_text(["🍿 1"])
    ok("reagir com emoji, retirar a reação e recusar texto")

    page.get_by_label("Escreva um comentário").fill("Meu comentário")
    page.get_by_role("button", name="Comentar", exact=True).click()
    expect(comments).to_have_count(3)
    top = published[-1]
    assert top["kind"] == 1111 and {"A", "K", "P", "a", "e", "k", "p"} <= {t[0] for t in top["tags"]} and node("verify", json.dumps(top))
    root.locator("> .comment-actions").get_by_role("button", name="Responder").click()
    root.get_by_label("Escreva uma resposta").first.fill("Minha resposta")
    root.locator("form.comment-form").first.locator("[type=submit]").click()
    expect(root.locator(".replies .comment")).to_have_count(2)
    reply = published[-1]
    assert reply["kind"] == 1111 and ["k", "1111"] in reply["tags"] and comments.count() == 4
    root.locator("> .reactions").get_by_role("button", name="Reagir").click()
    root.locator("> .reactions").get_by_role("button", name="😂", exact=True).click()
    expect(root.locator('> .reactions .reaction[aria-pressed="true"]')).to_have_text(["😂 1"])
    assert ["k", "1111"] in published[-1]["tags"]
    page.screenshot(path=SHOTS / "19-comentarios.png", full_page=True)
    own = page.locator(".comment", has_text="Meu comentário").last
    own.get_by_role("button", name="Excluir", exact=True).click()
    own.get_by_role("button", name="Clique para excluir").click()
    expect(comments).to_have_count(3)
    assert published[-1]["kind"] == 5 and ["e", top["id"]] in published[-1]["tags"]
    ok("comentar, responder, reagir a comentário e excluir o próprio")
    # Spoiler: o texto só aparece depois de tocar para ler; a marca segue o NIP-36.
    page.get_by_label("Escreva um comentário").fill("Final secreto")
    page.get_by_label("Spoiler").first.check()
    page.get_by_role("button", name="Comentar", exact=True).click()
    secret = page.locator(".comment", has_text="Spoiler — toque para ler").last
    expect(secret).to_be_visible()
    expect(page.get_by_text("Final secreto")).to_have_count(0)
    assert ["content-warning", "spoiler"] in published[-1]["tags"]
    secret.get_by_role("button", name="Spoiler — toque para ler").click()
    expect(page.get_by_text("Final secreto")).to_be_visible()
    page.locator(".comment", has_text="Final secreto").last.get_by_role("button", name="Excluir", exact=True).click()
    page.locator(".comment", has_text="Final secreto").last.get_by_role("button", name="Clique para excluir").click()
    expect(comments).to_have_count(3)
    ok("comentário com spoiler: escondido até confirmar")

    page.get_by_label("Escreva um comentário").fill("rascunho")
    root.locator("> .author").click()
    expect(page.locator(".profile-name")).to_have_text("Fã Número Um")
    expect(page.get_by_text("Nenhum título desta pessoa")).to_be_visible(timeout=10000)
    page.evaluate("window.__equinoxBack()")
    expect(page.get_by_label("Escreva um comentário")).to_have_value("rascunho")
    page.get_by_role("button", name="Copy Note ID").click()
    note_id = page.evaluate("navigator.clipboard.readText()")
    assert note_id.startswith("note1")
    page.locator(".publisher").click()
    expect(page.locator(".profile-name")).to_have_text("Autor Teste")
    expect(page.locator(".banner img")).to_have_count(1)
    expect(page.locator(".profile-card .avatar img")).to_have_count(1)
    expect(page.get_by_text("✓ autor@autor.example")).to_be_visible()
    expect(page.get_by_text("Bio do autor.")).to_be_visible()
    expect(page.locator(".card", has_text="Série Teste").first).to_have_count(1)
    expect(page.locator(".card", has_text="Post Kinostr").first).to_be_visible()
    expect(page.locator(".card", has_text="Kinostr sem imagem")).to_have_count(0)
    expect(page.get_by_text("ADULTO ESCONDIDO")).to_have_count(0)
    expect(page.locator(".card", has_text="NIP-71 Alheio")).to_have_count(0)
    expect(page.get_by_role("heading", name="Títulos no Equinox")).to_be_visible()
    page.screenshot(path=SHOTS / "20-pagina-usuario.png", full_page=True)
    ok("página do usuário: capa, foto, NIP-05 conferido e só os títulos dele")

    # Seguir: botão à esquerda de "⧉ npub"; o perfil vira um botão na lista abaixo dos favoritos.
    acts = page.locator(".profile-card .actions, .actions").filter(has=page.get_by_role("button", name="Copiar npub")).first
    texts = acts.locator("button").all_inner_texts()
    assert texts.index("npub") == texts.index("Seguir") + 1, texts
    assert acts.get_by_role("button", name="Copiar npub").locator("svg.ico-copy").count() == 1
    acts.get_by_role("button", name="Seguir", exact=True).click()
    expect(acts.get_by_role("button", name="Seguindo")).to_have_attribute("aria-pressed", "true")
    for _ in range(40):
        if [e for e in published if e["kind"] == 30000 and ["d", "equinox-seguidos"] in e["tags"]]: break
        page.wait_for_timeout(250)
    sent = [e for e in published if e["kind"] == 30000 and ["d", "equinox-seguidos"] in e["tags"]]
    assert sent and fx["author"]["pubkey"] not in sent[-1]["content"], "seguidos enviados ao Nostr, cifrados"
    nav(page, "Favoritos")
    expect(page.get_by_role("heading", name="Perfis seguidos")).to_be_visible()
    expect(page.locator(".follow-row .user-row", has_text="Autor Teste")).to_be_visible()
    page.locator(".follow-row .user-row", has_text="Autor Teste").click()
    expect(page.locator(".profile-name")).to_have_text("Autor Teste")
    page.locator(".actions").get_by_role("button", name="Seguindo").click()
    nav(page, "Favoritos"); expect(page.locator(".follow-row")).to_have_count(0)
    ok("seguir perfil: botão ao lado de npub e lista de seguidos nos favoritos")
    page.go_back() if False else None

    nav(page, "Buscar")
    search = page.get_by_label("Buscar", exact=True)
    for query, name in ((fx["author"]["npub"], "Autor Teste"), ("@Autor", "Autor Teste"), ("autor@autor.example", "Autor Teste"), ("@fa", "Fã Número Um")):
        search.fill(query)
        expect(page.locator(".user-row", has_text=name)).to_be_visible(timeout=10000)
    page.screenshot(path=SHOTS / "21-busca-usuario.png")
    page.locator(".user-row", has_text="Fã Número Um").click()
    expect(page.locator(".profile-name")).to_have_text("Fã Número Um")
    page.evaluate("window.__equinoxBack()")
    for query in (note_id, fx["mirror"]["id"], "nostr:" + note_id):
        search.fill("x"); search.fill(query)
        expect(page.get_by_role("heading", name="Título encontrado")).to_be_visible(timeout=10000)
        expect(page.locator(".card", has_text="Espelho Nostr").first).to_be_visible()
    search.fill("0" * 64)
    expect(page.get_by_text("Nada foi encontrado com este ID")).to_be_visible(timeout=10000)
    before = len(sent); before_urls = len(requested)
    search.fill(fx["second"]["nsec"])
    expect(page.get_by_role("alert")).to_contain_text("chave privada")
    expect(search).to_have_value("")
    page.wait_for_timeout(1200)
    assert not any("nsec1" in m for m in sent[before:]) and not any("nsec1" in u for u in requested[before_urls:])
    ok("busca por npub, @nome, NIP-05 e ID da nota; nsec nunca sai do aparelho")
    context.close()

    # Duas contas, com a sessão guardada pela ponte simulada (começa no formato da 1.4.0).
    context, page = start(browser, stored_amber)
    page.evaluate("p => sessionStorage.setItem('s', JSON.stringify({method:'amber', pubkey:p, packageName:'com.greenart7c3.nostrsigner'}))", fx["pubkey"])
    page.evaluate("localStorage.setItem('equinox:mylist', JSON.stringify([]))")
    page.reload()
    expect(page.get_by_role("button", name="Trocar de conta")).to_be_visible()
    card(page, "Anime Direto"); page.get_by_role("button", name="☆ Favoritar").click()
    nav(page, "Início"); page.get_by_role("button", name="Trocar de conta").click()
    expect(page.locator(".user-row:not(.note-btn)")).to_have_count(1)
    # Tocar na conta já ativa abre o perfil dela.
    page.locator(".user-row:not(.note-btn)").click()
    expect(page.get_by_role("heading", name="Perfil")).to_be_visible()
    page.evaluate("window.__equinoxBack()"); page.evaluate("window.__equinoxBack()")
    nav(page, "Início"); page.get_by_role("button", name="Trocar de conta").click()
    # A foto da conta aparece no topo de Buscar, Publicar e Favoritos, e leva às contas.
    for tab in ("Buscar", "Publicar", "Favoritos"):
        nav(page, tab)
        expect(page.get_by_role("button", name="Trocar de conta")).to_have_count(1)
    page.get_by_role("button", name="Trocar de conta").click()
    expect(page.get_by_role("heading", name="Contas")).to_be_visible()
    # Topo do Início fixo na rolagem.
    nav(page, "Início")
    page.evaluate("window.scrollTo(0, 600)")
    page.wait_for_timeout(200)
    top = page.evaluate("document.querySelector('.sticky-top').getBoundingClientRect().top")
    assert abs(top) < 1 and page.evaluate("window.scrollY") > 100, top
    expect(page.get_by_role("button", name="Tudo")).to_be_in_viewport()
    nav(page, "Início"); page.get_by_role("button", name="Trocar de conta").click()
    page.get_by_role("button", name="Adicionar conta").click()
    expect(page.get_by_role("button", name="Explorar sem entrar")).to_have_count(0)
    page.get_by_label("Chave privada nsec").fill(fx["second"]["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    nav(page, "Favoritos"); expect(page.locator(".card")).to_have_count(0)
    # Conta sem nome e foto de perfil não engaja publicações.
    nav(page, "Início"); card(page, "Espelho Nostr")
    page.get_by_role("button", name="Engajar").click()
    expect(page.locator("#toast")).to_contain_text("nome e foto de perfil para promover a publicação")
    expect(page.get_by_text("autor@carteira.example")).to_be_hidden()
    nav(page, "Início"); page.get_by_role("button", name="Trocar de conta").click()
    rows = page.locator(".user-row:not(.note-btn)")
    expect(rows).to_have_count(2)
    expect(rows.nth(1)).to_have_attribute("aria-pressed", "true")
    page.screenshot(path=SHOTS / "22-contas.png")
    rows.nth(0).click()
    expect(page.locator("#toast")).to_have_text("Conta trocada.")
    nav(page, "Favoritos"); expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible()
    page.reload()
    nav(page, "Ajustes")
    expect(page.locator("#app .profile-card")).to_be_visible()
    stored = json.loads(page.evaluate("sessionStorage.getItem('s')"))
    assert stored["active"] == fx["pubkey"] and [a["method"] for a in stored["accounts"]] == ["amber", "nsec"]
    ok("migração da sessão, duas contas, troca, lista separada e persistência")
    page.get_by_role("button", name="Sair e retirar").click()
    page.get_by_role("button", name="Toque de novo para sair").click()
    nav(page, "Ajustes"); expect(page.get_by_text("Login: nsec")).to_be_visible()
    # Sugestão por mensagem direta (NIP-17): o embrulho kind 1059 sai para o perfil do Equinox.
    suggest = page.get_by_role("button", name="Enviar Sugestão")
    assert abs(suggest.bounding_box()["width"] - page.get_by_role("button", name="Código-fonte no GitHub").bounding_box()["width"]) < 2
    suggest.click()
    page.get_by_label("Sua sugestão").fill("Adorei o app, sugiro legendas.")
    page.get_by_role("button", name="Enviar mensagem").click()
    expect(page.locator("#toast")).to_contain_text("Mensagem enviada")
    wraps = [e for e in published if e["kind"] == 1059]
    assert wraps and wraps[-1]["tags"] == [["p", EQUINOX_PUB]] and "Adorei" not in json.dumps(wraps[-1])
    ok("sugestão enviada como mensagem direta criptografada")
    # 🤝 Propor, abaixo de Engajar: DM com o título como conteúdo base (para quem envia e para quem recebe), resposta e cobrança em zap.
    nav(page, "Início"); card(page, "Espelho Nostr")
    propose = page.get_by_role("button", name="🤝 Propor")
    assert propose.bounding_box()["y"] < page.get_by_role("button", name="Engajar").bounding_box()["y"] < page.locator("button.chip.react", has_text="Reagir").first.bounding_box()["y"], "ordem: Propor, Engajar, Reagir"
    propose.click()
    expect(page.locator(".propose-panel .base-card")).to_contain_text("Espelho Nostr")
    page.get_by_label("Sua proposta").fill("Posso legendar este filme?")
    page.locator(".propose-panel .check input").check()
    expect(page.get_by_label("Valor do zap (sats)")).to_be_visible()
    page.locator(".propose-panel .check input").uncheck()
    wraps_now = lambda: len({e["id"] for e in published if e["kind"] == 1059})
    before = wraps_now()
    page.get_by_role("button", name="Enviar proposta").click()
    expect(page.locator(".bubble.mine")).to_contain_text("Posso legendar este filme?")
    expect(page.locator(".base-card")).to_contain_text("Espelho Nostr")
    page.wait_for_timeout(600)
    assert wraps_now() == before + 2, "uma DM para o autor e uma cópia para quem enviou"
    assert "legendar" not in json.dumps([e for e in published if e["kind"] == 1059][-2:]), "DM cifrada"
    page.get_by_label("Sua resposta").fill("Aguardo o retorno.")
    page.get_by_role("button", name="Enviar resposta").click()
    expect(page.locator(".bubble.mine")).to_have_count(2)
    expect(page.get_by_label("Enviar uma fatura")).to_have_count(0)   # quem propôs não cobra
    expect(page.locator(".bubble.mine.tail-end")).to_have_count(1)    # pontinha só no último balão da sequência
    expect(page.locator(".bubble.mine").last).to_have_class(re.compile(r"tail-end"))
    # Links de imagem e de vídeo: o link continua visível e o conteúdo abre logo abaixo.
    page.get_by_label("Sua resposta").fill("Veja https://img.example/foto.png e https://img.example/clip.webm")
    page.get_by_role("button", name="Enviar resposta").click()
    media = page.locator(".bubble.mine", has_text="img.example/clip.webm")
    expect(media.locator("a.ext-link")).to_have_count(2)
    expect(media.locator("video")).to_have_count(1)
    expect(media.locator("img")).to_have_count(1)
    expect(media.locator("img")).to_be_visible()
    assert media.locator("a.ext-link").first.bounding_box()["y"] < media.locator("img").bounding_box()["y"] < media.locator("a.ext-link").nth(1).bounding_box()["y"] + 400
    assert media.locator("a.ext-link").nth(1).bounding_box()["y"] < media.locator("video").bounding_box()["y"], "vídeo abaixo do seu link"
    # Traduzir a conversa inteira e voltar aos originais.
    use_translation(page)
    buttons = page.locator(".bubbles .translate-btn")
    total = buttons.count()
    assert total >= 2, total
    page.get_by_role("button", name="Traduzir conversa").click()
    expect(page.locator(".bubbles .translate-btn[data-state=done]")).to_have_count(total)
    expect(media.locator("p")).to_contain_text("[pt] Veja")
    expect(media.locator("video")).to_have_count(1)   # a mídia continua abrindo na tradução
    page.get_by_role("button", name="Traduzir conversa").click()
    expect(page.locator(".bubbles .translate-btn[data-state=idle]")).to_have_count(total)
    expect(media.locator("p")).not_to_contain_text("[pt]")
    ok("propor: DM com conteúdo base, cópia para quem enviou e resposta; imagem e vídeo abrem abaixo do link; tradução da conversa")
    incoming = node("proposalfor", fx["second"]["pubkey"], fx["second"]["nsec"])
    injected.extend([incoming["wrap"], incoming["invoice"], incoming["profile"]])
    nav(page, "Ajustes"); page.get_by_role("button", name="Notas", exact=True).first.click()
    received = page.locator(".note-row", has_text="enviou uma proposta")
    expect(received).to_have_count(1, timeout=15000)
    expect(received).to_contain_text("Topa uma legenda")
    received.click()
    expect(page.locator(".base-card")).to_contain_text("Filme Alheio")
    expect(page.locator(".bubble.theirs").first).to_contain_text("Topa uma legenda em português?")
    # Cobrança recebida: fatura BOLT-11 com botão de pagar e de copiar, como em outros apps.
    expect(page.locator(".bubble.theirs", has_text="500 sats")).to_be_visible()
    page.evaluate("window.hasWallet = true")
    page.get_by_role("button", name="Pagar 500 sats").click()
    expect(page.locator("p[role=status]").last).to_contain_text("Fatura aberta na sua carteira")
    assert page.evaluate("window.calls.at(-1)") == ["lightning", "lnbc5000n1" + "q" * 60]
    page.get_by_role("button", name="Copiar fatura").click()
    expect(page.locator("#toast")).to_have_text("Fatura copiada.")
    before = wraps_now()
    expect(page.get_by_label("Valor (sats)")).to_be_hidden()
    page.get_by_label("Enviar uma fatura").check()
    page.get_by_label("Valor (sats)").fill("2100"); page.get_by_label("Sua resposta").fill("Pelo trabalho")
    page.get_by_role("button", name="Enviar fatura", exact=True).click()
    expect(page.locator(".bubble.mine", has_text=re.compile(r"2[.,]?100 sats"))).to_be_visible()
    mine_id = node("unwrapid", json.dumps([e for e in published if e["kind"] == 1059 and ["p", fx["second"]["pubkey"]] in e["tags"]][-1]), fx["second"]["nsec"])["id"]
    assert mine_id, "id da minha fatura"
    asked_invoice = lnurl_calls[-1]
    assert asked_invoice["amount"] == ["2100000"] and "nostr" not in asked_invoice, "fatura comum, não zap"
    expect(page.get_by_role("button", name="Copiar fatura")).to_have_count(1)   # só a recebida; a minha fica aguardando
    expect(page.get_by_text("Aguardando pagamento")).to_be_visible()
    expect(page.get_by_text("💸")).to_have_count(0)
    # Fatura: pedido, data e hora logo abaixo dele, e a situação embaixo de tudo.
    inv = page.locator(".bubble", has_text=re.compile(r"Pedido: 2[.,]100 sats"))
    y_request = inv.locator("strong").bounding_box()["y"]; y_stamp = inv.locator(".stamp").bounding_box()["y"]; y_status = inv.get_by_text("Aguardando pagamento").bounding_box()["y"]
    y_note = inv.locator("p").bounding_box()["y"]
    assert y_request < y_stamp < y_note < y_status, (y_request, y_stamp, y_note, y_status)
    received_box = page.locator(".bubble", has_text="Pedido: 500 sats")
    assert received_box.locator("strong").bounding_box()["y"] < received_box.locator(".stamp").bounding_box()["y"] < received_box.get_by_role("button", name="Recusar").bounding_box()["y"]
    expect(page.locator(".bubble", has_text="Pedido: 500 sats")).to_be_visible()
    expect(page.get_by_role("button", name="Marcar como pago")).to_have_count(0)
    page.wait_for_timeout(600)
    assert wraps_now() == before + 2
    page.get_by_label("Sua resposta").fill("Combinado, aguardo o zap."); page.get_by_role("button", name="Enviar resposta").click()
    expect(page.locator(".bubble.mine")).to_have_count(2)
    assert page.locator(".bubble.theirs.tail-start").count() >= 1, "pontinha no primeiro balão do outro"
    # Recusar: cancela a fatura recebida, centralizado, e some o pagar.
    recuse = page.get_by_role("button", name="Recusar")
    expect(recuse).to_have_count(1)
    assert page.locator(".decline-row").evaluate("el => getComputedStyle(el).justifyContent") == "center"
    before = wraps_now()
    recuse.click()
    expect(page.get_by_text("✕ Cancelado")).to_be_visible()
    assert page.get_by_text("✕ Cancelado").evaluate("e => getComputedStyle(e).color") == "rgb(255, 107, 107)", "vermelho"
    # Quem mandou a fatura vê "✕ Cancelado" no lugar de "Aguardando pagamento" quando a outra pessoa recusa.
    injected.append(node("declinefor", json.dumps({"to": fx["second"]["pubkey"], "root": incoming["root"], "target": mine_id}), incoming["sender"])["wrap"])
    page.get_by_role("button", name="Atualizar").click()
    expect(page.get_by_text("✕ Cancelado")).to_have_count(2, timeout=15000)
    expect(page.get_by_text("Aguardando pagamento")).to_have_count(0)
    expect(page.get_by_role("button", name="Pagar 500 sats")).to_have_count(0)
    expect(page.get_by_role("button", name="Recusar")).to_have_count(0)
    expect(page.locator(".bubble.mine")).to_have_count(2)   # a recusa não vira balão
    page.wait_for_timeout(600)
    assert wraps_now() == before + 2, "recusa enviada ao outro e cópia"
    ok("propor: proposta recebida com conteúdo base, resposta, cobrança em zap e fatura recusada")
    # Lista de conversas (as duas) e aviso para publicar onde receber mensagens (kind 10050).
    page.evaluate("window.__equinoxBack()")
    page.get_by_role("button", name="🤝 Propostas").click()
    expect(page.locator(".proposal-row")).to_have_count(2)
    expect(page.locator(".proposal-row", has_text="Filme Alheio")).to_be_visible()
    expect(page.get_by_text("Você ainda não publicou onde receber mensagens privadas")).to_be_visible()
    page.get_by_role("button", name="Ativar recebimento de mensagens").click()
    expect(page.locator("#toast")).to_contain_text("Relays de mensagens publicados.")
    assert [e for e in published if e["kind"] == 10050], "relays de mensagens publicados"
    expect(page.get_by_text("Você ainda não publicou onde receber mensagens privadas")).to_have_count(0)
    ok("propor: lista de conversas e relays de mensagens (10050)")
    injected.remove(incoming["profile"])   # o teste seguinte cria o perfil da conta do zero
    nav(page, "Ajustes")
    page.wait_for_timeout(4600)
    cached = page.evaluate("""() => new Promise((resolve) => {
        const open = indexedDB.open('equinox-cache', 1);
        open.onsuccess = () => { const get = open.result.transaction('kv').objectStore('kv').get('events'); get.onsuccess = () => resolve(get.result ? get.result.events.length : 0); };
        open.onerror = () => resolve(-1);
      })""")
    assert cached > 0, "os títulos deveriam estar no cache local"
    ok(f"cache local guardou {cached} títulos para a próxima abertura")
    stored = json.loads(page.evaluate("sessionStorage.getItem('s')"))
    assert [a["pubkey"] for a in stored["accounts"]] == [fx["second"]["pubkey"]]
    page.get_by_role("button", name="Editar conta").click()
    page.get_by_label("Foto (link https)").fill("https://img.example/eu.png"); page.get_by_label("Foto (link https)").blur()
    page.get_by_label("Capa do perfil").fill("https://img.example/capa.png"); page.get_by_label("Capa do perfil").blur()
    page.get_by_label("Nome de exibição").fill("Segunda Conta")
    expect(page.locator(".banner img")).to_have_count(1)
    expect(page.locator(".profile-card .avatar img")).to_have_count(1)
    page.get_by_role("button", name="Salvar perfil").click()
    page.get_by_role("button", name="Toque de novo para criar o perfil").click()
    expect(page.locator("#toast")).to_contain_text("Perfil salvo")
    expect(page.locator("#app .profile-name")).to_have_text("Segunda Conta")
    expect(page.locator("#app .banner img")).to_have_count(1)
    page.screenshot(path=SHOTS / "23-minha-conta.png", full_page=True)
    page.get_by_role("button", name="Sair e retirar").click()
    page.get_by_role("button", name="Toque de novo para sair").click()
    expect(page.get_by_role("button", name="Entrar com Amber")).to_be_visible()
    assert page.evaluate("sessionStorage.getItem('s')") is None
    ok("sair de uma conta mantém a outra; foto e capa na área da conta")
    context.close()

    # Post de texto recebe resposta kind 1 (NIP-10), e visitante só lê.
    context, page = start(browser)
    page.get_by_label("Chave privada nsec").fill(fx["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    card(page, "Post Kinostr")
    expect(page.get_by_text("Ainda não há comentários.")).to_be_visible(timeout=10000)
    page.get_by_label("Escreva um comentário").fill("Resposta ao post")
    page.get_by_role("button", name="Comentar", exact=True).click()
    expect(page.locator(".comment-text")).to_have_text(["Resposta ao post"])
    ev = published[-1]
    assert ev["kind"] == 1 and [t[3] for t in ev["tags"] if t[0] == "e"] == ["root"]
    ok("post de texto: comentário é uma resposta NIP-10")
    context.close()
    context, page = start(browser)
    page.get_by_role("button", name="Explorar sem entrar").click()
    card(page, "Espelho Nostr")
    expect(page.locator(".comment")).not_to_have_count(0)
    expect(page.get_by_label("Escreva um comentário")).to_have_count(0)
    page.locator(".social > .reactions").get_by_role("button", name="Reagir").click()
    expect(page.locator("#toast")).to_contain_text("Entre para reagir")
    ok("visitante lê comentários e precisa entrar para interagir")
    context.close()

    # ---------- Vimeo, Dailymotion, OK.ru, Documentários e envio de arquivos ----------
    import hashlib, base64
    photo = clip.parent / "foto-com-gps.jpg"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=64x48", "-frames:v", "1", str(photo)], check=True)
    raw = photo.read_bytes()
    exif = b"Exif\x00\x00MM\x00*\x00\x00\x00\x08\x00\x00\x00\x00\x00\x00SEGREDO-GPS"
    photo.write_bytes(raw[:2] + b"\xff\xe1" + (len(exif) + 2).to_bytes(2, "big") + exif + raw[2:])

    # Lista de episódios: um link por linha vira um episódio, mesmo com "Links do vídeo" vazio.
    published.clear()
    context, page = start(browser)
    page.get_by_label("Chave privada nsec").fill(fx["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    nav(page, "Publicar")
    episodes_box = page.get_by_label("Links dos episódios (um por linha)")
    expect(episodes_box).to_be_hidden()
    page.get_by_label("Categoria").select_option(label="Série")
    expect(episodes_box).to_be_visible()
    page.get_by_label("Título").fill("Aventuras do Mar")
    page.get_by_label("Nome da série (repita igual em todos os episódios)").fill("Aventuras do Mar")
    page.get_by_label("Essa temporada").fill("2"); page.get_by_label("O primeiro episódio").fill("5")
    episodes_box.fill("https://youtu.be/dQw4w9WgXcQ\nhttps://youtu.be/9bZkp7q19f0")
    page.get_by_role("button", name="Adicionar outra temporada").click()
    expect(page.get_by_label("Essa temporada")).to_have_count(2)
    expect(page.get_by_label("Essa temporada").nth(1)).to_have_value("3")
    page.get_by_label("Links dos episódios (um por linha)").nth(1).fill("https://vimeo.com/76979871/abc123def4")
    page.get_by_label("Outros links para os episódios (opcional)").fill("https://dai.ly/x8abc12")
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("3 episódios publicados")
    def series_events():
        return sorted({e["id"]: e for e in published if e["kind"] == 34235}.values(), key=lambda e: (int(next(t[1] for t in e["tags"] if t[0] == "season")), int(next(t[1] for t in e["tags"] if t[0] == "episode"))))
    tag = lambda e, name: next(t[1] for t in e["tags"] if t[0] == name)
    def latest_series():
        newest = {}
        for e in series_events():
            d = tag(e, "d")
            if d not in newest or e["created_at"] >= newest[d]["created_at"]: newest[d] = e
        return list(newest.values())
    got = series_events()
    assert [(tag(e, "season"), tag(e, "episode")) for e in got] == [("2", "5"), ("2", "6"), ("3", "1")], got
    assert all(["series", "Aventuras do Mar"] in e["tags"] for e in got)
    assert len({tag(e, "d") for e in got}) == 3
    def sources(e): return [t[1].split(" ")[1] for t in e["tags"] if t[0] == "imeta"]
    assert "dQw4w9WgXcQ" in sources(got[0])[0] and "9bZkp7q19f0" in sources(got[1])[0] and "vimeo" in sources(got[2])[0]
    # Cada episódio tem só a própria fonte e a fonte extra em comum: nada de links dos outros episódios.
    assert [len(sources(e)) for e in got] == [2, 2, 2] and all("dailymotion" in sources(e)[1] for e in got), [sources(e) for e in got]
    assert any("Episódio 5" in tag(e, "title") for e in got)
    # A lista de episódios fica logo abaixo do vídeo (antes do título), com um ✎ por episódio, à direita.
    expect(page.locator(".episodes .file")).to_have_count(3)
    expect(page.locator(".episode-edit")).to_have_count(3)
    assert page.locator(".episodes").bounding_box()["y"] < page.locator("h2.title").bounding_box()["y"], "lista acima do título"
    assert page.locator(".episode-edit").first.bounding_box()["x"] > page.locator(".episodes .file").first.bounding_box()["x"], "✎ à direita"
    # Os episódios pertencem ao primeiro botão de fonte: outro botão esconde a lista, e voltar ao primeiro a traz de volta.
    fonts = page.locator(".player .chips .chip")
    fonts.nth(1).click()
    expect(page.locator(".episodes")).to_be_hidden()
    fonts.nth(0).click()
    expect(page.locator(".episodes")).to_be_visible()
    # Na própria publicação, "Engajar" vira se promover pagando ao Equinox (mesmo endereço do Incentivar).
    page.get_by_role("button", name="Engajar").click()
    expect(page.get_by_role("heading", name="Se Promover Pagando ao Equinox:")).to_be_visible()
    expect(page.locator(".donate-panel .key").last).to_have_text("Carteira: equinox@blitzwalletapp.com")
    page.get_by_role("button", name="Engajar").click()

    # "Editar" abre o conjunto inteiro; o ✎ edita um episódio só.
    before = len({e["id"] for e in published if e["kind"] == 34235})
    page.get_by_role("button", name="Editar", exact=True).click()
    expect(page.locator("main")).to_contain_text("Editar série")
    expect(page.get_by_label("Links dos episódios (um por linha)")).to_have_count(2)
    expect(page.get_by_label("Links dos episódios (um por linha)").first).to_have_value("https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://www.youtube.com/watch?v=9bZkp7q19f0")
    expect(page.get_by_label("Links dos episódios (um por linha)").nth(1)).to_have_value("https://vimeo.com/76979871/abc123def4")
    expect(page.get_by_label("Outros links para os episódios (opcional)")).to_have_value("https://www.dailymotion.com/video/x8abc12")
    expect(page.get_by_label("Categoria")).to_have_value("serie")
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("Nada mudou")
    # Só os campos do conjunto (hashtags, sinopse...) mudaram: todos os episódios são atualizados.
    page.get_by_label("Hashtags").press_sequentially(" #marinha");
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("episódios salvos")
    assert all({"marinha"} <= {t[1] for t in e["tags"] if t[0] == "t"} for e in latest_series()), "hashtags e sinopse em todos"
    # Hashtag que é sinônimo de outra categoria é descartada: a pessoa precisa saber por quê, em vez de ver "Nada mudou".
    page.get_by_role("button", name="Editar", exact=True).click()
    page.get_by_label("Hashtags").fill("documentário")
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("#documentário")
    page.get_by_label("Hashtags").fill("marinha serie equinox")
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("já aplicadas pelo app")
    expect(page.locator("#toast")).to_contain_text("#serie")
    page.get_by_role("button", name="Voltar").click() if page.get_by_role("button", name="Voltar").count() else None
    leave_yes(page)   # as hashtags digitadas e não salvas fazem a tela perguntar
    page.get_by_role("button", name="Editar", exact=True).click() if page.get_by_role("button", name="Editar", exact=True).count() else None
    before = len({e["id"] for e in published if e["kind"] == 34235})
    page.get_by_label("Links dos episódios (um por linha)").first.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://youtu.be/Zi_XLOBDo_Y")
    page.get_by_label("Links dos episódios (um por linha)").nth(1).fill("https://vimeo.com/76979871/abc123def4\nhttps://youtu.be/kJQP7kiw5Fk")
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("2 episódios salvos")
    assert len({e["id"] for e in published if e["kind"] == 34235}) == before + 2  # 1 atualizado + 1 novo; o resto não foi reenviado
    assert len({tag(e, "d") for e in series_events()}) == 4, "o episódio alterado manteve o endereço"
    assert all(len(sources(e)) == 2 for e in series_events()), [sources(e) for e in series_events()]
    expect(page.locator(".episodes .file")).to_have_count(4)

    # Repetir o nome da série atualiza a que já existe, sem duplicar.
    nav(page, "Publicar")
    page.get_by_label("Categoria").select_option(label="Série")
    page.get_by_label("Título").fill("Aventuras do Mar")
    page.get_by_label("Nome da série (repita igual em todos os episódios)").fill("Aventuras do Mar")
    page.get_by_label("Essa temporada").fill("2"); page.get_by_label("O primeiro episódio").fill("5")
    page.get_by_label("Links dos episódios (um por linha)").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://www.youtube.com/watch?v=Zi_XLOBDo_Y")
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("Nada mudou")
    assert len({tag(e, "d") for e in series_events()}) == 4

    # Episódios que ficaram de fora da lista só são apagados depois de confirmar.
    page.get_by_role("button", name="Editar", exact=True).click() if page.get_by_role("button", name="Editar", exact=True).count() else None
    nav(page, "Início"); leave_yes(page); card(page, "Aventuras do Mar")
    page.get_by_role("button", name="Editar", exact=True).click()
    page.get_by_label("Links dos episódios (um por linha)").nth(1).fill("https://vimeo.com/76979871/abc123def4")
    expect(page.locator(".leftover")).to_contain_text("1 episódios ficaram de fora da lista")
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("Toque em Salvar de novo")
    assert not [e for e in published if e["kind"] == 5], "nada apagado antes de confirmar"
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("episódios salvos")
    assert [e for e in published if e["kind"] == 5], "pedido de exclusão enviado"
    expect(page.locator(".episodes .file")).to_have_count(3)
    page.locator(".episode-edit").first.click()
    expect(page.locator("main")).to_contain_text("Editar publicação")
    expect(page.get_by_label("Temporada", exact=True)).to_be_visible(); expect(page.get_by_label("Episódio", exact=True)).to_be_visible()
    expect(page.get_by_label("Links dos episódios (um por linha)")).to_have_count(0)
    # Série com episódios de volta para filme: o primeiro episódio fica e os outros são apagados (depois de confirmar).
    nav(page, "Início"); leave_yes(page); card(page, "Aventuras do Mar")
    page.get_by_role("button", name="Editar", exact=True).click()
    page.get_by_label("Categoria").select_option(label="Filme")
    expect(page.get_by_label("Links dos episódios (um por linha)").first).to_be_hidden()
    deleted_before = len([e for e in published if e["kind"] == 5])
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("Toque em Salvar de novo")
    assert len([e for e in published if e["kind"] == 5]) == deleted_before, "nada apagado antes de confirmar"
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("Alterações salvas")
    assert len([e for e in published if e["kind"] == 5]) > deleted_before, "episódios apagados"
    film = [e for e in published if e["kind"] == 34235 and any(t[0] == "t" and t[1] == "filme" for t in e["tags"])][-1]
    assert not [t for t in film["tags"] if t[0] in ("series", "season", "episode")], film["tags"]
    expect(page.locator(".episodes .file")).to_have_count(0)
    # E de filme para série: escolher "Série" mostra as caixas de episódios, já com o link do filme.
    page.get_by_role("button", name="Editar", exact=True).click()
    page.get_by_label("Categoria").select_option(label="Série")
    box = page.get_by_label("Links dos episódios (um por linha)")
    expect(box).to_be_visible()
    first_link = box.input_value().strip()
    assert first_link.startswith("https://"), first_link
    box.fill(first_link + "\nhttps://youtu.be/9bZkp7q19f0")
    page.locator("form button[type=submit]").evaluate("(e) => e.click()")
    expect(page.locator("#toast")).to_contain_text("2 episódios")
    expect(page.locator(".episodes .file")).to_have_count(2)
    context.close()
    ok("publicar série: uma lista de links vira episódios numerados, com 'Links do vídeo' vazio")

    published.clear()
    context, page = start(browser)
    page.get_by_label("Chave privada nsec").fill(fx["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    nav(page, "Publicar")
    categories = page.get_by_label("Categoria").locator("option")
    expect(categories).to_have_text(["Filme", "Série", "Curta", "Outro"])
    kind = page.get_by_label("Tipo (opcional)")
    expect(kind.locator("option")).to_have_text(["Nenhum", "Anime", "Animação", "Live-action", "Documentário", "Entrevista"])
    for decade in ("#anos1900", "#anos1890", "#anos1880"): expect(page.locator(".hashtags.suggest .hashtag", has_text=decade)).to_be_visible()
    series_name = page.get_by_label("Nome da série (repita igual em todos os episódios)")
    expect(series_name).to_be_hidden()
    page.get_by_label("Categoria").select_option(label="Série")
    expect(series_name).to_be_visible()
    page.get_by_label("Título").fill("Rios do Brasil")
    page.get_by_label("Categoria").select_option(label="Curta")
    expect(series_name).to_be_hidden()
    kind.select_option(label="Documentário")
    country = page.get_by_label("País de origem (opcional)")
    names = country.locator("option").all_inner_texts()
    assert names[0] == "Nenhum" and len(names) == 45, names
    assert {"Rússia", "Canadá", "Índia", "Dinamarca", "Brasil", "Países Baixos"} <= set(names), names
    assert names[1:] == sorted(names[1:], key=lambda n: __import__("unicodedata").normalize("NFD", n).encode("ascii", "ignore").decode().lower()), names
    assert page.locator("label", has=country).bounding_box()["y"] > page.locator("label", has=kind).bounding_box()["y"], "o país vem depois do tipo"
    country.select_option(label="Brasil")
    # Espaço dentro do endereço não quebra o link nem cria outro; só a quebra de linha separa links.
    page.get_by_label("Links do vídeo").fill("https://pomf2.lain.la/f/meu video.mp4")
    expect(page.locator(".detected .ok")).to_have_count(1)
    expect(page.locator(".detected")).to_contain_text("Pomf")
    page.get_by_label("Links do vídeo").fill("https://vimeo.com/76979871/abc123def4\nhttps://dai.ly/x8abc12\nhttps://ok.ru/video/1234567890123\nhttps://www.bitchute.com/video/UGlrF9o9b-Q/")
    expect(page.locator(".detected .ok")).to_have_count(4)
    for label in ("Vimeo", "Dailymotion", "OK.ru", "BitChute"):
        expect(page.locator(".detected")).to_contain_text(label)
    page.get_by_label("Links do vídeo").fill("https://rumble.com/v6xy9z0-meu-video.html\nhttps://tankie.tube/w/9Yq8RZqkQmXz2Hn5qT4s7V\nhttps://peertube.tv/videos/watch/52a10666-3a18-4e73-93da-e8d3c12c305a")
    expect(page.locator(".detected .ok")).to_have_count(3)
    for label in ("Rumble", "PeerTube"):
        expect(page.locator(".detected")).to_contain_text(label)
    page.get_by_label("Links do vídeo").fill("https://www.youtube.com/watch?v=YdKzpV7sa10&list=PL71922DE34C9673BD")
    expect(page.locator(".detected .ok")).to_have_count(1)
    expect(page.locator(".detected")).to_contain_text("YouTube")
    page.get_by_label("Links do vídeo").fill("https://tankie.tube/w/p/fW7WGXzbLRVUzNHJwSszWo")
    expect(page.locator(".detected .ok")).to_have_count(1)
    expect(page.locator(".detected")).to_contain_text("PeerTube")

    # Primal Blossom é o primeiro e o padrão; Pomf e AnonDrop (externos) ficam logo acima de "Outro servidor".
    server = page.get_by_label("Servidor de mídia")
    expect(server.locator("option")).to_have_text(["Primal Blossom", "blossom.band (nostr.build)", "nostrcheck.me", "Nostrmedia", "LiberMedia", "Pomf - Lain.la (Externo)", "AnonDrop (Externo)", "Outro servidor"])
    expect(server).to_have_value("primal")
    expect(page.locator(".upload-panel p.muted").first).to_contain_text("Os limites são definidos pelo provedor. A estimativa atual é de que suporte uploads de mais de 3 GB por vídeo.")
    server.select_option("anondrop")
    expect(page.locator(".upload-panel p.notice").first).to_contain_text("AnonDrop não reproduz vídeos e imagens aqui, é só para upload e download.")
    video_input = page.locator('input[data-upload="video"]')
    video_input.set_input_files(str(clip))
    page.get_by_role("button", name="Enviar arquivo").click()
    expect(page.get_by_label("Links do vídeo")).to_have_value(re.compile("https://gcc.anondrop.net/f/enviado123"), timeout=15000)
    sent_anon = uploads[-1]
    assert sent_anon["method"] == "POST" and "authorization" not in sent_anon["headers"]
    if sent_anon["body"] is not None:
        assert b'name="file"; filename="equinox.webm"' in sent_anon["body"]
    ok("AnonDrop (Externo), com aviso e envio sem assinatura")
    uploads.clear()
    page.get_by_label("Links do vídeo").fill("")
    server.select_option("pomf2")
    expect(page.locator(".upload-panel p.notice").first).to_contain_text("Não exagere nos envios. O limite é de 1 GB por arquivo.")
    video_input.set_input_files(str(clip))
    expect(page.locator(".upload-status")).to_contain_text("não é um servidor do Nostr")
    page.screenshot(path=SHOTS / "29-pomf-aviso.png", full_page=True)
    page.get_by_role("button", name="Enviar arquivo").click()
    expect(page.get_by_label("Links do vídeo")).to_have_value(re.compile("https://pomf2.lain.la/f/enviado.webm"), timeout=15000)
    sent_pomf = uploads[-1]
    assert sent_pomf["method"] == "POST" and "authorization" not in sent_pomf["headers"]
    if sent_pomf["body"] is not None:
        assert b'name="files[]"; filename="equinox.webm"' in sent_pomf["body"]
    ok("Pomf (Externo), com aviso de uso e envio sem assinatura")
    uploads.clear()
    page.get_by_label("Links do vídeo").fill("https://vimeo.com/76979871/abc123def4\nhttps://dai.ly/x8abc12\nhttps://ok.ru/video/1234567890123\nhttps://www.bitchute.com/video/UGlrF9o9b-Q/")
    server.select_option("libermedia")

    # LiberMedia: sem protocolo aberto, o app explica e oferece o site, sem assinar nem enviar.
    video_input.set_input_files(str(clip))
    expect(page.locator(".upload-status")).to_contain_text("media.libernet.app")
    assert not uploads
    page.get_by_role("button", name="Enviar arquivo").click()
    expect(page.locator(".upload-status")).to_contain_text("não aceitou envios pelo app", timeout=15000)
    expect(page.get_by_role("button", name="Abrir LiberMedia")).to_be_visible()
    page.screenshot(path=SHOTS / "24-libermedia-recusou.png", full_page=True)

    server.select_option("blossom.band")
    video_input.set_input_files({"name": "pagina.html", "mimeType": "text/html", "buffer": b"<p>"})
    expect(page.locator(".upload-status")).to_contain_text("Escolha um arquivo de vídeo")
    video_input.set_input_files(str(clip))
    page.get_by_role("button", name="Enviar arquivo").click()
    sha = hashlib.sha256(clip.read_bytes()).hexdigest()
    links = page.get_by_label("Links do vídeo")
    expect(links).to_have_value(re.compile(re.escape(f"https://blossom.band/{sha}.webm")), timeout=15000)
    sent_video = uploads[-1]
    assert sent_video["method"] == "PUT" and sent_video["headers"]["x-sha-256"] == sha
    auth = json.loads(base64.b64decode(sent_video["headers"]["authorization"][6:]))
    assert auth["kind"] == 24242 and ["x", sha] in auth["tags"] and ["server", "blossom.band"] in auth["tags"] and node("verify", json.dumps(auth))
    expect(page.get_by_label("Título")).to_have_value("Rios do Brasil")
    expect(page.locator(".detected .ok")).to_have_count(5)
    ys = lambda loc: loc.first.bounding_box()["y"]
    assert ys(page.get_by_text("Cole links de arquivos")) < ys(page.locator(".upload-panel")) < ys(page.get_by_label("Capa (link https, opcional)")) < ys(page.get_by_label("Links do vídeo (um por linha; o primeiro é o preferido)")), "ordem: aviso e envio, capa, links"
    ok("publicar: aviso e envio de arquivos acima da capa, capa acima dos links")

    page.locator('input[data-upload="cover"]').set_input_files(str(photo))
    page.get_by_role("button", name="Enviar arquivo").click()
    cover = page.get_by_label("Capa (link https, opcional)")
    expect(cover).to_have_value(re.compile(r"https://blossom\.band/[0-9a-f]{64}\.jpg"), timeout=15000)
    body = uploads[-1]["body"]
    if body is not None:
        assert body[:2] == b"\xff\xd8" and b"SEGREDO-GPS" not in body, "metadados da foto não foram removidos"
    assert uploads[-1]["headers"]["x-sha-256"] != hashlib.sha256(photo.read_bytes()).hexdigest()
    expect(page.get_by_text("Envios recentes (4)")).to_be_visible()
    page.screenshot(path=SHOTS / "25-envio.png", full_page=True)
    ok("LiberMedia com saída pelo site; envio Blossom de vídeo e capa sem metadados" + (" (corpo conferido)" if body else " (hash conferido)"))

    page.locator("form [type=submit]").last.click()
    expect(page.get_by_role("heading", name="Rios do Brasil").first).to_be_visible()
    event = [e for e in published if e["kind"] == 34235][-1]
    assert ["t", "documentario"] in event["tags"]
    assert ["L", "ISO-3166-1"] in event["tags"] and ["l", "BR", "ISO-3166-1"] in event["tags"]
    assert any(t[0] == "imeta" and f"x {sha}" in t for t in event["tags"])
    expected = ["https://player.vimeo.com/video/76979871?h=abc123def4&playsinline=1&dnt=1",
                "https://www.dailymotion.com/embed/video/x8abc12", "https://ok.ru/videoembed/1234567890123",
                "https://www.bitchute.com/embed/UGlrF9o9b-Q/"]
    chips = page.locator(".player .chips button")
    expect(chips).to_have_count(5)
    for index, src in enumerate(expected):
        if index: chips.nth(index).click()
        expect(page.locator("iframe")).to_have_attribute("src", src)
        assert "allow-top-navigation" not in page.locator("iframe").get_attribute("sandbox")
    chips.nth(4).click(); playing(page)
    page.screenshot(path=SHOTS / "26-fontes-novas.png", full_page=True)
    ok("publica documentário; Vimeo, Dailymotion, OK.ru, BitChute e arquivo enviado abrem no player")

    nav(page, "Início"); page.get_by_role("button", name="Documentários", exact=True).click()
    expect(page.get_by_role("heading", name="No Nostr")).to_be_visible()
    expect(page.locator(".card", has_text="Rios do Brasil").first).to_be_visible()
    expect(page.get_by_role("heading", name="Internet Archive")).to_be_visible()
    expect(page.locator(".card", has_text="Clássico do Acervo")).to_be_visible()
    page.screenshot(path=SHOTS / "27-documentarios.png", full_page=True)
    nav(page, "Início"); page.get_by_role("button", name="Tudo", exact=True).click()
    expect(page.locator("h2", has_text="Documentários")).to_be_visible()
    ok("seção Documentários junta Nostr e Internet Archive")

    nav(page, "Ajustes"); page.get_by_role("button", name="Editar conta").click()
    expect(page.get_by_label("Servidor de mídia")).to_have_value("blossom.band")
    page.locator('input[data-upload="picture"]').set_input_files(str(photo))
    page.get_by_role("button", name="Enviar arquivo").click()
    expect(page.get_by_label("Foto (link https)")).to_have_value(re.compile(r"https://blossom\.band/"), timeout=15000)
    expect(page.locator(".profile-card .avatar img")).to_have_count(1)
    page.get_by_label("Servidor de mídia").select_option("custom")
    page.get_by_label("Endereço do servidor").fill("http://inseguro.example")
    page.locator('input[data-upload="banner"]').set_input_files(str(photo))
    expect(page.locator(".upload-status")).to_contain_text("endereço https")
    ok("foto do perfil por envio; servidor próprio exige https")
    context.close()

    # ---------- Envio nativo (ponte Android simulada) ----------
    published.clear()
    published.append(node("sign", json.dumps({"kind": 10063, "created_at": int(time.time()) - 5, "content": "",
        "tags": [["server", "https://midia.minha.example"]]}), fx["secret"]))
    native_init = lambda page: page.add_init_script("""
      const check = (t) => { if (t !== 'token-de-teste') throw new Error('token'); };
      const media = (m, wait = 20) => setTimeout(() => window.__equinoxMedia(m), wait);
      window.calls = []; window.headStatus = 413;
      const SHA = 'a'.repeat(64);
      window.EquinoxNative = {
        signerAvailable: () => false,
        loadSession: (t) => (check(t), sessionStorage.getItem('s')),
        saveSession: (t, v) => (check(t), sessionStorage.setItem('s', v), true),
        clearSession: (t) => (check(t), sessionStorage.removeItem('s')),
        setSecureScreen: (t) => check(t), copyText: (t, text) => (check(t), window.calls.push(['copy', text]), true),
        openExternal: (t) => check(t),
        mediaPick: (t, id, kind) => { check(t); window.calls.push(['pick', kind]); media({ id, handle: 'arquivo-' + kind, name: 'ferias.mp4', type: 'video/mp4', size: 73400320 }); },
        mediaPrepare: (t, id, file, clean) => { check(t); window.calls.push(['prepare', file, clean]); media({ id, progress: 0.5 }); media({ id, sha256: SHA, size: 73400320 }, 40); },
        mediaRequest: (t, id, raw) => {
          check(t); const spec = JSON.parse(raw); window.calls.push(['request', spec]);
          if (spec.method === 'HEAD') media({ id, status: window.headStatus, text: '', reason: window.headStatus === 413 ? 'maximum is 20 MiB' : '' });
          else if (window.drop) { window.drop = false; media({ id, failure: 'dropped', percent: 37, detail: 'IOException: Broken pipe' }); }
          else { media({ id, progress: 0.6 }); media({ id, progress: 1 }, 40); media({ id, status: 201, reason: '', text: JSON.stringify({ url: 'https://midia.minha.example/' + SHA + '.mp4', sha256: SHA }) }, 80); }
        },
        mediaCancel: (t, id) => { check(t); media({ id, failure: 'cancelled' }); },
        mediaRelease: (t, file) => (check(t), window.calls.push(['release', file])),
      };""")
    context, page = start(browser, native_init)
    page.get_by_label("Chave privada nsec").fill(fx["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    nav(page, "Publicar")
    server = page.get_by_label("Servidor de mídia")
    expect(server).to_have_value("list:https://midia.minha.example", timeout=15000)
    expect(page.locator(".upload-panel")).to_contain_text("Da sua lista de servidores")
    expect(server.locator("option").first).to_have_text("Primal Blossom")
    expect(server.locator("option").nth(1)).to_have_text("midia.minha.example")
    expect(server.locator("option").nth(-2)).to_have_text("AnonDrop (Externo)")
    page.locator('button[data-upload="video"]').click()
    expect(page.locator(".upload-status")).to_contain_text("ferias.mp4 · 70.0 MB")
    page.get_by_role("button", name="Enviar arquivo").click()
    expect(page.locator(".upload-status")).to_contain_text("grande demais para este servidor. (maximum is 20 MiB)")
    page.get_by_text("Detalhes técnicos").click()
    expect(page.locator(".upload-report pre")).to_contain_text("HEAD https://midia.minha.example/upload [base64] → HTTP 413 · maximum is 20 MiB")
    page.get_by_role("button", name="Copiar detalhes").click()
    report = page.evaluate("window.calls.filter(c => c[0] === 'copy').at(-1)[1]")
    assert "Equinox " in report and "Nostr ey" not in report and fx["nsec"] not in report
    assert not page.evaluate("window.calls.some(c => c[0] === 'request' && c[1].method === 'PUT')")
    page.screenshot(path=SHOTS / "28-envio-recusado.png", full_page=True)

    page.evaluate("window.headStatus = 200; window.drop = true")
    page.get_by_role("button", name="Tentar de novo").click()
    page.get_by_role("button", name="Enviar arquivo").click()
    expect(page.locator(".upload-status")).to_contain_text("caiu durante o envio (37% enviado)")
    page.get_by_role("button", name="Tentar de novo").click()
    page.get_by_role("button", name="Enviar arquivo").click()
    expect(page.get_by_label("Links do vídeo")).to_have_value(f"https://midia.minha.example/{'a' * 64}.mp4", timeout=15000)
    put = page.evaluate("window.calls.filter(c => c[0] === 'request' && c[1].method === 'PUT').at(-1)[1]")
    assert put["file"] == "arquivo-video" and put["mime"] == "video/mp4" and put["headers"]["X-SHA-256"] == "a" * 64
    assert page.evaluate("window.calls.at(-1)") == ["release", "arquivo-video"]
    ok("envio nativo: servidor da lista pessoal, recusa antes de enviar, relatório, nova tentativa e link no formulário")
    context.close()

    # ---------- Transmissão para a TV (ponte simulada: uma TV DLNA) ----------
    cast_init = lambda page: page.add_init_script("""
      const check = (t) => { if (t !== 'token-de-teste') throw new Error('token'); };
      window.calls = [];
      window.EquinoxNative = {
        signerAvailable: () => false,
        loadSession: (t) => (check(t), sessionStorage.getItem('s')),
        saveSession: (t, v) => (check(t), sessionStorage.setItem('s', v), true),
        clearSession: (t) => (check(t), sessionStorage.removeItem('s')),
        setSecureScreen: (t) => check(t), openExternal: (t) => check(t),
        audioActive: (t) => (check(t), window.__audio !== false),
        setPlayback: (t, mode) => (check(t), window.calls.push(['playback', mode])),
        castScan: (t, id) => { check(t); setTimeout(() => window.__equinoxCast({ id, event: 'device', device: { key: 'tv1', name: 'TV da Sala', kind: 'dlna', control: 'http://192.168.0.9:1/ctl' } }), 30); setTimeout(() => window.__equinoxCast({ id, event: 'done' }), 200); },
        castStopScan: (t) => check(t),
        castServe: (t, id, url, mime, host) => {
          check(t); window.calls.push(['serve', url, host]);
          const failing = window.serveFails;
          setTimeout(() => window.__equinoxCast(failing
            ? { id, event: 'failed', reason: failing }
            : { id, event: 'served', url: 'http://192.168.0.5:4000/v/abc.mp4', mime }), 10);
        },
        castUnserve: (t) => { check(t); window.calls.push(['unserve']); },
        castDlna: (t, id, control, action, uri, mime, title, seconds) => { check(t); window.calls.push(['dlna', action, uri, seconds]); setTimeout(() => window.__equinoxCast(Object.assign({ id, ok: true, status: 200 }, action === 'mute' ? { state: 'muted' } : {}, action === 'info' ? (window.tvInfo || {}) : {})), 10); },
        castKeep: (t, on, tv, title, playing) => { check(t); window.calls.push(['keep', on, tv, title, playing]); },
      };""")
    context, page = start(browser, cast_init)
    page.get_by_label("Chave privada nsec").fill(fx["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    nav(page, "Início"); card(page, "Anime Direto"); playing(page)
    page.evaluate("document.querySelector('video').muted = true; document.querySelector('video').play()")
    page.wait_for_function("window.calls.some(c => c[0] === 'playback' && c[1] === 'video')", timeout=5000)
    expect(page.get_by_role("button", name="Transmitir para a TV")).to_have_text("Transmitir")
    assert page.locator(".btn svg.ico-tv").count() == 1 and "📺" not in page.locator(".player").inner_text()
    page.get_by_role("button", name="Transmitir para a TV").scroll_into_view_if_needed(); page.screenshot(path=SHOTS / "25-botao-transmitir.png")
    page.get_by_role("button", name="Transmitir para a TV").click()
    page.get_by_role("button", name="TV da Sala").click()
    expect(page.locator(".cast-bar")).to_contain_text("Transmitindo para TV da Sala")
    # A TV recebe o endereço do celular (http, rede local), não o da fonte; o celular é quem busca o vídeo.
    assert page.evaluate("window.calls.filter(c => c[0] === 'serve').length") == 1
    assert page.evaluate("window.calls.find(c => c[0] === 'serve')[2]") == "192.168.0.9", "o servidor usa o endereço da TV para achar a rede certa"
    assert page.evaluate("window.calls.filter(c => c[0] === 'dlna').map(c => c[1]).slice(0, 3)") == ["stop", "load", "play"]
    assert page.evaluate("window.calls.find(c => c[0] === 'dlna' && c[1] === 'load')[2]") == "http://192.168.0.5:4000/v/abc.mp4"
    assert page.evaluate("document.querySelector('video').paused"), "o celular pausa quando a TV assume"
    page.screenshot(path=SHOTS / "22-transmitindo.png")
    # Volume: três botões só com símbolo (sem texto), à direita de "Pular abertura", na mesma linha.
    vol = page.locator(".cast-volume .btn")
    expect(vol).to_have_count(3)
    assert [vol.nth(i).get_attribute("aria-label") for i in range(3)] == ["Silenciar", "Diminuir volume", "Aumentar volume"]
    assert all(vol.nth(i).inner_text().strip() == "" and vol.nth(i).locator("svg").count() == 1 for i in range(3))
    stop_box = page.get_by_role("button", name="Pular abertura").bounding_box(); vol_box = vol.first.bounding_box()
    assert vol_box["x"] >= stop_box["x"] + stop_box["width"] + 8 and abs(vol_box["y"] - stop_box["y"]) <= 2, "volume fica à direita de Pular abertura, na mesma linha, com folga"
    vol.nth(2).click(); vol.nth(1).click(); vol.nth(0).click()
    page.wait_for_function("window.calls.filter(c => c[0] === 'dlna' && (c[1] === 'volume' || c[1] === 'mute')).length === 3", timeout=5000)
    assert page.evaluate("window.calls.filter(c => c[0] === 'dlna' && c[1] === 'volume').map(c => c[3])") == [5, -5]
    # Ícones centralizados nos botões: o centro do desenho coincide com o do botão (±1px); "10" e o ícone com o mesmo espaço.
    centre = page.evaluate("""() => [...document.querySelectorAll('.cast-controls .btn')].map((b) => {
      const r = b.getBoundingClientRect(); const i = b.querySelector('svg').getBoundingClientRect(); const x = b.querySelector('span');
      const gap = x ? (x.getBoundingClientRect().left > i.left ? x.getBoundingClientRect().left - i.right : i.left - x.getBoundingClientRect().right) : null;
      return { dx: (i.left + i.width / 2) - (r.left + r.width / 2), gap };
    })""")
    assert abs(centre[1]["dx"]) <= 1, centre
    assert abs(centre[0]["gap"] - centre[2]["gap"]) <= 1, centre
    # Mudo ligado: o botão fica laranja (a cor do app).
    expect(vol.first).to_have_class(re.compile(r"\bon\b"))
    assert vol.first.evaluate("(b) => getComputedStyle(b).backgroundColor") != vol.nth(1).evaluate("(b) => getComputedStyle(b).backgroundColor")
    # Notificação em segundo plano: a TV e o título foram para o serviço do Android.
    keep = page.evaluate("window.calls.filter(c => c[0] === 'keep' && c[1]).at(-1)")
    assert keep[2] == "TV da Sala" and keep[3] == "Anime Direto", keep
    # Pular abertura: +1m30s; "Retomar" mostra a última posição e volta para ela.
    page.get_by_role("button", name="Pular abertura").click()
    page.wait_for_function("window.calls.some(c => c[0] === 'dlna' && c[1] === 'seek' && c[3] >= 90 && c[3] < 95)", timeout=5000)
    expect(page.get_by_role("button", name=re.compile(r"^Retomar \(1:3\d\)$"))).to_be_visible()
    n = page.evaluate("window.calls.filter(c => c[0] === 'dlna' && c[1] === 'seek').length")
    page.get_by_role("button", name=re.compile(r"^Retomar")).click()
    page.wait_for_function("(n) => window.calls.filter(c => c[0] === 'dlna' && c[1] === 'seek').length > n", arg=n, timeout=5000)
    # Retomar fica à esquerda de "Parar transmissão", na linha de baixo.
    r_box = page.get_by_role("button", name=re.compile(r"^Retomar")).bounding_box(); s_box = page.get_by_role("button", name="Parar transmissão").bounding_box()
    assert s_box["x"] > r_box["x"] + r_box["width"] and abs(s_box["y"] - r_box["y"]) <= 2 and r_box["y"] > vol_box["y"], (r_box, s_box)
    page.screenshot(path=SHOTS / "22b-volume.png")
    # A TV para o vídeo por conta própria: a barra fica, com "Retomar", e recomeça de onde estava.
    # A TV só conta como "tocou" depois de responder tocando a uma pergunta; espera a primeira resposta.
    page.wait_for_timeout(3500)
    assert page.evaluate("window.calls.some(c => c[0] === 'dlna' && c[1] === 'info')"), "a TV foi perguntada"

    page.evaluate("window.tvInfo = { state: 'STOPPED' }")
    expect(page.locator(".cast-bar")).to_contain_text("Transmissão interrompida em TV da Sala", timeout=10000)
    assert page.get_by_role("button", name="Pular abertura").is_disabled()
    assert page.evaluate("window.calls.at(-1)[0] === 'keep' && window.calls.at(-1)[1] === false || window.calls.some(c => c[0] === 'keep' && c[1] === false)"), "a notificação some quando a transmissão cai"
    page.screenshot(path=SHOTS / "22c-interrompida.png")
    page.evaluate("window.tvInfo = null")
    loads = page.evaluate("window.calls.filter(c => c[0] === 'dlna' && c[1] === 'load').length")
    page.get_by_role("button", name=re.compile(r"^Retomar")).click()
    expect(page.locator(".cast-bar")).to_contain_text("Transmitindo para TV da Sala", timeout=10000)
    assert page.evaluate("window.calls.filter(c => c[0] === 'dlna' && c[1] === 'load').length") == loads + 1
    page.wait_for_function("window.calls.filter(c => c[0] === 'dlna' && c[1] === 'seek' && c[3] >= 90).length >= 2", timeout=6000)
    stop_cast(page)
    expect(page.locator(".cast-bar")).to_be_hidden()
    expect(page.get_by_role("button", name="Transmitir para a TV")).to_be_visible()
    assert page.evaluate("window.calls.some(c => c[0] === 'dlna' && c[1] === 'stop')")
    assert page.evaluate("window.calls.at(-1)[0] === 'unserve' || window.calls.some(c => c[0] === 'unserve')"), "a entrega termina junto com a transmissão"
    # Escolher a TV pelo botão da publicação liga a conexão do início (e ela fica quando a transmissão termina).
    assert "TV da Sala" in page.evaluate("localStorage.getItem('equinox:tvLink') || ''")
    ok("transmissão: escolher a TV, enviar o vídeo, pausar no celular e parar")
    # Sem Wi-Fi, ou com uma fonte que o celular não consegue abrir: o aviso diz o que fazer e o vídeo segue no celular.
    for reason, message in (("wifi", "Conecte o celular à mesma rede Wi-Fi da TV"), ("source:403", "O celular não conseguiu abrir este vídeo")):
        page.evaluate("(r) => { window.serveFails = r; window.calls.length = 0; }", reason)
        page.get_by_role("button", name="Transmitir para a TV").click()   # já conectada: vai direto, sem perguntar a TV
        expect(page.get_by_text(message)).to_be_visible(timeout=5000)
        expect(page.locator(".cast-bar")).to_be_hidden()
        expect(page.get_by_role("button", name="Transmitir para a TV")).to_be_visible()
        assert page.evaluate("!window.calls.some(c => c[0] === 'dlna' && c[1] === 'load')"), "nada é mandado à TV se o celular não consegue entregar"
        assert page.evaluate("window.calls.some(c => c[0] === 'unserve')")
    page.evaluate("window.serveFails = null")
    ok("transmissão: sem Wi-Fi ou com fonte inacessível, avisa e não mexe na TV")
    # Players de terceiros não são transmitidos daqui.
    nav(page, "Início"); card(page, "Post Kinostr")
    expect(page.locator(".cast-hint")).to_be_visible(); expect(page.get_by_role("button", name="Transmitir para a TV")).to_be_hidden()
    ok("transmissão: player incorporado mostra o aviso em vez do botão")

    # Conexão com a TV: o botão do início liga e desliga; terminar o vídeo não desliga.
    nav(page, "Início")
    link = page.locator("button.tv-link")
    # A transmissão feita pelo botão da publicação já ligou a conexão: o botão do início está aceso, laranja e sem brilho.
    expect(link).to_have_attribute("aria-pressed", "true")
    expect(link).to_have_attribute("aria-label", "Conectado a TV da Sala. Toque para desligar.")
    assert page.evaluate("getComputedStyle(document.querySelector('button.tv-link')).boxShadow") == "none", "sem brilho"
    assert page.evaluate("getComputedStyle(document.querySelector('button.tv-link')).color") == "rgb(232, 144, 12)", "continua laranja"
    expect(page.locator(".top.brand .icon", has_text="↻")).to_have_count(0)   # o botão de atualizar saiu
    link.click(); page.get_by_role("dialog").get_by_role("button", name="Desativar conexão").click()
    expect(link).to_have_attribute("aria-pressed", "false")
    expect(link).to_have_attribute("aria-label", "Conectar a uma TV")
    link.click(); page.get_by_role("button", name="TV da Sala").click()
    expect(link).to_have_attribute("aria-pressed", "true")
    expect(link).to_have_attribute("aria-label", "Conectado a TV da Sala. Toque para desligar.")
    expect(link).to_have_class(re.compile(r"\bon\b"))
    page.screenshot(path=SHOTS / "27-tv-conectada.png")
    page.reload(); nav(page, "Início")
    expect(page.locator("button.tv-link")).to_have_attribute("aria-pressed", "true")   # continua ligada depois de reabrir
    # Com a conexão ligada, "Transmitir" vai direto para a TV, sem perguntar qual.
    page.evaluate("window.calls.length = 0")
    card(page, "Anime Direto"); playing(page)
    page.get_by_role("button", name="Transmitir para a TV").click()
    expect(page.locator(".cast-bar")).to_be_visible(timeout=5000)
    expect(page.locator(".sheet")).to_have_count(0)
    assert page.evaluate("window.calls.find(c => c[0] === 'serve')[2]") == "192.168.0.9"
    # Parar a transmissão (ou o vídeo acabar) não desliga a conexão.
    stop_cast(page)
    expect(page.locator(".cast-bar")).to_be_hidden()
    nav(page, "Início")
    expect(page.locator("button.tv-link")).to_have_attribute("aria-pressed", "true")
    # Tocar no botão aceso pergunta; "Fechar" mantém, "Desativar conexão" desliga e apaga o botão.
    page.locator("button.tv-link").click()
    dialog = page.get_by_role("dialog"); expect(dialog).to_contain_text("Conectado a TV da Sala")
    dialog.get_by_role("button", name="Fechar").click()
    expect(page.locator("button.tv-link")).to_have_attribute("aria-pressed", "true")
    # Desligar com um vídeo na TV também encerra essa transmissão.
    card(page, "Anime Direto"); page.get_by_role("button", name="Transmitir para a TV").click()
    expect(page.locator(".cast-bar")).to_be_visible(timeout=5000)
    nav(page, "Início"); page.locator("button.tv-link").click()
    page.get_by_role("dialog").get_by_role("button", name="Desativar conexão").click()
    expect(page.locator("button.tv-link")).to_have_attribute("aria-pressed", "false")
    expect(page.locator("#toast")).to_contain_text("Conexão com a TV desativada")
    expect(page.locator(".cast-bar")).to_be_hidden()
    page.reload(); nav(page, "Início")
    expect(page.locator("button.tv-link")).to_have_attribute("aria-pressed", "false")
    ok("conexão com a TV: liga e fica ligada, transmite direto, o fim do vídeo não desliga, o botão desliga")
    # Parear com código: a janela pede o código, recusa o que não tem 8 letras e números e avisa quando nenhuma TV o espera.
    page.locator("button.tv-link").click()
    page.get_by_role("button", name="Parear com código").click()
    pair = page.get_by_role("dialog", name="Parear com código")
    pair.get_by_label("Código mostrado na TV").fill("abc"); pair.get_by_role("button", name="Parear").click()
    expect(pair).to_contain_text("Esse código não parece certo")
    pair.get_by_label("Código mostrado na TV").fill("2222-2222"); pair.get_by_role("button", name="Parear").click()
    expect(pair).to_contain_text("Nenhuma TV está esperando este código", timeout=15000)
    pair.get_by_role("button", name="Cancelar").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    ok("parear com código: a janela valida o código e avisa quando nenhuma TV o espera")
    context.close()

    # ---------- Modo receptor (TV): tela do código ----------
    context, page = start(browser, init=lambda pg: pg.add_init_script("try { if (!localStorage.getItem('equinox:mode')) localStorage.setItem('equinox:mode', 'receiver'); } catch {}"))
    expect(page.locator(".receiver h1")).to_contain_text("Equinox TV")
    code = page.locator(".receiver-code")
    expect(code).to_have_text(re.compile(r"^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$"))
    expect(page.locator("#nav")).to_be_hidden(); expect(page.get_by_role("button", name="Entrar com Amber")).to_have_count(0)
    first = code.inner_text()
    page.get_by_role("button", name="Novo código").click()
    page.wait_for_function("(old) => document.querySelector('.receiver-code').textContent !== old", arg=first)
    page.screenshot(path=SHOTS / "28-receptor-tv.png")
    page.get_by_role("button", name="Cancelar").click()
    expect(page.get_by_role("button", name="Entrar com Amber")).to_be_visible()
    expect(page.get_by_role("button", name="Usar este aparelho como receptor de TV")).to_be_visible()
    ok("modo receptor: mostra o código, troca de código e volta ao app normal")
    context.close()

    # ---------- Idioma na primeira abertura: o do aparelho; depois, a escolha da pessoa ----------
    for locale, button, saved in (("pt-BR", "Entrar com Amber", "pt"), ("es-MX", "Iniciar sesión con Amber", "es"), ("fr-FR", "Sign in with Amber", "en")):
        context, page = start(browser, ui=None, locale=locale)
        expect(page.get_by_role("button", name=button)).to_be_visible()
        assert page.evaluate("localStorage.getItem('equinox:uiLanguage')") == f'"{saved}"', locale
        context.close()
    context, page = start(browser, ui=None, locale="pt-BR")
    page.evaluate("localStorage.setItem('equinox:uiLanguage', '\"en\"')"); page.reload()
    expect(page.get_by_role("button", name="Sign in with Amber")).to_be_visible()   # a escolha feita em Ajustes vale mais que o idioma do aparelho
    context.close()
    ok("idioma: o do aparelho na primeira abertura (pt, es; outro cai no inglês) e a escolha da pessoa prevalece")

    # ---------- Receptor de ponta a ponta: a TV e o celular falam pelos relays ----------
    tv_context, tv = start(browser, init=lambda pg: pg.add_init_script("try { if (!localStorage.getItem('equinox:mode')) localStorage.setItem('equinox:mode', 'receiver'); } catch {}"))
    expect(tv.locator(".receiver-code")).to_have_text(re.compile(r"^[2-9A-Z]{4}-[2-9A-Z]{4}$"))
    tv_code = tv.locator(".receiver-code").inner_text()
    tv.wait_for_timeout(800)   # a TV publica o sinal do código nos relays
    context, page = start(browser, cast_init)
    page.get_by_label("Chave privada nsec").fill(fx["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    nav(page, "Início")
    page.locator("button.tv-link").click()
    page.get_by_role("button", name="Parear com código").click()
    pair = page.get_by_role("dialog", name="Parear com código")
    pair.get_by_label("Código mostrado na TV").fill(tv_code.lower()); pair.get_by_role("button", name="Parear").click()
    expect(page.locator("#toast")).to_contain_text("Conectado a Equinox TV", timeout=15000)
    expect(page.locator("button.tv-link")).to_have_attribute("aria-pressed", "true")
    expect(tv.locator(".receiver")).to_contain_text("Celulares pareados")
    assert tv.locator(".receiver-code").inner_text() != tv_code, "o código muda depois de usado"
    card(page, "Anime Direto"); playing(page)
    page.get_by_role("button", name="Transmitir para a TV").click()
    expect(tv.locator(".receiver-stage")).to_be_visible(timeout=15000)
    expect(page.locator(".cast-bar")).to_contain_text("Transmitindo para Equinox TV", timeout=15000)
    assert page.evaluate("!window.calls.some(c => c[0] === 'serve')"), "a TV com o Equinox abre o link sozinha: o celular não serve o vídeo"
    stop_cast(page)
    expect(tv.locator(".receiver-stage")).to_be_hidden(timeout=15000)
    expect(tv.locator(".receiver-code")).to_be_visible()
    nav(page, "Início")
    expect(page.locator("button.tv-link")).to_have_attribute("aria-pressed", "true")   # parar a transmissão não desliga a conexão
    ok("receptor: pareia por código, o celular manda o link, a TV toca e para")
    context.close(); tv_context.close()

    # ---------- Medalha: janelinha de agradecimento ----------
    seed = json.dumps({fx["pubkey"]: 150})
    context, page = start(browser, init=lambda pg: pg.add_init_script("try { localStorage.setItem('equinox:badgeTotals', %s); } catch {}" % json.dumps(seed)))
    page.get_by_label("Chave privada nsec").fill(fx["nsec"]); page.get_by_role("button", name="Entrar com nsec").click()
    dialog = page.get_by_role("dialog")
    expect(dialog).to_be_visible(timeout=10000)
    expect(dialog).to_contain_text("Obrigado por apoiar o Equinox!")
    expect(dialog).to_contain_text("Sua medalha: De 100 a 999 sats")
    expect(dialog.locator("li")).to_have_count(6)
    expect(dialog.locator("li.mine")).to_contain_text("🥇")
    expect(dialog.locator("li").last).to_contain_text("100.000 sats ou mais")
    dialog.get_by_role("button", name="Entendi").click()
    expect(dialog).to_have_count(0)
    page.reload()
    page.get_by_label("Chave privada nsec").fill(fx["nsec"]) if page.get_by_label("Chave privada nsec").count() else None
    page.wait_for_timeout(3500)
    expect(page.get_by_role("dialog")).to_have_count(0)
    ok("medalha: janelinha de agradecimento com níveis, aparece uma vez")
    context.close()

    # ---------- Visitante ----------
    context, page = start(browser)
    page.get_by_role("button", name="Explorar sem entrar").click()
    expect(page.locator(".card", has_text="Anime Direto").first).to_be_visible()
    nav(page, "Publicar"); expect(page.get_by_role("button", name="Fazer login")).to_be_visible(); ok("modo visitante")
    nav(page, "Início"); card(page, "Espelho Nostr")
    page.get_by_role("button", name="Engajar").click()
    expect(page.locator("#toast")).to_contain_text("Entre para reagir, engajar ou comentar")
    expect(page.get_by_text("autor@carteira.example")).to_be_hidden()
    page.evaluate("document.querySelector('#toast').textContent = ''")
    page.locator("button.chip.react", has_text="Reagir").first.click()
    expect(page.locator("#toast")).to_contain_text("Entre para reagir, engajar ou comentar")
    ok("visitante não engaja a publicação: aviso para entrar")
    context.close()
    browser.close()

assert not errors, errors
print("\nTodos os fluxos passaram. Capturas em build/screenshots/")
