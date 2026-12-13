from film import *
import json
R=24000
rng=np.random.default_rng(18)
vo=np.zeros(duration*R)
bed=np.zeros_like(vo)
def add(t,x,b=bed):
 i=round(t*R)
 b[i:i+len(x)]+=x[:len(b)-i]
def axis(d):return np.arange(round(d*R))/R
def note(t,m,v,d):
 x=axis(d)
 a=x*2*np.pi*440*2**((m-69)/12)
 add(t,v*(np.sin(a)+.26*np.sin(2.003*a)+.16*np.sin(3*a))*np.exp(-5*x/d)*np.minimum(1,x*155)*np.minimum(1,(d-x)*20))
def tick(t,v):
 x=axis(.09)
 add(t,v*(rng.normal(size=len(x))*.4+np.sin(x*5500))*np.exp(-80*x))
last=-1
for f in sorted(out.glob('[0-9]*.wav'),key=lambda f:int(f.stem)):
 t=clock(int(f.stem))+.21
 x,r=sf.read(f)
 assert r==R and t-last>.34,(t,last)
 x=x*.125/np.std(x)
 add(t,x,vo)
 last=t+len(x)/R
assert last<duration
for j in range(48):
 t=j*2.25
 chord=[[38,57,60,64,65],[34,53,57,60,62],[41,57,60,64,67],[36,55,58,62,64]][j%4]
 for i,m in enumerate(chord):note(t+i*.027,m,.058 if i==0 else .017,2.15)
 for i in [0,3,5,7]:
  if t<8 or j%3==1 and i==5:continue
  note(t+i*.28125,chord[1+(i+j)%4]+12,.017,.61)
 for i in range(8):
  if t>9:tick(t+i*.28125,.013 if i%2 else .007)
 for i in [0,4.5]:
  x=axis(.36)
  add(t+i*.28125,.067*np.sin(2*np.pi*(53*x-2*np.exp(-42*x)))*np.exp(-13*x))
x=axis(duration)
for a,b in [(29.4,32.95),(89.95,92.28)]:
 bed*=np.clip(np.maximum(a-x,x-b)*6,0,1)
for t in cuts[:-1]:tick(t,.059)
for t in sweeps:
 y=axis(.49)
 noise=np.convolve(rng.normal(size=len(y)),np.ones(11)/11,'same')
 add(clock(t)-.24,.066*noise*np.sin(np.pi*y/.49)**2)
for t in [29.4,34.55,66.9,85.4,102.45]:
 y=axis(.38)
 add(clock(t),.135*np.sin(2*np.pi*(85*y-4*np.exp(-37*y)))*np.exp(-11*y))
 note(clock(t),76,.043,.68)
for i in range(14):tick(clock(95)+.15+i*.088,.065)
bed*=np.clip((duration-x)/2.8,0,1)
print('Voice margin dB',20*np.log10(np.std(vo[vo!=0])/np.std(bed)))
sf.write('out/mix.wav',vo+bed,R,subtype='FLOAT')
base=['ffmpeg','-y','-hide_banner','-i','out/mix.wav','-af']
norm='loudnorm=I=-16:TP=-2:LRA=9'
log=sp.run(base+[norm+':print_format=json','-f','null','-'],capture_output=True,text=True).stderr
data=json.loads(log[log.rindex('{'):log.rindex('}')+1])
filt=norm+':measured_I={input_i}:measured_TP={input_tp}:measured_LRA={input_lra}:measured_thresh={input_thresh}:offset={target_offset}:linear=true'.format(**data)
sp.check_call(base+[filt+',volume=0.8dB','-loglevel','error','-ar','48000','out/master.wav'])
