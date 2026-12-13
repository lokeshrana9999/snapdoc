import { chromium } from 'playwright'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { serialize } from '@snapdoc/flow'
import { viewer } from '../viewer.mjs'

const base = 'http://127.0.0.1:3012'
const sample = (await (await fetch(base+'/api/docs',{method:'POST'})).json()).id
const api = id => base + '/api/docs/' + id
const get = async id => (await fetch(api(id))).json()
async function seed(markdown, id) {
  id ??= (await (await fetch(base+'/api/docs',{method:'POST'})).json()).id
  const current = await get(id)
  const res = await fetch(api(id), {method:'PUT',headers:{'content-type':'application/json','if-match':JSON.stringify(String(current.rev))},body:JSON.stringify({markdown})})
  if (!res.ok) throw Error(String(res.status))
  return id
}

// Invoice fixture from product-shots.e2e-suite.ts
const BILLING = (await (await fetch(api(sample)+'/images',{method:'POST',headers:{'Content-Type':'image/png'},body:readFileSync('out/masked.png')})).json()).name
const TITLE = '# Check an invoice';
const GUIDE = TITLE + '\n\n## Verify the credit\n\n1. Open the invoice.\n2. Find Credit Applied and check the amount.\n';
const SCREEN = GUIDE + `\n![Invoice](./images/${BILLING})\n`;
function finishedGuide() {
  const graph = {
    v: 1,
    nodes: [
      { id: 'join', kind: 'start', label: 'Open invoice', x: 100, y: 80 },
      { id: 'claims', kind: 'step', label: 'Find credit', x: 300, y: 80 },
      { id: 'ok', kind: 'decision', label: 'Correct?', x: 500, y: 80 },
      { id: 'home', kind: 'end', label: 'Approve', x: 700, y: 80 },
      { id: 'retry', kind: 'step', label: 'Ask billing', x: 300, y: 240 },
    ],
    edges: [
      { from: 'join', to: 'claims' },
      { from: 'claims', to: 'ok' },
      { from: 'ok', to: 'home', label: 'Yes' },
      { from: 'ok', to: 'retry', label: 'No' },
      { from: 'retry', to: 'claims' },
    ],
  };
  return `${SCREEN.trimEnd()}\n\n\`\`\`snapdoc-flow\n${serialize(graph)}\n\`\`\`\n`;
}


await seed(finishedGuide(),sample)
const size={width:1120,height:700}
const browser=await chromium.launch()
async function record(){
  const dir='out/end'
  mkdirSync(dir+'/states',{recursive:true})
  const ctx = await browser.newContext({viewport:size,colorScheme:'light',recordVideo:{dir,size}})
  const p = await ctx.newPage()
  const start = performance.now()
  const marks = []
  const wait = ms=>p.waitForTimeout(ms)
  async function mark(label,hold=1750) {
    await wait(350)
    const s=+( (performance.now()-start)/1000 ).toFixed(3)
    marks.push({label,s})
    console.log(dir,label,s)
    writeFileSync(dir+'/marks.json',JSON.stringify(marks,null,2)+'\n')
    writeFileSync(dir+'/states/'+label+'.html',await p.content())
    writeFileSync(dir+'/states/'+label+'.txt',await p.locator('body').innerText())
    await wait(hold)
  }
  p.setDefaultTimeout(15000)
  const test = id=>p.getByTestId(id)
  const button = name=>p.getByRole('button',{name,exact:true})
  const key = k=>p.keyboard.press(k)
  const type = t=>p.keyboard.type(t,{delay:48})
  const editor = p.locator('.ProseMirror').first()
  const saved = ()=>p.locator('[role=status][data-status=saved]').first().waitFor()
  async function open(id) {
    await p.goto(base+'/#/doc/'+id)
    await editor.waitFor()
    await saved()
    await p.evaluate(()=>document.fonts.ready)
  }
  async function showPDF(href){
        await p.route('**/__viewer',route=>route.fulfill({contentType:'text/html',body:viewer(href)}))
        await p.route('**/__pdfjs/*',route=>{
          const file=route.request().url().endsWith('worker.mjs')?'pdf.worker.min.mjs':'pdf.min.mjs'
          return route.fulfill({contentType:'text/javascript',body:readFileSync('../../../node_modules/pdfjs-dist/build/'+file)})
        })
        await p.goto(base+'/__viewer')
        await p.locator('body[data-ready]').waitFor()
  }
  try {

        await open(sample)
        await mark('ready')
        await test('export-button').click()
        await editor.locator('h2').first().click()
        await key('End')
        await type(' before approval')
        await mark('typing')
        const row=test('export-job').first()
        await p.locator('[data-testid=export-job][data-state=done]').first().waitFor({timeout:60000})
        await mark('done')
        const href=await row.getByTestId('export-download').getAttribute('href')
        await showPDF(href)
        await mark('PDF',3500)
        await p.locator('#outline a').last().click()
        await p.locator('main').evaluate(m=>m.scrollTo({top:m.scrollHeight,behavior:'smooth'}))
        await wait(950)
        await mark('footer',2400)
        await open(sample)
        await button('History').click()
        const drawer=p.getByRole('dialog',{name:'Version history'})
        await drawer.locator('[data-version-id]').filter({hasText:/Exported PDF/}).first().click()
        await drawer.getByRole('region',{name:'Text changes'}).waitFor()
        await mark('diff',2300)
        await button('Restore this version').click()
        const undo=p.getByRole('alert').getByRole('button',{name:'Undo'})
        await undo.waitFor()
        await mark('restored',2600)
        await undo.click()
        await undo.waitFor({state:'hidden'})
        await mark('undo')
  } catch(error) {
    console.log((await p.locator('body').innerText()).slice(-500))
    throw error
  } finally {
    await ctx.close()
    await p.video().saveAs(dir+'/take.webm')
    await p.video().delete()
  }
}
try { await record() }
finally { await browser.close() }
