#!/usr/bin/env python3
"""Rasterise draw ops recorded by tools/preview.js into PNG previews.
Latin/digit text uses DejaVu Sans Bold as a stand-in for the kit's
Barlow atlases; Japanese labels are the app's real sprites."""
import base64
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONTS = {
    'bold': '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    'num': '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    'label': '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
}


def rgb(hex_color):
    h = hex_color.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (255,)


def render(ops, images, out):
    img = Image.new('RGBA', (1600, 520), (0, 0, 0, 255))
    d = ImageDraw.Draw(img)
    for op in ops:
        kind = op[0]
        if kind == 'clear':
            d.rectangle([0, 0, 1600, 520], fill=rgb(op[1]))
        elif kind == 'roundRect':
            _, x, y, w, h, r, c = op
            d.rounded_rectangle([x, y, x + w, y + h], r, fill=rgb(c))
        elif kind == 'strokeRoundRect':
            _, x, y, w, h, r, lw, c = op
            d.rounded_rectangle([x, y, x + w, y + h], r, outline=rgb(c), width=int(lw))
        elif kind == 'card':
            _, x, y, w, h, r, stops = op
            top, bottom = rgb(stops[0][1]), rgb(stops[-1][1])
            for row in range(int(h)):
                t = row / max(1, h - 1)
                col = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,)
                d.line([x, y + row, x + w, y + row], fill=col)
            # re-round the corners against the screen colour
            d.rounded_rectangle([x, y, x + w, y + h], r, outline=rgb('#05070a'), width=2)
        elif kind == 'text':
            _, text, x, y, size, c, opts = op
            font = ImageFont.truetype(FONTS.get(opts.get('font', 'label'), FONTS['label']), int(size))
            anchor = {'center': 'ms', 'right': 'rs'}.get(opts.get('align'), 'ls')
            d.text((x, y), text, font=font, fill=rgb(c), anchor=anchor)
        elif kind == 'image':
            _, img_id, x, y, w, h = op
            spec = images[str(img_id)]
            sprite = Image.frombytes('RGBA', (spec['w'], spec['h']),
                                     base64.b64decode(spec['data']))
            img.paste(sprite, (int(x), int(y)))
            d = ImageDraw.Draw(img)
        elif kind == 'rawImage':
            _, sw, sh, x, y, w, h, data = op
            sprite = Image.frombytes('RGBA', (sw, sh), base64.b64decode(data))
            img.paste(sprite, (int(x), int(y)))
            d = ImageDraw.Draw(img)
    img.save(out)
    print('preview ->', out)


def main():
    data = json.loads(Path(sys.argv[1]).read_text())
    out_dir = Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    for city, ops in data['frames'].items():
        render(ops, data['images'], out_dir / ('taxi-%s.png' % city))


if __name__ == '__main__':
    main()
