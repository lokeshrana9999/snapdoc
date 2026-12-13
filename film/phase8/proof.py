"""Capture two views of the clean run and measure their decoded transition."""
import json
import subprocess as sp
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path('proof-clean')
test = Path('../../apps/server/test/proof/load.proof-suite.ts')
read = lambda p: p.read_text(encoding='utf8')
table = read(root/'verify-table.md').splitlines()
summary = json.loads(read(root/'load-summary.json'))
assert '[verify] exit code 0' in read(root/'load.log')
rows = [[v.strip() for v in r.strip('|').split('|')] for r in table if '| PASS |' in r]
suites = [r for r in rows if len(r)==4]
assert len(suites)==22 and len(rows)==49
load = next(r for r in suites if r[0]=='load')
count = summary['exports']['done']
assert count==summary['exports']['requested']==20 and not summary['exports']['failed']
lines = read(test).splitlines()
assert str(count) in lines[20] and str(count) in lines[39]
teal = '#64eed2'
def render(detail):
    im = Image.new('RGB',(1920,1080),'#101c26')
    draw = ImageDraw.Draw(im)
    shown = []
    def put(x,y,s,size=34,color='#eef6ff'):
        font = ImageFont.truetype('consola.ttf',size)
        assert x+font.getlength(s)<1910
        draw.text((x,y),s,font=font,fill=color)
        shown.append(s)
    put(100,60,table[0][2:],40)
    put(1550,52,f'{len(suites)}/{len(suites)}',60,teal)
    if not detail:
        labels = [s.strip() for s in table[2].strip('|').split('|')]
        for col in range(2):
            x=100+col*900
            for i,row in enumerate([labels]+suites[col*11:col*11+11]):
                y=160+i*60
                if i%2: draw.rectangle((x-10,y-6,x+775,y+43),'#192e3c')
                for dx,j in zip((0,400,635),(0,2,3)):
                    put(x+dx,y,row[j],34,teal if j==2 else '#e2edf5')
    else:
        draw.rounded_rectangle((90,190,1830,315),18,'#124840')
        for x,s in zip((130,385,1340,1630),load):
            put(x,225,s,45,teal)
        put(110,405,test.name,32,teal)
        put(110,475,lines[20],40)
        put(110,545,lines[39],35)
        put(110,670,json.dumps(summary['exports']),36,teal)
    return im, shown

if __name__=='__main__':
    views=[render(i) for i in range(2)]
    for i,(im,strings) in enumerate(views):
        im.save(f'.data/proof-clean-{i}.png')
    take=root/'take.mp4'
    if not take.exists():
        sp.run(['ffmpeg','-v','error','-n','-framerate','1/4','-i','.data/proof-clean-%d.png',
                '-vf','fps=30,format=yuv420p','-g','15','-crf','12',str(take)],check=True)
    pixels=sp.check_output(['ffmpeg','-v','error','-i',str(take),'-vf','crop=2:2:110:210,format=gray',
                            '-f','rawvideo','-'])[::4]
    edge=next(i for i,v in enumerate(pixels) if v>40)
    marks=[dict(label=k,s=i/30) for k,i in zip(('table','load'),(0,edge))]
    (root/'marks.json').write_text(json.dumps(marks,indent=2)+'\n')
    print(marks)
    for path,indent in [('film.json',1),('cut/sec-5.json',2)]:
        p=Path(path)
        data=json.loads(read(p))
        for c in data['cues']:
            if c['at'] in ('m-w266','m-w275'):
                m=marks[int(c['at']=='m-w275')]
                c['source']=f"{take.as_posix()} @ {m['s']:.3f}s ({m['label']})"
                if c['at']=='m-w266':
                    c['show']='Show all passing suites from the isolated verify table.'
        if 'notes' in data:
            data['notes']=['Clean run captured from proof-clean. See marks.json.']
        p.write_text(json.dumps(data,indent=indent,ensure_ascii=False)+'\n',encoding='utf8')