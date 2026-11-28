"""Gera os PNGs do ícone a partir de src/ui/logo.svg (só precisa rodar se o logo mudar)."""
from pathlib import Path
from playwright.sync_api import sync_playwright

svg = Path("src/ui/logo.svg").read_text()
with sync_playwright() as p:
    page = p.chromium.launch().new_page()
    for density, scale in {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}.items():
        # (arquivo, lado em dp, escala do desenho, fundo)
        for name, dp, zoom, bg in (("ic_launcher", 48, 1.15, "#0b0c16"), ("ic_foreground", 108, 0.82, "transparent")):
            size = round(dp * scale)
            page.set_viewport_size({"width": size, "height": size})
            page.set_content(f"<style>html,body{{margin:0;background:{bg};overflow:hidden}}svg{{display:block;width:{size}px;height:{size}px;transform:scale({zoom})}}</style>{svg}")
            out = Path(f"android/res/mipmap-{density}/{name}.png")
            out.parent.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(out), omit_background=True)
