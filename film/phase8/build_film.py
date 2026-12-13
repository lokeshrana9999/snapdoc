"""Adapted from agent-demo-film/build_film.py. Run from film/phase8."""
import html
import json
import re
import subprocess as sp
from pathlib import Path
from PIL import Image, ImageDraw

PROJ = Path('project')
assets = PROJ/'assets'
assets.mkdir(parents=True,exist_ok=True)
read = lambda p: Path(p).read_text(encoding='utf8')
film = json.loads(read('film.json'))
TOTAL = film['duration']
cues = film['cues']
esc = html.escape
if not (assets/'gsap.min.js').exists():
    sp.run(['curl.exe','-fsSL','https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js',
            '-o',str(assets/'gsap.min.js')],check=True)
# Two-pass loudnorm. Static gain alone would push the true peak above 0.
audio=['ffmpeg','-y','-i','cut/vo.wav','-af']
norm='loudnorm=I=-16:TP=-1:LRA=11:print_format=json'
log=sp.run(audio+[norm,'-f','null','-'],stderr=sp.PIPE,check=True).stderr.decode(errors='replace')
stats=json.loads(re.search(r'\{\s*"input_i".*?\}',log,re.S)[0])
params=''.join(f':measured_{k}={stats["input_"+k]}' for k in ('i','tp','lra','thresh'))
sp.run(audio+[norm+params+':offset='+stats['target_offset'],'-ar','48000',str(assets/'vo.wav')],
       stderr=sp.PIPE,check=True)

# Source coordinates in the 1440x900 captures. Keep original toolbar above tight detail views.
def screen(i,c):
    src,sec,label=re.fullmatch(r'(\S+) @ ([\d.]+)s \((.+)\)',c['source']).groups()
    cache=Path('.data')/f'film-{Path(src).parent.name}-{sec}.png'
    if not cache.exists() or cache.stat().st_mtime<Path(src).stat().st_mtime:
        sp.run(['ffmpeg','-v','error','-y','-ss',sec,'-i',src,'-frames:v','1',str(cache)],check=True)
    im=Image.open(cache).convert('RGB')
    if i in (48,49):
        return im
    assert im.size==(1440,900)
    d=ImageDraw.Draw(im)
    def ring(x,y,w,h):
        d.rounded_rectangle((x,y,x+w,y+h),8,outline='#00847b',width=3)
    if i==3:
        for y,w in ((251,740),(277,393)):
            d.line((340,y,340+w,y),fill='#00847b',width=3)
    if i==4: ring(1063,8,113,49)
    if i==5: ring(330,160,325,54)
    if i==9: ring(366,322,708,244)
    if i==14: ring(904,228,232,39)
    if i==20: ring(734,376,150,77)
    if i==21:
        for x,y,w,h in [(603,468,54,34),(375,521,151,73),(555,376,150,77)]: ring(x,y,w,h)
    if i in (23,24): ring(555,618 if i==23 else 521,151,78)
    if i in (28,31): ring(270,290,193,51)
    if i==31: ring(1164,327,265,39)
    if i==33:
        for x,y,w in [(280,266,238),(282,317,172),(282,367,116),(282,417,68),(282,562,152)]:
            ring(x-6,y-6,w+12,23)
    if i in (41,42,47): ring(330,236,325 if i==42 or i==47 else 172,42)
    if i==41: ring(1321,840,104,42)
    if i==45: ring(819,367,595,176)
    if i==46: ring(1244,68,83,50)
    # (left, top, width); blank lower area gives the subtitles room.
    crop=(0,0,1440)
    header=False
    if i<2 or i==38: crop=(0,155,1440)
    if 2<=i<=24:
        header=True
        crop=(282,132,900)
        if i in (7,8,9,19): crop=(275,215,900)
        if i==14: crop=(282,66,900)
        if i==19: crop=(275,282,900)
        if i==15: crop=(200,219,1040)
        if i in (20,21,24): crop=(286,275,873)
        if i in (22,23): crop=(274,337,900)
    if i in (27,28,34,35): crop=(30,105,1080)
    if i in (29,30,31,32,33): crop=(215,90,1224)
    if i in (36,39,40): crop=(0,0,1440)
    if i==37: crop=(0,120,1120)
    if i in (41,42): crop=(0,155,1440)
    if i==43: crop=(484,65,780)
    if i==44: crop=(515,270,690)
    if i==45: crop=(472,150,968)
    if i==47: crop=(0,155,1440)
    x,y,w=crop
    if i<2 or i in (38,41,42,47): header=True
    top=88 if header else 0
    height=1080-top
    frame=im.crop((x,y,x+w,min(900,y+round(height*w/1920))))
    frame=frame.resize((1920,round(frame.height*1920/w)),Image.Resampling.LANCZOS)
    out=Image.new('RGB',(1920,1080),'white')
    out.paste(frame,(0,top))
    if i in (36,39,40):
        out=out.resize((1716,965),Image.Resampling.LANCZOS)
        canvas=Image.new('RGB',(1920,1080),'#101c26')
        canvas.paste(out,(102,0))
        out=canvas
    if i in (20,21,23,24):
        # Keep inactive map editing controls out of the caption area.
        out.paste('#101c26',(0,920,1920,1080))
    if header: out.paste(im.crop((0,0,1440,66)).resize((1920,88)),(0,0))
    return out

def code(i):
    if i==52:
        plan=read('../../plans/phase8/plan.md')
        return ''.join(f'<div class="end">{esc(re.search(rgx,plan)[0])}</div>' for rgx in
                       (r'https://github.com/[^\x60\s]+/snapdoc(?=\x60)',r'npm install && npm start'))
    md=i<27
    path=Path('takes/maps/map.md' if md else '../../apps/server/src/ports.ts')
    rows=read(path).splitlines()[4:14] if md else read(path).splitlines()[404:414]
    hot=([0,9] if i==26 else []) if md else [0,8]
    body=f'<h1>{path.name}</h1>'
    for j,line in enumerate(rows):
        body+=f'<div class="line {"hot" if j in hot else ""}">{esc(line).replace("/", "&#47;")}</div>'
    if i==51:
        plan=read('CUE-plan.md')
        body+='<div class="links">'+esc(re.search('Writing and Process maps to the same AiPort',plan)[0]
              .replace(' and ',' + ').replace(' to the same ',' → '))+'</div>'
    return body

body=[]
js=[]
snaps=[]
def clip(name,cls,start,end,content,track):
    body.append(f'<div id="{name}" class="clip {cls}" data-start="{start}" data-duration="{end-start:.6f}" '
                f'data-track-index="{track}" data-hold>{content}</div>')
for i,c in enumerate(cues):
    t=c['time']
    end=cues[i+1]['time'] if i+1<len(cues) else TOTAL
    snaps.append(dict(snap=t,cue=c['element']))
    if i in (25,26,50,51,52):
        content=code(i)
    else:
        screen(i,c).save(assets/f'{i}.png')
        content=f'<img src="assets/{i}.png" width="1920" height="1080">'
    clip(f'shot{i}','shot',t if i else 0,end,content,1)
for track,key,cls in [(2,'subtitles','sb'),(3,'flashes','fl')]:
    for i,s in enumerate(film[key]):
        clip(f'{cls}{i}',cls,s['start'],s['end'],'<span>'+esc(s['text'])+'</span>',track)
        if cls=='fl':
            js.append(f'tl.fromTo("#fl{i} span",{{scale:.92}},{{scale:1,duration:.16}}, {s["start"]});')
index=f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><script src="assets/gsap.min.js"></script>
<style>
@font-face{{font-family:Code;src:local(Consolas)}}
@font-face{{font-family:UI;src:local(Arial)}}
*{{margin:0;box-sizing:border-box}}
body,#root,.shot{{width:1920px;height:1080px;overflow:hidden;background:#101c26;color:#e2edf5}}
.clip{{position:absolute;left:0;right:0}}
.shot{{top:0;font:30px/56px Code,monospace}}
h1,.line{{padding-left:88px;white-space:pre}}
h1{{margin:64px 0 32px;color:#64eed2;font-size:42px}}
.hot{{background:#16403f;color:#64eed2}}
.links,.end{{font: bold 46px Code,monospace;text-align:center;color:#64eed2;margin-top:48px}}
.end:first-child{{margin-top:380px;color:white;font-size:60px}}
.sb,.fl{{text-align:center;bottom:24px;font:40px/49px UI,sans-serif;white-space:pre}}
.sb span,.fl span{{display:inline-block;padding:9px 25px;background:#0e1b27f5;border-radius:14px;color:white}}
.fl{{bottom:154px;font:bold 52px/62px UI,sans-serif}}
.fl span{{color:#64eed2;border:2px solid #64eed2}}
</style></head><body>
<div id="root" data-composition-id="main" data-start="0" data-duration="{TOTAL}" data-width="1920" data-height="1080">
<audio id="vo" src="assets/vo.wav" data-start="0" data-duration="{TOTAL}" data-track-index="30"></audio>
{chr(10).join(body)}
</div><script>
const tl=gsap.timeline({{paused:true}});
{chr(10).join(js)}
window.__timelines["main"]=tl;
</script></body></html>"""
(PROJ/'index.html').write_text(index,encoding='utf8')
Path('cues.json').write_text(json.dumps(snaps,indent=2)+'\n')