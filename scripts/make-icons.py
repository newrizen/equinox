"""Gera os ícones do app a partir de src/ui/logo.png (disco redondo em PNG). Só precisa rodar se o logo mudar.
O ícone adaptativo usa um disco que cabe na zona segura (72dp de 108dp), com fundo transparente: assim
o ícone é sempre redondo, qualquer que seja a máscara do launcher."""
from pathlib import Path
from PIL import Image

logo = Image.open("src/ui/logo.png").convert("RGBA")
for density, scale in {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}.items():
    out = Path(f"android/res/mipmap-{density}")
    out.mkdir(parents=True, exist_ok=True)
    legacy = round(48 * scale)
    logo.resize((legacy, legacy), Image.LANCZOS).save(out / "ic_launcher.png", optimize=True)
    canvas, disc = round(108 * scale), round(70 * scale)
    fg = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    fg.paste(logo.resize((disc, disc), Image.LANCZOS), ((canvas - disc) // 2,) * 2)
    fg.save(out / "ic_foreground.png", optimize=True)
