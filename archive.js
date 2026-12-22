/* ============================================================================
 * نظام هدف التنمية — وحدة أرشيف المستندات الإلكتروني (المرحلة الأولى — أساس)
 * فرع تجريبي: feature/document-archive — لا يُنشر على الإنتاج إلا بعد الاعتماد.
 *
 * مبدأ التصميم: طبقة تخزين مجرّدة (ArchiveStore) بخلفيات قابلة للتبديل
 *   - 'onedrive'  : Microsoft Graph (يحتاج Client ID من تسجيل تطبيق Azure)
 *   - 'local'     : IndexedDB (نفس آلية النظام الحالية — احتياطي ويعمل دون إعداد)
 * الملفات لا تُخزَّن في قاعدة البيانات؛ تُحفظ بايتاتها في الخلفية، وتبقى
 * البيانات الوصفية فقط في الجداول/الكائنات.
 * ========================================================================== */
(function(){
'use strict';

// ---- التصنيفات الـ23 (أقسام/فلاتر داخل الأرشيف) ----
const ARCHIVE_CATS=[
 {id:'dashboard', no:'01', name:'لوحة متابعة الأرشيف', icon:'📊', color:'#2771ab'},
 {id:'incoming',  no:'02', name:'المستندات الواردة',   icon:'📥', color:'#0891B2'},
 {id:'official',  no:'03', name:'المستندات الرسمية',   icon:'🏛️', color:'#7C3AED'},
 {id:'sup_quote', no:'04', name:'عروض أسعار الموردين', icon:'🧾', color:'#0EA5E9', prefix:'QT'},
 {id:'cust_quote',no:'05', name:'عروض الأسعار للعملاء',icon:'📤', color:'#2563EB', prefix:'QT'},
 {id:'po',        no:'06', name:'أوامر الشراء',        icon:'🛒', color:'#CA8A04', prefix:'PO'},
 {id:'pinv',      no:'07', name:'فواتير المشتريات',    icon:'📑', color:'#DC2626', prefix:'PINV'},
 {id:'sinv',      no:'08', name:'فواتير المبيعات',     icon:'💵', color:'#15803D', prefix:'SINV'},
 {id:'contract',  no:'09', name:'العقود والاتفاقيات',  icon:'📜', color:'#92400E', prefix:'CON'},
 {id:'proj_doc',  no:'10', name:'مستندات المشاريع',    icon:'🗂️', color:'#475569'},
 {id:'drawings',  no:'11', name:'المخططات وجداول الكميات', icon:'📐', color:'#8B5CF6'},
 {id:'claim',     no:'12', name:'المستخلصات والدفعات', icon:'🧮', color:'#059669'},
 {id:'transfer',  no:'13', name:'الحوالات البنكية',    icon:'🏦', color:'#15803D', prefix:'TRF'},
 {id:'expense',   no:'14', name:'المصروفات والإيصالات',icon:'🧷', color:'#F59E0B'},
 {id:'coc',       no:'15', name:'شهادات الإنجاز والاستلام', icon:'✅', color:'#16A34A', prefix:'COC'},
 {id:'inspection',no:'16', name:'تقارير الفحص والاختبارات', icon:'🔬', color:'#0D9488', prefix:'INS'},
 {id:'letters',   no:'17', name:'المراسلات والخطابات', icon:'✉️', color:'#1D4ED8'},
 {id:'tax',       no:'18', name:'المستندات الضريبية والزكوية', icon:'🧾', color:'#B45309'},
 {id:'equipment', no:'19', name:'المعدات والآليات',    icon:'🚜', color:'#C2410C'},
 {id:'prequal',   no:'20', name:'ملفات التأهيل والتسجيل', icon:'📋', color:'#6D28D9'},
 {id:'photos',    no:'21', name:'صور المشاريع',        icon:'📷', color:'#DB2777'},
 {id:'other',     no:'22', name:'مستندات أخرى',        icon:'📦', color:'#64748B'},
 {id:'trash',     no:'23', name:'سلة المحذوفات',       icon:'🗑️', color:'#9CA3AF'}
];
const CAT_BY_ID={}; ARCHIVE_CATS.forEach(c=>CAT_BY_ID[c.id]=c);

// ---- أدوات مساعدة آمنة ----
const _arr=v=>Array.isArray(v)?v:[];
const _N=v=>+v||0;
const _today=()=>new Date();
const _daysTo=d=>{if(!d)return null;const t=new Date(d);if(isNaN(t))return null;return Math.ceil((t-_today())/86400000);};
const _invs=()=>_arr(window.invs);
const _projs=()=>_arr(window.projs);
const _lets=()=>_arr(window.lets);
const _ops=k=>_arr((window.opsData||{})[k]);

// ---- إحصائيات لوحة المتابعة من البيانات الحالية (مستقلة عن التخزين) ----
function archiveStats(){
 const projs=_projs();
 // كل المرفقات الحالية مجمّعة من المشاريع
 let allAtt=[];
 projs.forEach(p=>_arr(p.attachments).forEach(a=>allAtt.push({...a,projectId:p.id})));
 const now=_today(), ym=now.toISOString().slice(0,7);
 const addedThisMonth=allAtt.filter(a=>{
   const t=a.createdAt?new Date(a.createdAt):(a.date?new Date(a.date):null);
   return t&&!isNaN(t)&&t.toISOString().slice(0,7)===ym;
 }).length;
 // فواتير بدون مرفقات (نقص توثيق)
 const invNoAtt=_invs().filter(i=>i&&i.status!=='cancelled'&&!(i.attachments&&i.attachments.length)).length;
 // مشاريع ناقصة المستندات (لا مرفقات)
 const projNoDocs=projs.filter(p=>!_arr(p.attachments).length).length;
 // عروض الأسعار (الخطابات من نوع عرض سعر) السارية/المنتهية — من lets إن توفرت صلاحية
 let quotesValid=0, quotesExpired=0;
 _lets().forEach(l=>{
   const dte=l.validUntil||l.valid_until;
   const dd=_daysTo(dte);
   if(dd==null)return; if(dd>=0)quotesValid++; else quotesExpired++;
 });
 return {
   total: allAtt.length,
   addedThisMonth,
   unclassified: 0,            // يُحسب لاحقًا بعد ربط جدول المستندات
   missingData: 0,
   possibleDuplicates: 0,      // يُحسب عبر بصمة SHA-256 بعد طبقة التخزين
   quotesValid, quotesExpired,
   certsExpiringSoon: 0,
   invoicesNoAttachment: invNoAtt,
   projectsMissingDocs: projNoDocs,
   lastBackup: (function(){try{const t=+localStorage.getItem('hd-last-sync-ok');return t?new Date(t).toLocaleString('ar-SA'):'—';}catch(_){return '—';}})()
 };
}

// ---- بصمة الملف (SHA-256) لكشف التكرار — المستوى الأول ----
async function fileHash(blob){
 try{
   const buf=await blob.arrayBuffer();
   const h=await crypto.subtle.digest('SHA-256',buf);
   return [...new Uint8Array(h)].map(b=>b.toString(16).padStart(2,'0')).join('');
 }catch(_){return '';}
}

// ---- طبقة التخزين المجرّدة (الخلفية الفعلية تُضاف في الخطوة التالية) ----
const ArchiveStore={
 backend:(function(){try{return localStorage.getItem('hd-archive-backend')||'local';}catch(_){return 'local';}})(),
 setBackend(b){this.backend=b;try{localStorage.setItem('hd-archive-backend',b);}catch(_){}},
 // واجهة موحّدة — تُنفَّذ خلفية OneDrive بعد توفّر Client ID من Azure
 async put(/*ref, blob, meta*/){throw Error('طبقة تخزين الملفات لم تُفعَّل بعد — بانتظار إعداد OneDrive (Client ID)');},
 async getUrl(/*ref*/){throw Error('طبقة تخزين الملفات لم تُفعَّل بعد');},
 async remove(/*ref*/){throw Error('طبقة تخزين الملفات لم تُفعَّل بعد');},
 ready(){return this.backend==='local' || !!(window.HD_ONEDRIVE_CLIENT_ID);}
};

// ---- تسمية الرقم الداخلي للمستند (يمنع التكرار بدمج الطابع الزمني) ----
function archiveNumber(catId){
 const c=CAT_BY_ID[catId]; const pre=(c&&c.prefix)||'DOC';
 const yr=new Date().getFullYear();
 // التسلسل النهائي يُحسم من قاعدة البيانات؛ هذا مبدئي للعرض
 const seq=String((Date.now()%100000)).padStart(4,'0');
 return pre+'-'+yr+'-'+seq;
}

// كشف الوحدة للعالم (الواجهة تُبنى في الخطوة التالية)
window.Archive={ ARCHIVE_CATS, CAT_BY_ID, archiveStats, fileHash, ArchiveStore, archiveNumber };
})();
