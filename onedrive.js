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
   try{ await _msal.handleRedirectPromise(); }catch(_){}
   const a=_msal.getAllAccounts(); if(a&&a.length)_account=a[0];
   return _msal;
 })();
 return _initPromise;
}

function connected(){ return !!_account; }
function account(){ return _account; }
function accountName(){ return _account?(_account.username||_account.name||''):''; }

async function signIn(){
 await init();
 const res=await _msal.loginPopup({ scopes:SCOPES, prompt:'select_account' });
 _account=(res&&res.account)||(_msal.getAllAccounts()[0]||null);
 _folderOk=false;
 return _account;
}
async function signOut(){
 await init();
 const a=_account; _account=null; _folderOk=false;
 if(a){ try{ await _msal.logoutPopup({ account:a, mainWindowRedirectUri:REDIRECT }); }catch(_){ } }
}
async function token(){
 await init();
 if(!_account){ const a=_msal.getAllAccounts(); if(a&&a.length)_account=a[0]; }
 if(!_account)throw new Error('غير مسجّل الدخول في OneDrive');
 try{ const r=await _msal.acquireTokenSilent({ scopes:SCOPES, account:_account }); return r.accessToken; }
 catch(_){ const r=await _msal.acquireTokenPopup({ scopes:SCOPES, account:_account }); _account=r.account||_account; return r.accessToken; }
}

async function ensureFolder(tok){
 if(_folderOk)return;
 try{
   const res=await fetch(GRAPH+'/me/drive/root/children',{method:'POST',
     headers:{'Authorization':'Bearer '+tok,'Content-Type':'application/json'},
     body:JSON.stringify({name:FOLDER,folder:{},'@microsoft.graph.conflictBehavior':'fail'})});
   // 201 أُنشئ، 409 موجود مسبقًا — كلاهما مقبول
   if(res.ok||res.status===409)_folderOk=true;
 }catch(_){ /* الرفع بالمسار ينشئ المجلد تلقائيًا كخطة بديلة */ }
}

async function uploadFile(blob,fileName){
 const tok=await token();
 await ensureFolder(tok);
 const safe=String(fileName||'ملف').replace(/[\\/:*?"<>|#%]+/g,'_').slice(0,120);
 const path=encodeURIComponent(FOLDER)+'/'+encodeURIComponent(safe);
 const url=GRAPH+'/me/drive/root:/'+path+':/content?@microsoft.graph.conflictBehavior=rename';
 const res=await fetch(url,{method:'PUT',
   headers:{'Authorization':'Bearer '+tok,'Content-Type':blob.type||'application/octet-stream'},
   body:blob});
 if(!res.ok){ const t=await res.text().catch(()=>''); throw new Error('فشل الرفع ('+res.status+') '+t.slice(0,100)); }
 const it=await res.json();
 return { id:it.id, name:it.name, webUrl:it.webUrl, size:it.size };
}

async function downloadFile(itemId){
 const tok=await token();
 const res=await fetch(GRAPH+'/me/drive/items/'+encodeURIComponent(itemId)+'/content',{headers:{'Authorization':'Bearer '+tok}});
 if(!res.ok)throw new Error('تعذّر تحميل الملف من OneDrive ('+res.status+')');
 return await res.blob();
}

window.OneDrive={ available, init, signIn, signOut, token, connected, account, accountName, uploadFile, downloadFile, CLIENT_ID, FOLDER };
window.HD_ONEDRIVE_CLIENT_ID=CLIENT_ID;

// استعادة الجلسة المحفوظة مبكرًا، ثم إعادة رسم الأرشيف إن كان مفتوحًا
if(available()){
 init().then(()=>{ if(window.Archive&&typeof window.Archive.render==='function'&&document.getElementById('arc-root'))window.Archive.render(); }).catch(()=>{});
}
})();
