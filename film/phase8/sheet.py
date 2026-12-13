"""Local inspection sheets, in cue order."""
from PIL import Image, ImageDraw
from pathlib import Path
import sys
files=[Path(f'project/assets/{i}.png') for i in range(53)] if len(sys.argv)==1 else sorted(Path(sys.argv[1]).glob('*.png'))
for j in range(0,len(files),8):
    sheet=Image.new('RGB',(1120,1340))
    for k,path in enumerate(files[j:j+8]):
        if not path.exists(): continue
        x,y=k%2*560,k//2*335
        sheet.paste(Image.open(path).resize((560,315)),(x,y))
        ImageDraw.Draw(sheet).text((x,y+315),f'{j+k} {path.name}',fill='white')
    sheet.save(f'.data/s{j}.jpg',quality=94)