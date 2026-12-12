const $=s=>document.querySelector(s), all=s=>[...document.querySelectorAll(s)]
const base='../../assignment/samples/', sso=base+'01-sso-onboarding-guide/images/'
const steps=[
 {id:'metadata',title:'Configure identity provider metadata',short:'Configure IdP',img:'workspace-security-settings',pin:[20,22],text:'Open <b>Settings → Security → SSO & SAML 2.0</b>. Copy the ACS URL and SP Entity ID into Okta. Paste the SSO target URL and X.509 signing certificate back into Acme Cloud.',marks:[['Bearer key',59.6,28.8,21,4.6],['Email',42.3,73.8,14.5,4],['Phone',56.8,73.8,9,4]]},
 {id:'claims',title:'Map attributes and groups',short:'Map attributes',img:'saml-attribute-mapping',pin:[20,27],text:'Bind the <code>email</code> and <code>groups</code> claims under <b>Attribute & Group Mapping</b>. Put specific group rules above wildcard rules. Run a dry assertion to check both claims.',marks:[['Email',82.7,37.5,12,4.6]]},
 {id:'roles',title:'Verify roles and enforce SSO',short:'Verify roles',img:'role-permissions-matrix',pin:[20,32],text:'Check the permission matrix with your security lead. Verify that the fallback role is Viewer. Test a pilot account in a private window before enforcing SSO for verified domains.',marks:[]}
]
steps.forEach(s=>s.src=sso+s.img+'.png')
const billing={id:'billing',title:'Sensitive billing record',src:base+'03-checkout-visual-audit/images/billing-redaction-screen.png',pin:[20,22],marks:[['Email',31,19.5,14.5,4.5],['IBAN',22,28,18,4.5],['Card ending',82,22,5,32],['Webhook key',22,69,16,5],['Tax ID',22,45,9,4]]}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const region=([label,x,y,w,h])=>'left:'+x+'%;top:'+y+'%;width:'+w+'%;height:'+h+'%'
const screenshot=(s,n)=>`<div class="capture"><img alt="${s.title}" src="${s.src}">${s.marks.map(m=>'<i class="mask" style="'+region(m)+'"></i>').join('')}<span class="pin" style="left:${s.pin[0]}%;top:${s.pin[1]}%">${n}</span></div>`
const intro='Keep a Workspace Owner account outside the enforced domains until a private-window sign-in succeeds.'
const info='IT Operations　 /　 v2.4　 /　 12 Dec 2026'
const graph=()=>({v:1,nodes:steps.map((s,i)=>({id:s.id,kind:'step',label:s.short,x:100+i*200,y:80})).concat({id:'test',kind:'decision',label:'Pilot passed?',x:700,y:80},{id:'live',kind:'end',label:'Enforce SSO',x:700,y:240},{id:'fix',kind:'step',label:'Review claims',x:300,y:240}),edges:[{from:'metadata',to:'claims'},{from:'claims',to:'roles'},{from:'roles',to:'test'},{from:'test',to:'live',label:'Yes'},{from:'test',to:'fix',label:'No'},{from:'fix',to:'claims'}]})
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
function show(el){if(!reduced.matches)el.animate([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],{duration:280,easing:'cubic-bezier(.2,.75,.22,1)'})}
function notify(msg){let t=$('output')||document.body.appendChild(document.createElement('output'));t.textContent=msg;t.hidden=false;show(t);clearTimeout(t.timer);t.timer=setTimeout(()=>t.hidden=true,2300)}
