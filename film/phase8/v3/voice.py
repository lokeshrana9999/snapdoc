from pathlib import Path
import numpy as np,soundfile as sf
from kokoro_onnx import Kokoro
p=Path('../voice-test')
k=Kokoro(str(p/'kokoro-v1.0.onnx'),str(p/'voices-v1.0.bin'))
lines=[s.split('|') for s in Path('VISION.md').read_text(encoding='utf-8-sig').splitlines() if s.startswith('|') and s[1].isdigit()]
for i,(_,t,_,line,_) in enumerate(lines):
 x=k.create(line.replace('A I ','AI '),voice='am_fenrir',speed=[.94,.91,.98,.96,1][i%5],lang='en-us')[0]
 sf.write('out/'+t+'.wav',x,24000)
 print(t,round(len(x)/24000,2),line,flush=True)
