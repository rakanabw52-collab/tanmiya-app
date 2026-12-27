/* ============================================================================
 * نظام هدف التنمية — وحدة أرشيف المستندات الإلكتروني (المرحلة الأولى)
 * فرع تجريبي: feature/document-archive — لا يُنشر على الإنتاج إلا بعد اعتماد أبو راكان.
 *
 * مبدأ المرحلة التجريبية:
 *  - البيانات الوصفية للمستندات الجديدة تُحفظ محليًا فقط (localStorage) —
 *    غير مربوطة بقاعدة الإنتاج (التزامًا بفصل بيئة الاختبار عن البيانات الحقيقية).
 *  - بايتات الملفات تُحفظ في IndexedDB عبر دوال النظام الحالية (_filePut/_fileGet).
 *  - مرفقات المشاريع القائمة تُعرض للقراءة فقط دون نقلها أو تعديلها.
 *  - عند اعتماد المالك: نربط البيانات بـ Supabase (hd_archive) و/أو OneDrive.
 * ========================================================================== */
(function(){
'use strict';

/* ---------- التصنيفات الـ23 ---------- */
const ARCHIVE_CATS=[
 {id:'incoming',  no:'02', name:'المستندات الواردة',   icon:'📥', color:'#0891B2'},
 {id:'official',  no:'03', name:'المستندات الرسمية',   icon:'🏛️', color:'#7C3AED'},
 {id:'sup_quote', no:'04', name:'عروض أسعار الموردين', icon:'🧾', color:'#0EA5E9', prefix:'QT'},
 {id:'cust_quote',no:'05', name:'عروض الأسعار للعملاء',icon:'📤', color:'#2563EB', prefix:'CQ'},
 {id:'po',        no:'06', name:'أوامر الشراء',        icon:'🛒', color:'#CA8A04', prefix:'PO'},
 {id:'pinv',      no:'07', name:'فواتير المشتريات',    icon:'📑', color:'#DC2626', prefix:'PINV'},
 {id:'sinv',      no:'08', name:'فواتير المبيعات',     icon:'💵', color:'#15803D', prefix:'SINV'},
 {id:'contract',  no:'09', name:'العقود والاتفاقيات',  icon:'📜', color:'#92400E', prefix:'CON'},
 {id:'proj_doc',  no:'10', name:'مستندات المشاريع',    icon:'🗂️', color:'#475569'},
 {id:'drawings',  no:'11', name:'المخططات وجداول الكميات', icon:'📐', color:'#8B5CF6'},
 {id:'claim',     no:'12', name:'المستخلصات والدفعات', icon:'🧮', color:'#059669', prefix:'CLM'},
 {id:'transfer',  no:'13', name:'الحوالات البنكية',    icon:'🏦', color:'#15803D', prefix:'TRF'},
 {id:'expense',   no:'14', name:'المصروفات والإيصالات',icon:'🧷', color:'#F59E0B'},
 {id:'coc',       no:'15', name:'شهادات الإنجاز والاستلام', icon:'✅', color:'#16A34A', prefix:'COC'},
 {id:'inspection',no:'16', name:'تقارير الفحص والاختبارات', icon:'🔬', color:'#0D9488', prefix:'INS'},
 {id:'letters',   no:'17', name:'المراسلات والخطابات', icon:'✉️', color:'#1D4ED8'},
 {id:'tax',       no:'18', name:'المستندات الضريبية والزكوية', icon:'🧾', color:'#B45309'},
 {id:'equipment', no:'19', name:'المعدات والآليات',    icon:'🚜', color:'#C2410C'},
 {id:'prequal',   no:'20', name:'ملفات التأهيل والتسجيل', icon:'📋', color:'#6D28D9'},
 {id:'photos',    no:'21', name:'صور المشاريع',        icon:'📷', color:'#DB2777'},
 {id:'other',     no:'22', name:'مستندات أخرى',        icon:'📦', color:'#64748B'}
];
const CAT_BY_ID={}; ARCHIVE_CATS.forEach(c=>CAT_BY_ID[c.id]=c);
// ربط أنواع مرفقات المشاريع القديمة (PROJ_DOC_TYPES) بتصنيف الأرشيف للعرض الموحّد
const PROJ_TYPE_MAP={contract:'contract',drawing:'drawings',license:'official',invoice:'pinv',quote:'sup_quote',receipt:'expense',photo:'photos',report:'inspection',letter:'letters',guarantee:'official',other:'proj_doc'};

/* ---------- أدوات مساعدة ---------- */
const _arr=v=>Array.isArray(v)?v:[];
const _esc=s=>(window.esc?window.esc(s):String(s||''));
const _fmt=n=>(window.fmt?window.fmt(n):String(n||0));
const _toast=(m,t)=>{if(window.toast)window.toast(m,t);};
const _projName=id=>{const p=_projs().find(x=>x.id===id);return p?p.name:'';};
const _invs=()=>_arr(typeof invs!=='undefined'?invs:window.invs);
const _projs=()=>_arr(typeof projs!=='undefined'?projs:window.projs);
const _lets=()=>_arr(typeof lets!=='undefined'?lets:window.lets);
const _today=()=>new Date();
const _daysTo=d=>{if(!d)return null;const t=new Date(d);if(isNaN(t))return null;return Math.ceil((t-_today())/86400000);};

/* ---------- تخزين البيانات الوصفية (محلي فقط في المرحلة التجريبية) ---------- */
const META_KEY='hd-archive-docs-v1';
function loadDocs(){try{return JSON.parse(localStorage.getItem(META_KEY)||'[]');}catch(_){return [];}}
function saveDocs(a){try{localStorage.setItem(META_KEY,JSON.stringify(a));return true;}catch(e){_toast('تعذّر الحفظ المحلي: '+(e.message||'').slice(0,50),'er');return false;}}

/* ---------- مزامنة سجلات الأرشيف عبر السحابة (عبر آلية النظام الحالية) ----------
 * تتزامن البيانات الوصفية فقط (صف معزول aux:archive:docs) بين كل الأجهزة.
 * بايتات الملفات تبقى على كل جهاز حتى ربط OneDrive. */
let _cloudState='local'; // local | synced | error
function _docStamp(d){return Math.max(+d.updatedAt||0,+d.createdAt||0,+d.trashedAt||0);}
function mergeDocs(a,b){
 const by={};
 (a||[]).concat(b||[]).forEach(d=>{if(!d||!d.id)return;const p=by[d.id];if(!p||_docStamp(d)>=_docStamp(p))by[d.id]=d;});
 return Object.values(by).sort((x,y)=>_docStamp(y)-_docStamp(x));
}
/* مزامنة متسلسلة (طابور واحد) لمنع تصادم النسخ [SYNC_STALE]:
 * كل عملية = سحب+دمج ثم دفع، مع إعادة محاولة واحدة عند تعارض النسخة. */
let _syncBusy=false, _syncQueued=false;
async function _syncOnce(){
 // سحب + دمج (يهيّئ النسخة الحالية للصف)
 let row, pulled=false;
 try{ row=await window.cloudPull('archive','docs'); pulled=true; }catch(_){}
 if(!pulled){ _cloudState='error'; return false; }
 if(row&&row.data&&Array.isArray(row.data.docs))saveDocs(mergeDocs(loadDocs(),row.data.docs));
 // دفع (يشمل tombstones كي ينتشر الحذف)
 try{ const ok=await window.cloudPush('archive','docs',{docs:loadDocs(),v:1}); if(ok){_cloudState='synced';return true;} }
 catch(_){}
 return false; // تعارض/فشل — ستُعاد المحاولة
}
async function cloudSync(){
 if(typeof window.cloudPull!=='function'||typeof window.cloudPush!=='function'){ _cloudState='local'; return; }
 if(_syncBusy){ _syncQueued=true; return; }
 _syncBusy=true;
 try{
   let ok=await _syncOnce();
   if(!ok)ok=await _syncOnce(); // محاولة ثانية بعد إعادة السحب (تحل SYNC_STALE)
   if(!ok)_cloudState='error';
 } finally {
   _syncBusy=false;
   if(_syncQueued){ _syncQueued=false; setTimeout(cloudSync,400); }
   else if(document.getElementById('arc-root'))render();
 }
}
function pushCloud(){ return cloudSync(); } // توافق مع النداءات القائمة
let _synced=false;
async function syncNow(force){ if(_synced&&!force)return; _synced=true; cloudSync(); }

/* دمج: مستندات الأرشيف (قابلة للتعديل) + مرفقات المشاريع القائمة (قراءة فقط) */
function aggregate(){
 const out=[];
 loadDocs().forEach(d=>{ if(d.status!=='trash') out.push({...d,source:'archive'}); });
 _projs().forEach(p=>_arr(p.attachments).forEach(a=>{
   out.push({
     id:'proj:'+p.id+':'+a.id, source:'project', readonly:true,
     cat:PROJ_TYPE_MAP[a.type]||'proj_doc',
     title:a.name||a.fileName||'مرفق',
     project:p.id, projectName:p.name,
     date:a.date||'', amount:a.amount||0,
     notes:a.notes||'', fileRef:a.fileRef, fileName:a.fileName,
     fileMime:a.fileMime, fileSize:a.fileSize, createdAt:a.createdAt||0
   });
 }));
 return out;
}

/* ---------- إحصائيات لوحة المتابعة ---------- */
function stats(){
 const all=aggregate();
 const now=_today(), ym=now.toISOString().slice(0,7);
 const addedThisMonth=all.filter(d=>{
   const t=d.createdAt?new Date(d.createdAt):(d.date?new Date(d.date):null);
   return t&&!isNaN(t)&&t.toISOString().slice(0,7)===ym;
 }).length;
 const invNoAtt=_invs().filter(i=>i&&i.status!=='cancelled'&&!(i.attachments&&i.attachments.length)).length;
 const projNoDocs=_projs().filter(p=>!_arr(p.attachments).length).length;
 // تكرارات محتملة عبر البصمة
 const byHash={}; let dups=0;
 all.forEach(d=>{if(d.hash){byHash[d.hash]=(byHash[d.hash]||0)+1;}});
 Object.values(byHash).forEach(n=>{if(n>1)dups+=n-1;});
 // عروض/مستندات سارية/منتهية (خطابات النظام + مستندات الأرشيف ذات صلاحية)
 let qValid=0,qExp=0;
 _lets().forEach(l=>{const dd=_daysTo(l.validUntil||l.valid_until);if(dd==null)return;dd>=0?qValid++:qExp++;});
 all.forEach(d=>{if(!d.validUntil)return;const dd=_daysTo(d.validUntil);if(dd==null)return;dd>=0?qValid++:qExp++;});
 let lastBackup='—';try{const t=+localStorage.getItem('hd-last-sync-ok');if(t)lastBackup=new Date(t).toLocaleString('en-GB');}catch(_){}
 return {total:all.length,addedThisMonth,dups,invNoAtt,projNoDocs,qValid,qExp,lastBackup};
}

/* ---------- بصمة SHA-256 ---------- */
async function fileHash(blob){
 try{const buf=await blob.arrayBuffer();const h=await crypto.subtle.digest('SHA-256',buf);
   return [...new Uint8Array(h)].map(b=>b.toString(16).padStart(2,'0')).join('');}catch(_){return '';}
}

/* ---------- ترقيم تلقائي للمستند ---------- */
function nextNumber(catId,docs){
 const c=CAT_BY_ID[catId]; const pre=(c&&c.prefix)||'DOC'; const yr=new Date().getFullYear();
 const existing=(docs||loadDocs()).filter(d=>d.cat===catId&&d.no&&d.no.indexOf(pre+'-'+yr)===0);
 let max=0; existing.forEach(d=>{const m=/(\d+)$/.exec(d.no||'');if(m)max=Math.max(max,+m[1]);});
 return pre+'-'+yr+'-'+String(max+1).padStart(4,'0');
}

/* ========================================================================== */
/*  الواجهة                                                                    */
/* ========================================================================== */
let _view={cat:null,q:'',mode:'folders'}; // folders | list | compare
let _detailId=null;         // معرّف المستند المفتوح في التفاصيل
let _cmp=[];                // معرّفات العروض المختارة للمقارنة
let _pending=null; // {blob,mime,name,size,hash}

/* اسم ملف موحّد: التاريخ_النوع_الشركة_الرقم */
function catName(id){const c=CAT_BY_ID[id];return c?c.name:'';}
function stdFilename(d){
 const ext=(d.fileName||'').split('.').pop().toLowerCase()||'pdf';
 const parts=[d.date||'', catName(d.cat), (d.supplier||d.title||''), (d.no||'')].map(x=>String(x||'').trim()).filter(Boolean);
 let name=parts.join('_').replace(/[\\/:*?"<>|#%]+/g,'-').replace(/\s+/g,'-').replace(/-{2,}/g,'-');
 return (name||'مستند')+'.'+ext;
}
/* حالة الصلاحية من validUntil */
function expStatus(d){
 if(!d.validUntil)return null;
 const t=new Date(d.validUntil+'T00:00:00'); if(isNaN(t))return null;
 const today=new Date(); today.setHours(0,0,0,0);
 const days=Math.round((t-today)/86400000);
 if(days<0)return {label:'منتهي',cls:'exp',color:'#B91C1C',bg:'#FEE2E2',note:'منتهي منذ '+Math.abs(days)+' يوم',expired:true};
 if(days<=5)return {label:'قارب الانتهاء',cls:'soon',color:'#B45309',bg:'#FEF3C7',note:'متبقٍ '+days+' يوم',expired:false};
 return {label:'ساري',cls:'ok',color:'#15803D',bg:'#DCFCE7',note:'متبقٍ '+days+' يوم',expired:false};
}

function render(){
 const root=document.getElementById('arc-root'); if(!root)return;
 syncNow(); // جلب سجلات الأجهزة الأخرى عند فتح الأرشيف (مرة واحدة)
 const s=stats();
 const card=(icon,label,val,color,warn)=>
   '<div style="background:#fff;border:1px solid var(--bd);border-radius:12px;padding:12px;text-align:center;'+(warn?'border-right:3px solid '+color:'')+'">'+
   '<div style="font-size:22px;line-height:1">'+icon+'</div>'+
   '<div style="font-size:21px;font-weight:800;color:'+color+';margin:3px 0">'+val+'</div>'+
   '<div style="font-size:10.5px;color:var(--t2);font-weight:600">'+label+'</div></div>';
 let h='';
 // شريط حالة OneDrive (تخزين الملفات)
 const odAvail=!!(window.OneDrive&&window.OneDrive.available&&window.OneDrive.available());
 const odOn=!!(window.OneDrive&&window.OneDrive.connected&&window.OneDrive.connected());
 if(odOn){
   h+='<div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;padding:9px 12px;margin-bottom:10px;font-size:11.5px;color:#065F46;font-weight:600;display:flex;align-items:center;gap:8px;flex-wrap:wrap">'+
      '<span>☁️ OneDrive مرتبط — الملفات تُحفظ وتُفتح من كل أجهزتك</span>'+
      '<span style="color:#047857;font-size:10.5px">('+_esc(window.OneDrive.accountName())+')</span>'+
      '<button class="btn btn-o btn-sm" style="margin-right:auto;padding:4px 9px;font-size:10.5px" onclick="window.Archive.disconnectOneDrive()">فك الربط</button></div>';
 }else{
   h+='<div style="background:#FEF3C7;border:1px solid #FCD34D;border-radius:10px;padding:9px 12px;margin-bottom:10px;font-size:11.5px;color:#92400E;font-weight:600;display:flex;align-items:center;gap:8px;flex-wrap:wrap">'+
      '<span>📂 اربط OneDrive ليُحفظ ملفك في حسابك ويُفتح من كل الأجهزة</span>'+
      (odAvail?'<button class="btn btn-p btn-sm" style="margin-right:auto;padding:5px 11px;font-size:11px" onclick="window.Archive.connectOneDrive()">🔗 ربط OneDrive</button>':'<span style="margin-right:auto;color:#B45309;font-size:10.5px">… جاري تحميل أداة الربط</span>')+'</div>';
 }
 // شريط مزامنة السجلات
 const syncBadge=_cloudState==='synced'?'<span style="color:#15803D">☁️ السجلات متزامنة بين أجهزتك</span>':(_cloudState==='error'?'<span style="color:#B45309">📴 غير متزامن الآن (محلي)</span>':'<span style="color:#64748B">… جاري المزامنة</span>');
 h+='<div style="background:#F0F9FF;border:1px solid #BAE6FD;border-radius:10px;padding:8px 12px;margin-bottom:12px;font-size:11px;color:#0369A1;font-weight:600">'+syncBadge+' — سجلات المستندات تظهر على كل أجهزتك'+(odOn?'':'، وفتح الملف عبر الأجهزة يكتمل بعد ربط OneDrive')+'.</div>';
 // لوحة الإحصائيات
 h+='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:9px;margin-bottom:14px">';
 h+=card('📚','إجمالي المستندات',s.total,'#2771ab');
 h+=card('🆕','أُضيفت هذا الشهر',s.addedThisMonth,'#0891B2');
 h+=card('🧾','فواتير بلا مرفق',s.invNoAtt,'#DC2626',s.invNoAtt>0);
 h+=card('🗂️','مشاريع ناقصة التوثيق',s.projNoDocs,'#CA8A04',s.projNoDocs>0);
 h+=card('📤','عروض سارية',s.qValid,'#15803D');
 h+=card('⏰','عروض منتهية',s.qExp,'#B45309',s.qExp>0);
 if(s.dups>0)h+=card('♻️','تكرارات محتملة',s.dups,'#DC2626',true);
 h+='</div>';
 // بحث + أزرار الإضافة
 h+='<div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">';
 h+='<input id="arc-search" type="search" placeholder="🔍 ابحث في كل المستندات (الاسم/المورد/الرقم/الملاحظات)..." value="'+_esc(_view.q)+'" oninput="window.Archive._onSearch(this.value)" style="flex:1;min-width:160px;padding:10px 12px;border:1px solid var(--bd);border-radius:10px;font-family:Cairo,sans-serif;font-size:12.5px">';
 h+='<button class="btn btn-p btn-sm" onclick="window.Archive.openAdd()" style="white-space:nowrap">➕ إضافة مستند</button>';
 h+='<button class="btn btn-s btn-sm" onclick="window.Archive.openBulk()" style="white-space:nowrap">📥 رفع متعدد</button>';
 h+='</div>';
 // مبدّل العرض
 const tabBtn=(m,ic,lbl)=>'<button onclick="window.Archive._mode(\''+m+'\')" style="border:1px solid var(--bd);background:'+((_view.mode===m&&!_view.cat&&!_view.q)?'var(--pr);color:#fff':'#fff;color:var(--t2)')+';border-radius:9px;padding:6px 12px;font-size:11.5px;font-weight:700;cursor:pointer;font-family:Cairo,sans-serif">'+ic+' '+lbl+'</button>';
 h+='<div style="display:flex;gap:7px;margin-bottom:12px;flex-wrap:wrap">'+tabBtn('folders','🗂️','التصنيفات')+tabBtn('list','📋','القائمة الكاملة')+tabBtn('compare','⚖️','مقارنة العروض')+tabBtn('audit','🛡️','تدقيق الحفظ')+(_cmp.length?'<span style="align-self:center;font-size:10.5px;color:var(--pr);font-weight:700">('+_cmp.length+' مختار للمقارنة)</span>':'')+'</div>';
 // المحتوى
 if(_detailId){ h+=renderDetail(_detailId); }
 else if(_view.q){ h+=renderList(_view.q); }
 else if(_view.mode==='audit'){ h+=renderAudit(); }
 else if(_view.mode==='compare'){ h+=renderCompare(); }
 else if(_view.mode==='list'){ h+=renderList(''); }
 else if(_view.cat){ h+=renderCat(_view.cat); }
 else { h+=renderCatGrid(); }
 root.innerHTML=h;
}

function renderCatGrid(){
 const all=aggregate(); const cnt={};
 all.forEach(d=>{cnt[d.cat]=(cnt[d.cat]||0)+1;});
 let h='<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px">';
 ARCHIVE_CATS.forEach(c=>{
   const n=cnt[c.id]||0;
   h+='<div onclick="window.Archive._openCat(\''+c.id+'\')" style="cursor:pointer;background:#fff;border:1px solid var(--bd);border-radius:12px;padding:13px;border-right:3px solid '+c.color+';transition:.15s" onmouseover="this.style.boxShadow=\'0 2px 10px rgba(0,0,0,.08)\'" onmouseout="this.style.boxShadow=\'\'">';
   h+='<div style="font-size:24px;margin-bottom:5px">'+c.icon+'</div>';
   h+='<div style="font-family:Cairo,sans-serif;font-weight:800;font-size:12.5px;margin-bottom:2px">'+_esc(c.name)+'</div>';
   h+='<div style="font-size:11px;color:var(--t2);font-weight:700">'+(n?n+' مستند':'لا يوجد')+'</div>';
   h+='</div>';
 });
 h+='</div>';
 return h;
}

/* إجراءات المستند من القائمة مباشرة دون فتحه */
function rowActions(d){
 let h='<div onclick="event.stopPropagation()" style="display:flex;gap:5px;margin-top:8px;flex-wrap:wrap;width:100%;cursor:default">';
 if(d.fileRef||d.oneDriveId){
   h+='<button class="btn btn-s btn-sm" onclick="window.Archive.view(\''+d.id+'\')" style="flex:1;padding:5px;font-size:11px">عرض</button>';
   h+='<button class="btn btn-o btn-sm" onclick="window.Archive.download(\''+d.id+'\')" style="flex:1;padding:5px;font-size:11px">تنزيل</button>';
 }
 if(d.source==='archive'){
   h+='<select aria-label="نقل إلى تصنيف آخر" onchange="window.Archive.moveDoc(\''+d.id+'\',this.value)" style="flex:2;min-width:130px;padding:5px;border:1px solid var(--bd);border-radius:8px;font-family:Cairo,sans-serif;font-size:11px;background:#fff"><option value="">نقل إلى…</option>'+ARCHIVE_CATS.filter(x=>x.id!==d.cat).map(x=>'<option value="'+x.id+'">'+_esc(x.name)+'</option>').join('')+'</select>';
   h+='<button class="btn btn-d btn-sm" onclick="window.Archive.del(\''+d.id+'\')" style="flex:1;padding:5px;font-size:11px">حذف</button>';
 }
 return h+'</div>';
}

function docCard(d){
 const c=CAT_BY_ID[d.cat]||{color:'#64748B',icon:'📄',name:''};
 const ext=(d.fileName||'').split('.').pop().toLowerCase();
 const fi=ext==='pdf'?'📕':(['xlsx','xls','csv'].includes(ext)?'📗':(['jpg','jpeg','png','gif','webp'].includes(ext)?'🖼️':'📎'));
 const sizeKB=d.fileSize?Math.round(d.fileSize/1024):0;
 const sizeTxt=sizeKB>1024?(sizeKB/1024).toFixed(1)+' MB':sizeKB+' KB';
 const meta=[];
 if(d.no)meta.push('#'+_esc(d.no));
 if(d.date)meta.push('📅 '+new Date(d.date).toLocaleDateString('en-GB'));
 if(d.amount>0)meta.push('💰 '+_fmt(d.amount));
 const pn=d.projectName||_projName(d.project);
 if(pn)meta.push('🏗️ '+_esc(pn));
 if(d.supplier)meta.push('🏢 '+_esc(d.supplier));
 if(d.fileSize)meta.push('💾 '+sizeTxt);
 let h='<div style="background:#fff;border:1px solid var(--bd);border-radius:10px;padding:10px 12px;margin-bottom:7px;border-right:3px solid '+c.color+'">';
 h+='<div style="font-family:Cairo,sans-serif;font-weight:800;font-size:12.5px;margin-bottom:3px">'+fi+' '+_esc(d.title||d.fileName||'بدون اسم')+(d.source==='project'?' <span style="font-size:9.5px;color:var(--t3);font-weight:600">(من مرفقات المشروع)</span>':'')+'</div>';
 h+='<div style="font-size:10.5px;color:var(--t2);line-height:1.6">'+meta.join(' • ')+'</div>';
 if(d.notes)h+='<div style="font-size:11px;color:var(--t2);margin-top:3px;font-style:italic">'+_esc(d.notes)+'</div>';
 return h+rowActions(d)+'</div>';
}

function renderCat(catId){
 const c=CAT_BY_ID[catId]; if(!c)return '';
 const list=aggregate().filter(d=>d.cat===catId)
   .sort((a,b)=>(new Date(b.date||0).getTime()||b.createdAt||0)-(new Date(a.date||0).getTime()||a.createdAt||0));
 let h='<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">';
 h+='<button class="btn btn-o btn-sm" onclick="window.Archive._back()" style="padding:5px 10px">← رجوع</button>';
 h+='<span style="font-family:Cairo,sans-serif;font-weight:800;font-size:14px;color:'+c.color+'">'+c.icon+' '+_esc(c.name)+'</span>';
 h+='<span style="font-size:11px;color:var(--t2);font-weight:700">('+list.length+')</span>';
 h+='<button class="btn btn-p btn-sm" onclick="window.Archive.openAdd(\''+catId+'\')" style="margin-right:auto;padding:5px 10px">➕ إضافة</button>';
 h+='</div>';
 if(!list.length)h+='<div style="text-align:center;color:var(--t3);padding:22px;background:#F8FAFC;border-radius:10px;border:1px dashed var(--bd);font-size:12.5px">📭 لا توجد مستندات في هذا التصنيف بعد</div>';
 else list.forEach(d=>h+=docCard(d));
 return h;
}

function renderResults(q){
 const t=q.trim().toLowerCase();
 const list=aggregate().filter(d=>{
   return [d.title,d.no,d.supplier,d.notes,d.fileName,d.projectName||_projName(d.project)]
     .some(v=>String(v||'').toLowerCase().includes(t));
 }).sort((a,b)=>(new Date(b.date||0).getTime()||b.createdAt||0)-(new Date(a.date||0).getTime()||a.createdAt||0));
 let h='<div style="font-size:12px;color:var(--t2);font-weight:700;margin-bottom:8px">🔍 نتائج البحث ('+list.length+')</div>';
 if(!list.length)h+='<div style="text-align:center;color:var(--t3);padding:22px;background:#F8FAFC;border-radius:10px;border:1px dashed var(--bd);font-size:12.5px">لا توجد نتائج مطابقة</div>';
 else list.forEach(d=>h+=docCard(d));
 return h;
}

/* ---------- إضافة مستند ---------- */
function ensureModal(){
 if(document.getElementById('arc-mb'))return;
 const sel=ARCHIVE_CATS.map(c=>'<option value="'+c.id+'">'+c.icon+' '+_esc(c.name)+'</option>').join('');
 const projOpts='<option value="">— بدون مشروع (عام) —</option>'+_projs().map(p=>'<option value="'+p.id+'">'+_esc(p.name)+'</option>').join('');
 const mb=document.createElement('div');
 mb.id='arc-mb'; mb.className='mb';
 mb.setAttribute('onclick','if(event.target===this)window.Archive.closeAdd()');
 mb.innerHTML=
 '<div class="md" style="max-width:480px">'+
 '<div class="md-hdr"><div class="md-ttl">➕ إضافة مستند للأرشيف</div><button class="md-cl" onclick="window.Archive.closeAdd()">✕</button></div>'+
 '<div style="display:grid;gap:9px">'+
 '<label style="font-size:11.5px;font-weight:700">التصنيف<select id="arc-cat" style="width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;font-family:Cairo,sans-serif;margin-top:3px">'+sel+'</select></label>'+
 '<label style="font-size:11.5px;font-weight:700">اسم/وصف المستند<input id="arc-title" style="width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;margin-top:3px"></label>'+
 '<div style="display:grid;grid-template-columns:1fr 1fr;gap:9px">'+
 '<label style="font-size:11.5px;font-weight:700">التاريخ<input id="arc-date" type="date" style="width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;margin-top:3px"></label>'+
 '<label style="font-size:11.5px;font-weight:700">المبلغ (اختياري)<input id="arc-amt" inputmode="decimal" style="width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;margin-top:3px"></label>'+
 '</div>'+
 '<div style="display:grid;grid-template-columns:1fr 1fr;gap:9px">'+
 '<label style="font-size:11.5px;font-weight:700">المورد/الجهة (اختياري)<input id="arc-supplier" style="width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;margin-top:3px"></label>'+
 '<label style="font-size:11.5px;font-weight:700">المشروع (اختياري)<select id="arc-proj" style="width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;font-family:Cairo,sans-serif;margin-top:3px">'+projOpts+'</select></label>'+
 '</div>'+
 '<label style="font-size:11.5px;font-weight:700">صلاحية العرض/المستند حتى (اختياري — لتنبيه الانتهاء)<input id="arc-valid" type="date" style="width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;margin-top:3px"></label>'+
 '<label style="font-size:11.5px;font-weight:700">ملاحظات<textarea id="arc-notes" rows="2" style="width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;margin-top:3px;font-family:Cairo,sans-serif"></textarea></label>'+
 '<div style="font-size:10.5px;color:var(--t2);background:#F0F9FF;border:1px solid #BAE6FD;border-radius:7px;padding:7px 9px">🤖 عند اختيار الملف يقرأه النظام تلقائيًا ويعبّئ الحقول ويصنّفه — وتقدر تعدّل أي حقل يدويًا. '+((window.OneDrive&&window.OneDrive.connected&&window.OneDrive.connected())?'☁️ سيُحفظ في OneDrive.':'📂 يُحفظ محليًا (اربط OneDrive للحفظ السحابي).')+'</div>'+
 '<label class="btn btn-o" style="text-align:center;cursor:pointer;padding:11px"><span id="arc-file-lbl">📎 اختر ملف (حد أقصى 10 ميجا)</span><input id="arc-file" type="file" style="display:none"></label>'+
 '<div id="arc-file-status" style="font-size:11.5px;text-align:center"></div>'+
 '</div>'+
 '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn btn-o" style="flex:1" onclick="window.Archive.closeAdd()">إلغاء</button><button class="btn btn-p" style="flex:1" onclick="window.Archive.save()">💾 حفظ</button></div>'+
 '</div>';
 document.body.appendChild(mb);
 mb.querySelector('#arc-file').addEventListener('change',onFile);
}

/* ===== القراءة الذكية: استخراج النص من الملف ===== */
async function ocrImage(blob){
 if(typeof Tesseract==='undefined')return '';
 try{const r=await Tesseract.recognize(blob,'ara+eng');return (r&&r.data&&r.data.text)||'';}catch(_){return '';}
}
async function ocrPdfPage(pdf){
 if(typeof Tesseract==='undefined')return '';
 try{
   const pg=await pdf.getPage(1); const vp=pg.getViewport({scale:2});
   const cv=document.createElement('canvas'); cv.width=vp.width; cv.height=vp.height;
   await pg.render({canvasContext:cv.getContext('2d'),viewport:vp}).promise;
   const r=await Tesseract.recognize(cv,'ara+eng'); return (r&&r.data&&r.data.text)||'';
 }catch(_){return '';}
}
async function readFileText(blob,mime,fileName){
 const ext=(fileName||'').split('.').pop().toLowerCase();
 try{
   if(ext==='pdf'||(mime||'').includes('pdf')){
     if(typeof pdfjsLib==='undefined')return '';
     pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
     const buf=await blob.arrayBuffer(); const pdf=await pdfjsLib.getDocument({data:buf}).promise;
     const n=Math.min(pdf.numPages,5); const t=[];
     for(let i=1;i<=n;i++){const pg=await pdf.getPage(i);const c=await pg.getTextContent();t.push(c.items.map(x=>x.str).join(' '));}
     let text=t.join(' ');
     if(text.replace(/\s/g,'').length<20)text=await ocrPdfPage(pdf); // PDF ممسوح ضوئيًا بلا نص
     return text;
   }
   if(['xlsx','xls','csv'].includes(ext)||(mime||'').includes('sheet')||(mime||'').includes('excel')){
     if(typeof XLSX==='undefined')return '';
     const buf=await blob.arrayBuffer(); const wb=XLSX.read(buf,{type:'array',cellDates:true}); const t=[];
     wb.SheetNames.forEach(sn=>XLSX.utils.sheet_to_json(wb.Sheets[sn],{header:1,defval:''}).forEach(r=>r.forEach(c=>{if(c instanceof Date)t.push(c.toISOString().slice(0,10));else if(c!=null&&c!=='')t.push(String(c));})));
     return t.join(' ');
   }
   if(['jpg','jpeg','png','gif','webp','bmp','heic','heif'].includes(ext)||(mime||'').startsWith('image/'))
     return await ocrImage(blob);
 }catch(_){return '';}
 return '';
}
/* تصنيف تلقائي: اسم الملف أولًا (الأدقّ) ثم النص المستخرج، بكلمات دقيقة ومرتّبة */
const _CLASSIFY_RULES=[
 ['claim',    ['مستخلص','payment certificate','interim payment','طلب صرف','دفعة مستحقة','ipc']],
 ['po',       ['أمر شراء','امر شراء','طلب شراء','purchase order']],
 ['sup_quote',['عرض سعر','عرض أسعار','عرض اسعار','عرض فني','عرض مالي','quotation','quote']],
 ['expense',  ['منصرفات','مصروفات','مصاريف','مصروف','نثريات','إيصال','ايصال','سند صرف','بون صرف','receipt','expense','petty']],
 ['transfer', ['حوالة','حواله','تحويل بنكي','bank transfer','سند قبض','إشعار دائن','إشعار مدين','iban','swift']],
 ['coc',      ['شهادة إنجاز','شهادة انجاز','شهادة استلام','محضر استلام','استلام ابتدائي','استلام نهائي','completion certificate','handover']],
 ['inspection',['تقرير فحص','فحص عينات','اختبار','كسر عينات','test report','laboratory','مختبر','تربة','خرسانة','مطابقة']],
 ['drawings', ['مخطط','مخططات','drawing','as-built','as built','shop drawing','جدول كميات','boq','bill of quantities']],
 ['contract', ['عقد','اتفاقية','اتفاقيه','ملحق عقد','أمر عمل','امر عمل','contract','agreement','annex']],
 ['letters',  ['خطاب','مراسلة','مراسله','محضر اجتماع','تعميم','مذكرة','letter','meeting minutes']],
 ['tax',      ['زكاة','zakat','إقرار ضريبي','vat return','شهادة ضريبية','هيئة الزكاة','zatca']],
 ['prequal',  ['سجل تجاري','commercial registration','تأهيل','شهادة تصنيف','تصنيف المقاولين','غرفة تجارية','prequalification']],
 ['official', ['رخصة','تصريح','license','permit','بلدية','municipality','تفويض','وكالة']],
 ['equipment',['معدة','معده','آلية','اليه','equipment','مركبة','فحص دوري','استمارة']],
 ['sinv',     ['فاتورة مبيعات','فاتورة صادرة','sales invoice']],
 ['pinv',     ['فاتورة ضريبية','tax invoice','ضريبة القيمة المضافة','فاتورة','فاتوره','invoice']],
 ['photos',   ['صور الموقع','صورة الموقع','site photo','jobsite photo']]
];
function _match(s){ for(const [cat,kws] of _CLASSIFY_RULES){ if(kws.some(k=>s.includes(k)))return cat; } return ''; }
function classify(fileName,text){
 const fn=String(fileName||'').toLowerCase();
 const tx=String(text||'').toLowerCase();
 // 1) اسم الملف (الأدقّ) 2) النص المستخرج 3) افتراضي: واردة
 return _match(fn) || _match(tx) || 'incoming';
}
function guessSupplier(text){
 if(!text)return '';
 const m=String(text).match(/(?:شركة|مؤسسة|مؤسسه|مصنع|مكتب|مجموعة)\s+[^\n.,0-9]{2,40}/);
 return m?m[0].replace(/\s+/g,' ').trim():'';
}

async function onFile(e){
 const f=e.target.files[0]; if(!f)return;
 const status=document.getElementById('arc-file-status'), lbl=document.getElementById('arc-file-lbl');
 if(f.size>10*1024*1024){status.innerHTML='❌ الحجم '+(f.size/1024/1024).toFixed(1)+' MB أكبر من 10 ميجا';status.style.color='#B91C1C';_pending=null;return;}
 const hash=await fileHash(f);
 const dup=aggregate().find(d=>d.hash&&d.hash===hash);
 _pending={blob:f,mime:f.type||'application/octet-stream',name:f.name,size:f.size,hash};
 const sizeKB=f.size/1024, sizeTxt=sizeKB>1024?(sizeKB/1024).toFixed(1)+' MB':Math.round(sizeKB)+' KB';
 lbl.textContent='📎 تغيير الملف';
 const dupHtml=dup?'<br><span style="color:#B45309">⚠️ ملف مطابق موجود مسبقًا: '+_esc(dup.title||dup.fileName||'')+'</span>':'';
 // عنوان مبدئي من اسم الملف (يُستبدل بالقراءة إن وُجد أفضل)
 const ti=document.getElementById('arc-title'); if(!ti.value)ti.value=f.name.replace(/\.[^.]+$/,'').replace(/[_\-]+/g,' ').trim();
 // القراءة الذكية التلقائية
 status.innerHTML='🔍 جاري قراءة الملف تلقائيًا... <span style="color:var(--t3)">(قد تستغرق لحظات لأول مرة)</span>'+dupHtml; status.style.color='#0369A1';
 let text='';
 try{ text=await readFileText(f,_pending.mime,f.name); }catch(_){}
 // قد يكون المستخدم أغلق النافذة أثناء القراءة
 if(!_pending||_pending.hash!==hash)return;
 const parsed=(window._parseExtractedText?window._parseExtractedText(text||''):{});
 const cat=classify(f.name,text); const sup=guessSupplier(text);
 let filled=[];
 const catSel=document.getElementById('arc-cat'); if(catSel&&cat){catSel.value=cat;filled.push('التصنيف: '+((CAT_BY_ID[cat]||{}).name||''));}
 const supIn=document.getElementById('arc-supplier'); if(supIn&&sup&&!supIn.value){supIn.value=sup;filled.push('المورد');}
 if(sup&&(!ti.value||ti.value===f.name.replace(/\.[^.]+$/,'').replace(/[_\-]+/g,' ').trim())){ti.value=sup;filled.push('العنوان');}
 const dIn=document.getElementById('arc-date'); if(dIn&&parsed.date){dIn.value=parsed.date;filled.push('التاريخ');}
 const aIn=document.getElementById('arc-amt'); if(aIn&&parsed.amount>0&&!aIn.value){aIn.value=parsed.amount;filled.push('المبلغ');}
 if(parsed.refNumber){const nIn=document.getElementById('arc-notes');if(nIn&&!nIn.value)nIn.value='رقم: '+parsed.refNumber;filled.push('الرقم المرجعي');}
 const read=(text&&text.replace(/\s/g,'').length>15);
 status.innerHTML='✅ جاهز: '+_esc(f.name)+' ('+sizeTxt+')'+
   (read?'<br><span style="color:#15803D">🤖 قُرئ تلقائيًا'+(filled.length?' — عُبّئ: '+_esc(filled.join('، ')):'')+' — راجع الحقول وعدّل ما يلزم</span>':'<br><span style="color:#B45309">لم أتمكّن من قراءة محتوى واضح — عبّئ الحقول يدويًا</span>')+dupHtml;
 status.style.color=dup?'#B45309':'#334155';
}

function openAdd(catId){
 ensureModal();
 if(catId)document.getElementById('arc-cat').value=catId;
 document.getElementById('arc-title').value='';
 document.getElementById('arc-date').value=new Date().toISOString().slice(0,10);
 document.getElementById('arc-amt').value='';
 document.getElementById('arc-supplier').value='';
 document.getElementById('arc-notes').value='';
 const vi=document.getElementById('arc-valid'); if(vi)vi.value='';
 const fin=document.getElementById('arc-file'); if(fin)fin.value='';
 document.getElementById('arc-file-status').innerHTML='';
 document.getElementById('arc-file-lbl').textContent='📎 اختر ملف (حد أقصى 10 ميجا)';
 _pending=null;
 document.getElementById('arc-mb').classList.add('show');
}
function closeAdd(){const mb=document.getElementById('arc-mb');if(mb)mb.classList.remove('show');_pending=null;}

async function save(){
 const cat=document.getElementById('arc-cat').value;
 const title=document.getElementById('arc-title').value.trim();
 if(!title){document.getElementById('arc-title').focus();return _toast('اكتب اسم/وصف المستند','er');}
 if(!_pending||!_pending.blob)return _toast('اختر ملف أولاً','er');
 const no=nextNumber(cat);
 const fileRef=(window._newFileRef?window._newFileRef():'f_'+Date.now()+'_'+Math.random().toString(36).slice(2,10));
 const blob=_pending.blob;
 _toast('💾 جاري الحفظ...','ok');
 // حفظ فوري: نسخة محلية + بيانات وصفية (بلا انتظار الشبكة)
 try{ await window._filePut(fileRef,blob); }catch(e){ /* قد يكون التخزين المحلي ممتلئًا */ }
 const doc={
   id:(window.uid?window.uid('doc'):'doc_'+Date.now()),
   no, cat, title,
   date:document.getElementById('arc-date').value||new Date().toISOString().slice(0,10),
   amount:(window.toNum?window.toNum(document.getElementById('arc-amt').value):parseFloat(document.getElementById('arc-amt').value)||0),
   supplier:document.getElementById('arc-supplier').value.trim(),
   project:document.getElementById('arc-proj').value||'',
   notes:document.getElementById('arc-notes').value.trim(),
   validUntil:(document.getElementById('arc-valid')||{}).value||'',
   fileRef, fileMime:_pending.mime, fileName:_pending.name, fileSize:_pending.size,
   oneDriveId:'', oneDriveName:'', webUrl:'',
   hash:_pending.hash, status:'active', createdAt:Date.now(), updatedAt:Date.now()
 };
 const docs=loadDocs(); docs.unshift(doc);
 if(!saveDocs(docs)){ try{await window._fileDel(fileRef);}catch(_){ } return; }
 const odOn=!!(window.OneDrive&&window.OneDrive.connected&&window.OneDrive.connected());
 _toast('✅ تمت إضافة المستند ('+doc.no+')'+(odOn?' — جاري الرفع للسحابة...':''),'ok');
 closeAdd(); render();
 pushCloud().then(()=>render()); // مزامنة السجل للسحابة
 if(odOn)bgUpload([{doc, file:blob, no}]); // رفع OneDrive بالخلفية (بمهلة، لا يُجمّد)
}

/* يجلب بايتات الملف: محليًا أولًا (سريع)، وإلا من OneDrive (عبر الأجهزة) */
async function fetchBlob(d){
 if(d.fileRef){ try{ const b=await window._fileGet(d.fileRef); if(b)return b; }catch(_){ } }
 if(d.oneDriveId&&window.OneDrive){
   if(!window.OneDrive.connected()){ _toast('🔐 سجّل دخول OneDrive لفتح الملف...','ok'); await window.OneDrive.signIn(); }
   return await window.OneDrive.downloadFile(d.oneDriveId);
 }
 return null;
}
async function view(id){
 const d=aggregate().find(x=>x.id===id); if(!d||(!d.fileRef&&!d.oneDriveId))return _toast('الملف غير موجود','er');
 _toast('⏳ جاري فتح الملف...','ok');
 try{
   const blob=await fetchBlob(d);
   if(!blob)return _toast('الملف غير متاح — اربط OneDrive لفتحه من هذا الجهاز','er');
   const url=URL.createObjectURL(blob); window.open(url,'_blank');
   setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(e){_toast('تعذّر الفتح: '+(e.message||'').slice(0,50),'er');}
}
async function download(id){
 const d=aggregate().find(x=>x.id===id); if(!d||(!d.fileRef&&!d.oneDriveId))return _toast('الملف غير موجود','er');
 try{
   const blob=await fetchBlob(d);
   if(!blob)return _toast('الملف غير متاح — اربط OneDrive لتنزيله','er');
   const url=URL.createObjectURL(blob); const a=document.createElement('a');
   a.href=url; a.download=d.fileName||d.title||'document'; document.body.appendChild(a); a.click();
   a.remove(); setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(e){_toast('تعذّر التنزيل: '+(e.message||'').slice(0,50),'er');}
}
async function del(id){
 const docs=loadDocs(); const i=docs.findIndex(x=>x.id===id); if(i<0)return;
 const d=docs[i];
 let ok=true;
 if(window.confirm2) ok=await window.confirm2({title:'حذف مستند',msg:'حذف «'+_esc(d.title||d.fileName||'')+'» من الأرشيف؟ (يُنقل لسلة المحذوفات)',ok:'حذف',danger:true});
 if(!ok)return;
 d.status='trash'; d.trashedAt=Date.now(); d.updatedAt=Date.now(); saveDocs(docs);
 _toast('🗑️ نُقل لسلة المحذوفات','ok');
 if(_detailId===id)closeDetail();else render();
 pushCloud().then(()=>render());
}

/* ================= الرفع المتعدد (حتى 50 ملف دفعة واحدة) ================= */
let _bulk=[]; let _bulkSaving=false;
function ensureBulkModal(){
 if(document.getElementById('arc-bulk-mb'))return;
 const mb=document.createElement('div');
 mb.id='arc-bulk-mb'; mb.className='mb';
 mb.setAttribute('onclick','if(event.target===this)window.Archive.closeBulk()');
 mb.innerHTML=
 '<div class="md" style="max-width:560px">'+
 '<div class="md-hdr"><div class="md-ttl">📥 رفع وأرشفة متعددة</div><button class="md-cl" onclick="window.Archive.closeBulk()">✕</button></div>'+
 '<div id="arc-bulk-head" style="font-size:11.5px;color:var(--t2);margin-bottom:8px"></div>'+
 '<div id="arc-bulk-list" style="max-height:52vh;overflow:auto"></div>'+
 '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn btn-o" style="flex:1" onclick="window.Archive.closeBulk()">إغلاق</button><button class="btn btn-p" style="flex:2" id="arc-bulk-save" onclick="window.Archive.saveBulk()">💾 حفظ الكل</button></div>'+
 '</div>';
 document.body.appendChild(mb);
 const inp=document.createElement('input'); inp.type='file'; inp.multiple=true; inp.id='arc-bulk-input'; inp.style.display='none';
 document.body.appendChild(inp);
 inp.addEventListener('change',onBulkPick);
}
function _resetBulkBtn(){ const btn=document.getElementById('arc-bulk-save'); if(btn){btn.disabled=false;btn.textContent='💾 حفظ الكل';} }
function openBulk(){ ensureBulkModal(); _bulkSaving=false; _resetBulkBtn(); const inp=document.getElementById('arc-bulk-input'); if(inp){inp.value='';inp.click();} }
function closeBulk(){ const mb=document.getElementById('arc-bulk-mb'); if(mb)mb.classList.remove('show'); if(!_bulkSaving)_bulk=[]; }

/* حزمة جاهزة: ملف zip فيه فهرس archive-manifest.json يحدد عنوان كل ملف وتصنيفه ومشروعه.
   أي zip بلا فهرس يبقى كما كان: يُحفظ ملفًا واحدًا دون فتحه. */
const PACK_INDEX='archive-manifest.json';
async function readPack(file){
 const u=new Uint8Array(await file.arrayBuffer()), v=new DataView(u.buffer), dec=new TextDecoder('utf-8');
 let end=-1;
 for(let i=u.length-22;i>=0&&i>=u.length-65557;i--)if(v.getUint32(i,true)===0x06054b50){end=i;break;}
 if(end<0)return null;
 const count=v.getUint16(end+10,true), entries=[];
 let p=v.getUint32(end+16,true);
 for(let k=0;k<count;k++){
   if(p+46>u.length||v.getUint32(p,true)!==0x02014b50)throw Error('ملف مضغوط تالف');
   const nl=v.getUint16(p+28,true);
   entries.push({name:dec.decode(u.subarray(p+46,p+46+nl)),method:v.getUint16(p+10,true),packed:v.getUint32(p+20,true),size:v.getUint32(p+24,true),at:v.getUint32(p+42,true)});
   p+=46+nl+v.getUint16(p+30,true)+v.getUint16(p+32,true);
 }
 const index=entries.find(x=>x.name===PACK_INDEX);
 if(!index)return null;
 const bytes=async x=>{
   const s=x.at+30+v.getUint16(x.at+26,true)+v.getUint16(x.at+28,true), raw=u.subarray(s,s+x.packed);
   let out=raw;
   if(x.method===8)out=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
   else if(x.method!==0)throw Error('طريقة ضغط غير مدعومة');
   if(out.length!==x.size)throw Error('ملف ناقص داخل الحزمة: '+x.name);
   return out;
 };
 const rows=JSON.parse(dec.decode(await bytes(index)));
 if(!Array.isArray(rows))throw Error('فهرس الحزمة غير صالح');
 const known=new Set(_projs().map(x=>x.id)), files=[];
 for(const m of rows){
   const x=entries.find(q=>q.name===m.file);
   if(!x)throw Error('ملف مذكور في الفهرس وغير موجود: '+m.file);
   const f=new File([x.size>10*1024*1024?new Uint8Array(0):await bytes(x)],x.name,{type:String(m.mime||'application/octet-stream')});
   files.push({file:f,size:x.size,meta:{title:String(m.title||''),cat:CAT_BY_ID[m.cat]?m.cat:'incoming',project:known.has(m.project)?m.project:'',
     date:/^\d{4}-\d{2}-\d{2}$/.test(m.date)?m.date:'',amount:Number(m.amount)>0?Number(m.amount):0,notes:String(m.notes||'')}});
 }
 return files;
}

async function onBulkPick(e){
 let files=Array.from(e.target.files||[]); e.target.value='';
 if(!files.length)return;
 let metas=[];
 if(files.length===1&&/\.zip$/i.test(files[0].name)){
   try{
     const pack=await readPack(files[0]);
     if(pack){metas=pack.map(x=>({...x.meta,size:x.size}));files=pack.map(x=>x.file);}
   }catch(err){return _toast('تعذر فتح الملف المضغوط: '+(err.message||''),'er');}
 }
 if(files.length>50){ _toast('الحد 50 ملف — سأعالج أول 50','er'); files=files.slice(0,50); }
 const maxSize=10*1024*1024;
 _bulk=files.map((f,i)=>({
   file:f, name:f.name, size:metas[i]?.size??f.size, meta:metas[i]||null, project:metas[i]?.project||'', mime:f.type||'application/octet-stream',
   cat:'incoming', title:f.name.replace(/\.[^.]+$/,'').replace(/[_\-]+/g,' ').trim(),
   supplier:'', date:new Date().toISOString().slice(0,10), amount:0, notes:'',
   hash:'', status: (metas[i]?.size??f.size)>maxSize?'error':'reading',
   error: (metas[i]?.size??f.size)>maxSize?('الحجم '+((metas[i]?.size??f.size)/1024/1024).toFixed(1)+'MB أكبر من 10 ميجا'):''
 }));
 document.getElementById('arc-bulk-mb').classList.add('show');
 _bulkSaving=false; _resetBulkBtn();
 renderBulk();
 // قراءة تسلسلية لكل ملف
 for(let i=0;i<_bulk.length;i++){
   const b=_bulk[i]; if(b.status==='error')continue;
   try{
     b.hash=await fileHash(b.file);
     const dup=aggregate().find(d=>d.hash&&d.hash===b.hash);
     if(b.meta){
       b.cat=b.meta.cat; b.title=b.meta.title||b.title; b.amount=b.meta.amount; b.notes=b.meta.notes; if(b.meta.date)b.date=b.meta.date;
       b.status= dup?'dup':'ready'; b.dupName= dup?(dup.title||dup.fileName||''):''; renderBulk(); continue;
     }
     let text=''; try{ text=await readFileText(b.file,b.mime,b.name); }catch(_){}
     const parsed=(window._parseExtractedText?window._parseExtractedText(text||''):{});
     b.cat=classify(b.name,text);
     const sup=guessSupplier(text); if(sup){b.supplier=sup; b.title=sup;}
     if(parsed.date)b.date=parsed.date;
     if(parsed.amount>0)b.amount=parsed.amount;
     if(parsed.refNumber)b.notes='رقم: '+parsed.refNumber;
     b.status= dup?'dup':'ready'; b.dupName= dup?(dup.title||dup.fileName||''):'';
   }catch(e){ b.status='error'; b.error=(e.message||'فشل القراءة'); }
   renderBulk();
 }
}

function renderBulk(){
 const list=document.getElementById('arc-bulk-list'), head=document.getElementById('arc-bulk-head');
 if(!list)return;
 const reading=_bulk.filter(b=>b.status==='reading').length;
 const ready=_bulk.filter(b=>b.status==='ready'||b.status==='dup').length;
 const errs=_bulk.filter(b=>b.status==='error').length;
 if(head)head.innerHTML='الإجمالي: '+_bulk.length+' • جاهز: '+ready+(reading?' • <span style="color:#0369A1">يقرأ: '+reading+'…</span>':'')+(errs?' • <span style="color:#B91C1C">متعذّر: '+errs+'</span>':'');
 const catOpts=cur=>ARCHIVE_CATS.map(c=>'<option value="'+c.id+'"'+(c.id===cur?' selected':'')+'>'+c.icon+' '+_esc(c.name)+'</option>').join('');
 let h='';
 _bulk.forEach((b,i)=>{
   const badge=b.status==='reading'?'<span style="color:#0369A1">🔍 يقرأ…</span>':(b.status==='error'?'<span style="color:#B91C1C">⚠️ '+_esc(b.error||'')+'</span>':(b.status==='dup'?'<span style="color:#B45309">♻️ مكرر محتمل: '+_esc(b.dupName||'')+'</span>':'<span style="color:#15803D">✅ جاهز</span>'));
   h+='<div style="background:#fff;border:1px solid var(--bd);border-radius:9px;padding:8px 10px;margin-bottom:6px">';
   h+='<div style="display:flex;justify-content:space-between;gap:6px;align-items:center;margin-bottom:5px"><span style="font-size:10.5px;color:var(--t2);font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60%">📎 '+_esc(b.name)+'</span>'+badge+'</div>';
   if(b.status!=='error'){
     h+='<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">';
     h+='<input value="'+_esc(b.title)+'" oninput="window.Archive._bulkSet('+i+',\'title\',this.value)" placeholder="العنوان" style="padding:6px;border:1px solid var(--bd);border-radius:6px;font-size:11.5px">';
     h+='<select onchange="window.Archive._bulkSet('+i+',\'cat\',this.value)" style="padding:6px;border:1px solid var(--bd);border-radius:6px;font-size:11.5px;font-family:Cairo,sans-serif">'+catOpts(b.cat)+'</select>';
     h+='</div>';
     const meta=[]; if(b.date)meta.push('📅 '+b.date); if(b.amount>0)meta.push('💰 '+_fmt(b.amount)); if(b.supplier)meta.push('🏢 '+_esc(b.supplier)); if(b.project)meta.push('🏗️ '+_esc(_projName(b.project)));
     if(meta.length)h+='<div style="font-size:10px;color:var(--t3);margin-top:4px">'+meta.join(' • ')+'</div>';
   }
   h+='<button class="btn btn-o btn-sm" style="padding:3px 8px;font-size:10px;margin-top:5px" onclick="window.Archive._bulkDrop('+i+')">إزالة</button>';
   h+='</div>';
 });
 list.innerHTML=h||'<div style="text-align:center;color:var(--t3);padding:16px">لا ملفات</div>';
}
function _bulkSet(i,k,v){ if(_bulk[i]){_bulk[i][k]=v;} }
function _bulkDrop(i){ _bulk.splice(i,1); renderBulk(); }

async function saveBulk(){
 if(_bulkSaving)return;
 const items=_bulk.filter(b=>b.status==='ready'||b.status==='dup');
 if(!items.length)return _toast('لا توجد ملفات جاهزة','er');
 _bulkSaving=true;
 const btn=document.getElementById('arc-bulk-save'); if(btn){btn.disabled=true;btn.textContent='جاري الحفظ…';}
 // 1) حفظ فوري: محليًا + بيانات وصفية (بلا انتظار الشبكة — لا تجمّد)
 const docs=loadDocs(); const created=[]; let n=0;
 for(const b of items){
   const no=nextNumber(b.cat,docs);
   const fileRef=(window._newFileRef?window._newFileRef():'f_'+Date.now()+'_'+(n++)+'_'+Math.random().toString(36).slice(2,8));
   try{ await window._filePut(fileRef,b.file); }catch(_){}
   const doc={
     id:(window.uid?window.uid('doc'):'doc_'+Date.now()+'_'+n),
     no, cat:b.cat, title:b.title||b.name, date:b.date, amount:+b.amount||0,
     supplier:b.supplier||'', project:b.project||'', notes:b.notes||'',
     fileRef, fileMime:b.mime, fileName:b.name, fileSize:b.size,
     oneDriveId:'', oneDriveName:'', webUrl:'',
     hash:b.hash, status:'active', createdAt:Date.now(), updatedAt:Date.now()
   };
   docs.unshift(doc); created.push({doc, file:b.file, no});
   if(btn)btn.textContent='حُفظ '+created.length+'/'+items.length+'…';
 }
 saveDocs(docs);
 _bulkSaving=false; _bulk=[];
 closeBulk();
 const odOn=!!(window.OneDrive&&window.OneDrive.connected&&window.OneDrive.connected());
 _toast('✅ تم أرشفة '+created.length+' ملف'+(odOn?' — جاري الرفع إلى OneDrive بالخلفية...':''),'ok');
 render();
 pushCloud().then(()=>render());
 // 2) رفع OneDrive في الخلفية (بمهلة لكل ملف — لا يُجمّد الواجهة)
 if(odOn)bgUpload(created);
}
async function bgUpload(created){
 let ok=0, fail=0;
 for(const c of created){
   try{
     const od=await window.OneDrive.uploadFile(c.file,c.no+' - '+(c.doc.fileName||'ملف'));
     const all=loadDocs(); const d=all.find(x=>x.id===c.doc.id);
     if(d){ d.oneDriveId=od.id; d.oneDriveName=od.name; d.webUrl=od.webUrl||''; d.updatedAt=Date.now(); saveDocs(all); }
     ok++;
   }catch(_){ fail++; }
 }
 if(ok)pushCloud().then(()=>{ if(document.getElementById('arc-root'))render(); });
 _toast('☁️ رُفع '+ok+' لـ OneDrive'+(fail?(' • تعذّر '+fail+' (محفوظة محليًا)'):''), fail?'er':'ok');
}

/* ===================== القائمة الكاملة (جدول احترافي) ===================== */
function renderList(q){
 let list=aggregate();
 if(q){ const t=q.trim().toLowerCase(); list=list.filter(d=>[d.title,d.no,d.supplier,d.notes,d.fileName,d.projectName||_projName(d.project)].some(v=>String(v||'').toLowerCase().includes(t))); }
 list.sort((a,b)=>(new Date(b.date||0).getTime()||b.createdAt||0)-(new Date(a.date||0).getTime()||a.createdAt||0));
 let h='<div style="font-size:11.5px;color:var(--t2);font-weight:700;margin-bottom:8px">'+(q?'🔍 نتائج البحث: ':'📋 كل المستندات: ')+list.length+'</div>';
 if(!list.length)return h+'<div style="text-align:center;color:var(--t3);padding:22px;background:#F8FAFC;border-radius:10px;border:1px dashed var(--bd)">لا توجد مستندات</div>';
 list.forEach(d=>{
   const c=CAT_BY_ID[d.cat]||{color:'#64748B',icon:'📄',name:''}; const ex=expStatus(d);
   h+='<div onclick="window.Archive.openDetail(\''+d.id+'\')" style="cursor:pointer;background:#fff;border:1px solid var(--bd);border-radius:10px;padding:10px 12px;margin-bottom:7px;border-right:3px solid '+c.color+';display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap">';
   h+='<div style="flex:1;min-width:150px"><div style="font-weight:800;font-size:12.5px">'+_esc(d.supplier||d.title||d.fileName||'—')+'</div>';
   h+='<div style="font-size:10.5px;color:var(--t2);margin-top:3px"><span style="background:'+c.color+'18;color:'+c.color+';border-radius:999px;padding:1px 8px;font-weight:700">'+c.icon+' '+_esc(c.name)+'</span>'+(d.no?' · #'+_esc(d.no):'')+(d.date?' · '+new Date(d.date).toLocaleDateString('en-GB'):'')+'</div></div>';
   h+='<div style="text-align:left;min-width:86px">';
   if(+d.amount>0)h+='<div style="font-weight:800;font-size:12.5px">'+_fmt(d.amount)+' <span style="font-size:9px;color:var(--t3)">ر.س</span></div>';
   if(ex)h+='<div style="margin-top:3px"><span style="background:'+ex.bg+';color:'+ex.color+';border-radius:999px;padding:1px 8px;font-size:9.5px;font-weight:700">'+ex.label+'</span></div>';
   h+='</div>'+rowActions(d)+'</div>';
 });
 return h;
}

/* ===================== تفاصيل المستند ===================== */
function renderDetail(id){
 const d=aggregate().find(x=>x.id===id);
 if(!d)return '<button class="btn btn-o btn-sm" onclick="window.Archive.closeDetail()">← رجوع</button><div style="padding:16px;color:var(--t3)">المستند غير موجود</div>';
 const c=CAT_BY_ID[d.cat]||{color:'#64748B',icon:'📄',name:''}; const ex=expStatus(d);
 const total=+d.amount||0, sub=total?total/1.15:0, vat=total?total-sub:0;
 const pn=d.projectName||_projName(d.project); const std=stdFilename(d);
 const isQuote=(d.cat==='sup_quote'||d.cat==='cust_quote');
 let h='<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap"><button class="btn btn-o btn-sm" onclick="window.Archive.closeDetail()" style="padding:5px 10px">← رجوع</button>';
 if(isQuote)h+='<button class="btn btn-s btn-sm" style="padding:5px 10px" onclick="window.Archive.toggleCmp(\''+d.id+'\')">'+(_cmp.indexOf(d.id)>=0?'✓ ضمن المقارنة':'⚖️ أضِف للمقارنة')+'</button>';
 h+='</div>';
 h+='<div style="background:#fff;border:1px solid var(--bd);border-radius:12px;padding:15px;border-right:3px solid '+c.color+'">';
 h+='<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:start"><div><div style="font-weight:800;font-size:15px">'+_esc(d.supplier||d.title||'—')+'</div>';
 h+='<div style="font-size:11.5px;color:var(--t2);margin-top:3px">'+c.icon+' '+_esc(c.name)+(d.no?' · رقم '+_esc(d.no):'')+(d.date?' · '+new Date(d.date).toLocaleDateString('en-GB'):'')+(pn?' · 🏗️ '+_esc(pn):'')+'</div></div>';
 if(ex)h+='<span style="background:'+ex.bg+';color:'+ex.color+';border-radius:999px;padding:3px 11px;font-size:10.5px;font-weight:700;white-space:nowrap">'+ex.label+' — '+ex.note+'</span>';
 h+='</div>';
 // شبكة المبالغ
 if(total>0){
   const kv=(k,v)=>'<div style="background:var(--bg,#F8FAFC);border:1px solid var(--bd);border-radius:9px;padding:8px 11px"><div style="font-size:10px;color:var(--t2);font-weight:600">'+k+'</div><div style="font-weight:800;font-size:13px">'+v+'</div></div>';
   h+='<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0">'+
      kv('الإجمالي قبل الضريبة',_fmt(Math.round(sub))+' ر.س')+
      kv('ضريبة القيمة المضافة 15%',_fmt(Math.round(vat))+' ر.س')+
      kv('الإجمالي شامل الضريبة','<span style="color:'+c.color+'">'+_fmt(total)+' ر.س</span>')+
      kv('التاريخ',d.date?new Date(d.date).toLocaleDateString('en-GB'):'—')+'</div>';
   h+='<div style="font-size:9.5px;color:var(--t3);margin-bottom:6px">* تفصيل الضريبة محسوب تقديريًا من الإجمالي (نسبة 15%).</div>';
 }
 if(d.notes)h+='<div style="font-size:11.5px;color:var(--t2);font-style:italic;margin:4px 0">📝 '+_esc(d.notes)+'</div>';
 // نقل إلى تصنيف آخر (للمستندات المؤرشفة فقط)
 if(d.source==='archive'){
   const opts=ARCHIVE_CATS.map(x=>'<option value="'+x.id+'"'+(x.id===d.cat?' selected':'')+'>'+x.icon+' '+_esc(x.name)+'</option>').join('');
   h+='<div style="margin-top:12px;background:#F0F9FF;border:1px solid #BAE6FD;border-radius:9px;padding:10px 12px">'+
      '<div style="font-size:10.5px;color:#0369A1;font-weight:700;margin-bottom:5px">📂 نقل المستند إلى تصنيف آخر</div>'+
      '<select onchange="window.Archive.moveDoc(\''+d.id+'\',this.value)" style="width:100%;padding:8px;border:1px solid var(--bd);border-radius:8px;font-family:Cairo,sans-serif;font-size:12px">'+opts+'</select></div>';
 }
 // اسم الملف الموحّد
 h+='<div style="margin-top:12px;background:#F8FAFC;border:1px dashed var(--bd);border-radius:9px;padding:10px 12px">';
 h+='<div style="font-size:10px;color:var(--t2);font-weight:600;margin-bottom:3px">اسم الملف الموحّد المقترح (التاريخ_النوع_الجهة_الرقم)</div>';
 h+='<div style="font-family:monospace;direction:ltr;text-align:left;font-size:11px;word-break:break-all">'+_esc(std)+'</div>';
 h+='<div style="font-size:10px;color:var(--t3);margin-top:5px">المجلد: الأرشيف / '+_esc(c.name)+'</div>';
 h+='<button class="btn btn-o btn-sm" style="margin-top:8px;padding:4px 10px;font-size:10.5px" onclick="window.Archive.copyStd(\''+d.id+'\')">📋 نسخ اسم الملف</button></div>';
 // أزرار الملف
 h+='<div style="display:flex;gap:6px;margin-top:12px">';
 if(d.fileRef||d.oneDriveId){
   h+='<button class="btn btn-s btn-sm" style="flex:1" onclick="window.Archive.view(\''+d.id+'\')">👁️ عرض الملف</button>';
   h+='<button class="btn btn-o btn-sm" style="flex:1" onclick="window.Archive.download(\''+d.id+'\')">⬇️ تنزيل</button>';
 }
 if(d.source==='archive')h+='<button class="btn btn-d btn-sm" style="flex:1" onclick="window.Archive.del(\''+d.id+'\')">🗑️ حذف</button>';
 h+='</div></div>';
 return h;
}

/* ===================== مقارنة العروض ===================== */
function renderCompare(){
 const avail=aggregate().filter(d=>d.cat==='sup_quote'||d.cat==='cust_quote');
 const sel=aggregate().filter(d=>_cmp.indexOf(d.id)>=0);
 let h='<div style="font-size:12px;color:var(--t2);font-weight:700;margin-bottom:8px">⚖️ مقارنة عروض الأسعار</div>';
 if(!avail.length)return h+'<div style="text-align:center;color:var(--t3);padding:22px;background:#F8FAFC;border-radius:10px;border:1px dashed var(--bd)">لا توجد عروض أسعار مؤرشفة بعد. أضف عروضًا وصنّفها «عروض أسعار».</div>';
 // اختيار العروض
 h+='<div style="background:#F0F9FF;border:1px solid #BAE6FD;border-radius:9px;padding:9px 12px;font-size:11px;color:#0369A1;margin-bottom:10px">اختر عرضين أو أكثر لنفس البند للمقارنة:</div>';
 h+='<div style="display:grid;gap:6px;margin-bottom:14px">';
 avail.forEach(d=>{
   const on=_cmp.indexOf(d.id)>=0;
   h+='<div onclick="window.Archive.toggleCmp(\''+d.id+'\')" style="cursor:pointer;display:flex;justify-content:space-between;gap:8px;align-items:center;background:'+(on?'#DCFCE7':'#fff')+';border:1px solid '+(on?'#15803D':'var(--bd)')+';border-radius:9px;padding:8px 11px">';
   h+='<div style="font-size:12px;font-weight:700">'+(on?'✅ ':'⬜ ')+_esc(d.supplier||d.title||'—')+(d.no?' <span style="color:var(--t3);font-weight:600">#'+_esc(d.no)+'</span>':'')+'</div>';
   h+='<div style="font-weight:800;font-size:12px;white-space:nowrap">'+(+d.amount>0?_fmt(d.amount)+' ر.س':'—')+'</div></div>';
 });
 h+='</div>';
 if(sel.length<2)return h+'<div style="text-align:center;color:var(--t3);padding:14px">اختر عرضين على الأقل لعرض المقارنة.</div>';
 // المقارنة
 const withAmt=sel.filter(q=>+q.amount>0);
 const min=withAmt.length?Math.min(...withAmt.map(q=>+q.amount)):0;
 const max=withAmt.length?Math.max(...withAmt.map(q=>+q.amount)):0;
 h+='<div style="font-size:12px;font-weight:800;margin-bottom:8px">النتيجة</div><div style="display:grid;gap:8px">';
 [...sel].sort((a,b)=>(+a.amount||1e18)-(+b.amount||1e18)).forEach(q=>{
   const win=(+q.amount===min&&min>0);
   const pct=max>0&&+q.amount>0?Math.round((+q.amount/max)*100):0;
   h+='<div style="background:'+(win?'#DCFCE7':'#fff')+';border:1px solid '+(win?'#15803D':'var(--bd)')+';border-radius:11px;padding:11px 13px">';
   h+='<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><div style="font-weight:800;font-size:12.5px">'+_esc(q.supplier||q.title||'—')+(win?' <span style="background:#15803D;color:#fff;border-radius:999px;padding:1px 8px;font-size:9px">الأوفر</span>':'')+'</div>';
   h+='<div style="font-weight:800;font-size:13.5px">'+(+q.amount>0?_fmt(q.amount)+' ر.س':'بلا مبلغ')+'</div></div>';
   if(pct>0)h+='<div style="margin-top:6px;background:#EEF2F6;border-radius:6px;height:14px;overflow:hidden"><div style="height:100%;width:'+pct+'%;background:'+(win?'#15803D':'#94A3B8')+';border-radius:6px"></div></div>';
   h+='<button class="btn btn-o btn-sm" style="margin-top:7px;padding:3px 9px;font-size:10px" onclick="window.Archive.toggleCmp(\''+q.id+'\')">إزالة من المقارنة</button>';
   h+='</div>';
 });
 h+='</div>';
 if(min>0&&max>min)h+='<div style="margin-top:10px;background:#DCFCE7;border:1px solid #15803D;border-radius:10px;padding:11px 13px;font-size:12px;color:#065F46"><b>الخلاصة:</b> أوفر عرض يوفّر <b>'+_fmt(max-min)+' ر.س</b> (نحو '+Math.round(((max-min)/max)*100)+'%) مقارنة بالأعلى. تأكّد من تطابق الكميات والمواصفات والصلاحية قبل الاعتماد.</div>';
 return h;
}

/* ===================== تدقيق اكتمال الحفظ في OneDrive ===================== */
function auditCounts(){
 const docs=loadDocs().filter(d=>d.status!=='trash');
 const cloud=docs.filter(d=>d.oneDriveId).length;
 return {total:docs.length, cloud, pending:docs.length-cloud, docs};
}
function renderAudit(){
 const a=auditCounts(); const pct=a.total?Math.round((a.cloud/a.total)*100):0;
 const odOn=!!(window.OneDrive&&window.OneDrive.connected&&window.OneDrive.connected());
 let h='<div style="font-size:12px;color:var(--t2);font-weight:700;margin-bottom:10px">🛡️ تدقيق اكتمال حفظ الملفات في OneDrive</div>';
 h+='<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:9px;margin-bottom:12px">';
 h+='<div style="background:#fff;border:1px solid var(--bd);border-radius:11px;padding:12px;text-align:center"><div style="font-size:20px;font-weight:800">'+a.total+'</div><div style="font-size:10px;color:var(--t2)">إجمالي السجلات</div></div>';
 h+='<div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:11px;padding:12px;text-align:center"><div style="font-size:20px;font-weight:800;color:#15803D">'+a.cloud+'</div><div style="font-size:10px;color:#065F46">في OneDrive ✓</div></div>';
 h+='<div style="background:'+(a.pending?'#FEF2F2':'#F8FAFC')+';border:1px solid '+(a.pending?'#FCA5A5':'var(--bd)')+';border-radius:11px;padding:12px;text-align:center"><div style="font-size:20px;font-weight:800;color:'+(a.pending?'#B91C1C':'#15803D')+'">'+a.pending+'</div><div style="font-size:10px;color:var(--t2)">لم تُرفع بعد</div></div></div>';
 h+='<div style="background:#EEF2F6;border-radius:8px;height:16px;overflow:hidden;margin-bottom:5px"><div style="height:100%;width:'+pct+'%;background:#15803D"></div></div>';
 h+='<div style="font-size:11px;color:var(--t2);margin-bottom:12px">'+pct+'% من ملفاتك محفوظة في OneDrive (تُفتح من أي جهاز).</div>';
 if(a.pending>0){
   if(odOn)h+='<button class="btn btn-p" id="arc-upmiss" onclick="window.Archive.uploadMissing()" style="width:100%">☁️ رفع الـ '+a.pending+' الناقصة إلى OneDrive الآن</button>';
   else h+='<div style="background:#FEF3C7;border:1px solid #FCD34D;border-radius:9px;padding:10px;font-size:11.5px;color:#92400E">اربط OneDrive أولًا ثم اضغط «رفع الناقص».</div>';
   const pend=a.docs.filter(d=>!d.oneDriveId).slice(0,40);
   h+='<div style="margin-top:12px;font-size:11px;color:var(--t2);font-weight:700">الملفات غير المرفوعة'+(a.pending>40?' (أول 40)':'')+':</div>';
   pend.forEach(d=>{const c=CAT_BY_ID[d.cat]||{name:''};h+='<div style="font-size:11px;padding:5px 0;border-bottom:1px dashed var(--bd)">📎 '+_esc(d.title||d.fileName||'—')+' <span style="color:var(--t3)">· '+_esc(c.name)+'</span></div>';});
 }else if(a.total>0){
   h+='<div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;padding:13px;font-size:12.5px;color:#065F46;font-weight:700">✅ ممتاز — كل ملفاتك ('+a.total+') محفوظة في OneDrive وتُفتح من أي جهاز.</div>';
 }else{
   h+='<div style="text-align:center;color:var(--t3);padding:18px">لا توجد مستندات مؤرشفة بعد.</div>';
 }
 h+='<div style="font-size:10px;color:var(--t3);margin-top:10px">ℹ️ «لم تُرفع بعد» قد تشمل ملفات أُضيفت من جهاز آخر وبياناتها فقط على هذا الجهاز — شغّل الرفع من الجهاز الذي أضافها أصلًا. وشغّل التدقيق على الكمبيوتر (حيث رفعت أغلب الملفات).</div>';
 return h;
}
async function uploadMissing(){
 if(!(window.OneDrive&&window.OneDrive.connected&&window.OneDrive.connected()))return _toast('اربط OneDrive أولًا','er');
 const btn=document.getElementById('arc-upmiss'); if(btn){btn.disabled=true;btn.textContent='جاري الرفع…';}
 const docs=loadDocs(); const pend=docs.filter(d=>d.status!=='trash'&&!d.oneDriveId);
 let ok=0,fail=0,noblob=0,i=0;
 for(const d of pend){
   i++; if(btn)btn.textContent='جاري الرفع '+i+'/'+pend.length+'…';
   let blob=null; try{ if(d.fileRef)blob=await window._fileGet(d.fileRef); }catch(_){}
   if(!blob){ noblob++; continue; }
   try{ const od=await window.OneDrive.uploadFile(blob,(d.no||'')+' - '+(d.fileName||'ملف')); d.oneDriveId=od.id; d.oneDriveName=od.name; d.webUrl=od.webUrl||''; d.updatedAt=Date.now(); ok++; if(ok%10===0)saveDocs(docs); }
   catch(_){ fail++; }
 }
 saveDocs(docs); cloudSync();
 _toast('☁️ رُفع '+ok+(fail?(' • فشل '+fail):'')+(noblob?(' • '+noblob+' على جهاز آخر'):''), (fail||noblob)?'er':'ok');
 render();
}

/* ---------- تنقّل داخلي ---------- */
let _searchT=null;
function _onSearch(v){_view.q=v; _detailId=null; if(_searchT)clearTimeout(_searchT); _searchT=setTimeout(()=>{const root=document.getElementById('arc-root');if(!root)return; const box=document.getElementById('arc-search'); const pos=box?box.selectionStart:null; render(); const nb=document.getElementById('arc-search'); if(nb){nb.focus(); if(pos!=null)try{nb.setSelectionRange(pos,pos);}catch(_){}}},180);}
function _openCat(id){_gridY=window.scrollY;_view.cat=id;_view.q='';_view.mode='folders';_detailId=null;render();_scrollTo(0);}
function _back(){_view.cat=null;_view.q='';render();_scrollTo(_gridY);}
function _mode(m){_view.mode=m;_view.cat=null;_view.q='';_detailId=null;render();}
let _listY=0,_gridY=0;
function _scrollTo(y){window.scrollTo({top:y,behavior:'instant'});}
function openDetail(id){if(!_detailId)_listY=window.scrollY;_detailId=id;render();_scrollTo(0);}
function closeDetail(){_detailId=null;render();_scrollTo(_listY);}
function moveDoc(id,newCat){
 if(!CAT_BY_ID[newCat])return;
 const docs=loadDocs(); const d=docs.find(x=>x.id===id); if(!d)return;
 if(d.cat===newCat)return;
 const from=catName(d.cat);
 d.cat=newCat; d.updatedAt=Date.now(); saveDocs(docs);
 _toast('📂 نُقل إلى: '+catName(newCat)+' (كان: '+from+')','ok');
 render(); cloudSync();
}
function toggleCmp(id){const i=_cmp.indexOf(id);if(i>=0)_cmp.splice(i,1);else _cmp.push(id);render();}
function copyStd(id){const d=aggregate().find(x=>x.id===id);if(!d)return;const name=stdFilename(d);const done=()=>_toast('📋 نُسخ: '+name,'ok');try{if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(name).then(done,done);else{const ta=document.createElement('textarea');ta.value=name;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');}catch(_){}document.body.removeChild(ta);done();}}catch(_){ _toast(name,'ok'); }}

async function connectOneDrive(){
 if(!(window.OneDrive&&window.OneDrive.available&&window.OneDrive.available()))return _toast('أداة الربط لم تُحمّل بعد — أعد المحاولة بعد لحظات','er');
 try{ _toast('🔐 جاري التحويل لتسجيل دخول Microsoft...','ok'); await window.OneDrive.signIn(); }
 catch(e){ _toast('تعذّر الربط: '+(e.message||'').slice(0,60),'er'); }
}
async function disconnectOneDrive(){
 try{ await window.OneDrive.signOut(); _toast('تم فك ربط OneDrive','ok'); }catch(_){ }
 render();
}

window.Archive={ ARCHIVE_CATS, CAT_BY_ID, stats, fileHash, nextNumber, aggregate,
  render, openAdd, closeAdd, save, view, download, del, _onSearch, _openCat, _back,
  connectOneDrive, disconnectOneDrive,
  openBulk, closeBulk, saveBulk, _bulkSet, _bulkDrop,
  _mode, openDetail, closeDetail, toggleCmp, copyStd, uploadMissing, moveDoc };
window.renderArchive=render;
})();
