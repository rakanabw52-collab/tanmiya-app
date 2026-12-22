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
const _projName=id=>{const p=_arr(window.projs).find(x=>x.id===id);return p?p.name:'';};
const _invs=()=>_arr(window.invs);
const _projs=()=>_arr(window.projs);
const _lets=()=>_arr(window.lets);
const _today=()=>new Date();
const _daysTo=d=>{if(!d)return null;const t=new Date(d);if(isNaN(t))return null;return Math.ceil((t-_today())/86400000);};

/* ---------- تخزين البيانات الوصفية (محلي فقط في المرحلة التجريبية) ---------- */
const META_KEY='hd-archive-docs-v1';
function loadDocs(){try{return JSON.parse(localStorage.getItem(META_KEY)||'[]');}catch(_){return [];}}
function saveDocs(a){try{localStorage.setItem(META_KEY,JSON.stringify(a));return true;}catch(e){_toast('تعذّر الحفظ المحلي: '+(e.message||'').slice(0,50),'er');return false;}}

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
 // عروض أسعار (خطابات) سارية/منتهية
 let qValid=0,qExp=0;
 _lets().forEach(l=>{const dd=_daysTo(l.validUntil||l.valid_until);if(dd==null)return;dd>=0?qValid++:qExp++;});
 let lastBackup='—';try{const t=+localStorage.getItem('hd-last-sync-ok');if(t)lastBackup=new Date(t).toLocaleString('en-GB');}catch(_){}
 return {total:all.length,addedThisMonth,dups,invNoAtt,projNoDocs,qValid,qExp,lastBackup};
}

/* ---------- بصمة SHA-256 ---------- */
async function fileHash(blob){
 try{const buf=await blob.arrayBuffer();const h=await crypto.subtle.digest('SHA-256',buf);
   return [...new Uint8Array(h)].map(b=>b.toString(16).padStart(2,'0')).join('');}catch(_){return '';}
}

/* ---------- ترقيم تلقائي للمستند ---------- */
function nextNumber(catId){
 const c=CAT_BY_ID[catId]; const pre=(c&&c.prefix)||'DOC'; const yr=new Date().getFullYear();
 const existing=loadDocs().filter(d=>d.cat===catId&&d.no&&d.no.indexOf(pre+'-'+yr)===0);
 let max=0; existing.forEach(d=>{const m=/(\d+)$/.exec(d.no||'');if(m)max=Math.max(max,+m[1]);});
 return pre+'-'+yr+'-'+String(max+1).padStart(4,'0');
}

/* ========================================================================== */
/*  الواجهة                                                                    */
/* ========================================================================== */
let _view={cat:null,q:''};
let _pending=null; // {blob,mime,name,size,hash}

function render(){
 const root=document.getElementById('arc-root'); if(!root)return;
 const s=stats();
 const card=(icon,label,val,color,warn)=>
   '<div style="background:#fff;border:1px solid var(--bd);border-radius:12px;padding:12px;text-align:center;'+(warn?'border-right:3px solid '+color:'')+'">'+
   '<div style="font-size:22px;line-height:1">'+icon+'</div>'+
   '<div style="font-size:21px;font-weight:800;color:'+color+';margin:3px 0">'+val+'</div>'+
   '<div style="font-size:10.5px;color:var(--t2);font-weight:600">'+label+'</div></div>';
 let h='';
 // شريط المرحلة التجريبية
 h+='<div style="background:#FEF3C7;border:1px solid #FCD34D;border-radius:10px;padding:9px 12px;margin-bottom:12px;font-size:11.5px;color:#92400E;font-weight:600">🧪 نسخة تجريبية من الأرشيف — البيانات تُحفظ على هذا الجهاز فقط ولا تؤثر على النظام الرسمي. سيتم ربطها بالسحابة/OneDrive بعد اعتمادك.</div>';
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
 // بحث
 h+='<div style="display:flex;gap:8px;margin-bottom:12px">';
 h+='<input id="arc-search" type="search" placeholder="🔍 ابحث في كل المستندات (الاسم/المورد/الرقم/الملاحظات)..." value="'+_esc(_view.q)+'" oninput="window.Archive._onSearch(this.value)" style="flex:1;padding:10px 12px;border:1px solid var(--bd);border-radius:10px;font-family:Cairo,sans-serif;font-size:12.5px">';
 h+='<button class="btn btn-p btn-sm" onclick="window.Archive.openAdd()" style="white-space:nowrap">➕ إضافة مستند</button>';
 h+='</div>';
 if(_view.q){ h+=renderResults(_view.q); }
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
 h+='<div style="display:flex;gap:5px;margin-top:7px">';
 if(d.fileRef){
   h+='<button class="btn btn-s btn-sm" onclick="window.Archive.view(\''+d.id+'\')" style="flex:1;padding:5px;font-size:11px">👁️ عرض</button>';
   h+='<button class="btn btn-o btn-sm" onclick="window.Archive.download(\''+d.id+'\')" style="flex:1;padding:5px;font-size:11px">⬇️ تنزيل</button>';
 }
 if(d.source==='archive')
   h+='<button class="btn btn-d btn-sm" onclick="window.Archive.del(\''+d.id+'\')" style="flex:1;padding:5px;font-size:11px">🗑️ حذف</button>';
 h+='</div></div>';
 return h;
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
 '<label style="font-size:11.5px;font-weight:700">ملاحظات<textarea id="arc-notes" rows="2" style="width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;margin-top:3px;font-family:Cairo,sans-serif"></textarea></label>'+
 '<label class="btn btn-o" style="text-align:center;cursor:pointer;padding:11px"><span id="arc-file-lbl">📎 اختر ملف (حد أقصى 10 ميجا)</span><input id="arc-file" type="file" style="display:none"></label>'+
 '<div id="arc-file-status" style="font-size:11.5px;text-align:center"></div>'+
 '</div>'+
 '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn btn-o" style="flex:1" onclick="window.Archive.closeAdd()">إلغاء</button><button class="btn btn-p" style="flex:1" onclick="window.Archive.save()">💾 حفظ</button></div>'+
 '</div>';
 document.body.appendChild(mb);
 mb.querySelector('#arc-file').addEventListener('change',onFile);
}

async function onFile(e){
 const f=e.target.files[0]; if(!f)return;
 const status=document.getElementById('arc-file-status'), lbl=document.getElementById('arc-file-lbl');
 if(f.size>10*1024*1024){status.innerHTML='❌ الحجم '+(f.size/1024/1024).toFixed(1)+' MB أكبر من 10 ميجا';status.style.color='#B91C1C';_pending=null;return;}
 const hash=await fileHash(f);
 // كشف تكرار (المستوى الأول: بصمة مطابقة)
 const dup=aggregate().find(d=>d.hash&&d.hash===hash);
 _pending={blob:f,mime:f.type||'application/octet-stream',name:f.name,size:f.size,hash};
 const sizeKB=f.size/1024, sizeTxt=sizeKB>1024?(sizeKB/1024).toFixed(1)+' MB':Math.round(sizeKB)+' KB';
 status.innerHTML='✅ جاهز: '+_esc(f.name)+' ('+sizeTxt+')'+(dup?'<br><span style="color:#B45309">⚠️ ملف مطابق موجود مسبقًا: '+_esc(dup.title||dup.fileName||'')+'</span>':'');
 status.style.color=dup?'#B45309':'#15803D';
 lbl.textContent='📎 تغيير الملف';
 const ti=document.getElementById('arc-title'); if(!ti.value)ti.value=f.name.replace(/\.[^.]+$/,'');
}

function openAdd(catId){
 ensureModal();
 if(catId)document.getElementById('arc-cat').value=catId;
 document.getElementById('arc-title').value='';
 document.getElementById('arc-date').value=new Date().toISOString().slice(0,10);
 document.getElementById('arc-amt').value='';
 document.getElementById('arc-supplier').value='';
 document.getElementById('arc-notes').value='';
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
 const fileRef=(window._newFileRef?window._newFileRef():'f_'+Date.now()+'_'+Math.random().toString(36).slice(2,10));
 _toast('💾 جاري الحفظ...','ok');
 try{ await window._filePut(fileRef,_pending.blob); }
 catch(e){ return _toast('فشل حفظ الملف: '+(e.message||'').slice(0,60),'er'); }
 const doc={
   id:(window.uid?window.uid('doc'):'doc_'+Date.now()),
   no:nextNumber(cat), cat, title,
   date:document.getElementById('arc-date').value||new Date().toISOString().slice(0,10),
   amount:(window.toNum?window.toNum(document.getElementById('arc-amt').value):parseFloat(document.getElementById('arc-amt').value)||0),
   supplier:document.getElementById('arc-supplier').value.trim(),
   project:document.getElementById('arc-proj').value||'',
   notes:document.getElementById('arc-notes').value.trim(),
   fileRef, fileMime:_pending.mime, fileName:_pending.name, fileSize:_pending.size,
   hash:_pending.hash, status:'active', createdAt:Date.now()
 };
 const docs=loadDocs(); docs.unshift(doc);
 if(!saveDocs(docs)){ try{await window._fileDel(fileRef);}catch(_){ } return; }
 _toast('✅ تمت إضافة المستند ('+doc.no+')','ok');
 closeAdd(); render();
}

async function view(id){
 const d=aggregate().find(x=>x.id===id); if(!d||!d.fileRef)return _toast('الملف غير موجود','er');
 _toast('⏳ جاري فتح الملف...','ok');
 try{
   const blob=await window._fileGet(d.fileRef);
   if(!blob)return _toast('الملف غير موجود على هذا الجهاز','er');
   const url=URL.createObjectURL(blob); window.open(url,'_blank');
   setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(e){_toast('تعذّر الفتح: '+(e.message||'').slice(0,50),'er');}
}
async function download(id){
 const d=aggregate().find(x=>x.id===id); if(!d||!d.fileRef)return _toast('الملف غير موجود','er');
 try{
   const blob=await window._fileGet(d.fileRef);
   if(!blob)return _toast('الملف غير موجود على هذا الجهاز','er');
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
 d.status='trash'; d.trashedAt=Date.now(); saveDocs(docs);
 _toast('🗑️ نُقل لسلة المحذوفات','ok'); render();
}

/* ---------- تنقّل داخلي ---------- */
let _searchT=null;
function _onSearch(v){_view.q=v; if(_searchT)clearTimeout(_searchT); _searchT=setTimeout(()=>{const root=document.getElementById('arc-root');if(!root)return; const box=document.getElementById('arc-search'); const pos=box?box.selectionStart:null; render(); const nb=document.getElementById('arc-search'); if(nb){nb.focus(); if(pos!=null)try{nb.setSelectionRange(pos,pos);}catch(_){}}},180);}
function _openCat(id){_view.cat=id;_view.q='';render();}
function _back(){_view.cat=null;_view.q='';render();}

window.Archive={ ARCHIVE_CATS, CAT_BY_ID, stats, fileHash, nextNumber, aggregate,
  render, openAdd, closeAdd, save, view, download, del, _onSearch, _openCat, _back };
window.renderArchive=render;
})();
