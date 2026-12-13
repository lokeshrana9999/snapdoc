from film import *
master=out/f'snapdoc-demo-{version}.mp4'
small=out/f'snapdoc-demo-{version}-720p.mp4'
def verify(file,w):
    data=file.read_bytes()
    assert 0<data.index(b'moov')<data.index(b'mdat')
    v,a=json.loads(sp.check_output(['ffprobe','-v','error','-show_streams','-of','json',file]))['streams']
    assert (v['width'],v['height'],v['codec_name'],a['codec_name'])==(w,w*9//16,'h264','aac')
    assert int(v['nb_frames'])==duration*F and abs(float(a['duration'])-duration)<.05
    log=sp.run(['ffmpeg','-xerror','-i',file,'-af','loudnorm=print_format=json','-f','null','-'],capture_output=True,text=True,check=True).stderr
    info=json.loads(log[log.rindex('{'):log.rindex('}')+1])
    print(file,len(data),info['input_i'],'LUFS',info['input_tp'],'dBTP',flush=True)
    assert -17<=float(info['input_i'])<=-15 and float(info['input_tp'])<0
    if intro:
        pcm=sp.check_output(['ffmpeg','-v','error','-i',file,'-vn','-ar','48000','-f','f32le','-'])
        samples=np.frombuffer(pcm,dtype='<f4')
        for t in (lead,lead+8):
            n=round(t*48000)
            step=max(abs(np.diff(samples[n-48:n+49])))
            print(f'{t}s join, largest sample step within 1 ms {step:.6f}')
            assert step < .01

def review():
    times=set(starts[:-1]+[1.6,5,10.9,15,24.8,32,36,38.9,41.9,43,45,47,49.6,55,61,65,69,72,76.6,79,81.6,85.4,87.6,89.4,96,98,100.5,105,109,110.8,114,116.9,119,121,125,128.6,135])
    times.update(t for t,_,_ in shots)
    for a,b,*_ in moves:times.update([a+.19,(a+b)/2,b-.19])
    times.update(at for i in range(len(words)) for at,_ in rail(i))
    if intro:times.update([-11,-8,-6.5,-4,-1,-.05,2.5,6,7.95,8.5])
    frames=sorted(set(round((t+lead)*F) for t in times))
    (dest/'index.json').write_text(json.dumps([n/F for n in frames],indent=2))
    folder=dest/'review'
    folder.mkdir(exist_ok=True)
    select='+'.join('('+ '+'.join('eq(n\\,%d)'%n for n in frames[j:j+20])+')' for j in range(0,len(frames),20))
    sp.run(['ffmpeg','-loglevel','error','-y','-i',small,'-vf','select='+select,'-fps_mode','passthrough','-start_number','0',folder/'%03d.png'],check=True)
    for j in range(0,len(frames),12):
        sheet=Image.new('RGB',(1536,4*288))
        for k in range(min(12,len(frames)-j)):
            im=Image.open(folder/f'{j+k:03}.png')
            assert im.size==(1280,720)
            sheet.paste(im.resize((512,288)),(k%3*512,k//3*288))
        sheet.save(dest/f'sheet{j//12}.jpg',quality=92)
    print(len(frames),'review frames')
if __name__=='__main__':
    if 'encode' in sys.argv:
        sp.run(['ffmpeg','-loglevel','error','-y','-i',master,'-vf','scale=1280:720:flags=lanczos','-c:v','libx264','-preset','veryfast','-crf','14','-c:a','copy','-movflags','+faststart',small],check=True)
    for j,(a,name,pts) in enumerate(shots):
        assert pts[0][0]==a and pts[-1][0]==(shots[j+1][0] if j+1<len(shots) else 137)
        if name=='redact-safe':
            assert any(l<=pts[0][1]<=pts[-1][1]<=r for l,r in [(10.3,23.8),(25.15,32.1),(37.15,38),(41,42),(44.8,48.6)])
    for i in range(len(words)):rail(i)
    print('Full window seconds',130+lead-sum(b-a for a,b,*_ in moves))
    verify(master,1920)
    verify(small,1280)
    review()
    print('0 check errors')
