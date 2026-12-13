"""Run from film/phase8 with take folder names. Review sheets stay local."""
import json, subprocess, sys, io
from pathlib import Path
from PIL import Image, ImageDraw

for name in sys.argv[1:]:
    folder = Path('takes') / name
    media = str(folder / 'take.webm')
    marks = json.loads((folder / 'marks.json').read_text())
    print(name, subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',media]).decode())
    sheet = Image.new('RGB',(960,320*((len(marks)+1)//2)))
    for i, mark in enumerate(marks):
        data = subprocess.check_output(['ffmpeg','-loglevel','error','-ss',str(mark['s']),'-i',media,'-frames:v','1','-f','image2pipe','-vcodec','png','-'])
        frame = Image.open(io.BytesIO(data))
        frame.save(f".data/{name}-{mark['label']}.png")
        x,y = i%2*480,i//2*320
        sheet.paste(frame.resize((480,300)),(x,y))
        ImageDraw.Draw(sheet).text((x+8,y+301),mark['label'])
    sheet.save('.data/'+name+'.jpg',quality=91)
