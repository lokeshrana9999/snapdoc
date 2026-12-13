import { chromium } from 'playwright'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { DEMO_EXAMPLE } from '../../../apps/server/src/adapters/ai-fake.ts'
import { DEMO_WRITING_PROMPT } from '@snapdoc/contracts'

const base = 'http://127.0.0.1:3012'
const api = id => base + '/api/docs/' + id
const get = async id => (await fetch(api(id))).json()
async function seed(markdown, id) {
  id ??= (await (await fetch(base+'/api/docs',{method:'POST'})).json()).id
  const current = await get(id)
  const res = await fetch(api(id), {method:'PUT',headers:{'content-type':'application/json','if-match':JSON.stringify(String(current.rev))},body:JSON.stringify({markdown})})
  if (!res.ok) throw Error(String(res.status))
  return id
}


const size={width:1088,height:680}
const browser=await chromium.launch()
async function record(name){
  const dir='out/'+name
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
  const type = t=>p.keyboard.type(t,{delay:70})
  const editor = p.locator('.ProseMirror').first()
  const saved = ()=>p.locator('[role=status][data-status=saved]').first().waitFor()
  async function open(id) {
    await p.goto(base+'/#/doc/'+id)
    await editor.waitFor()
    await saved()
    await p.evaluate(()=>document.fonts.ready)
  }
  try {
    if (name==='write'||name==='maps') {
      const id=await seed('# Set up single sign-on\n\n'+(name==='write'?DEMO_EXAMPLE:readFileSync('out/write/result.md','utf8').split('\n').slice(1).join('\n'))+'\n')
      await open(id)
      await editor.focus()
      await key('Control+End')
      await key('Enter')
      if(name==='maps') await key('Enter')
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
        writeFileSync('out/write/result.md',(await get(id)).markdown)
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
  } catch(error) {
    console.log((await p.locator('body').innerText()).slice(-500))
    throw error
  } finally {
    await ctx.close()
    await p.video().saveAs(dir+'/take.webm')
    await p.video().delete()
  }
}
try { for(const name of ["write","maps"]) await record(name) }
finally { await browser.close() }
