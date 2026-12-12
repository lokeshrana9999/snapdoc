function scene(g,active='',compact=false){
 const nodes=g.nodes, get=id=>nodes.find(n=>n.id===id),height=Math.max(...nodes.map(n=>n.y))+80
 function edge(e){
 const a=get(e.from),b=get(e.to),dx=Math.sign(b.x-a.x),dy=Math.sign(b.y-a.y)
 let x=a.x,y=a.y,X=b.x,Y=b.y,d,tx,ty
 if(dx&&dy){d=`M${x+dx*34} ${y+dy*34} V${y+dy*80} H${X-dx*42} V${Y-dy*39}`;tx=x+dx*95;ty=y+dy*80}
 else if(dx){d=`M${x+dx*76} ${y} H${X-dx*81}`;tx=(x+X)/2;ty=y}
 else{d=`M${x} ${y+dy*34} V${Y-dy*39}`;tx=x;ty=(y+Y)/2}
 const hot=e.from===active
 return `<g opacity="${active&&!hot?.48:1}"><path d="${d}" fill="none" stroke="${hot?'#6454cf':'#9299ad'}" stroke-width="1.7" marker-end="url(#tip)"/>${e.label?`<rect x="${tx-19}" y="${ty-10}" width="38" height="20" fill="white" rx="9"/><text x="${tx}" y="${ty+4}" font-size="13">${esc(e.label)}</text>`:''}</g>`
 }
 return `<svg viewBox="0 0 800 ${height}" role="group" aria-label="SSO process map" xmlns="http://www.w3.org/2000/svg" text-anchor="middle" fill="#29314a" font-family="Inter,Arial" font-weight="500"><defs><marker id="tip" orient="auto" markerWidth="7" markerHeight="7" refX="5" refY="3"><path d="M0 0L6 3L0 6" fill="none" stroke="#9299ad"/></marker></defs>${g.edges.map(edge).join('')}${nodes.map(n=>{
 let i=steps.findIndex(s=>s.id===n.id),hot=n.id===active,end=n.kind==='end',decision=n.kind==='decision'
 let words=n.label.split(' '),lines=['']
 for(let w of words){if((lines.at(-1)+w).length>16&&lines.at(-1))lines.push('');lines[lines.length-1]+=(lines.at(-1)?' ':'')+w}
 let color=end?'#157764':decision?'#946120':'#6152c7'
 return `<g data-id="${n.id}" ${compact?'':'tabindex="0" role="button"'} transform="translate(${n.x} ${n.y})"><rect x="-76" y="-34" width="152" height="68" rx="${end?34:13}" fill="${hot?'#eeebff':end?'#edf9f5':decision?'#fff9ef':'white'}" stroke="${hot?color:end?'#9fd8c7':decision?'#e6c491':'#cdd1e2'}" stroke-width="${hot?2.5:1.3}"/><text y="-10" font-size="10" letter-spacing="1.4" fill="${color}" font-weight="700">${i>=0?'STEP 0'+(i+1):end?'FINISH':decision?'CHECK':'REVIEW'}</text>${lines.map((l,j)=>`<text y="${14+16*j-(lines.length-1)*7}" font-size="15">${esc(l)}</text>`).join('')}</g>`
 }).join('')}</svg>`
}

