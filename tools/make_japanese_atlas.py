#!/usr/bin/env python3
"""Bake the small Japanese glyph atlas the taxi meter draws with.

Why this exists: the meter's Japanese labels used to be alpha-mask
sprites handed to the renderer as pixel images (kit/record setImage +
Recorder.image). On the car that path is dead: display.js connects to
the Store renderer in its native dialect (mgu-render/1), and
renderd.js refuses to upload pixel images there ("pixel images need
the upstream dialect" - op 18 is upstream only, for Doom-style apps
that set "chrome": false). So every Japanese label was blank on the
real car while the preview (software playback) looked fine.

Glyph-atlas text is the path that works on the car (Latin text, and
CarTV's Japanese titles). The kit's own cjk atlas (Noto Sans SC) lacks
most kanji a Japanese meter needs (賃・運・車・実・払・朝・割・予・
約・経・円 ...), so this bakes just the label characters, at the
sizes main.js uses, from Noto Sans CJK JP Bold (OFL-1.1) into
kit/runtime/fonts/japanese.json, in the same format as the kit's
other atlases. kit/runtime/fonts.js picks this family for CJK text
when it is present (local change to the vendored kit, noted in
kit/VENDORED.md).

Run: python3 tools/make_japanese_atlas.py
Needs Pillow and fonts-noto-cjk.
"""
import base64
import hashlib
import json
import zlib
from pathlib import Path

from PIL import ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'kit' / 'runtime' / 'fonts' / 'japanese.json'
FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
FONT_INDEX = 0  # JP face in the TTC (index 2 is SC)

# Every character main.js draws as a Japanese label, plus the '?'
# fallback fonts.js/record.js use for a missing glyph.
CHARS = '賃走運空車実支払高速早朝割障予約経由地迎円東京距離時間速度増?'
SIZES = (32, 34, 36, 46, 52)
ATLAS_W = 1024


def bake(size):
    font = ImageFont.truetype(FONT, size, index=FONT_INDEX)
    ascent, descent = font.getmetrics()
    # One row per size is plenty for ~30 glyphs; keep cells on a grid
    # of size x size like the full Japanese atlas does for kanji.
    cell = size
    cols = ATLAS_W // cell
    rows = (len(CHARS) + cols - 1) // cols
    atlas_h = rows * cell
    alpha = bytearray(ATLAS_W * atlas_h)
    glyphs = {}
    for i, ch in enumerate(CHARS):
        x = (i % cols) * cell
        y = (i // cols) * cell
        mask = font.getmask(ch)
        mw, mh = mask.size
        raw = bytes(mask)
        for ry in range(min(mh, cell)):
            src = raw[ry * mw: ry * mw + min(mw, cell)]
            dst = (y + ry) * ATLAS_W + x
            alpha[dst:dst + len(src)] = src
        # [x, y, w, h, bearingX, bearingY, advance]: the em box sits
        # 0.875em above the baseline, as in the full Japanese atlas.
        glyphs[ord(ch)] = [x, y, cell, cell, 0, -round(size * 0.875),
                           float(font.getlength(ch))]
    return {
        'size': size,
        'ascent': ascent,
        'descent': descent,
        'atlasW': ATLAS_W,
        'atlasH': atlas_h,
        'glyphs': glyphs,
        'alpha': base64.b64encode(zlib.compress(bytes(alpha), 9)).decode('ascii'),
    }


def main():
    sizes = [bake(s) for s in SIZES]
    cache_key = hashlib.sha256(
        json.dumps(sizes, separators=(',', ':')).encode()).hexdigest()[:16]
    data = {
        'family': 'japanese',
        'source': 'Noto Sans CJK JP Bold (OFL-1.1), label subset baked '
                  'by tools/make_japanese_atlas.py',
        'cacheKey': cache_key,
        'sizes': sizes,
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False,
                              separators=(',', ':')) + '\n',
                   encoding='utf-8')
    print('japanese: %d glyphs x %d sizes, %d bytes -> %s'
          % (len(CHARS), len(SIZES), OUT.stat().st_size, OUT))


if __name__ == '__main__':
    main()
