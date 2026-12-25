/* القوائم المالية الخمس — من عقود النظام وتكاليفه مطابقةً مع كشف البنك.
 * لا يحتوي هذا الملف أي بيانات: حركات البنك في صف خاص بقاعدة البيانات (settings / aux:finstmt:bank).
 * لا تُنشأ أو تُعدّل أي قيود أو فواتير؛ القوائم تُحسب وقت العرض. */
(function(root){
'use strict';
const c2=v=>Math.round((Number(v)||0)*100);           // هللات
const num=v=>Number(v)||0;
const yearOf=d=>/^\d{4}-/.test(String(d||''))?Number(String(d).slice(0,4)):null;
const VAT=15;

/* تصنيفات حركات البنك */
const CLASSES={
 client:'تحصيل من عميل',supplier:'سداد تكاليف مشاريع مسجلة',opex:'مصروف تشغيلي غير مسجل كفاتورة',
 fees:'رسوم بنكية',gov:'سداد هيئة الزكاة والضريبة',owner:'جاري المالك (سحب/إيداع)',
 related:'أفراد وأطراف ذات علاقة',acct2:'تحويل مع حساب المؤسسة الآخر',
 assetq:'شراء أصل — لم تثبت ملكية المؤسسة',asset:'أصل ثابت باسم المؤسسة',loan:'قرض (مستلم/مسدد)'};
/* ما لا يثبت أنه مصروف أو أصل للمؤسسة يمر عبر جاري المالك */
const TO_OWNER=['owner','related','acct2','assetq'];
/* مدفوعات المالك من حساباته الشخصية: المطابق لتكلفة مسجلة لا يُحسب ثانية، والمعلّق لا يؤثر حتى يُؤكد */
const PERSONAL={match:'مطابق لتكلفة مسجلة (لا يُضاف مرة ثانية)',extra:'تكلفة غير مسجلة — تُضاف للمصروفات',
 gov:'سداد هيئة الزكاة والضريبة',check:'بانتظار تأكيد المالك (لا يؤثر)',none:'شخصي — لا يخص المؤسسة'};

/* تكاليف كل سنة بالهللة: صافية من الضريبة المختار استرجاعها */
function costRows(src){
 const {projs,invs,ops}=src,rows=[];
 const project=id=>projs.find(p=>p.id===id),study=id=>project(id)?.status==='study';
 const active=invs.filter(i=>i.status!=='cancelled'),elig=i=>i.vatRecoverable===true||i.vatOnly===true;
 const add=(date,pid,gross,vat,label)=>rows.push({y:yearOf(date),pid:pid||'',gross:c2(gross),vat:Math.min(c2(vat),c2(gross)),label});
 for(const i of active){
  if(!['purchase','expense'].includes(i.type)||i.vatOnly===true)continue;
  const alloc=Array.isArray(i.projectAllocations)&&i.projectAllocations.length?i.projectAllocations:[{projectId:i.projectId,total:i.total,vat:i.vat}];
  for(const a of alloc){
   const p=project(a.projectId);
   if(p&&(p.status==='study'||num(p.siteExpensesTotal)>0))continue; // المبلغ المجمع للمشروع يحل محل فواتيره
   add(i.date,a.projectId,a.total,elig(i)?a.vat:0,i.number||'');
  }
 }
 for(const p of projs)if(p.status!=='study'&&num(p.siteExpensesTotal)>0)
  add(p.siteExpensesDate,p.id,p.siteExpensesTotal,p.siteVATRecoverable===true?p.siteExpensesVAT:0,'مصروفات موقع مجمعة');
 for(const o of ops.purchaseOrders||[]){
  if(o.status==='cancelled'||o.status==='draft'||study(o.projectId)||(o.invoiceId&&active.some(i=>i.id===o.invoiceId)))continue;
  add(o.date,o.projectId,o.total,o.vatRecoverable===true?o.vat:0,o.number||'');
 }
 for(const c of ops.claims||[]){
  if(c.partyType!=='subcontractor'||['cancelled','draft'].includes(c.status)||study(c.projectId))continue;
  add(c.date,c.projectId,c.total,c.vatRecoverable===true?c.vat:0,'مستخلص مقاول باطن');
 }
 return rows;
}

/* src={projs,invs,ops,bank,recognized(p),yearOfProject(p)} → قوائم كل سنة بالهللة */
function compute(src){
 const bank=src.bank,tx=bank.tx||[],projs=src.projs.filter(p=>p.status!=='study');
 const rows=costRows(src),years=[...new Set(tx.map(t=>yearOf(t.d)))].sort();
 if(!years.length)return {years:[],by:{},issues:['لا توجد حركات بنكية مسجلة']};
 const first=years[0],issues=[],by={};
 // ما سبق كشف البنك يُحمّل على أول سنة حتى لا يسقط من المركز المالي
 const slot=y=>y===null?null:Math.max(y,first);
 const undated=rows.filter(r=>r.y===null);
 if(undated.length)issues.push('تكاليف غير مؤرخة لم تدخل أي سنة: '+undated.reduce((s,r)=>s+r.gross,0)/100+' ر.س');

 const projects=projs.map(p=>{
  const net=c2(src.recognized(p)),gross=net+Math.round(net*VAT/100);
  const recorded=Math.min(gross,c2(p.paidAmount)+src.invs.filter(i=>i.projectId===p.id&&i.type==='revenue'&&i.status!=='cancelled').reduce((s,i)=>s+c2(i.total),0)
   +(src.ops.claims||[]).filter(c=>c.projectId===p.id&&c.partyType==='client'&&c.status!=='cancelled').reduce((s,c)=>s+c2(c.paid),0));
  const bankBy={};let banked=0;
  for(const t of tx)if(t.c==='client')for(const l of t.p||[])if(l.id===p.id){const y=yearOf(t.d);bankBy[y]=(bankBy[y]||0)+c2(l.a);banked+=c2(l.a);}
  // تكاليف دفعها العميل عنا وخصمها من مستحقاتنا: تُقفل من الذمة دون أن تمر بالبنك أو بالمالك
  const offset=Math.min(Math.max(0,recorded-banked),Math.max(0,c2(p.clientPaidCosts)));
  return {id:p.id,name:p.name,y:slot(src.yearOfProject(p)),net,gross,vat:gross-net,recorded,banked,bankBy,offset,outside:Math.max(0,recorded-banked-offset)};
 }).filter(p=>p.net>0);
 for(const p of projects)if(p.banked>p.gross+1)issues.push('تحصيل البنك أعلى من قيمة العقد: '+p.name);
 const known=new Set(projects.map(p=>p.id));
 for(const t of tx)if(t.c==='client'&&((t.p||[]).reduce((s,l)=>s+c2(l.a),0)!==c2(t.a)||(t.p||[]).some(l=>!known.has(l.id))))issues.push('تحصيل غير موزع على مشروع: '+t.d+' — '+t.a);

 const personal=bank.personal||[],bad=personal.filter(t=>!PERSONAL[t.s]||yearOf(t.d)===null||yearOf(t.d)>years[years.length-1]);
 if(bad.length)issues.push('مدفوعات شخصية بتاريخ أو تصنيف غير صالح: '+bad.length);

 // أرصدة افتتاحية: رصيد البنك قبل أول حركة = تمويل المالك
 let bal={cash:c2(bank.opening),ar:0,fixed:0,vat:0,loan:0,capital:c2(bank.opening),retained:0};
 for(const y of years){
  const o={...bal},inY=tx.filter(t=>yearOf(t.d)===y),sum=(...k)=>inY.filter(t=>k.includes(t.c)).reduce((s,t)=>s+c2(t.a),0);
  const pr=projects.filter(p=>p.y===y),cr=rows.filter(r=>slot(r.y)===y);
  const revenue=pr.reduce((s,p)=>s+p.net,0),output=pr.reduce((s,p)=>s+p.vat,0);
  const costGross=cr.reduce((s,r)=>s+r.gross,0),costVat=cr.reduce((s,r)=>s+r.vat,0);
  const costBy={};cr.forEach(r=>{const n=projects.find(p=>p.id===r.pid)?.name||'تكاليف عامة';costBy[n]=(costBy[n]||0)+r.gross-r.vat;});
  const onlyVat=src.invs.filter(i=>i.status!=='cancelled'&&i.vatOnly===true&&['purchase','expense'].includes(i.type)&&yearOf(i.date)===y).reduce((s,i)=>s+c2(i.vat),0);
  const cost=costGross-costVat,fees=-sum('fees'),opex=-sum('opex');
  const own={};for(const k of Object.keys(PERSONAL))own[k]=-personal.filter(t=>t.s===k&&slot(yearOf(t.d))===y).reduce((q,t)=>q+c2(t.a),0);
  const profit=revenue-cost-fees-opex-own.extra;
  const received=projects.reduce((s,p)=>s+(p.bankBy[y]||0),0),outside=pr.reduce((s,p)=>s+p.outside,0),offset=pr.reduce((s,p)=>s+p.offset,0);
  const paidBank=-sum('supplier'),paidOwner=costGross-paidBank-offset; // ما لم يُدفع من الحساب دفعه المالك
  const bankOwner=TO_OWNER.reduce((m,k)=>(m[k]=sum(k),m),{});
  const ownerNet=Object.values(bankOwner).reduce((s,v)=>s+v,0)+paidOwner+onlyVat+own.extra+own.gov-outside;
  const asset=-sum('asset'),loan=sum('loan'),gov=-sum('gov'),flow=inY.reduce((s,t)=>s+c2(t.a),0);
  bal={cash:o.cash+flow,ar:o.ar+revenue+output-received-outside-offset,fixed:o.fixed+asset,
   vat:o.vat+output-costVat-onlyVat-gov-own.gov,loan:o.loan+loan,capital:o.capital+ownerNet,retained:o.retained+profit};
  const assets=bal.cash+bal.ar+bal.fixed,liab=bal.vat+bal.loan,equity=bal.capital+bal.retained;
  const operating=sum('client','supplier','fees','opex','gov'),investing=sum('asset'),financing=sum('loan',...TO_OWNER);
  by[y]={y,open:o,close:bal,projects:pr,revenue,output,cost,costBy,costVat,onlyVat,fees,opex,own,profit,received,outside,offset,gov,
   paidBank,paidOwner,bankOwner,ownerNet,asset,loan,assets,liab,equity,operating,investing,financing,flow,
   arBy:projects.filter(p=>p.y<=y).map(p=>({name:p.name,v:p.gross-p.outside-p.offset-Object.entries(p.bankBy).filter(([k])=>Number(k)<=y).reduce((s,[,v])=>s+v,0)})).filter(p=>p.v!==0),
   cf:{client:sum('client'),supplier:sum('supplier'),expenses:sum('fees','opex'),gov:sum('gov')},
   balanced:assets===liab+equity&&o.cash+operating+investing+financing===bal.cash};
  if(!by[y].balanced)issues.push('قوائم '+y+' غير متوازنة');
 }
 if(bank.closing!==undefined&&c2(bank.closing)!==bal.cash)issues.push('رصيد الكشف الختامي لا يطابق مجموع الحركات');
 return {years,by,projects,issues,first,to:bank.to};
}
root.HDStatements={compute,costRows,CLASSES,PERSONAL};
if(typeof document==='undefined')return;

/* ---------- الواجهة ---------- */
const ROW='aux:finstmt:bank',LOCAL='hd-finstmt-bank-v1';
let bank=null,state='',year=null,showTx=false,loading=false;
const E=s=>esc(String(s??''));
const M=v=>{const n=v/100,s=Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});return n<0?'('+s+')':s;};
const source=()=>({projs,invs,ops:root.opsData||{},bank,recognized:_recognizedRevenue,yearOfProject:_projYearOf});

async function load(){
 if(loading)return;loading=true;state='جاري تحميل كشف البنك…';
 try{
  const row=await cloudPull('settings',ROW);
  if(row?.data?.tx){bank=row.data;try{localStorage.setItem(LOCAL,JSON.stringify(bank));}catch(_){}}
  else{try{bank=JSON.parse(localStorage.getItem(LOCAL)||'null');}catch(_){bank=null;}}
  state=bank?'':'لا يوجد كشف بنك مسجل، أو تعذر الاتصال بالسحابة.';
 }catch(_){state='تعذر تحميل كشف البنك؛ أعد المحاولة.';}
 loading=false;if(root._accView==='ofs')accGo('ofs');
}
async function setPersonal(i,s){
 if(!bank?.personal?.some(x=>x.i===i)||!PERSONAL[s])return;
 const row=await cloudPull('settings',ROW),cur=row?.data?.personal?.find(x=>x.i===i);
 if(!cur){toast('تعذر الاتصال؛ لم يُحفظ التصنيف','er');return accGo('ofs');}
 bank=row.data;const before=cur.s;cur.s=s;
 if(!await cloudPush('settings',ROW,bank)){cur.s=before;toast('لم يُحفظ التصنيف؛ أعد المحاولة','er');}
 else{try{localStorage.setItem(LOCAL,JSON.stringify(bank));}catch(_){}
  if(typeof logEvent==='function')logEvent('تغيير تصنيف دفعة شخصية',cur.d+' • '+cur.a+' • '+PERSONAL[before]+' ← '+PERSONAL[s]);toast('حُفظ التصنيف وأُعيد حساب القوائم','ok');}
 accGo('ofs');
}
async function setClass(i,cls){
 const t=bank?.tx.find(x=>x.i===i);if(!t||!CLASSES[cls]||cls===t.c)return;
 if(t.c==='client'||cls==='client')return toast('تحصيلات العملاء مرتبطة بالمشاريع ولا تُغيّر من هنا','er');
 const before=t.c;
 // اسحب أحدث نسخة أولًا حتى لا يُطمس تعديل جهاز آخر
 const row=await cloudPull('settings',ROW);
 if(!row?.data?.tx){toast('تعذر الاتصال؛ لم يُحفظ التصنيف','er');return accGo('ofs');}
 bank=row.data;const cur=bank.tx.find(x=>x.i===i);cur.c=cls;
 const ok=await cloudPush('settings',ROW,bank);
 if(!ok){cur.c=before;toast('لم يُحفظ التصنيف؛ أعد المحاولة','er');}
 else{try{localStorage.setItem(LOCAL,JSON.stringify(bank));}catch(_){}
  if(typeof logEvent==='function')logEvent('تغيير تصنيف حركة بنكية',cur.d+' • '+cur.a+' • '+CLASSES[before]+' ← '+CLASSES[cls]);toast('حُفظ التصنيف وأُعيد حساب القوائم','ok');}
 accGo('ofs');
}

/* محتوى القوائم كصفوف: يُستخدم للعرض والطباعة وExcel معًا */
function sheets(r,y){
 const a=r.by[y],p=r.by[y-1],z=(f)=>[f(a),p?f(p):null],partial=y===yearOf(r.to)&&!String(r.to).endsWith('-12-31'),end=partial?r.to:y+'-12-31',span=partial?'للفترة من '+y+'-01-01 حتى '+end:'للسنة المنتهية في '+end;
 const names=o=>[...new Set([...Object.keys(a[o]),...(p?Object.keys(p[o]):[])])];
 const line=(t,f,k)=>({t,v:z(f),k});
 const ar=[...new Set([...a.arBy,...(p?p.arBy:[])].map(x=>x.name))];
 return [
 {title:'قائمة المركز المالي',sub:'كما في '+end,rows:[
  {h:'الأصول'},line('النقد لدى البنك',x=>x.close.cash),line('ذمم عملاء مدينة',x=>x.close.ar),line('أصول ثابتة',x=>x.close.fixed),line('إجمالي الأصول',x=>x.assets,1),
  {h:'الالتزامات'},line('ضريبة القيمة المضافة (صافي المستحق حسب السجلات)',x=>x.close.vat),line('قروض',x=>x.close.loan),line('إجمالي الالتزامات',x=>x.liab,1),
  {h:'حقوق الملكية'},line('رأس المال / جاري المالك',x=>x.close.capital),line('الأرباح المتراكمة',x=>x.close.retained),line('إجمالي حقوق الملكية',x=>x.equity,1),
  line('إجمالي الالتزامات وحقوق الملكية',x=>x.liab+x.equity,1)]},
 {title:'قائمة الدخل',sub:span,rows:[
  line('إيرادات عقود المقاولات (دون الضريبة)',x=>x.revenue),line('تكلفة المشاريع',x=>-x.cost),line('مجمل الربح',x=>x.revenue-x.cost,1),
  line('مصروفات تشغيلية من كشف البنك',x=>-x.opex),line('رسوم بنكية (بالصافي من المسترد)',x=>-x.fees),line('مصروفات سددها المالك من حساباته ولم تُسجل',x=>-x.own.extra),line('صافي الربح قبل الزكاة',x=>x.profit,1)]},
 {title:'قائمة التغيرات في حقوق الملكية',sub:span,rows:[
  line('الرصيد أول السنة',x=>x.open.capital+x.open.retained),line('صافي الربح',x=>x.profit),
  line('تكاليف وضريبة سددها المالك من خارج الحساب',x=>x.paidOwner+x.onlyVat+x.own.extra+x.own.gov),line('تحصيلات مسجلة لم تظهر في هذا الحساب',x=>-x.outside),
  line('جاري المالك عبر البنك (إيداعات أقل السحوبات)',x=>x.bankOwner.owner),line('أفراد وأطراف ذات علاقة',x=>x.bankOwner.related),
  line('تحويلات مع حساب المؤسسة الآخر',x=>x.bankOwner.acct2),line('مشتريات أصول لم تثبت ملكيتها للمؤسسة',x=>x.bankOwner.assetq),
  line('الرصيد آخر السنة',x=>x.equity,1)]},
 {title:'قائمة التدفقات النقدية (الطريقة المباشرة)',sub:span,rows:[
  {h:'الأنشطة التشغيلية'},line('متحصلات من العملاء',x=>x.cf.client),line('مدفوعات للموردين والعمالة',x=>x.cf.supplier),line('رسوم ومصروفات تشغيلية',x=>x.cf.expenses),line('مدفوعات لهيئة الزكاة والضريبة',x=>x.cf.gov),line('صافي التشغيلية',x=>x.operating,1),
  {h:'الأنشطة الاستثمارية'},line('شراء أصول ثابتة',x=>x.investing),
  {h:'الأنشطة التمويلية'},line('قروض',x=>x.loan),line('المالك والأطراف ذات العلاقة والحساب الآخر (صافي)',x=>x.financing-x.loan),
  line('صافي التغير في النقد',x=>x.flow,1),line('النقد أول السنة',x=>x.open.cash),line('النقد آخر السنة',x=>x.close.cash,1)]},
 {title:'الإيضاحات',sub:'جزء لا يتجزأ من القوائم',rows:[
  {h:'1. الإيرادات حسب المشروع'},...a.projects.map(q=>({t:q.name,v:[q.net,null]})),
  {h:'2. تكلفة المشاريع (صافية من الضريبة المختار استرجاعها)'},...names('costBy').map(n=>line(n,x=>x.costBy[n]||0)),
  {h:'3. ذمم العملاء آخر السنة'},...(ar.length?ar.map(n=>line(n,x=>x.arBy.find(q=>q.name===n)?.v||0)):[{t:'لا توجد ذمم قائمة',v:[0,p?0:null]}]),
  ...(a.offset||p?.offset?[line('تكاليف دفعها العميل عنا وخُصمت من المستحق (غير نقدية)',x=>x.offset)]:[]),
  {h:'4. حركة ضريبة القيمة المضافة'},line('الرصيد أول السنة',x=>x.open.vat),line('ضريبة المخرجات على العقود',x=>x.output),line('ضريبة المدخلات على المشاريع',x=>-x.costVat),line('ضريبة فواتير «استرجاع فقط»',x=>-x.onlyVat),line('مسدد للهيئة من هذا الحساب',x=>-x.gov),line('مسدد للهيئة من حساب المالك الشخصي',x=>-x.own.gov),line('الرصيد آخر السنة',x=>x.close.vat,1),
  {h:'5. مدفوعات تخص المؤسسة من حسابات المالك الشخصية'},...['match','extra','gov','check'].map(k=>line(PERSONAL[k],x=>x.own[k]))],
  notes:['أساس الإعداد: الاستحقاق. الإيراد من عقود النظام حسب نسبة الإنجاز وسنة بدء المشروع، والتكلفة بتاريخ السجل.',
   'النقد يمثل الحساب البنكي المنتهي بـ '+bank.acct+' فقط. لم يُقدَّم كشف حساب المؤسسة الآخر ولا أرصدة العهد النقدية.',
   'كل تكلفة مسجلة لم تُسدد من هذا الحساب عوملت على أنها مسددة من المالك، وتُدرج ضمن جاري المالك.',
   'التحويلات للأفراد وذوي العلاقة عوملت ضمن جاري المالك؛ إن كانت قروضًا أو أجورًا فيلزم تغيير تصنيفها.',
   'لم يُحتسب مخصص زكاة ولا إهلاك ولا مخصص نهاية خدمة لعدم توفر بياناتها.',
   'رصيد الضريبة محسوب من السجلات وليس من إقرارات الهيئة، وأي سداد من حساب لم يُقدَّم كشفه غير ظاهر فيه.',
   ...(bank.personalNote?[bank.personalNote]:[]),
   'مسودة إدارية غير مراجعة من محاسب قانوني، وكشف البنك المستخدم نسخة غير رسمية بنص البنك.']}];
}
function html(list,y,hasPrev){
 return list.map(s=>'<div class="acc-card" style="overflow-x:auto"><div style="font-family:Cairo,sans-serif;font-weight:800;font-size:15px;color:#1e3a5f">'+E(s.title)+'</div><div style="font-size:11px;color:#64748b;margin-bottom:8px">'+E(s.sub)+' — بالريال السعودي</div>'
  +'<table class="acc-tbl"><thead><tr><th>البيان</th><th style="text-align:left">'+y+'</th>'+(hasPrev?'<th style="text-align:left">'+(y-1)+'</th>':'')+'</tr></thead><tbody>'
  +s.rows.map(r=>r.h?'<tr style="background:#eef2f7;font-weight:800"><td colspan="'+(hasPrev?3:2)+'">'+E(r.h)+'</td></tr>'
   :'<tr'+(r.k?' style="font-weight:800;background:#f8fafc"':'')+'><td>'+E(r.t)+'</td>'+r.v.slice(0,hasPrev?2:1).map(v=>'<td class="acc-num" style="direction:ltr;text-align:left">'+(v===null?'':M(v))+'</td>').join('')+'</tr>').join('')
  +'</tbody></table>'+(s.notes?'<ol style="font-size:12px;line-height:1.9;padding-right:20px;margin-top:10px">'+s.notes.map(n=>'<li>'+E(n)+'</li>').join('')+'</ol>':'')+'</div>').join('');
}
function prepare(){const r=compute(source());if(!r.years.includes(year))year=r.years[r.years.length-1];return r;}
function view(){
 if(!bank){if(!state)load();return '<div class="acc-card" style="text-align:center">'+E(state)+(loading?'':'<br><button class="acc-tab" style="margin-top:10px" onclick="HDStatements.reload()">إعادة المحاولة</button>')+'</div>';}
 const r=prepare();if(!r.years.length)return '<div class="acc-card">لا توجد حركات</div>';
 const a=r.by[year],prev=!!r.by[year-1];
 const warn=[...r.issues];
 if(a.close.vat>0)warn.push('ضريبة قيمة مضافة مستحقة حسب السجلات: '+M(a.close.vat)+' ر.س. طابقها مع إقرارات الهيئة.');
 if(a.outside)warn.push('تحصيلات مسجلة في النظام لم تظهر في كشف هذا الحساب: '+M(a.outside)+' ر.س.');
 let h='<div class="acc-card" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">'
  +r.years.map(y=>'<button class="acc-tab'+(y===year?' on':'')+'" onclick="HDStatements.year('+y+')">'+y+'</button>').join('')
  +'<span style="flex:1"></span><button class="acc-tab" onclick="HDStatements.print()">طباعة / PDF</button><button class="acc-tab" onclick="HDStatements.excel()">تصدير Excel</button></div>'
  +'<div class="ops-note" style="background:'+(a.balanced?'#DCFCE7;color:#166534':'#FEE2E2;color:#991B1B')+'">'+(a.balanced?'القوائم متوازنة، والنقد يطابق كشف البنك.':'القوائم غير متوازنة؛ راجع الملاحظات.')+' مسودة غير مراجعة.</div>'
  +(warn.length?'<div class="ops-note" style="background:#FEF3C7;color:#92400E">'+warn.map(E).join('<br>')+'</div>':'')
  +html(sheets(r,year),year,prev);
 h+='<div class="acc-card"><button class="acc-tab" onclick="HDStatements.toggle()">'+(showTx?'إخفاء':'عرض')+' حركات البنك المسجلة لسنة '+year+' ('+bank.tx.filter(t=>yearOf(t.d)===year).length+')</button>';
 if(showTx)h+='<div style="font-size:11.5px;color:#64748b;margin:9px 0">غيّر التصنيف إن كان غير صحيح، وتُحسب القوائم من جديد مباشرة.</div><div style="overflow-x:auto"><table class="acc-tbl"><thead><tr><th>التاريخ</th><th>البيان</th><th style="text-align:left">المبلغ</th><th>التصنيف</th></tr></thead><tbody>'
  +bank.tx.filter(t=>yearOf(t.d)===year).map(t=>'<tr><td style="white-space:nowrap">'+E(t.d)+'</td><td>'+E(t.n||CLASSES[t.c])+'</td><td class="acc-num" style="direction:ltr;text-align:left">'+M(c2(t.a))+'</td><td>'
   +(t.c==='client'?E((t.p||[]).map(l=>projs.find(p=>p.id===l.id)?.name||'').join(' + ')):'<select aria-label="تصنيف الحركة" onchange="HDStatements.setClass('+t.i+',this.value)" style="padding:5px;border:1px solid var(--bd);border-radius:7px;font-size:12px;max-width:190px">'+Object.keys(CLASSES).filter(k=>k!=='client').map(k=>'<option value="'+k+'"'+(k===t.c?' selected':'')+'>'+CLASSES[k]+'</option>').join('')+'</select>')+'</td></tr>').join('')+'</tbody></table></div>';
 h+='</div>';
 const mine=(bank.personal||[]).filter(t=>yearOf(t.d)===year);
 if(mine.length)h+='<div class="acc-card"><div style="font-family:Cairo,sans-serif;font-weight:800;font-size:15px;color:#1e3a5f">مدفوعات من حسابات المالك الشخصية — '+year+'</div>'
  +'<div style="font-size:11.5px;color:#64748b;margin:6px 0 9px">المطابق لتكلفة مسجلة لا يُضاف مرة ثانية. ما ينتظر التأكيد لا يؤثر في القوائم حتى تغيّر تصنيفه.</div>'
  +'<div style="overflow-x:auto"><table class="acc-tbl"><thead><tr><th>التاريخ</th><th>البيان</th><th style="text-align:left">المبلغ</th><th>التصنيف</th></tr></thead><tbody>'
  +mine.map(t=>'<tr><td style="white-space:nowrap">'+E(t.d)+'</td><td>'+E(t.n)+(t.m?'<div style="font-size:11px;color:#64748b">'+E(t.m)+'</div>':'')+'</td><td class="acc-num" style="direction:ltr;text-align:left">'+M(-c2(t.a))+'</td><td><select aria-label="تصنيف الدفعة" onchange="HDStatements.setPersonal('+t.i+',this.value)" style="padding:5px;border:1px solid var(--bd);border-radius:7px;font-size:12px;max-width:190px">'
   +Object.keys(PERSONAL).map(k=>'<option value="'+k+'"'+(k===t.s?' selected':'')+'>'+PERSONAL[k]+'</option>').join('')+'</select></td></tr>').join('')+'</tbody></table></div></div>';
 return h;
}
function print(){
 const r=prepare(),prev=!!r.by[year-1],w=root.open('','_blank');if(!w)return toast('اسمح بالنوافذ المنبثقة للطباعة','er');
 w.document.write('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>القوائم المالية '+year+'</title><style>@page{size:A4;margin:14mm}body{font-family:Tajawal,Tahoma,Arial,sans-serif;color:#17324f}table{width:100%;border-collapse:collapse;font-size:12px}th,td{padding:6px;border-bottom:1px solid #d9e1e7;text-align:right}th{background:#1e3a5f;color:#fff}.acc-card{margin:0 0 22px;break-inside:avoid}h1{font-size:19px;margin:0}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}</style></head><body><h1>'+E(sett.name||'')+'</h1><p>القوائم المالية لسنة '+year+' — مسودة غير مراجعة</p>'+html(sheets(r,year),year,prev)+'</body></html>');
 w.document.close();w.focus();setTimeout(()=>w.print(),400);
}
function excel(){
 if(typeof XLSX==='undefined')return toast('مكتبة Excel غير متاحة؛ تحقق من الاتصال','er');
 const r=prepare(),wb=XLSX.utils.book_new(),prev=!!r.by[year-1];
 const tabs=['المركز المالي','الدخل','حقوق الملكية','التدفقات النقدية','الإيضاحات'];
 sheets(r,year).forEach((s,n)=>{
  const rows=[[sett.name||''],[s.title+' — '+s.sub+' (مسودة غير مراجعة)'],[],['البيان',year,...(prev?[year-1]:[])]];
  s.rows.forEach(x=>rows.push(x.h?[x.h]:[x.t,...x.v.slice(0,prev?2:1).map(v=>v===null?'':v/100)]));
  if(s.notes)rows.push([],...s.notes.map((t,i)=>[(i+1)+'. '+t]));
  const ws=XLSX.utils.aoa_to_sheet(rows);ws['!cols']=[{wch:58},{wch:18},{wch:18}];XLSX.utils.book_append_sheet(wb,ws,tabs[n]);
 });
 const ws=XLSX.utils.aoa_to_sheet([['التاريخ','البيان','المبلغ','التصنيف'],...bank.tx.filter(t=>yearOf(t.d)===year).map(t=>[t.d,t.n||'',Number(t.a),CLASSES[t.c]])]);
 ws['!cols']=[{wch:12},{wch:32},{wch:14},{wch:36}];XLSX.utils.book_append_sheet(wb,ws,'حركات البنك');
 const mine=(bank.personal||[]).filter(t=>yearOf(t.d)===year);
 if(mine.length){const w2=XLSX.utils.aoa_to_sheet([['التاريخ','البيان','ملاحظة','المبلغ','التصنيف'],...mine.map(t=>[t.d,t.n||'',t.m||'',-Number(t.a),PERSONAL[t.s]])]);
  w2['!cols']=[{wch:12},{wch:36},{wch:44},{wch:14},{wch:40}];XLSX.utils.book_append_sheet(wb,w2,'من حسابات المالك');}
 wb.Workbook={Views:[{RTL:true}]};XLSX.writeFile(wb,'القوائم-المالية-'+year+'.xlsx');
}
Object.assign(root.HDStatements,{view,print,excel,setClass,setPersonal,reload(){state='';bank=null;accGo('ofs');},year(y){year=y;accGo('ofs');},toggle(){showTx=!showTx;accGo('ofs');}});
})(typeof window!=='undefined'?window:globalThis);
