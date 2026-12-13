from pathlib import Path
import numpy as np, soundfile as sf, subprocess as sp, json
out=Path('out')
words=[l.split('|')[3] for l in Path('VISION.md').read_text(encoding='utf-8-sig').splitlines() if l.startswith('|') and l[1].isdigit()]
starts=[0,8,16.5,23.5,31,37,44,51,58,66,74,82,91,99,107.5,115.5,123,130,137]
R=24000
F=24
if __name__=='__main__':
    voice=np.zeros(starts[-1]*R)
    music=np.zeros_like(voice)
    rng=np.random.default_rng(814)
    def play(t,wave):
        a=round(t*R)
        music[a:a+len(wave)]+=wave[:len(music)-a]
    def pluck(t,m,d,v):
        x=np.arange(round(R*d))/R
        a=x*2*np.pi*440*2**((m-69)/12)
        y=np.sin(a)+.28*np.sin(2.003*a)+.12*np.sin(3.01*a)*np.exp(-7*x)
        play(t,v*y*np.minimum(1,90*x)*np.exp(-5*x/d)*np.minimum(1,12*(d-x)))
    for i,t in enumerate(starts[:-1]):
        y,r=sf.read(out/f'voice/{i}.wav')
        assert r==R and y.std()>.005 and len(y)/R<starts[i+1]-t-.6
        a=int((t+.4)*R)
        voice[a:a+len(y)]=y/y.std()*.103
    for j in range(55):
        t=j*2.5
        chord=[[38,57,64,66,69],[35,54,61,62,69],[31,55,59,62,66],[33,52,59,61,64]][(j if j<40 else j-40)%4]
        if j>=52: chord=[38,57,64,66,69]
        pluck(t,chord[0],3,.019)
        for k,offset in enumerate([0,.9375,1.25,1.875]):
            if (j+k)%5==0 or j>52:continue
            pluck(t+offset,chord[1+([0,2,1,3] if j<20 or j>=40 else [2,3,0,1])[k]],1.85,.012-.001*k)
        if 5<j<52:
            for u in [.625,1.875]:
                x=np.arange(1800)/R
                play(t+u,.006*rng.normal(size=len(x))*np.exp(-90*x))
    for t in [2.7,10,10.5,12.2,25,35.6,38.7,42,48.5,55,63,67.4,71.5,77,80.5,86,90,95.7,98,106.8,119,124,127.4]:
        x=np.arange(2200)/R
        play(t,(.026*rng.normal(size=len(x))+.047*np.sin(4100*x))*np.exp(-85*x))
    music*=1.5
    music[-R*3:]*=np.linspace(1,0,R*3)
    print('voice over music dB',20*np.log10(voice.std()/music.std()))
    sf.write(out/'mix.wav',voice+music,R,subtype='FLOAT')
    base=['ffmpeg','-hide_banner','-y','-i','out/mix.wav','-af']
    filt='loudnorm=I=-16:LRA=8:TP=-2'
    log=sp.run(base+[filt+':print_format=json','-f','null','-'],capture_output=True,text=True,check=True).stderr
    info=json.loads(log[log.rfind('{'):log.rfind('}')+1])
    for key in ['i','lra','tp','thresh']:
        filt+=':measured_'+key+'='+info['input_'+key]
    sp.run(base+[filt+':offset='+info['target_offset']+':linear=true','-ar','48000','out/master.wav'],check=True)
