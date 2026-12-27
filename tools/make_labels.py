#!/usr/bin/env python3
"""Bake Japanese label sprites for the taxi meter app.

The idrive7-apps kit's CJK glyph atlas only carries the glyphs its own
Chinese UI needs; most kanji on a Japanese taxi meter (賃・運・車・実・
払・朝・割・予・約・経・円・東・京 ...) are missing, so cv.text() would
draw '?' for them. Instead each fixed Japanese label is baked here into
an alpha mask (Noto Sans CJK JP Bold, OFL-1.1) and shipped as
apps/masa_taxi_meter/labels.js; main.js composites a mask over the
button's solid background colour and hands it to the renderer as a
pixel image (kit/record setImage).

Run: python3 tools/make_labels.py
Needs Pillow and a Noto Sans CJK font (system font by default).
"""
import base64
import json
import zlib
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'apps' / 'masa_taxi_meter' / 'labels.js'
FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
FONT_INDEX = 2  # JP face in the TTC

# label text -> font sizes (px) used by main.js
LABELS = {
    '賃走': [34],
    '運賃': [36],
    '空車': [46],
    '実車': [46],
    '支払': [46],
    '高速': [46],
    '早朝': [32],
    '高割': [32],
    '障割': [32],
    '予約': [32],
    '経由地': [32],
    '迎車': [32],
    '円': [52],
    '東京': [30],
    '割増': [30],
    '距離': [28],
    '時間': [28],
    '速度': [28],
}


def bake(text, size):
    font = ImageFont.truetype(FONT, size, index=FONT_INDEX)
    probe = ImageDraw.Draw(Image.new('L', (8, 8)))
    box = probe.textbbox((0, 0), text, font=font)
    w = box[2] - box[0] + 4
    h = box[3] - box[1] + 4
    img = Image.new('L', (w, h), 0)
    ImageDraw.Draw(img).text((2 - box[0], 2 - box[1]), text, font=font, fill=255)
    raw = img.tobytes()
    return {
        'w': w,
        'h': h,
        'a': base64.b64encode(zlib.compress(raw, 9)).decode('ascii'),
    }


def main():
    data = {}
    for text, sizes in LABELS.items():
        for size in sizes:
            data['%s@%d' % (text, size)] = bake(text, size)
    body = (
        "'use strict';\n"
        "/* Japanese label alpha masks, baked by tools/make_labels.py from\n"
        " * Noto Sans CJK JP Bold (OFL-1.1). See that file for why these\n"
        " * exist instead of kit glyph-atlas text. */\n"
        "module.exports = " + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ";\n"
    )
    OUT.write_text(body, encoding='utf-8')
    print('labels:', len(data), 'sprites,', OUT.stat().st_size, 'bytes ->', OUT)


if __name__ == '__main__':
    main()
