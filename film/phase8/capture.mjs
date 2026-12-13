import { chromium } from 'playwright'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { DEMO_EXAMPLE } from '../../apps/server/src/adapters/ai-fake.ts'
import { DEMO_WRITING_PROMPT } from '@snapdoc/contracts'
import { serialize } from '@snapdoc/flow'
import { viewer } from './viewer.mjs'

// Run from film/phase8 only against the isolated instance described in takes/SUMMARY.md.
const base = 'http://127.0.0.1:3012'
const sample = '03-checkout-visual-audit'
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
const BILLING = 'billing-redaction-screen.png'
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

const names=process.argv.slice(2)
if (!names.length || names.some(n=>!['intro','write','maps','redact','export','detail','proof'].includes(n)))
  throw Error('Choose take names from takes/SUMMARY.md')
if (names.some(n=>n!=='proof') && !existsSync('.data/app/app.db'))
  throw Error('Start the isolated film server first')

const size = {width:1440,height:900}
const browser = await chromium.launch()
async function record(name) {
  mkdirSync('takes',{recursive:true})
  let dir = 'takes/'+name
  for(let n=2;existsSync(dir);n++) dir='takes/'+name+'-'+n
  mkdirSync(dir)
  mkdirSync(dir+'/states')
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
  const type = t=>p.keyboard.type(t,{delay:70})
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
          return route.fulfill({contentType:'text/javascript',body:readFileSync('../../node_modules/pdfjs-dist/build/'+file)})
        })
        await p.goto(base+'/__viewer')
        await p.locator('body[data-ready]').waitFor()
  }
  try {
    if(name==='proof'){
      const source=readFileSync('../../verify-logs/verify-table.md','utf8')
      const lines=source.split(/\r?\n/)
      const rows=lines.slice(4,lines.indexOf('',4)).map(l=>l.split('|').slice(1,-1).map(s=>s.trim()))
      if(rows.length!==22||rows.some(r=>!['PASS','FAIL'].includes(r[2]))) throw Error('Need complete suite table')
      const passed=rows.filter(r=>r[2]==='PASS').length
      writeFileSync(dir+'/verify-table.md',source)
      await p.setContent('<style>body{background:#102321;color:#faf9ee;font:22px system-ui;padding:36px 60px}h1{font:34px monospace}section{display:grid;grid-auto-flow:column;grid-template-rows:repeat(11,1fr);gap:6px 48px}article{display:flex;justify-content:space-between;padding:11px 20px;background:#1b3331}b{color:#78eabb}</style><h1></h1><section></section>')
      await p.evaluate(({rows,title})=>{
        document.querySelector('h1').textContent=title
        for(const [id,,result] of rows){
          const row=document.createElement('article'),status=document.createElement('b')
          row.textContent=id
          status.textContent=result
          if(result==='FAIL') status.style.color='#ff9789'
          row.append(status)
          document.querySelector('section').append(row)
        }
      },{rows,title:'npm run verify   '+passed+'/'+rows.length+' passed'})
      await mark('table',2600)
      if (rows.some(r=>r[0]==='load' && r[2]==='FAIL') && existsSync('.data/load-retry.txt')) {
        const log=readFileSync('.data/load-retry.txt','utf16le')
        const evidence=log.split(/\r?\n/).filter(l=>/^> npm run test:load |^\s*Tests\s+\d+ passed|^\s*Start at |^\s*Duration /.test(l))
        if(evidence.length!==4) throw Error('Check retry output before recording')
        writeFileSync(dir+'/retry.txt',evidence.join('\n')+'\n')
        await p.evaluate(lines=>{
          const footer=document.createElement('p')
          footer.textContent='Separate retry    '+lines[0].slice(2).split(' -w')[0]+'    '+lines[1].trim()
          document.body.append(footer)
        },evidence)
        await mark('retry',4600)
      }
    }
    if(name==='detail'){
      const id='02-webhook-delivery-runbook'
      await seed('# Check webhook delivery\n\n## Recent delivery attempts\n\n![Delivery logs](./images/delivery-logs-4k.png)\n',id)
      await open(id)
      await mark('source')
      await test('export-button').click()
      const job=p.locator('[data-testid=export-job][data-state=done]').first()
      await job.waitFor({timeout:90000})
      await mark('download')
      const href=await job.getByTestId('export-download').getAttribute('href')
      await showPDF(href)
      await mark('page')
      await p.locator('canvas').first().evaluate(c=>{c.style.width='1800px';c.style.height='auto';c.parentElement.scrollTo(160,530)})
      await mark('detail',4500)
    }

    if (name==='write'||name==='maps') {
      const id=await seed('# Set up single sign-on\n\n'+DEMO_EXAMPLE+'\n')
      await open(id)
      await editor.focus()
      await key('Control+End')
      await key('Enter')
      await mark('cursor')
      await type(name==='write'?'/ai':'/flow')
      await mark('slash',600)
      await key('Enter')
      if(name==='write'){
        const card=test('ai-card')
        await card.getByRole('textbox').pressSequentially(DEMO_WRITING_PROMPT,{delay:60})
        await mark('prompt')
        await button('Generate').click()
        await card.getByText('Verify access').waitFor()
        await mark('draft',1000)
        await test('ai-accept').waitFor()
        await mark('review',1850)
        await test('ai-accept').click()
        await editor.getByText('Select Sign in.').waitFor()
        await mark('accepted')
        await key('Control+z')
        await editor.getByText('Select Sign in.').waitFor({state:'hidden'})
        await mark('undo')
        await editor.locator('p').first().click({clickCount:3})
        await mark('selected')
        await test('ai-button').click()
        await mark('menu',2400)
        await test('ai-action-steps').click()
        await card.locator('li').first().or(card.getByText(/Enable single sign-on/).first()).first().waitFor()
        await mark('steps',3000)
        await test('ai-accept').click()
        await editor.locator('li').nth(4).waitFor()
        await mark('list',2600)
      } else {
        await button('Generate').waitFor()
        await mark('chooser')
        await button('Generate').click()
        await p.getByPlaceholder(/Describe the process/).fill('Map the single sign-on pilot and review failed claims')
        await mark('generate')
        await button('Generate map').click()
        await button('Accept').waitFor()
        await mark('proposal',3000)
        await button('Accept').click()
        const node=p.locator('.flow-view [data-part="hit"] g[data-node]').first()
        await node.click()
        await mark('inserted')
        await p.getByRole('textbox',{name:'Map instruction'}).fill('Add a contact support branch')
        await mark('change')
        await button('Change map').click()
        await button('Accept').waitFor()
        await mark('comparison',3200)
        await button('Accept').click()
        await wait(1200)
        await saved()
        const {markdown}=await get(id)
        if(!markdown.includes('snapdoc-flow')||!markdown.includes('Contact support')) throw Error('Missing branch')
        writeFileSync(dir+'/map.md',markdown)
        await mark('saved',3000)
      }
    }
    if(name==='redact'||name==='intro'||name==='export'){
      if(name==='redact') await seed(finishedGuide(),sample)
      await open(sample)
      const img=editor.locator('.image-view[data-image-name="'+BILLING+'"]').first()
      await img.scrollIntoViewIfNeeded()
      await img.locator('[role=button]').first().waitFor()
      await wait(900)
      if(name==='intro') await mark('guide',9000)
      if(name==='redact'){
        const dlg=p.getByRole('dialog',{name:/Edit image/})
        const stage=dlg.locator('.konvajs-content').first()
        async function edit(){
          await img.scrollIntoViewIfNeeded()
          await img.locator('[role=button]').first().click()
          await stage.locator('canvas').first().waitFor()
          await wait(700)
        }
        await edit()
        await mark('billing')
        await button('Suggest redactions').click()
        await mark('scan',400)
        const list=dlg.getByRole('list',{name:'Suggested redactions'})
        await list.waitFor({timeout:90000})
        const kinds=await list.locator('li').evaluateAll(rows=>rows.map(r=>r.dataset.kind))
        if(!['iban','tax_id','secret'].every(k=>kinds.includes(k))) throw Error(kinds.join())
        await mark('suggestions',3800)
        await button(/^Mask all/).click()
        await mark('masks')
        const b=await stage.boundingBox()
        const scale=Math.min((b.width-96)/2560,(b.height-96)/1440,1)
        const point=(x,y)=>[b.x+b.width/2+(x-1280)*scale,b.y+b.height/2+(y-720)*scale]
        await key('n')
        await p.mouse.click(...point(1700,700))
        await mark('step')
        await key('c')
        await button('Apply').waitFor()
        await p.mouse.move(...point(0,0))
        await p.mouse.down()
        await p.mouse.move(...point(420,240),{steps:28})
        await p.mouse.up()
        await mark('crop')
        await button('Apply').click()
        await mark('cropped')
        await button('Done').click()
        await wait(1100)
        await p.reload()
        await editor.waitFor()
        await img.locator('[role=button]').first().waitFor()
        await mark('reload')
        await edit()
        await key('c')
        await button('Reset crop').waitFor()
        await mark('reopen')
        await button('Reset crop').click()
        await mark('reset',2600)
        if(await dlg.getByRole('toolbar',{name:'Crop'}).isVisible()) await button('Cancel').click()
        await button('Done').click()
        await wait(1200)
      }
      if(name==='export'){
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
        await drawer.locator('[data-version-id]').last().click()
        await drawer.getByRole('region',{name:'Text changes'}).waitFor()
        await mark('diff',2300)
        await button('Restore this version').click()
        const undo=p.getByRole('alert').getByRole('button',{name:'Undo'})
        await undo.waitFor()
        await mark('restored',900)
        await undo.click()
        await undo.waitFor({state:'hidden'})
        await mark('undo')
      }
    }
  } catch(error) {
    console.log((await p.locator('body').innerText()).slice(-500))
    throw error
  } finally {
    await ctx.close()
    await p.video().saveAs(dir+'/take.webm')
    await p.video().delete()
  }
}
try { for(const name of names) await record(name) }
finally { await browser.close() }
