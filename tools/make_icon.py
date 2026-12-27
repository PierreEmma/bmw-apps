#!/usr/bin/env python3
"""Draw the app icon (140x140, the size upstream apps ship):
a taxi-meter face - black body, blue fare window, red 空車 lamp."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'apps' / 'masa_taxi_meter' / 'icon.png'
FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'


def main():
    img = Image.new('RGBA', (140, 140), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([4, 18, 136, 122], 14, fill=(16, 16, 20, 255))
    d.rounded_rectangle([14, 34, 96, 84], 6, fill=(16, 58, 110, 255))
    d.rounded_rectangle([102, 34, 126, 58], 5, fill=(192, 57, 43, 255))
    font = ImageFont.truetype(FONT, 30, index=2)
    d.text((55, 59), '運賃', font=font, fill=(255, 255, 255, 255), anchor='mm')
    small = ImageFont.truetype(FONT, 14, index=2)
    d.text((114, 46), '空車', font=small, fill=(255, 255, 255, 255), anchor='mm')
    for i, label in enumerate(['早朝', '障割', '迎車']):
        x = 14 + i * 38
        d.rounded_rectangle([x, 94, x + 34, 114], 8, fill=(220, 228, 238, 255))
        d.text((x + 17, 104), label, font=ImageFont.truetype(FONT, 13, index=2),
               fill=(17, 34, 51, 255), anchor='mm')
    img.save(OUT)
    print('icon ->', OUT, img.size)


if __name__ == '__main__':
    main()
