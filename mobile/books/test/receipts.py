import random
import sys
from datetime import date, timedelta
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

random.seed(7)
day = date.today() - timedelta(days=2)
US = day.strftime("%m/%d/%Y")
RECEIPTS = {
    "market": (["HARBOR MARKET #0412", "12 Example St", "Wilmington, NC 28401", "(910) 555-0100", "", f"{US}   14:22   REG 03", ""],
               [("PAPER TOWELS", "8.99"), ("COFFEE BEANS", "12.49"), ("SUBTOTAL", "21.48"), ("TAX 7.00%", "1.50"), ("TOTAL", "$22.98"), ("CASH", "40.00"), ("CHANGE", "17.02")]),
    "grill": (["Blue Heron Grill", "88 Example Ave", "Server: Alex   Table 14", day.strftime("%b %d, %Y") + "  7:41 PM", ""],
              [("2 Fish Tacos", "31.00"), ("1 Iced Tea", "3.50"), ("Subtotal", "34.50"), ("Tax", "2.42"), ("Tip", "7.00"), ("Grand Total", "43.92")]),
    "fuel": (["WELCOME TO", "SEASIDE FUEL", "4100 OCEAN HWY", day.strftime("%m-%d-%y") + " 08:03", ""],
             [("PUMP 05 REGULAR", ""), ("GALLONS", "11.204"), ("PRICE/GAL", "$3.199"), ("FUEL TOTAL", "$35.84"), ("DEBIT", "35.84")]),
}


def font(size):
    for name in ("cour.ttf", "consola.ttf", "DejaVuSansMono.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size)


def draw(head, lines, angle, blur):
    paper = Image.new("L", (900, 260 + 52 * (len(head) + len(lines))), 246)
    d = ImageDraw.Draw(paper)
    y = 70
    for text in head:
        d.text((450, y), text, font=font(36), fill=40, anchor="mm")
        y += 52
    for left, right in lines:
        big = "TOTAL" in left.upper() and "SUB" not in left.upper()
        d.text((60, y), left, font=font(42 if big else 34), fill=35, anchor="lm")
        d.text((840, y), right, font=font(42 if big else 34), fill=35, anchor="rm")
        y += 52
    photo = Image.new("L", (1500, 2000), 96)
    turned = paper.rotate(angle, expand=True, fillcolor=96, resample=Image.BICUBIC)
    photo.paste(turned, ((1500 - turned.width) // 2, (2000 - turned.height) // 2))
    noise = Image.effect_noise(photo.size, 22)
    return Image.blend(photo, noise, 0.12).filter(ImageFilter.GaussianBlur(blur)).convert("RGB")


out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
for (name, (head, lines)), angle in zip(RECEIPTS.items(), (1.5, -3, 4)):
    draw(head, lines, angle, 1.1).save(out / f"{name}.jpg", quality=80)
draw(*RECEIPTS["market"], 0, 0.6).save(out / "market.pdf")
Image.effect_noise((1200, 1600), 40).convert("RGB").save(out / "blank.jpg", quality=70)
