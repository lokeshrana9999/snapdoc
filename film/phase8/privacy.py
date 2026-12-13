"""Privacy copy of the fixed 1440x900 sample 03 capture. Preserve the original and timing."""
import shutil
import subprocess
from pathlib import Path

src = Path('takes/redact-2')
dst = Path('takes/redact-safe')
dst.mkdir()
shutil.copyfile(src/'marks.json',dst/'marks.json')
# Cover the lead-in until the editor settles. Keep the candidate outlines visible.
boxes = [(0,0,1440,900,9.8),(280,266,238,11,24.65),(282,317,172,10,24.65),
         (282,367,116,11,24.65),(282,417,68,11,24.65),(282,562,152,11,24.65)]
filters = ','.join(f"drawbox=x={x}:y={y}:w={w}:h={h}:color=0xb9bfc6:t=fill:enable='lt(t,{until})'"
                   for x,y,w,h,until in boxes)
subprocess.run(['ffmpeg','-loglevel','error','-n','-i',str(src/'take.webm'),'-vf',filters,
                '-c:v','libvpx-vp9','-threads','3','-row-mt','1','-speed','5','-b:v','0',
                '-crf','18','-fps_mode','passthrough',str(dst/'take.webm')],check=True)
