"""Check visible text, source frames, and snapshot order before delivery."""
import html
import json
import re
from pathlib import Path
from PIL import Image, ImageChops, ImageStat
from proof import render, read

def text(path):
    return read(Path(path))

film=json.loads(text('film.json'))
cues=json.loads(text('cues.json'))
doc=text('project/index.html')
plan=text('CUE-plan.md')
app=text('../../apps/server/src/app.ts')
assert 'const aiPort = selectAi(' in app and 'port: aiPort,' in app
assert 'start' in json.loads(text('../../package.json'))['scripts']
for key,cls in [('subtitles','sb'),('flashes','fl')]:
    clips=re.findall(fr'class="clip {cls}" data-start="(.*?)" data-duration="(.*?)".*?<span>(.*?)</span>',doc,re.S)
    assert len(clips)==len(film[key])
    for (t,d,s),source in zip(clips,film[key]):
        assert html.unescape(s)==source['text']
        assert float(t)==source['start'] and abs(float(t)+float(d)-source['end'])<1e-6
    print(len(clips),key,'match text and timing')

def values(cls):
    return list(map(html.unescape,re.findall(fr'<div class="{cls}">(.*?)</div>',doc)))

md=text('takes/maps/map.md').splitlines()[4:14]
port=text('../../apps/server/src/ports.ts').splitlines()[404:414]
assert values('line [^"]*')==md*2+port*2
assert re.findall('<h1>(.*?)</h1>',doc)==['map.md']*2+['ports.ts']*2
assert len(values('end'))==2
for line in values('end'):
    assert line in plan and line in text('../../plans/phase8/plan.md')
assert values('links')[0].replace(' + ',' and ').replace(' → ',' to the same ') in plan
print('Map, interface, shared port diagram, repository and start command match sources')
for n in range(2):
    expected,strings=render(n)
    actual=Image.open(f'project/assets/{48+n}.png').convert('RGB')
    mae=max(ImageStat.Stat(ImageChops.difference(actual,expected)).mean)
    assert mae<4
    print('Clean proof view',n,'source strings',len(strings),'max channel MAE',round(mae,3))

shots=sorted(Path('.data/snaps').glob('frame-*.png'))
assert len(shots)==len(cues)==len(film['cues'])
for i,(p,c,source) in enumerate(zip(shots,cues,film['cues'])):
    assert float(p.stem.split('-at-')[1][:-1])==c['snap']==source['time']
    assert c['cue']==source['element']
    if ' @ ' not in source['source']:
        continue
    take,mark=source['source'].split(' @ ')
    assert any(f"{m['s']:.3f}s ({m['label']})"==mark for m in json.loads(read(Path(take).with_name('marks.json'))))
    if source['section']==4:
        assert take=='takes/redact-safe/take.webm'
    # Source UI is raster footage. Compare pixels above all captions and flashes.
    area=(0,0,1920,820)
    actual=Image.open(p).crop(area).convert('RGB')
    expected=Image.open(f'project/assets/{i}.png').crop(area).convert('RGB')
    delta=max(ImageStat.Stat(ImageChops.difference(actual,expected)).mean)
    assert delta<1,(i,delta)
print(len(shots),'exact cue times, 48 captured backgrounds match')
