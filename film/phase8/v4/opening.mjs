import {chromium} from 'playwright'
import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const dir='out/open', png=dir+'/invoice.png', cache=dir+'/seed.json'
mkdirSync(dir,{recursive:true})
const ff=(...args)=>execFileSync('ffmpeg',['-loglevel','error','-y',...args])
ff('-ss','11','-i','../takes/redact-safe/take.webm','-vf','crop=868:476:236:142','-frames:v','1',png)
const base='http://127.0.0.1:3012'
async function api(path='',opts){
 const r=await fetch(base+'/api/docs'+path,opts)
 if(!r.ok) throw Error(await r.text())
 return r.json()
}
let seed
if(existsSync(cache)) seed=JSON.parse(readFileSync(cache))
else {
 const {id}=await api('',{method:'POST'})
 const {name}=await api('/'+id+'/images',{method:'POST',headers:{'Content-Type':'image/png'},body:readFileSync(png)})
 seed={id,name}
 writeFileSync(cache,JSON.stringify(seed))
}
const {id,name}=seed, title='Check an invoice'
const {rev}=await api('/'+id)
await api('/'+id,{method:'PUT',headers:{'content-type':'application/json','if-match':JSON.stringify(String(rev))},body:JSON.stringify({markdown:'# '+title+'\n\n![Invoice](./images/'+name+')\n'})})
const size={width:1120,height:700}
const b=await chromium.launch()
try {
 const c=await b.newContext({viewport:size,colorScheme:'light',recordVideo:{dir,size}})
 const p=await c.newPage(), video=p.video(), start=performance.now()
 p.setDefaultTimeout(5000)
 const wait=t=>p.waitForTimeout(t), key=k=>p.keyboard.press(k)
 await p.route(base+'/api/docs',async route=>{
  const response=await route.fetch()
  const docs=await response.json()
  await route.fulfill({response,json:docs.filter(d=>d.title!==title||d.id===id)})
 })
 await p.goto(base+'/#/doc/02-webhook-delivery-runbook')
 await p.locator('.ProseMirror').first().waitFor()
 await p.evaluate(()=>document.fonts.ready)
 await p.getByTestId('documents-button').click()
 const link=p.getByTestId('documents-popover').getByText(title,{exact:true})
 await link.waitFor()
 await wait(600)
 const offset=(performance.now()-start)/1000, marks=[]
 function mark(label){
  const s=+((performance.now()-start)/1000-offset).toFixed(3)
  marks.push({label,s})
  console.log(label,s)
  writeFileSync(dir+'/marks.json',JSON.stringify(marks,null,2))
 }
 mark('documents')
 await wait(1600)
 await link.hover()
 await wait(850)
 mark('click')
 await link.click()
 const h=p.locator('.ProseMirror h1').filter({hasText:title})
 await h.waitFor()
 await p.mouse.move(1080,650)
 await wait(500)
 mark('invoice')
 await wait(4800)
 await h.click()
 await key('End')
 await key('Enter')
 await p.mouse.move(1080,650)
 mark('cursor')
 await wait(1250)
 await p.keyboard.type('#')
 await wait(420)
 await p.keyboard.type('#')
 mark('hashes')
 await wait(2000)
 await key('Space')
 mark('space')
 await wait(650)
 await p.keyboard.type('Verify the credit',{delay:185})
 await p.locator('.ProseMirror h2').filter({hasText:'Verify the credit'}).waitFor()
 mark('heading')
 await wait(4200)
 mark('end')
 await c.close()
 ff('-ss',String(offset),'-i',await video.path(),'-c:v','libvpx-vp9','-threads','4','-speed','4','-crf','16','-b:v','0',dir+'/take.webm')
} finally {await b.close()}
