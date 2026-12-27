#!/usr/bin/env python3
"""Bake a Japanese title atlas: kana, Japanese punctuation/symbols and the
JIS X 0208 level-1 kanji (2,965; covers the joyo set bar a few, plus many
jinmeiyo) into one atlas, so Japanese Jellyfin titles draw whole.

python3 kit/tools/bake_japanese.py /path/to/NotoSansCJK-Regular.ttc
Requires Pillow only when regenerating. Debian/Ubuntu: fonts-noto-cjk.
The Japanese face in NotoSansCJK-Regular.ttc is collection index 0.
Writes kit/localization/fonts/japanese.json; build.py ships it in the CarTV
package as kit/fonts/japanese.json, fonts.js draws any text holding kana
(or kanji the Chinese UI atlas lacks) from it.
(Modeled on bake_korean.py.)
"""
import argparse
import hashlib
import json
from pathlib import Path
import unicodedata

import bake_fonts as baker

ROOT = Path(__file__).resolve().parent.parent.parent

# Kanji outside JIS level 1 that turn up in titles and names (joyo/jinmeiyo
# stragglers and common fantasy-name characters).
EXTRA_KANJI = '籠絆凛遥遙瑠璃雫蒼葵茜楓栞樺椿槇槙樋樫樽橘櫂櫓櫛櫻欄檜欅歎𠮟'


def charset():
    chars = set(baker.TEXT + EXTRA_KANJI)
    # JIS X 0208 level-1 kanji: ku 16-47
    for ku in range(16, 48):
        for ten in range(1, 95):
            try:
                chars.update(bytes((ku + 0xA0, ten + 0xA0)).decode('euc_jp'))
            except UnicodeDecodeError:
                pass
    for lo, hi in ((0x2010, 0x2028),    # dashes, quotes, ellipsis
                   (0x2030, 0x2060),    # per-mille, primes, fraction slash...
                   (0x2190, 0x2200),    # arrows
                   (0x2460, 0x2500),    # circled digits/letters
                   (0x25A0, 0x2600),    # geometric shapes
                   (0x2600, 0x2670),    # stars, music notes, hearts
                   (0x3000, 0x3040),    # ideographic space and CJK punctuation
                   (0x3040, 0x3100),    # hiragana + katakana
                   (0x31F0, 0x3200),    # katakana phonetic extensions
                   (0xFF00, 0xFFF0)):   # fullwidth forms + halfwidth kana
        chars.update(chr(c) for c in range(lo, hi))
    return ''.join(sorted(chars - set('\n\r\t')))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('font', nargs='?', default='/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')
    parser.add_argument('--index', type=int, default=0, help='Japanese face index in the Noto CJK TTC')
    args = parser.parse_args()
    font = Path(args.font).resolve()
    if not font.is_file():
        raise SystemExit('Noto Sans CJK font missing; pass its path.')
    from PIL import ImageFont
    baker.load = lambda _name, _var, size: ImageFont.truetype(str(font), size, index=args.index)
    chars = charset().replace('✕', '')
    # Drop characters the font has no glyph for (unassigned code points in the
    # ranges above, exotic symbols); kana and kanji must never drop silently.
    probe = ImageFont.truetype(str(font), 30, index=args.index)
    missing_box = bytes(probe.getmask('\uffff'))
    kept, dropped = [], []
    for ch in chars:
        if unicodedata.category(ch).startswith('C'):
            continue
        if bytes(probe.getmask(ch)) == missing_box and ch != '　':
            dropped.append(ch)
        else:
            kept.append(ch)
    core_dropped = [c for c in dropped if 0x3000 <= ord(c) <= 0x9FFF or ord(c) > 0x20000]
    if core_dropped:
        raise SystemExit('Font has no glyph for core characters: %s' %
                         ' '.join('U+%04X' % ord(c) for c in core_dropped))
    print('dropped %d glyph-less symbols: %s' % (len(dropped), ''.join(dropped)))
    chars = ''.join(kept)
    sizes = []
    for size in (24, 30):
        atlas = baker.bake(font.name, None, size, chars)
        if atlas['atlasH'] > 4096:
            raise SystemExit('Japanese %d px atlas is %d rows, over the 4096 renderer limit' %
                             (size, atlas['atlasH']))
        # Noto CJK has the multiplication sign, but not the stylistic U+2715 cross.
        atlas['glyphs'][ord('✕')] = list(atlas['glyphs'][ord('×')])
        sizes.append(atlas)
        print('  %d px: %d x %d' % (size, atlas['atlasW'], atlas['atlasH']))
    cache_key = hashlib.sha256(json.dumps(sizes, separators=(',', ':')).encode()).hexdigest()[:16]
    data = {'family': 'japanese', 'source': 'Noto Sans CJK JP (OFL-1.1)',
            'fontSha256': hashlib.sha256(font.read_bytes()).hexdigest(),
            'cacheKey': cache_key, 'sizes': sizes}
    out = ROOT / 'kit/localization/fonts/japanese.json'
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print('Japanese: %d glyphs, %d bytes -> %s' % (len(chars), out.stat().st_size, out))


if __name__ == '__main__':
    main()
