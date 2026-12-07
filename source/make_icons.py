# Draws the Home Screen icon (Pepper the squirrel with an acorn on a sky background) from the app's own artwork.
import re, sys
from playwright.sync_api import sync_playwright
from PIL import Image

src = open('app.src.html').read()
sq = re.search(r'const SQ = `([^`]*)`', src).group(1)
acorn = re.search(r'const ACORN = `([^`]*)`', src).group(1).replace('class="acorn" ', '')
html = f"""<!doctype html><html><body style="margin:0">
<div style="width:1024px;height:1024px;background:linear-gradient(#a7dbf5,#e2f4fd);position:relative;overflow:hidden">
  <div style="position:absolute;left:-40px;right:-40px;top:762px;height:46px;background:#6e4423;border-radius:23px"></div>
  <div style="position:absolute;left:176px;top:280px;width:736px;height:512px">{sq.replace('viewBox="0 0 80 64"', 'viewBox="-8 0 92 64" width="736" height="512"')}</div>
  <div style="position:absolute;left:790px;top:634px;width:110px;height:128px">{acorn.replace('<svg ', '<svg width="110" height="128" ')}</div>
</div></body></html>"""
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    pg = b.new_page(viewport={'width': 1024, 'height': 1024})
    pg.set_content(html)
    pg.screenshot(path='/tmp/icon-1024.png', clip={'x': 0, 'y': 0, 'width': 1024, 'height': 1024})
    b.close()
im = Image.open('/tmp/icon-1024.png').convert('RGB')
for n in (512, 192, 180):
    im.resize((n, n), Image.LANCZOS).save(f'dist/icon-{n}.png', optimize=True)
print('icons written')
