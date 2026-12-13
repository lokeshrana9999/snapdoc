"""Run from v3 with system Python after voice.py in the Kokoro environment."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import numpy as np, soundfile as sf, subprocess as sp, sys, io, functools
out=Path('out')
out.mkdir(exist_ok=True)
W,H=1920,1080
fps=24
ink='#21182e'
sun='#ffdd47'
paper='#fff8ed'
lilac='#cbbaff'
src=dict(w='write',m='maps',r='redact-safe',e='export')
# Time in script seconds, display copy, take and time, source rectangle, composition
head=(310,227,380,59)
guide=(309,137,824,330)
graph=(320,290,800,490)
review=(340,303,740,278)
shots=[
(0,'+ 2','e',2.13,head,'hero'),
(1.6,'before','',0,None,'type'),
(3,'before approval','e',6.594,head,'hero'),
(6,'PDF?','e',6.594,(1120,690,320,155),'side'),
(9,'snapdoc','',0,None,'type'),
(11.6,'Markdown','w',1.453,(0,0,1440,620),'wide'),
(14.5,'/ai','w',4.101,(310,278,350,147),'side'),
(16,'Writing','w',7.155,(345,304,750,351),'wide'),
(18.7,'Draft','w',9.952,review,'wide'),
(20.5,'Review','w',11.5,review,'wide'),
(23,'Review','w',11.5,(310,145,830,458),'wide'),
(27.6,'Accept','w',11.5,(677,474,116,107),'side'),
(29.4,'Guide','w',13.697,guide,'wide'),
(32.7,'Ctrl+Z','w',13.697,guide,'hero'),
(34.55,'Ctrl+Z','w',15.851,guide,'hero'),
(36,'Undo','w',15.851,guide,'wide'),
(38.6,'The paragraph','w',18.367,(305,144,830,165),'wide'),
(40.7,'Steps','w',20.544,(901,108,267,196),'side'),
(42.4,'Compare','w',23.459,(345,276,750,390),'wide'),
(46.3,'Steps','w',26.897,(310,148,810,300),'wide'),
(49,'Pilot passed?','',0,None,'fork'),
(52.35,'/flow','m',3.7,(320,280,329,142),'side'),
(53.8,'Process maps','m',7.53,(337,327,405,228),'wide'),
(55.9,'Review','m',10.232,(340,329,400,400),'side'),
(57.9,'Process maps','m',14.134,graph,'wide'),
(60,'Review claims','m',14.134,(335,362,550,252),'wide'),
(62.7,'Branch','m',16.303,(342,622,750,128),'wide'),
(64.9,'Review','m',19.299,(350,335,745,495),'wide'),
(66.9,'Support','m',24.167,graph,'wide'),
(69,'Markdown','m',24.167,(350,510,396,113),'code'),
(72,'The invoice','r',10.044,(48,132,1056,602),'wide'),
(75.3,'IBAN','r',10.044,(250,288,410,52),'side'),
(77.7,'Local OCR','r',12.269,(793,0,145,65),'side'),
(79.5,'IBAN','r',20.66,(1154,164,280,382),'side'),
(82,'Check the boxes','r',20.66,(250,286,429,315),'side'),
(85.4,'Mask all','r',24.933,(250,286,429,315),'side'),
(87.4,'Numbered step','r',27.435,(669,189,425,310),'wide'),
(89,'The heading','e',2.13,(309,137,825,229),'wide'),
(91.65,'Export','e',2.13,(1262,0,156,72),'side'),
(93.4,'Export','e',6.594,(1120,690,320,155),'side'),
(95,'Guide','e',2.13,head,'pair'),
(96.6,'Guide','e',6.594,head,'pair'),
(99.8,'PDF?','e',6.594,head,'pair'),
(102.45,'PDF','e',12.096,(524,195,380,59),'pair'),
(106.3,'PDF','e',12.096,(510,48,717,253),'side'),
(109.3,'PDF','e',17.353,(510,461,717,390),'side'),
(112,'snapdoc','',0,None,'end')]
def clock(t): return round(t*.9*fps)/fps
duration=108
cuts=[clock(s[0]) for s in shots]+[duration]
sweeps=[9,38.6,49,72,89,112]
@functools.lru_cache(None)
def grab(n,s):
 assert n!='r' or s in (10.044,12.269,20.66,24.933,27.435)
 f=out/f'{n}{s}.png'
 if not f.exists():
  sp.check_call(['ffmpeg','-loglevel','error','-ss',str(s),'-i','../takes/'+src[n]+'/take.webm','-frames:v','1',str(f)])
 return Image.open(f).convert('RGB')
@functools.lru_cache(None)
def font(size,mono):
 return ImageFont.truetype('C:/Windows/Fonts/'+('consolab' if mono else 'arialbd')+'.ttf',size)
def ease(v):return 1-(1-min(1,max(0,v)))**3
def frame(i,u):
 t,title,n,s,rect,mode=shots[i]
 if t==18.7:s=[9.7,9.85,9.952,10.17][min(3,int(u*3))]
 a=cuts[i+1]-cuts[i]
 p=min(1,u/a)
 light=mode in ('type','fork') or t==32.7
 bg=sun if light else ink
 fg=ink if light else paper
 accent=ink if light else sun
 im=Image.new('RGB',(W,H),bg)
 d=ImageDraw.Draw(im)
 def label(x,y,txt,size,color=fg,mono=False,anchor='lm',limit=1740):
  f=font(size,mono)
  if f.getlength(txt)>limit:f=font(int(size*limit/f.getlength(txt)),mono)
  box=d.textbbox((x,y),txt,font=f,anchor=anchor)
  assert box[0]>=0 and box[2]<=W and box[1]>=0 and box[3]<=H,(t,txt,box)
  d.text((x,y),txt,font=f,anchor=anchor,fill=color)
 def shot(x,y,w,h,zoom=1,source=None):
  nn,ss,(xx,yy,ww,hh)=source or (n,s,rect)
  r=min(w/ww,h/hh)*zoom
  b=grab(nn,ss)
  assert xx>=0 and yy>=0 and xx+ww<=1440 and yy+hh<=900
  b=b.resize((round(ww*r),round(hh*r)),Image.Resampling.BILINEAR,box=(xx,yy,xx+ww,yy+hh))
  X,Y=round(x-b.width/2),round(y-b.height/2)
  assert X>=0 and Y>84 and X+b.width<=W and Y+b.height<989,(t,X,Y,b.size)
  im.paste(b,(X,Y))
 k=ease(u/.42)
 z=.909+.058*k+.033*p
 if mode=='wide':
  label(92,158,title,70,accent)
  shot(960,594,1740,740,z)
 elif mode=='side':
  words=title.split() if len(title)>8 else [title]
  for j,w in enumerate(words): label(90,525+(j-(len(words)-1)/2)*136+round(28*(1-k)),w,146,accent,limit=700)
  shot(1330,536,1000,851,z)
 elif mode=='hero':
  if t==0:title='+' if u<.25 else '+ 2'
  label(960,303+round(48*(1-k)),title,295 if t==0 else 202,accent,False,'mm',1640)
  shot(960,715,1660,460,z)
 elif mode=='pair':
  label(96,152,'Guide',52,lilac,True)
  shot(960,362,1690,319,1,('e',round(4.1+int(u*15)/10,2) if t==95 else 6.594,head))
  if t==99.8:label(960,761,'PDF?',204,sun,False,'mm')
  if t==102.45:
   label(96,587,'PDF',52,sun,True)
   shot(960,791,1690,319)
 elif mode=='code':
  shot(960,350,1360,400,z)
  label(155,688,'Markdown',50,lilac,True)
  row=next(x for x in Path('../takes/maps/map.md').read_text().splitlines() if '"id":"contact_support"' in x)
  label(155,810,row.strip(),47,sun,True,limit=1620)
 elif mode=='fork':
  label(960,382,title,207,ink,False,'mm')
  for j,word in enumerate(['No','Yes']):
   x=540+840*j
   d.line([(960,535),(960,625),(960+round((x-960)*k),625),(960+round((x-960)*k),702)],ink,11)
   if u>.33:label(x,790,word,118,ink,True,'mm')
 else:
  label(960,540 if mode=='type' else 358,title,349 if mode=='type' else 287,accent,False,'mm')
  if mode=='end':
   label(960,663,'https://github.com/lokeshrana9999/snapdoc',60,paper,True,'mm')
   label(960,801,'npm install && npm start',60,lilac,True,'mm')
 label(90,53,'snapdoc',40,fg)
 label(1830,55,'AI replies recorded for this demo',32,fg if light else lilac,True,'rm')
 d.line((90,1024,1830,1024),ink if light else '#51435e',3)
 d.line((90,1024,90+1740*(cuts[i]+u)/duration,1024),accent,7)
 if t in sweeps and u<.375:
  x=round(1920*(1-u/.375))
  d.rectangle((0,95,x,985),ink if light else sun)
  d.rectangle((x,95,x+22,985),paper)

 return im
def audit():
 for i in range(len(shots)):
  for f in [0,.19,(cuts[i+1]-cuts[i])/2,cuts[i+1]-cuts[i]-1/fps]:frame(i,f)
 print('Layout passed',len(shots))
if __name__=='__main__':
 audit()
 if 'render' in sys.argv:
  proc=sp.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s','1920x1080','-r','24','-i','-','-c:v','libx264','-preset','veryfast','-crf','15','-pix_fmt','yuv420p','out/picture.mp4'],stdin=sp.PIPE)
  for i in range(len(shots)):
   for j in range(round(fps*(cuts[i+1]-cuts[i]))):
    proc.stdin.write(frame(i,j/fps).tobytes())
  proc.stdin.close()
  assert proc.wait()==0
