# Contact sheet of tools/out/*.png -> tools/out/sheet_N.jpg (8 per sheet, 2 columns)
import sys, os, glob
from PIL import Image, ImageDraw
out = os.path.join(os.path.dirname(__file__), 'out')
names = sys.argv[1:] or sorted(glob.glob(os.path.join(out, '*.png')), key=os.path.getmtime)
names = [n if n.endswith('.png') else os.path.join(out, n + '.png') for n in names]
W = 800
for s in range(0, len(names), 6):
    batch = names[s:s + 6]
    ims = [Image.open(n).convert('RGB').resize((W, 450)) for n in batch]
    sheet = Image.new('RGB', (W * 2, 470 * ((len(ims) + 1) // 2)), 'white')
    for i, (n, im) in enumerate(zip(batch, ims)):
        x, y = (i % 2) * W, (i // 2) * 470
        sheet.paste(im, (x, y)); ImageDraw.Draw(sheet).text((x + 6, y + 452), os.path.basename(n), fill='black')
    sheet.save(os.path.join(out, f'sheet_{s // 6}.jpg'), quality=85)
    print(os.path.join(out, f'sheet_{s // 6}.jpg'))
