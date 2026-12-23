/* ============================================================================
 * نظام هدف التنمية — تكامل OneDrive (Microsoft Graph عبر MSAL)
 * يحفظ ملفات الأرشيف في OneDrive الخاص بالمستخدم ويتيح فتحها من أي جهاز.
 * - تسجيل الدخول عبر نافذة Microsoft الرسمية (لا نرى كلمة السر إطلاقًا).
 * - التوكن يُخزّن محليًا ويتجدّد تلقائيًا؛ الملفات تُرفع لمجلد مخصّص.
 * ========================================================================== */
(function(){
'use strict';

const CLIENT_ID='81be4cda-3dbb-4994-ae36-356b0dc4ad21';
const REDIRECT='https://rakanabw52-collab.github.io/tanmiya-app/';
const AUTHORITY='https://login.microsoftonline.com/common';
const SCOPES=['User.Read','Files.ReadWrite'];
const FOLDER='أرشيف هدف التنمية';
const GRAPH='https://graph.microsoft.com/v1.0';

let _msal=null, _account=null, _initPromise=null, _folderOk=false;

function available(){ return typeof msal!=='undefined'; }

function init(){
 if(_initPromise)return _initPromise;
 _initPromise=(async()=>{
   if(!available())throw new Error('مكتبة تسجيل الدخول (MSAL) غير محمّلة');
   _msal=new msal.PublicClientApplication({
     auth:{ clientId:CLIENT_ID, authority:AUTHORITY, redirectUri:REDIRECT },
     cache:{ cacheLocation:'localStorage', storeAuthStateInCookie:false }
   });
   await _msal.initialize();
   let resp=null; try{ resp=await _msal.handleRedirectPromise(); }catch(_){}
   if(resp&&resp.account){ _account=resp.account; }
   else{ const a=_msal.getAllAccounts(); if(a&&a.length)_account=a[0]; }
   return _msal;
 })();
 return _initPromise;
}

function connected(){ return !!_account; }
function account(){ return _account; }
function accountName(){ return _account?(_account.username||_account.name||''):''; }

async function signIn(){
 await init();
 // إعادة توجيه (أكثر موثوقية على الجوال من النافذة المنبثقة التي تسبّب server_error)
 try{ localStorage.setItem('hd-arc-od-pending','1'); }catch(_){}
 _folderOk=false;
 await _msal.loginRedirect({ scopes:SCOPES, prompt:'select_account' });
 // الصفحة تنتقل لمايكروسوفت ثم ترجع؛ لا تكملة هنا
}
async function signOut(){
 await init();
 _account=null; _folderOk=false;
 try{ if(typeof _msal.clearCache==='function')await _msal.clearCache(); }catch(_){ }
}
async function token(){
 await init();
 if(!_account){ const a=_msal.getAllAccounts(); if(a&&a.length)_account=a[0]; }
 if(!_account)throw new Error('غير مسجّل الدخول في OneDrive');
 // تجديد صامت فقط (بلا إعادة توجيه مفاجئة تُجمّد العملية). عند الفشل: يُطلب إعادة الربط يدويًا.
 const r=await _msal.acquireTokenSilent({ scopes:SCOPES, account:_account });
 return r.accessToken;
}

// fetch بمهلة زمنية حتى لا تتجمّد العملية عند تعذّر الشبكة
function _fetchT(url,opts,ms){
 const ctl=new AbortController();
 const t=setTimeout(()=>{try{ctl.abort();}catch(_){}},ms||45000);
 return fetch(url,Object.assign({},opts,{signal:ctl.signal})).finally(()=>clearTimeout(t));
}

async function ensureFolder(tok){
 if(_folderOk)return;
 try{
   const res=await _fetchT(GRAPH+'/me/drive/root/children',{method:'POST',
     headers:{'Authorization':'Bearer '+tok,'Content-Type':'application/json'},
     body:JSON.stringify({name:FOLDER,folder:{},'@microsoft.graph.conflictBehavior':'fail'})},20000);
   if(res.ok||res.status===409)_folderOk=true;
 }catch(_){ /* الرفع بالمسار ينشئ المجلد تلقائيًا كخطة بديلة */ }
}

async function uploadFile(blob,fileName){
 const tok=await token();
 await ensureFolder(tok);
 const safe=String(fileName||'ملف').replace(/[\\/:*?"<>|#%]+/g,'_').slice(0,120);
 const path=encodeURIComponent(FOLDER)+'/'+encodeURIComponent(safe);
 const url=GRAPH+'/me/drive/root:/'+path+':/content?@microsoft.graph.conflictBehavior=rename';
 const res=await _fetchT(url,{method:'PUT',
   headers:{'Authorization':'Bearer '+tok,'Content-Type':blob.type||'application/octet-stream'},
   body:blob},90000);
 if(!res.ok){ const t=await res.text().catch(()=>''); throw new Error('فشل الرفع ('+res.status+') '+t.slice(0,100)); }
 const it=await res.json();
 return { id:it.id, name:it.name, webUrl:it.webUrl, size:it.size };
}

async function downloadFile(itemId){
 const tok=await token();
 const res=await _fetchT(GRAPH+'/me/drive/items/'+encodeURIComponent(itemId)+'/content',{headers:{'Authorization':'Bearer '+tok}},90000);
 if(!res.ok)throw new Error('تعذّر تحميل الملف من OneDrive ('+res.status+')');
 return await res.blob();
}

window.OneDrive={ available, init, signIn, signOut, token, connected, account, accountName, uploadFile, downloadFile, CLIENT_ID, FOLDER };
window.HD_ONEDRIVE_CLIENT_ID=CLIENT_ID;

// استعادة الجلسة مبكرًا + معالجة العودة من إعادة التوجيه
if(available()){
 init().then(()=>{
   let pend=null; try{ pend=localStorage.getItem('hd-arc-od-pending'); }catch(_){}
   if(pend){
     try{ localStorage.removeItem('hd-arc-od-pending'); }catch(_){}
     if(connected()){
       if(window.toast)window.toast('✅ تم ربط OneDrive','ok');
       if(typeof window.goTab==='function'){ try{ window.goTab('arc'); }catch(_){} }
     }else if(window.toast){ window.toast('لم يكتمل ربط OneDrive — حاول مرة أخرى','er'); }
   }
   if(window.Archive&&typeof window.Archive.render==='function'&&document.getElementById('arc-root'))window.Archive.render();
 }).catch(()=>{});
}
})();
