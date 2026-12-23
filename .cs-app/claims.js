{
const $=s=>document.querySelector(s);
/* ---------- server connection ---------- */
const subs=[];let state=null;
async function api(method,path,body){
  const form=body instanceof FormData;
  const r=await fetch('/api/cs/'+path,{method,headers:{'X-CS':'1',...(body&&!form?{'Content-Type':'application/json'}:{})},body:body?(form?body:JSON.stringify(body)):undefined});
  if(r.status===401){location.replace('/login');throw new Error('Please log in again.')}
  const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'The server did not answer.');return j;
}
let last='';
async function refresh(){const j=await api('GET','state'),t=JSON.stringify(j);if(t===last)return;last=t;state=j;S.files=j.files;subs.forEach(f=>f())}
const claude={use:async n=>{
  if(!state)await refresh();
  if(n==='sample')return state.ai?async(prompt)=>api('POST','ai',{prompt}):null;
  const save=(p,data,merge)=>api('PUT','doc/'+p,{data,merge}).then(refresh);
  return{doc:p=>({set:d=>save(p,d,false),update:d=>save(p,d,true),delete:()=>api('DELETE','doc/'+p).then(refresh),
      onSnapshot:f=>{const[c,i]=p.split('/'),g=()=>f({exists:!!state[c][i],data:()=>state[c][i]});subs.push(g);g()}}),
    collection:c=>({onSnapshot:f=>{const g=()=>f({docs:Object.entries(state[c]).map(([id,d])=>({id,data:()=>d}))});subs.push(g);g()}})};
}};
setInterval(()=>{if(!document.hidden&&state)refresh().catch(()=>{})},30000);
$('#logout').onclick=async e=>{e.preventDefault();try{await api('POST','logout',{})}catch(x){}location.replace('/login')};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=p=>p+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const addDays=(s,n)=>{const d=new Date(s+'T12:00');d.setDate(d.getDate()+n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const fmt=d=>d?new Date(d+'T12:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'';
const toast=m=>{const t=$('#toast');t.textContent=m;t.style.display='block';clearTimeout(toast.h);toast.h=setTimeout(()=>t.style.display='none',3200)};

let db=null,sample=null;
const S={claims:[],tasks:[],notes:[],time:[],contacts:[],files:[],settings:{baseEmail:'info@comp-shield.com',team:['Chad'],rate:0},got:{},tab:'overview',q:'',status:'Active',who:'',sum:{},ask:{},feed:'All',cal:'',groupby:false,tshow:'All',tduef:'Any'};

const PHASES=['New','Intake','Investigation','Active','Litigation','Settlement','Monitoring','Closed','Archived'];
const F=[['claimant','Claimant'],['claimNo','Carrier claim #'],['wcbNo','WCB / board #'],['client','Client / employer'],['carrier','Carrier / TPA'],['adjuster','Adjuster'],['adjContact','Adjuster email / phone'],['state','Jurisdiction'],['doi','Date of injury','date'],['injury','Injury / body parts'],['type','Claim type',['Lost time','Medical only','GL','Other']],['status','Status',['Open','Denied','Litigated','Settled','Closed']],['phase','Phase',PHASES],['attorney','Claimant attorney'],['defense','Defense counsel'],['hearing','Next hearing','date'],['handler','Handler','team'],['indPaid','Indemnity paid ($)','money'],['medPaid','Medical paid ($)','money'],['indRes','Indemnity reserve remaining ($)','money'],['medRes','Medical reserve remaining ($)','money'],['rate','Hourly rate ($, blank = default)','money'],['emailTag','Email tag (defaults to claim #)']];
const ACTIVE=['Open','Denied','Litigated'];

const claimEmail=c=>{const [l,d]=String(S.settings.baseEmail||'').split('@');const tag=String(c.emailTag||c.claimNo||c.id).replace(/[^A-Za-z0-9-]/g,'');return l&&d?`${l}+${tag}@${d}`:''};
const cTasks=id=>S.tasks.filter(t=>t.claimId===id);
const cNotes=id=>S.notes.filter(n=>n.claimId===id).sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.created||0)-(a.created||0));
const nextTask=id=>cTasks(id).filter(t=>!t.done).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'))[0];
const usd=n=>Number(n||0).toLocaleString('en-US',{style:'currency',currency:'USD'});
const incurred=c=>['indPaid','medPaid','indRes','medRes'].reduce((a,k)=>a+Number(c[k]||0),0);
const cTime=id=>S.time.filter(x=>x.claimId===id).sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.created||0)-(a.created||0));
const cContacts=id=>S.contacts.filter(x=>x.claimId===id);
const rateOf=c=>c.rate!==''&&c.rate!=null?Number(c.rate):Number(S.settings.rate||0);
const claimById=id=>S.claims.find(c=>c.id===id);

/* ---------- rendering ---------- */
let pend=false;
function render(force){
  const a=document.activeElement;
  if(!force&&a&&$('#view').contains(a)&&/INPUT|TEXTAREA|SELECT/.test(a.tagName)&&a.type!=='checkbox'){pend=true;return}
  pend=false;
  const h=location.hash.slice(1)||'claims';
  document.querySelectorAll('#nav a:not(#logout)').forEach(x=>x.classList.toggle('on',x.getAttribute('href')==='#'+(h.startsWith('c-')?'claims':h)));
  const odN=S.tasks.filter(x=>!x.done&&x.due&&x.due<today()).length,ta=document.querySelector('#nav a[href="#tasks"]');
  if(ta)ta.textContent='Tasks'+(odN?' ('+odN+' overdue)':'');
  if(!db){$('#view').innerHTML='<p class="mute">Connecting to the claims database…</p>';return}
  if(h.startsWith('c-'))return viewClaim(h.slice(2));
  if(h==='tasks')return viewTasks();
  if(h==='feed')return viewFeed();
  if(h==='calendar')return viewCalendar();
  if(h==='timesheet')return viewTimesheet();
  if(h==='billing')return viewBilling();
  if(h==='settings')return viewSettings();
  viewList();
}
document.addEventListener('focusout',()=>setTimeout(()=>{if(pend)render()},0));
addEventListener('hashchange',()=>{S.tab='overview';render(true);scrollTo(0,0)});

function viewList(){
  const t=today(),open=S.claims.filter(c=>ACTIVE.includes(c.status));
  const ot=S.tasks.filter(x=>!x.done);
  const overdue=ot.filter(x=>x.due&&x.due<t).length,dueWeek=ot.filter(x=>x.due&&x.due>=t&&x.due<=addDays(t,7)).length;
  const hear=S.claims.filter(c=>c.hearing&&c.hearing>=t&&c.hearing<=addDays(t,30)).length;
  const odC=[...new Set(ot.filter(x=>x.due&&x.due<t).map(x=>x.claimId))].map(claimById).filter(Boolean);
  const soonH=S.claims.filter(c=>ACTIVE.includes(c.status)&&c.hearing&&c.hearing>=t&&c.hearing<=addDays(t,7));
  const stale=open.map(c=>{const lastAct=Math.max(c.updated||0,c.created||0,...cNotes(c.id).map(n=>n.created||0),...cTasks(c.id).map(x=>x.created||0));return{c,days:Math.floor((Date.now()-lastAct)/864e5)}}).filter(x=>x.days>=14);
  const att=[...odC.map(c=>`<div><a href="#c-${esc(c.id)}">${esc(c.claimant||'Claim')}</a> <span class="over">has overdue tasks</span></div>`),
    ...soonH.map(c=>`<div><a href="#c-${esc(c.id)}">${esc(c.claimant||'Claim')}</a> <span>hearing ${esc(fmt(c.hearing))}</span></div>`),
    ...stale.map(x=>`<div><a href="#c-${esc(x.c.id)}">${esc(x.c.claimant||'Claim')}</a> <span class="mute">no activity in ${x.days} days</span></div>`)];
  $('#view').innerHTML=`
  <div class="stats">
    <div class="stat"><strong>${open.length}</strong>active claims</div>
    <div class="stat"><strong class="${overdue?'over':''}">${overdue}</strong>overdue tasks</div>
    <div class="stat"><strong>${dueWeek}</strong>tasks due in 7 days</div>
    <div class="stat"><strong>${hear}</strong>hearings in 30 days</div>
  </div>
  ${att.length?`<div class="band"><b>Needs attention</b><div style="margin-top:8px;display:grid;gap:4px">${att.join('')}</div></div>`:''}
  <div class="bar">
    <input id="q" type="search" placeholder="Search claimant, claim #, client, carrier" value="${esc(S.q)}" aria-label="Search claims">
    <select id="st" aria-label="Status filter">${['Active','All','Open','Denied','Litigated','Settled','Closed'].map(s=>`<option ${s===S.status?'selected':''}>${s}</option>`).join('')}</select>
    <button class="pri" id="new">New claim</button>
  </div>
  <div class="rows" id="rows"></div>`;
  $('#q').oninput=e=>{S.q=e.target.value;rows()};
  $('#st').onchange=e=>{S.status=e.target.value;rows()};
  $('#new').onclick=()=>editClaim();
  rows();
}
function rows(){
  const q=S.q.toLowerCase(),t=today();
  let L=S.claims.filter(c=>S.status==='All'||(S.status==='Active'?ACTIVE.includes(c.status):c.status===S.status));
  if(q)L=L.filter(c=>[c.claimant,c.claimNo,c.wcbNo,c.client,c.carrier,c.adjuster].join(' ').toLowerCase().includes(q));
  L.sort((a,b)=>String(a.claimant||'').localeCompare(String(b.claimant||'')));
  $('#rows').innerHTML=L.length?L.map(c=>{const n=nextTask(c.id);return `<a class="row" href="#c-${esc(c.id)}">
    <div><div class="t">${esc(c.claimant||'Unnamed claimant')}</div><div class="small mute">${esc(c.claimNo||'No claim #')}${c.doi?' · DOI '+esc(fmt(c.doi)):''}</div></div>
    <div class="hide"><div>${esc(c.client)}</div><div class="small mute">${esc(c.carrier)}${c.handler?' · '+esc(c.handler):''}</div></div>
    <div class="hide small">${n?`<span class="${n.due&&n.due<t?'over':''}">${esc(n.title)}${n.due?' ('+esc(fmt(n.due))+')':''}</span>`:'<span class="mute">No open tasks</span>'}${c.hearing&&c.hearing>=t?`<div class="mute">Hearing ${esc(fmt(c.hearing))}</div>`:''}</div>
    <div>${c.phase?`<span class="chip">${esc(c.phase)}</span> `:''}<span class="chip ${esc(c.status)}">${esc(c.status||'Open')}</span></div></a>`}).join(''):`<div class="empty">${S.claims.length?'No claims match.':'No claims yet. Add your first one with New claim.'}</div>`;
}

function viewTasks(){
  const t=today(),wk=addDays(t,7);
  let L=S.tasks.filter(x=>!x.done&&(!S.who||x.assignee===S.who));
  L.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));
  const D=S.tasks.filter(x=>x.done&&(!S.who||x.assignee===S.who)).sort((a,b)=>(b.doneAt||0)-(a.doneAt||0));
  const wk7=addDays(t,7);
  const dueOk=x=>S.tduef==='Any'||(S.tduef==='Overdue'&&x.due&&x.due<t)||(S.tduef==='Today'&&x.due===t)||(S.tduef==='Week'&&x.due&&x.due>=t&&x.due<=wk7);
  L=L.filter(dueOk);let D2=D.filter(dueOk);
  if(S.tshow==='High'){L=L.filter(x=>x.priority==='High');D2=D2.filter(x=>x.priority==='High')}
  const showOpen=S.tshow!=='Completed',showDone=S.tshow!=='Open';
  const G=[['Overdue',x=>x.due&&x.due<t],['Today',x=>x.due===t],['Next 7 days',x=>x.due>t&&x.due<=wk],['Later',x=>x.due>wk],['No due date',x=>!x.due]];
  $('#view').innerHTML=`<div class="bar"><h1 style="margin:0;font-size:28px;flex:1">Tasks</h1>
  <button id="gb">${S.groupby?'Group: by claim':'Group: by due date'}</button>
  <select id="tshow" aria-label="Show">${['All','Open','Completed','High'].map(o=>`<option value="${o}" ${S.tshow===o?'selected':''}>${o==='High'?'High priority':o}</option>`).join('')}</select>
  <select id="tduef" aria-label="Due filter">${[['Any','Any due date'],['Overdue','Overdue'],['Today','Due today'],['Week','Due this week']].map(([v,l])=>`<option value="${v}" ${S.tduef===v?'selected':''}>${l}</option>`).join('')}</select>
  <select id="who" aria-label="Assignee filter"><option value="">Everyone</option>${S.settings.team.map(p=>`<option ${p===S.who?'selected':''}>${esc(p)}</option>`).join('')}</select></div>
  ${!showOpen?'':S.groupby?(()=>{const byC={};L.forEach(x=>{(byC[x.claimId]=byC[x.claimId]||[]).push(x)});const ks=Object.keys(byC).sort((a,b)=>String((claimById(a)||{}).claimant||'').localeCompare(String((claimById(b)||{}).claimant||'')));return ks.length?ks.map(k=>{const c=claimById(k);return `<div class="grp">${esc(c?c.claimant||'Claim':'Claim')} · ${byC[k].length}</div>`+byC[k].map(x=>taskRow(x)).join('')}).join(''):'<div class="empty">Nothing open. Nice.</div>'})()
  :L.length?G.map(([g,f])=>{const T=L.filter(f);return T.length?`<div class="grp">${g} · ${T.length}</div>`+T.map(taskRow).join(''):''}).join(''):'<div class="empty">Nothing open. Nice.</div>'}
  ${showDone&&D2.length?`<div class="grp">Completed · ${D2.length}</div>`+D2.map(x=>taskRow(x)).join(''):''}`;
  $('#who').onchange=e=>{S.who=e.target.value;render(true)};
  $('#tshow').onchange=e=>{S.tshow=e.target.value;render(true)};
  $('#tduef').onchange=e=>{S.tduef=e.target.value;render(true)};
  $('#gb').onclick=()=>{S.groupby=!S.groupby;render(true)};
  bindTasks();
}
function taskRow(x,inClaim){
  const c=claimById(x.claimId),t=today();
  return `<div class="task ${x.done?'done':''}"><input type="checkbox" data-tid="${esc(x.id)}" ${x.done?'checked':''} aria-label="Mark done">
  <div class="grow"><div class="ttl">${x.priority==='High'?'<span class="pill">High priority</span> ':''}${esc(x.title)}</div><div class="small mute">${x.due?`<span class="${!x.done&&x.due<t?'over':''}">Due ${esc(fmt(x.due))}</span>`:'No due date'}${x.assignee?' · '+esc(x.assignee):''}${!inClaim&&c?` · <a href="#c-${esc(c.id)}">${esc(c.claimant)} ${esc(c.claimNo||'')}</a>`:''}${x.done&&x.doneAt?` · Completed ${esc(new Date(x.doneAt).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}))}`:''}</div></div>
  <button class="x" data-pri="${esc(x.id)}" aria-label="Toggle high priority" title="Toggle high priority">${x.priority==='High'?'★':'☆'}</button>
  <button class="x" data-del="${esc(x.id)}" aria-label="Delete task">✕</button></div>`;
}
function bindTasks(){
  document.querySelectorAll('[data-tid]').forEach(b=>b.onchange=()=>db.doc('tasks/'+b.dataset.tid).update({done:b.checked,doneAt:b.checked?Date.now():null}).catch(err));
  document.querySelectorAll('[data-pri]').forEach(b=>b.onclick=()=>{const x=S.tasks.find(t=>t.id===b.dataset.pri);db.doc('tasks/'+b.dataset.pri).update({priority:x&&x.priority==='High'?'':'High'}).catch(err)});
  document.querySelectorAll('[data-del]').forEach(b=>b.onclick=()=>confirmBox('Delete this task?',()=>db.doc('tasks/'+b.dataset.del).delete().catch(err)));
}

function viewClaim(id){
  const c=claimById(id);
  if(!c){$('#view').innerHTML=`<div class="empty">${S.got.claims?'This claim was not found.':'Loading…'} <a href="#claims">Back to claims</a></div>`;return}
  const em=claimEmail(c);
  const ot=cTasks(id).filter(x=>!x.done).length;
  $('#view').innerHTML=`
  <div class="band">
    <div class="small"><a href="#claims">← All claims</a></div>
    <h1>${esc(c.claimant||'Unnamed claimant')}</h1>
    <div class="mute">${esc([c.claimNo,c.client,c.carrier,c.state].filter(Boolean).join(' · '))} <span class="chip ${esc(c.status)}">${esc(c.status||'Open')}</span></div>
    <div style="margin-top:10px"><span class="small mute">Phase</span> <select id="ph" style="width:auto" aria-label="Phase">${PHASES.map(p=>`<option ${p===(c.phase||'Active')?'selected':''}>${p}</option>`).join('')}</select></div>
    <div class="mailbox">${em?`<code id="em">${esc(em)}</code><button id="cp">Copy claim email</button>`:'<span class="mute small">Set your base email in Settings to get a claim email.</span>'}
    <button id="ed">Edit claim</button></div>
  </div>
  <div class="tabs" role="tablist">${[['overview','Overview'],['tasks',`Tasks (${ot})`],['activity','Emails & notes'],['docs','Documents'],['contacts','Contacts'],['time','Time & billing'],['summary','Summary']].map(([k,l])=>`<button data-tab="${k}" class="${S.tab===k?'on':''}">${l}</button>`).join('')}</div>
  <div id="pane"></div>`;
  if($('#cp'))$('#cp').onclick=()=>{navigator.clipboard.writeText(em).then(()=>toast('Copied '+em)).catch(()=>{const r=document.createRange();r.selectNodeContents($('#em'));getSelection().removeAllRanges();getSelection().addRange(r);toast('Selected. Copy it from here.')})};
  $('#ed').onclick=()=>editClaim(c);
  $('#ph').onchange=e=>db.doc('claims/'+c.id).update({phase:e.target.value}).then(()=>toast('Phase set to '+e.target.value)).catch(err);
  document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{S.tab=b.dataset.tab;render(true)});
  ({overview:paneOverview,tasks:paneTasks,activity:paneActivity,docs:paneDocs,contacts:paneContacts,time:paneTime,summary:paneSummary})[S.tab](c);
}
function paneOverview(c){
  const ot2=cTasks(c.id).filter(x=>!x.done).length,unb=cTime(c.id).filter(x=>!x.billed).reduce((a,x)=>a+Number(x.amount||0),0);
  $('#pane').innerHTML=`<div class="stats">
    <div class="stat"><strong>${esc(c.phase||'Active')}</strong>phase</div>
    <div class="stat"><strong>${c.hearing?esc(fmt(c.hearing)):'None'}</strong>next hearing</div>
    <div class="stat"><strong>${ot2}</strong>open tasks</div>
    <div class="stat"><strong>${esc(usd(incurred(c)))}</strong>total incurred</div>
    <div class="stat"><strong>${esc(usd(unb))}</strong>unbilled time</div>
  </div><div class="grid">${F.filter(f=>f[0]!=='emailTag').map(([k,l,ty])=>`<div class="kv"><span>${l}</span>${ty==='date'?esc(fmt(c[k])):ty==='money'&&c[k]!==''&&c[k]!=null?esc(usd(c[k])):esc(c[k])||'<span class="mute">–</span>'}</div>`).join('')}<div class="kv"><span>Total incurred</span><b>${esc(usd(incurred(c)))}</b></div></div>
  <h2>Key facts and strategy</h2><div class="facts">${esc(c.facts)||'<span class="mute">Nothing yet. Use Edit claim to add facts, defenses and strategy.</span>'}</div>
  ${c.summary?`<h2>Last summary <span class="small mute">${esc(new Date(c.summaryAt).toLocaleString())}</span></h2><div class="out">${esc(c.summary)}</div>`:''}
  <div class="btns" style="justify-content:flex-start;margin-top:24px"><button id="delc">Delete claim</button></div>`;
  $('#delc').onclick=()=>confirmBox(`Delete ${c.claimant}'s claim file, with its tasks, notes, time entries and documents? This cannot be undone.`,async()=>{
    await db.doc('claims/'+c.id).delete();location.hash='claims';});
}
function paneTasks(c){
  const T=cTasks(c.id).sort((a,b)=>(a.done-b.done)||(a.due||'9999').localeCompare(b.due||'9999'));
  $('#pane').innerHTML=`<form class="addt" id="tf"><input id="t_title" placeholder="New task, e.g. Request PH16.2 confirmation" required aria-label="Task">
  <input id="t_due" type="date" aria-label="Due date"><select id="t_who" aria-label="Assign to"><option value="">Unassigned</option>${S.settings.team.map(p=>`<option ${p===c.handler?'selected':''}>${esc(p)}</option>`).join('')}</select><select id="t_pri" aria-label="Priority"><option value="">Normal</option><option>High</option></select><button class="pri">Add</button></form>
  ${T.length?T.map(x=>taskRow(x,true)).join(''):'<div class="empty">No tasks on this claim.</div>'}`;
  $('#tf').onsubmit=e=>{e.preventDefault();const title=$('#t_title').value.trim();if(!title)return;
    const id=uid('t');db.doc('tasks/'+id).set({id,claimId:c.id,title,due:$('#t_due').value||'',assignee:$('#t_who').value,priority:$('#t_pri').value,done:false,created:Date.now()}).then(()=>{$('#t_title').value='';$('#t_due').value='';$('#t_title').blur()}).catch(err)};
  bindTasks();
}
function paneActivity(c){
  const N=cNotes(c.id);
  $('#pane').innerHTML=`<div class="bar"><button class="pri" data-k="Email">Log email</button><button data-k="Call">Log call</button><button data-k="Note">Add note</button></div>
  <p class="small mute">Paste in emails sent to ${esc(claimEmail(c)||'the claim email')} or anything else worth keeping. Everything here feeds the claim summary.</p>
  ${N.length?N.map(n=>`<div class="act"><div><span class="chip">${esc(n.kind)}</span> <b>${esc(n.subject||'')}</b> <span class="small mute">${esc(fmt(n.date))}${n.who?' · '+esc(n.who):''}</span>
  <button class="x" data-dn="${esc(n.id)}" aria-label="Delete entry" style="float:right">✕</button></div><div class="body">${esc(n.body)}</div></div>`).join(''):'<div class="empty">No emails or notes logged yet.</div>'}`;
  document.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>noteForm(c,b.dataset.k));
  document.querySelectorAll('[data-dn]').forEach(b=>b.onclick=()=>confirmBox('Delete this entry?',()=>db.doc('notes/'+b.dataset.dn).delete().catch(err)));
}
function paneDocs(c){
  const L=S.files.filter(f=>f.claimId===c.id);
  const flds=[...new Set(L.map(f=>f.folder||''))].sort((a,b)=>String(a).localeCompare(String(b)));
  const named=flds.filter(Boolean);
  const mvOpts=f=>`<option value="">No folder</option>`+named.map(n=>`<option ${n===(f.folder||'')?'selected':''}>${esc(n)}</option>`).join('');
  $('#pane').innerHTML=`<form class="bar" id="uf"><input id="u_file" type="file" multiple aria-label="Choose files">
  <select id="u_folder" aria-label="Folder"><option value="">No folder</option>${named.map(n=>`<option>${esc(n)}</option>`).join('')}<option value="__new">New folder…</option></select>
  <input id="u_newfolder" placeholder="New folder name" aria-label="New folder name" style="display:none">
  <button class="pri">Upload</button></form>
  <p class="small mute">Up to 25 MB each. Paste the important parts of a document into Emails & notes if you want them in the summary: Claude sees file names here, not their contents.</p>
  ${L.length?flds.map(fd=>{const G=L.filter(f=>(f.folder||'')===fd);return `<div class="grp">${fd?'Folder: '+esc(fd):'No folder'} · ${G.length}</div>`+G.map(f=>`<div class="act"><a href="/api/cs/file/${esc(f.id)}"><b>${esc(f.name)}</b></a> <span class="small mute">${esc(new Date(f.createdAt).toLocaleDateString())} · ${esc((f.size/1048576).toFixed(2))} MB</span><button class="x" data-df="${esc(f.id)}" aria-label="Delete document" style="float:right">✕</button><select data-mv="${esc(f.id)}" aria-label="Move to folder" style="width:auto;float:right;margin-right:6px">${mvOpts(f)}</select></div>`).join('')}).join(''):'<div class="empty">No documents yet.</div>'}`;
  $('#u_folder').onchange=e=>{$('#u_newfolder').style.display=e.target.value==='__new'?'':'none'};
  $('#uf').onsubmit=async e=>{e.preventDefault();const F=[...$('#u_file').files];if(!F.length)return toast('Choose a file first.');
    let folder=$('#u_folder').value;if(folder==='__new')folder=$('#u_newfolder').value.trim();
    const b=$('#uf button.pri');b.disabled=true;b.textContent='Uploading…';
    try{for(const f of F){const d=new FormData();d.append('file',f);if(folder)d.append('folder',folder);await api('POST','files/'+c.id,d)}toast('Uploaded')}catch(x){err(x)}
    document.activeElement.blur();await refresh();render(true)};
  document.querySelectorAll('[data-df]').forEach(b=>b.onclick=()=>confirmBox('Delete this document?',async()=>{await api('DELETE','file/'+b.dataset.df);await refresh()}));
  document.querySelectorAll('[data-mv]').forEach(s=>s.onchange=async()=>{try{await api('POST','file/'+s.dataset.mv+'/folder',{folder:s.value});toast(s.value?'Moved to '+s.value:'Moved out of folder')}catch(x){err(x)}await refresh();render(true)});
}
function paneSummary(c){
  const s=S.sum[c.id],a=S.ask[c.id];
  $('#pane').innerHTML=`<div class="bar"><button class="acc" id="sm">${c.summary?'Update summary':'Summarize this claim'}</button><span class="small mute">Uses the claim details, facts, tasks, emails, notes and document names.</span></div>
  <div class="out" id="so">${esc(s?s.text:(c.summary||''))||'<span class="mute">No summary yet.</span>'}</div>
  <h2>Ask about this claim</h2>
  <form class="bar" id="af"><input id="aq" placeholder="e.g. What do we still need before the hearing?" aria-label="Question"><button class="pri">Ask</button></form>
  <div class="out" id="ao">${esc(a?a.text:'')||'<span class="mute">Answers appear here.</span>'}</div>`;
  $('#sm').onclick=()=>summarize(c);
  $('#af').onsubmit=e=>{e.preventDefault();const q=$('#aq').value.trim();if(q)askClaim(c,q)};
}

function timeRow(x,inClaim){
  const c=claimById(x.claimId);
  return `<div class="task ${x.billed?'done':''}"><input type="checkbox" data-bill="${esc(x.id)}" ${x.billed?'checked':''} aria-label="Billed">
  <div class="grow"><div class="ttl">${esc(x.desc)}</div><div class="small mute">${esc(fmt(x.date))} · ${x.flat?'Flat fee':esc(x.hours)+' hr at '+esc(usd(x.rate))}${!inClaim&&c?` · <a href="#c-${esc(c.id)}">${esc(c.claimant)}</a>`:''}</div></div>
  <b>${esc(usd(x.amount))}</b><button class="x" data-dt="${esc(x.id)}" aria-label="Delete time entry">✕</button></div>`;
}
function bindTime(){
  document.querySelectorAll('[data-bill]').forEach(b=>b.onchange=()=>db.doc('time/'+b.dataset.bill).update({billed:b.checked,billedAt:b.checked?Date.now():null}).catch(err));
  document.querySelectorAll('[data-dt]').forEach(b=>b.onclick=()=>confirmBox('Delete this time entry?',()=>db.doc('time/'+b.dataset.dt).delete()));
}
function paneTime(c){
  const T=cTime(c.id),un=T.filter(x=>!x.billed);
  $('#pane').innerHTML=`<form id="bf"><div class="fg">
  <div><label for="b_date">Date</label><input id="b_date" type="date" value="${today()}" required></div>
  <div><label for="b_hrs">Hours</label><input id="b_hrs" type="number" min="0" step="0.1" inputmode="decimal"></div>
  <div><label for="b_flat">Or flat fee ($)</label><input id="b_flat" type="number" min="0" step="0.01" inputmode="decimal"></div>
  <div class="full"><label for="b_desc">Work performed</label><input id="b_desc" required placeholder="e.g. Reviewed IME and emailed adjuster"></div>
  </div><div class="btns"><button class="pri">Add entry</button></div></form>
  <h2>${esc(usd(un.reduce((a,x)=>a+Number(x.amount||0),0)))} unbilled</h2>
  <p class="small mute">Hourly rate for this claim: ${esc(usd(rateOf(c)))}. Check an entry once it is billed.</p>
  ${T.length?T.map(x=>timeRow(x,true)).join(''):'<div class="empty">No time logged yet.</div>'}`;
  $('#bf').onsubmit=e=>{e.preventDefault();
    const hours=Number($('#b_hrs').value||0),flat=Number($('#b_flat').value||0),rate=rateOf(c);
    if(!hours&&!flat)return toast('Enter hours or a flat fee.');
    if(hours&&flat)return toast('Enter hours or a flat fee, not both.');
    if(hours&&!rate)return toast('Set an hourly rate in Settings or on this claim first.');
    const id=uid('b');db.doc('time/'+id).set({id,claimId:c.id,date:$('#b_date').value,desc:$('#b_desc').value.trim(),hours,flat:!!flat,rate:flat?0:rate,amount:Math.round((flat||hours*rate)*100)/100,billed:false,created:Date.now()}).then(()=>{$('#bf')&&$('#bf').reset();document.activeElement.blur();render(true)}).catch(err)};
  bindTime();
}
const ROLES=['Client','Carrier / TPA','Medical','Legal','Vendor','Other'];
function paneContacts(c){
  const L=cContacts(c.id);
  $('#pane').innerHTML=`<form id="ctf"><div class="fg">
  <div><label for="ct_name">Name</label><input id="ct_name" required></div>
  <div><label for="ct_role">Role</label><select id="ct_role">${ROLES.map(r=>`<option>${r}</option>`).join('')}</select></div>
  <div><label for="ct_phone">Phone</label><input id="ct_phone"></div>
  <div><label for="ct_email">Email</label><input id="ct_email"></div>
  <div class="full"><label for="ct_note">Notes</label><input id="ct_note"></div>
  </div><div class="btns" style="justify-content:flex-start"><button class="pri">Add contact</button></div></form>
  ${L.length?ROLES.map(r=>{const G=L.filter(x=>(x.role||'Other')===r);return G.length?`<div class="grp">${esc(r)}</div>`+G.map(x=>`<div class="act"><b>${esc(x.name)}</b> <span class="small mute">${[x.phone,x.email].filter(Boolean).map(esc).join(' · ')}${x.note?' · '+esc(x.note):''}</span><button class="x" data-dct="${esc(x.id)}" aria-label="Delete contact" style="float:right">✕</button></div>`).join(''):''}).join(''):'<div class="empty">No contacts yet.</div>'}`;
  $('#ctf').onsubmit=e=>{e.preventDefault();const id=uid('ct');db.doc('contacts/'+id).set({id,claimId:c.id,name:$('#ct_name').value.trim(),role:$('#ct_role').value,phone:$('#ct_phone').value.trim(),email:$('#ct_email').value.trim(),note:$('#ct_note').value.trim(),created:Date.now()}).then(()=>{document.activeElement.blur();render(true)}).catch(err)};
  document.querySelectorAll('[data-dct]').forEach(b=>b.onclick=()=>confirmBox('Delete this contact?',()=>db.doc('contacts/'+b.dataset.dct).delete().catch(err)));
}

function viewFeed(){
  const items=[];
  S.notes.forEach(n=>items.push({ts:n.created||0,kind:n.kind||'Note',title:n.subject||String(n.body||'').slice(0,80)||'(no subject)',body:n.body,claim:claimById(n.claimId),who:n.who,when:n.date}));
  S.tasks.forEach(x=>{items.push({ts:x.created||0,kind:'Task',title:'Task added: '+x.title,claim:claimById(x.claimId),who:x.assignee,when:x.due});
    if(x.done&&x.doneAt)items.push({ts:x.doneAt,kind:'Task',title:'Task completed: '+x.title,claim:claimById(x.claimId),who:x.assignee,when:''})});
  S.files.forEach(f=>items.push({ts:new Date(f.createdAt).getTime()||0,kind:'Document',title:f.name,claim:claimById(f.claimId),who:'',when:''}));
  S.claims.forEach(c=>{if(c.hearing)items.push({ts:c.created||0,kind:'Deadline',title:'Hearing: '+(c.claimant||''),claim:c,who:'',when:c.hearing})});
  items.sort((a,b)=>b.ts-a.ts);
  const kinds=['All','Email','Call','Note','Task','Document','Deadline'];
  const L=items.filter(i=>S.feed==='All'||i.kind===S.feed).slice(0,100);
  const act=S.claims.filter(c=>ACTIVE.includes(c.status));
  $('#view').innerHTML=`<div class="bar"><h1 style="margin:0;font-size:28px;flex:1">Feed</h1></div>
  <form class="bar" id="qf"><select id="q_claim" aria-label="Claim">${act.map(c=>`<option value="${esc(c.id)}">${esc(c.claimant||'Claim')} ${esc(c.claimNo||'')}</option>`).join('')}</select>
  <select id="q_kind" aria-label="Type"><option>Note</option><option>Email</option><option>Call</option><option>Task</option></select>
  <input id="q_text" placeholder="Write a note, log an email or call, or add a task" required aria-label="Text"><button class="pri">Post</button></form>
  <div class="bar">${kinds.map(k=>`<button data-fk="${k}" class="${S.feed===k?'pri':''}">${k}</button>`).join('')}</div>
  ${L.length?L.map(i=>`<div class="act"><span class="chip">${esc(i.kind)}</span> <b>${esc(i.title)}</b> <span class="small mute">${i.when?esc(fmt(i.when)):''}${i.who?' · '+esc(i.who):''}</span>${i.claim?`<div class="small"><a href="#c-${esc(i.claim.id)}">${esc(i.claim.claimant||'Claim')} ${esc(i.claim.claimNo||'')}</a></div>`:''}${i.body?`<div class="body">${esc(String(i.body).slice(0,600))}</div>`:''}</div>`).join(''):'<div class="empty">Nothing here yet. Post the first update above.</div>'}`;
  document.querySelectorAll('[data-fk]').forEach(b=>b.onclick=()=>{S.feed=b.dataset.fk;render(true)});
  $('#qf').onsubmit=e=>{e.preventDefault();const cid=$('#q_claim').value,kind=$('#q_kind').value,text=$('#q_text').value.trim();if(!cid)return toast('Add a claim first.');if(!text)return;
    const done=()=>{toast('Posted');document.activeElement.blur();render(true)};
    if(kind==='Task'){const id=uid('t');db.doc('tasks/'+id).set({id,claimId:cid,title:text,due:'',assignee:'',done:false,created:Date.now()}).then(done).catch(err)}
    else{const id=uid('n');db.doc('notes/'+id).set({id,claimId:cid,kind,date:today(),who:'',subject:'',body:text,created:Date.now()}).then(done).catch(err)}};
}

function viewCalendar(){
  const cur=S.cal||today().slice(0,7);const [y,m]=cur.split('-').map(Number);
  const first=new Date(y,m-1,1),startDow=first.getDay(),days=new Date(y,m,0).getDate();
  const prev=new Date(y,m-2,1),next=new Date(y,m,1);
  const ym=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
  const ev={};const add=(d,txt,href,cls)=>{if(!d)return;(ev[d]=ev[d]||[]).push({txt,href,cls})};
  S.tasks.forEach(x=>{if(x.due&&!x.done)add(x.due,x.title,'#c-'+x.claimId,'')});
  S.claims.forEach(c=>{if(c.hearing)add(c.hearing,'Hearing: '+(c.claimant||''),'#c-'+c.id,'hear')});
  let cells='';
  ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].forEach(d=>cells+=`<div class="hd">${d}</div>`);
  const prevDays=new Date(y,m-1,0).getDate();
  for(let i=0;i<startDow;i++)cells+=`<div class="d dim"><div class="n">${prevDays-startDow+1+i}</div></div>`;
  for(let d=1;d<=days;d++){const ds=cur+'-'+String(d).padStart(2,'0');cells+=`<div class="d ${ds===today()?'today':''}"><div class="n">${d}</div>${(ev[ds]||[]).map(e=>`<a class="ev ${e.cls}" href="${e.href}">${esc(e.txt)}</a>`).join('')}</div>`}
  const tail=(startDow+days)%7;if(tail)for(let d=1;d<=7-tail;d++)cells+=`<div class="d dim"><div class="n">${d}</div></div>`;
  $('#view').innerHTML=`<div class="bar"><h1 style="margin:0;font-size:28px;flex:1">Calendar</h1><button id="cp">&lt; ${esc(prev.toLocaleDateString('en-US',{month:'short'}))}</button><b>${esc(first.toLocaleDateString('en-US',{month:'long',year:'numeric'}))}</b><button id="cn">${esc(next.toLocaleDateString('en-US',{month:'short'}))} &gt;</button><button id="ct">Today</button></div>
  <div class="cal">${cells}</div><p class="small mute" style="margin-top:10px">Open task due dates and claim hearings. Click an item to open the claim.</p>`;
  $('#cp').onclick=()=>{S.cal=ym(prev);render(true)};$('#cn').onclick=()=>{S.cal=ym(next);render(true)};$('#ct').onclick=()=>{S.cal=today().slice(0,7);render(true)};
}

function viewTimesheet(){
  const L=[...S.time].sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.created||0)-(a.created||0)).slice(0,200);
  const hrs=L.reduce((a,x)=>a+Number(x.hours||0),0),amt=L.reduce((a,x)=>a+Number(x.amount||0),0);
  const unb=L.filter(x=>!x.billed).reduce((a,x)=>a+Number(x.amount||0),0);
  let lastD='';
  $('#view').innerHTML=`<div class="bar"><h1 style="margin:0;font-size:28px;flex:1">Timesheet</h1><span class="mute">${esc(hrs.toFixed(1))} hours · ${esc(usd(amt))} total · ${esc(usd(unb))} unbilled</span></div>
  ${L.length?L.map(x=>{const h=x.date!==lastD?`<div class="grp">${esc(fmt(x.date))}</div>`:'';lastD=x.date;return h+timeRow(x)}).join(''):'<div class="empty">No time logged yet. Log time from the Time & billing tab in a claim.</div>'}`;
  bindTime();
}

function viewBilling(){
  const U=S.time.filter(x=>!x.billed),G={};
  U.forEach(x=>{const k=(claimById(x.claimId)||{}).client||'No client';(G[k]=G[k]||[]).push(x)});
  const sum=L=>L.reduce((a,x)=>a+Number(x.amount||0),0),K=Object.keys(G).sort();
  $('#view').innerHTML=`<div class="bar"><h1 style="margin:0;font-size:28px;flex:1">${esc(usd(sum(U)))} unbilled</h1></div>
  ${K.length?K.map((k,i)=>`<h2>${esc(k)}: ${esc(usd(sum(G[k])))}</h2><div class="bar"><button data-inv="${i}">Copy invoice lines</button><button data-all="${i}">Mark all billed</button></div>${G[k].sort((a,b)=>(a.date||'').localeCompare(b.date||'')).map(x=>timeRow(x)).join('')}`).join(''):'<div class="empty">Nothing to bill. Log time from the Time & billing tab in a claim.</div>'}`;
  document.querySelectorAll('[data-inv]').forEach(b=>b.onclick=()=>{const k=K[b.dataset.inv];
    const t=`CompShield: ${k}\n\n`+G[k].map(x=>{const c=claimById(x.claimId)||{};return `${fmt(x.date)} | ${c.claimant||''}${c.claimNo?' ('+c.claimNo+')':''} | ${x.desc} | ${x.flat?'Flat fee':x.hours+' hr at '+usd(x.rate)} | ${usd(x.amount)}`}).join('\n')+`\n\nTotal: ${usd(sum(G[k]))}`;
    navigator.clipboard.writeText(t).then(()=>toast('Invoice lines copied')).catch(()=>openDlg(`<h3>Copy these lines</h3><textarea id="inv_t" style="min-height:220px">${esc(t)}</textarea>`))});
  document.querySelectorAll('[data-all]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{for(const x of G[K[b.dataset.all]])await db.doc('time/'+x.id).update({billed:true,billedAt:Date.now()})}catch(e){err(e)}});
  bindTime();
}

function viewSettings(){
  const s=S.settings;
  $('#view').innerHTML=`<h1 style="font-size:28px;margin:0 0 14px">Settings</h1>
  <form id="sf" class="fg" style="max-width:720px">
  <div class="full"><label for="s_email">Base email for claim addresses</label><input id="s_email" type="email" value="${esc(s.baseEmail)}"><div class="small mute">Each claim gets name+CLAIMNUMBER@domain, which lands in this mailbox.</div></div>
  <div class="full"><label for="s_rate">Default hourly rate ($)</label><input id="s_rate" type="number" min="0" step="0.01" value="${esc(s.rate||'')}"></div>
  <div class="full"><label for="s_team">Team members (comma separated)</label><input id="s_team" value="${esc(s.team.join(', '))}"></div>
  <div class="full btns" style="justify-content:flex-start"><button class="pri">Save settings</button></div></form>`;
  $('#sf').onsubmit=e=>{e.preventDefault();db.doc('settings/main').set({baseEmail:$('#s_email').value.trim(),rate:Number($('#s_rate').value||0),team:$('#s_team').value.split(',').map(x=>x.trim()).filter(Boolean)}).then(()=>{document.activeElement.blur();toast('Settings saved')}).catch(err)};
}

/* ---------- dialogs ---------- */
function openDlg(html){$('#dlg').innerHTML=html;$('#ov').classList.add('on');setTimeout(()=>{const f=$('#dlg input,#dlg textarea');f&&f.focus()},30)}
function closeDlg(){$('#ov').classList.remove('on');$('#dlg').innerHTML='';if(pend)render()}
$('#ov').addEventListener('click',e=>{if(e.target.id==='ov')closeDlg()});
addEventListener('keydown',e=>{if(e.key==='Escape'&&$('#ov').classList.contains('on'))closeDlg()});
function confirmBox(msg,fn){openDlg(`<h3>${esc(msg)}</h3><div class="btns"><button id="no">Cancel</button><button class="del" id="yes">Delete</button></div>`);$('#no').onclick=closeDlg;$('#yes').onclick=async()=>{closeDlg();try{await fn()}catch(e){err(e)}}}

function editClaim(c){
  const isNew=!c;c=c||{status:'Open',type:'Lost time',state:'NY',handler:S.settings.team[0]||''};
  openDlg(`<h3>${isNew?'New claim':'Edit claim'}</h3><form id="cf"><div class="fg">
  ${F.map(([k,l,ty])=>`<div><label for="f_${k}">${l}</label>${Array.isArray(ty)?`<select id="f_${k}">${ty.map(o=>`<option ${o===c[k]?'selected':''}>${o}</option>`).join('')}</select>`:ty==='team'?`<select id="f_${k}"><option value="">Unassigned</option>${S.settings.team.map(o=>`<option ${o===c[k]?'selected':''}>${esc(o)}</option>`).join('')}</select>`:`<input id="f_${k}" ${ty==='date'?'type="date"':ty==='money'?'type="number" min="0" step="0.01" inputmode="decimal"':''} value="${esc(c[k])}" ${k==='claimant'?'required':''}>`}</div>`).join('')}
  <div class="full"><label for="f_facts">Key facts, defenses and strategy</label><textarea id="f_facts">${esc(c.facts)}</textarea></div>
  </div><div class="btns"><button type="button" id="cc">Cancel</button><button class="pri">${isNew?'Create claim':'Save'}</button></div></form>`);
  $('#cc').onclick=closeDlg;
  $('#cf').onsubmit=async e=>{e.preventDefault();
    const d={};F.forEach(([k])=>d[k]=$('#f_'+k).value.trim());d.facts=$('#f_facts').value;d.updated=Date.now();
    try{
      if(isNew){const id=uid('c');Object.assign(d,{id,created:Date.now()});await db.doc('claims/'+id).set(d);closeDlg();location.hash='c-'+id}
      else{await db.doc('claims/'+c.id).update(d);closeDlg()}
    }catch(x){err(x)}};
}
function noteForm(c,kind){
  openDlg(`<h3>${kind==='Email'?'Log email':kind==='Call'?'Log call':'Add note'}</h3><form id="nf"><div class="fg">
  <div><label for="n_date">Date</label><input id="n_date" type="date" value="${today()}"></div>
  <div><label for="n_who">${kind==='Email'?'From':kind==='Call'?'Spoke with':'By'}</label><input id="n_who"></div>
  <div class="full"><label for="n_sub">${kind==='Email'?'Subject':'Topic'}</label><input id="n_sub"></div>
  <div class="full"><label for="n_body">${kind==='Email'?'Paste the email':'Details'}</label><textarea id="n_body" style="min-height:200px" required></textarea></div>
  </div><div class="btns"><button type="button" id="nc">Cancel</button><button class="pri">Save</button></div></form>`);
  $('#nc').onclick=closeDlg;
  $('#nf').onsubmit=e=>{e.preventDefault();const id=uid('n');
    db.doc('notes/'+id).set({id,claimId:c.id,kind,date:$('#n_date').value,who:$('#n_who').value.trim(),subject:$('#n_sub').value.trim(),body:$('#n_body').value,created:Date.now()}).then(()=>{$('#nf').reset();closeDlg()}).catch(err)};
}

/* ---------- Claude ---------- */
function context(c){
  const t=cTasks(c.id),N=cNotes(c.id).slice(0,40),D=S.files.filter(f=>f.claimId===c.id);
  const lines=F.filter(f=>c[f[0]]&&f[0]!=='rate').map(([k,l])=>`${l}: ${c[k]}`);if(incurred(c))lines.push('Total incurred: '+usd(incurred(c)));
  return `CLAIM DETAILS\n${lines.join('\n')}\n\nKEY FACTS AND STRATEGY (from the file)\n${c.facts||'(none)'}\n\nOPEN TASKS\n${t.filter(x=>!x.done).map(x=>`- ${x.title}${x.due?' (due '+x.due+')':''}${x.assignee?' ['+x.assignee+']':''}`).join('\n')||'(none)'}\n\nCOMPLETED TASKS\n${t.filter(x=>x.done).slice(0,25).map(x=>'- '+x.title).join('\n')||'(none)'}\n\nEMAILS, CALLS AND NOTES (newest first)\n${N.map(n=>`[${n.date} ${n.kind}${n.who?' / '+n.who:''}] ${n.subject||''}\n${String(n.body||'').slice(0,1800)}`).join('\n---\n')||'(none)'}\n\nDOCUMENT NAMES IN THE FILE (contents not provided)\n${D.map(f=>`- ${f.name} (added ${String(f.createdAt||'').slice(0,10)})`).join('\n')||'(none listed)'}`;
}
const RULES=`You are a senior workers' compensation claims manager at CompShield, a workers' compensation claims defense firm working for the employer. Use only the information provided. Write plain text: section headings in capitals on their own line, bullets starting with "- ". No markdown symbols such as ** or #. Never use em dashes; use commas, colons or parentheses. Today is ${today()}.`;
async function summarize(c){
  if(!sample){toast('Summaries are not available on this page right now.');return}
  const b=$('#sm');b.disabled=true;b.textContent='Summarizing…';
  S.sum[c.id]={text:''};
  try{
    const r=await sample(`${RULES}\n\nWrite a claim summary with these sections: SNAPSHOT (2 to 3 sentences on where the claim stands), KEY FACTS, DEFENSES AND RED FLAGS, OPEN ITEMS AND NEXT STEPS (include anything important that is missing from the file, such as medical, wage or prior claim information), KEY DATES.\n\n${context(c)}`,{modelTier:'default',cache:false,onText:({text})=>{S.sum[c.id].text=text;const o=$('#so');if(o)o.textContent=text}});
    S.sum[c.id].text=r.text;
    await db.doc('claims/'+c.id).update({summary:r.text,summaryAt:Date.now()});
  }catch(e){if(e.code==='not_granted')toast('Claude access was not allowed for this page.');else if(e.code==='rate_limited')toast('Too many requests. Try again in a minute.');else err(e)}
  if(b){b.disabled=false;b.textContent='Update summary'}
}
async function askClaim(c,q){
  if(!sample){toast('Questions are not available on this page right now.');return}
  S.ask[c.id]={text:''};const o=$('#ao');if(o)o.textContent='Thinking…';
  try{
    const r=await sample(`${RULES}\n\nAnswer the question about this claim directly and briefly. If the file does not contain the answer, say what is missing.\n\nQUESTION: ${q}\n\n${context(c)}`,{modelTier:'default',cache:false,onText:({text})=>{S.ask[c.id].text=text;const o=$('#ao');if(o)o.textContent=text}});
    S.ask[c.id].text=r.text;const o2=$('#ao');if(o2)o2.textContent=r.text;
  }catch(e){if(e.code==='rate_limited')toast('Too many requests. Try again in a minute.');else err(e)}
}

function err(e){console.error(e);toast('Something went wrong: '+(e&&(e.message||e.code)||e))}

/* ---------- boot ---------- */
render(true);
(async()=>{
  const timer=setTimeout(()=>{if(!S.got.claims)$('#view').innerHTML='<div class="empty">The claims database is taking a while. Reload this page or log in again.</div>'},10000);
  db=await claude.use('db').catch(e=>{err(e);return null});
  if(!db){clearTimeout(timer);$('#view').innerHTML='<div class="empty">Please log in again.</div>';return}
  const sub=(col)=>db.collection(col).onSnapshot(s=>{S[col]=s.docs.map(d=>{const x=d.data();return{...x,id:x.id||d.id}});S.got[col]=true;clearTimeout(timer);render()},e=>{clearTimeout(timer);err(e)});
  sub('claims');sub('tasks');sub('notes');sub('time');sub('contacts');
  db.doc('settings/main').onSnapshot(s=>{if(s.exists){const x=s.data();S.settings={...S.settings,...x,team:Array.isArray(x.team)&&x.team.length?x.team:S.settings.team}}render()},()=>{});
  render(true);
  claude.use('sample').then(s=>sample=s);
})();
}
