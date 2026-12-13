from mix import *
from PIL import Image,ImageDraw,ImageFont
import sys, functools
# Output seconds to take seconds. Discontinuous source ranges are straight cuts.
shots=[
(0,'open',[(0,.25),(3,2.9),(8,8),(10.6,10),(11.7,11.9),(14.9,16),(16.5,18)]),
(16.5,'redact-safe',[(16.5,10.35),(23.5,11.7),(25.2,13.4),(27,20.75),(34.9,23.6),(35.5,23.8)]),
(35.5,'redact-safe',[(35.5,25.15),(38,26.9),(39,27.9),(40,28.7),(41.6,31),(42.5,32.1)]),
(42.5,'redact-safe',[(42.5,37.15),(44,38)]),
(44,'redact-safe',[(44,41),(46,42)]),
(46,'redact-safe',[(46,44.8),(48,46.1),(49,47.3),(51,48.6)]),
(51,'write',[(51,1.25),(54.5,2.9),(56,4),(58,4.45),(62,7.6),(63.6,9),(66,11.35),(67.6,12.55),(70.8,13.9),(72,15),(74,16),(75.6,18.1),(77.2,21.1),(78,22),(80.3,24.65),(81,25.6),(82,26.6)]),
(82,'maps',[(82,1.2),(85,3.8),(87.4,7.5),(88.7,9.6),(90,12.1),(91,13.2),(94.5,14.7),(96,17.2),(97,18.8),(98.8,21.6),(100,23.4),(102.25,25.5)]),
(102.25,'end',[(102.25,1.1),(106.5,2.6),(107.5,3.03),(109.9,3.98),(111.6,6.8)]),
(111.6,'end',[(111.6,10.3),(115.5,13),(117.4,16.5)]),
(117.4,'end',[(117.4,18.45),(119,19.7),(123,21.35),(124.3,22.55),(126.9,24.45),(127.7,25.55),(130,26.75)]),
(130,'card',[(130,0),(137,0)])]
# start, finish, magnification and normalized point of interest
moves=[(9.35,12.45,1.65,.28,.37),(20,22.9,1.95,.3,.35),(27.4,30.8,2.25,.92,.4),
(38.4,40.4,2,.61,.46),(63.7,66.45,1.48,.48,.64),(77.9,80.4,1.45,.5,.66),
(91.3,94.25,1.7,.5,.69),(99.3,101.85,1.65,.5,.29),(112.7,115.1,1.75,.62,.32),(120,122.9,1.8,.59,.37)]
breaks=['for someone|whether','I type|and you|in the outline',"where the credit|but there's|over on","and it|including","so I|before I","next to|and crop","and get|if I've","on this|what to","for this demo|so when|here's the draft","the heading|which means|in one go","but split|so you|when to","is that|so I|to show","we go|and I|for someone","to contact|Now,|watch the|as I export","before approval|while it|but the copy|Verify","about that|I can|and see","they're|and then|when we're","here's how"]
if intro:
    shots[:0] = [
        (-12.5,'end',[(-12.5,1.1),(-7.5,2.6)]),
        (-7.5,'redact-safe',[(-7.5,26.9),(-5.75,28.7)]),
        (-5.75,'write',[(-5.75,9.2),(-3,11.35)]),
        (-3,'end',[(-3,10.3),(0,13)])]
    breaks[:1] = ["editor for", "review an|and export", "whether|I'll start"]
def font(n,f='segoeuib'):return ImageFont.truetype('C:/Windows/Fonts/'+f+'.ttf',n)
white='#fffcf3';mint='#92e6c3';ink='#102926'
@functools.lru_cache(None)
def rail(i):
    x=words[i]
    cuts=[0]+[x.index(v) for v in breaks[i].split('|')]+[len(x)]
    assert cuts==sorted(cuts)
    # Short adjacent phrases share a subtitle where space permits.
    groups=[]
    for a,b in zip(cuts,cuts[1:]):
        if groups and len(x[groups[-1][0]:b])<=53:groups[-1][1]=b
        else:groups.append([a,b])
    result=[]
    for a,b in groups:
        im=Image.new('RGB',(1920,110),ink)
        d=ImageDraw.Draw(im)
        d.text((190,33),'AI replies recorded',font=font(30),fill=mint,anchor='lm')
        d.text((190,72),'for this demo',font=font(30,'segoeui'),fill=white,anchor='lm')
        d.line((500,22,500,88),'#537770',2)
        txt=x[a:b].strip()
        assert d.textlength(txt,font=font(40))<1230,txt
        d.text((1140,51),txt,font=font(40),fill=white,anchor='mm')
        result.append((starts[i]+((.15 if starts[i]<0 else .32)+sf.info(recording(i)).duration*a/len(x) if a else 0),im))
    return result
def card():
    im=Image.new('RGB',(1920,970),ink)
    d=ImageDraw.Draw(im)
    for y,txt,f,c in [(320,'snapdoc',font(120),mint),(504,'https://github.com/lokeshrana9999/snapdoc',font(58),white),(655,'npm install && npm start',font(53,'consolab'),mint)]:
        d.text((960,y),txt,font=f,fill=c,anchor='mm')
    return im
def decode(name):
    w={'open':1120,'redact-safe':1440,'write':1088,'maps':1088,'end':1120}[name]
    path=(Path('../takes') if name=='redact-safe' else out)/name/'take.webm'
    with sp.Popen(['ffmpeg','-loglevel','error','-i',str(path),'-vf','fps=25','-pix_fmt','rgb24','-f','rawvideo','-'],stdout=sp.PIPE) as p:
        try:
            while True:
                data=p.stdout.read(w*w*15//8)
                if not data:break
                yield Image.frombytes('RGB',(w,w*5//8),data)
        finally:p.terminate()
def compose(src,t,name,s):
    if name=='card':return card()
    if name=='redact-safe' and s>=25:
        # Additional cover on the sample's fictional account owner.
        box=(280,261,377,281) if s<33 or s>=44 else (120,167,235,193) if s<40 else (385,402,475,427)
        ImageDraw.Draw(src).rectangle(box,'#b9bfc6')
    z,cx,cy=1,.5,.5
    for a,b,k,x,y in moves:
        if a<t<b:
            u=min(1,(t-a)/.38,(b-t)/.38)
            u=u*u*(3-2*u)
            z=1+(k-1)*u
            cx,cy=x,y
    w,h=src.size
    dx=min(1-1/z,max(0,cx-.5/z))
    dy=min(1-1/z,max(0,cy-.5/z))
    return src.resize((1552,970),Image.Resampling.BICUBIC,box=(w*dx,h*dy,min(w,w*(dx+1/z)),min(h,h*(dy+1/z))))
def render():
    enc=sp.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s','1920x1080','-r',str(F),'-i','-','-i',dest/'master.wav','-c:v','libx264','-threads','6','-preset','veryfast','-crf','14','-pix_fmt','yuv420p','-c:a','aac','-b:a','160k','-movflags','+faststart',out/f'snapdoc-demo-{version}.mp4'],stdin=sp.PIPE)
    prev=None
    for j,(a,name,pts) in enumerate(shots):
        print(a,name,flush=True)
        if name!=prev and name!='card':
            reader=decode(name)
            idx=-1
        prev=name
        for n in range(round(a*F),round(pts[-1][0]*F)):
            t=n/F
            s=np.interp(t,*zip(*pts))
            if name!='card':
                while idx<round(s*25):
                    src=next(reader)
                    idx+=1
            frame=Image.new('RGB',(1920,1080),'#183431')
            pic=compose(src,t,name,s)
            frame.paste(pic,((1920-pic.width)//2,0))
            i=int(np.searchsorted(starts,t,'right'))-1
            frame.paste(next(im for at,im in reversed(rail(i)) if at<=t),(0,970))
            enc.stdin.write(frame.tobytes())
    enc.stdin.close()
    assert enc.wait()==0
if __name__=='__main__':
    for i in range(len(words)):rail(i)
    if 'render' in sys.argv:render()
