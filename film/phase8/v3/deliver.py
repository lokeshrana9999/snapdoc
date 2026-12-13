from film import *
import json
master='out/snapdoc-demo-v3.mp4'
small=master.replace('.mp4','-720p.mp4')
def encode():
 for f,params in [(master,['-c:v','copy']),(small,['-vf','scale=1280:720:flags=lanczos','-c:v','libx264','-preset','veryfast','-crf','16'])]:
  sp.check_call(['ffmpeg','-loglevel','error','-y','-i','out/picture.mp4','-i','out/master.wav',*params,'-c:a','aac','-b:a','160k','-movflags','+faststart',f])
def verify(f,w):
 b=Path(f).read_bytes()
 assert 0<b.index(b'moov')<b.index(b'mdat')
 v,a=json.loads(sp.check_output(['ffprobe','-v','error','-show_streams','-of','json',f]))['streams']
 assert (v['width'],v['height'],v['codec_name'],a['codec_name'])==(w,w*9//16,'h264','aac')
 assert int(v['nb_frames'])==duration*fps and abs(float(a['duration'])-duration)<.05
 log=sp.run(['ffmpeg','-xerror','-i',f,'-af','loudnorm=print_format=json','-f','null','-'],capture_output=True,text=True,check=True).stderr
 data=json.loads(log[log.rindex('{'):log.rindex('}')+1])
 print(f,len(b),data['input_i'],data['input_tp'],flush=True)
 assert -17<=float(data['input_i'])<=-15 and float(data['input_tp'])<0
def snapshots():
 frames=set()
 for i,(t,*_) in enumerate(shots):
  frames.add(round((cuts[i]+cuts[i+1])*fps/2))
  frames.add(round(cuts[i]*fps)+(4 if t in sweeps else 0))
 for row in Path('VISION.md').read_text(encoding='utf-8-sig').splitlines():
  if row.startswith('|') and row[1].isdigit():frames.add(round(clock(int(row.split('|')[1]))*fps))
 frames=sorted(frames)
 Path('out/frames.txt').write_text(str(frames))
 sel='+'.join('eq(n\\,%d)'%j for j in frames)
 terms=sel.split('+')
 sel='+'.join('('+ '+'.join(terms[i:i+20])+')' for i in range(0,len(terms),20))
 sp.check_call(['ffmpeg','-loglevel','error','-y','-i',master,'-vf','select='+sel+',scale=256:144,format=yuvj420p,tile=4x6','-fps_mode','vfr','-q:v','2','out/q%d.jpg'])
 print(len(frames),'snapshots')
if __name__=='__main__':
 if 'encode' in sys.argv:encode()
 snapshots()
 verify(master,1920)
 verify(small,1280)
 print('0 errors')
