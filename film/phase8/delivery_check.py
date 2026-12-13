"""Decode both deliveries. Compare pictures with the browser and audio with the normalized cut."""
import json
import math
import re
import subprocess as sp
from pathlib import Path
import numpy as np
from PIL import Image

def audio(path):
    pcm=sp.check_output(['ffmpeg','-v','error','-i',str(path),'-vn','-ac','1','-ar','8000',
                         '-f','f32le','-'])
    return np.frombuffer(pcm,dtype='<f4')

ref=audio('project/assets/vo.wav')
cues=json.loads(Path('cues.json').read_text())
snaps=sorted(Path('.data/snaps').glob('frame-*.png'))
assert len(cues)==len(snaps)==53
select='+'.join(f"eq(n\\,{math.ceil(c['snap']*30)+1})" for c in cues)
for file,height in [('snapdoc-demo.mp4',1080),('snapdoc-demo-720.mp4',720)]:
    path='out/'+file
    meta=json.loads(sp.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',path]))
    v=next(s for s in meta['streams'] if s['codec_type']=='video')
    assert v['height']==height and v['width']==height*16//9
    print(file,v['width'],v['height'],v['nb_frames'],'frames',meta['format']['duration'],'s',meta['format']['size'],'bytes')
    assert abs(float(meta['format']['duration'])-94.483)<.06
    samples=audio(path)
    for t in (2,47,92):
        j=t*8000
        x=ref[j:j+4000]
        y=samples[j-800:j+4800]
        lag=np.correlate(y,x,'valid').argmax()-800
        r=np.corrcoef(x,samples[j+lag:j+lag+len(x)])[0,1]
        print(t,'s audio offset',lag/8,'ms correlation',round(r,4))
        assert abs(lag)<320 and r>.95
    log=sp.run(['ffmpeg','-i',path,'-vn','-af','ebur128=peak=true','-f','null','-'],
               stderr=sp.PIPE,check=True).stderr.decode(errors='replace')
    print(re.findall(r'I:\s+[-.\d]+ LUFS',log)[-1],re.findall(r'Peak:\s+[-.\d]+ dBFS',log)[-1])
    data=sp.check_output(['ffmpeg','-v','error','-xerror','-i',path,'-vf',f'select={select},scale=480:270',
                          '-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','-'])
    frames=np.frombuffer(data,dtype=np.uint8).reshape((53,270,480,3))
    errors=[]
    for i,p in enumerate(snaps):
        refimg=np.array(Image.open(p).convert('RGB').resize((480,270)),dtype=float)
        errors.append(np.abs(refimg-frames[i]).mean())
    print('53 cue comparisons, max RGB MAE',round(max(errors),3),'at cue',np.argmax(errors))
    assert max(errors)<6
