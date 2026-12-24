// Service Worker - نظام هدف التنمية (إصدار 1194 - تحديث)
const CACHE_NAME = 'hadaf-1194';
const ASSETS = [
  './','./index.html','./manifest.json',
  './icon-192.png','./icon-512.png','./apple-touch-icon.png','./brand-logo.png',
  './apple-touch-icon-120.png','./apple-touch-icon-152.png','./apple-touch-icon-167.png',
  './purchase-classification.js','./purchase-classification-save.js','./invoice-allocations.js','./invoice-allocation-save.js','./invoice-vat-adjustments.js','./data-quality.js','./invoice-vat-review.js','./project-closeout.js','./purchase-payments.js','./ops.css','./ops.js','./integrate.js','./settings.js','./archive.js','./onedrive.js','./financial-statements.js'
];

self.addEventListener('install',e=>e.waitUntil(
  caches.open(CACHE_NAME)
    .then(c=>Promise.allSettled(ASSETS.map(u=>c.add(u).catch(()=>null))))
    .then(()=>self.skipWaiting())
));

self.addEventListener('activate',e=>e.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k!==CACHE_NAME).map(k=>caches.delete(k)));
  await self.clients.claim();
  // ملاحظة: أُزيل إعادة التحميل القسري (c.navigate) لأنه كان يسبّب حلقة
  // إعادة تحميل وتذبذب بين الإصدارات أثناء انتشار CDN. التحديث يصل عبر
  // الجلب الشبكي (network-first) وشريط «تتوفّر نسخة جديدة».
})()));

function upgradeHtml(text){
  // تمرير مباشر دون فرض رقم الإصدار. كان الفرض يُبقي رقم الصفحة ثابتاً
  // بينما يقرأ فاحص التحديث الرقم الحقيقي من الخادم، فينشأ اختلاف دائم
  // يجعل رسالة «تتوفّر نسخة جديدة» تتكرر بلا توقف. التمرير المباشر يوقفها.
  return text||'';
}

async function htmlResponse(r){
  if(!r)return r;
  try{
    const txt=upgradeHtml(await r.text());
    const h=new Headers(r.headers);
    h.set('content-type','text/html; charset=utf-8');
    h.set('cache-control','no-store, max-age=0, must-revalidate');
    h.delete('content-length');
    return new Response(txt,{status:r.status,statusText:r.statusText,headers:h});
  }catch(_){return r;}
}

self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  const url=e.request.url;
  if(!url.startsWith('http'))return;
  if(url.includes('api.anthropic.com')||url.includes('supabase.co')||url.includes('supabase.in'))return;
  // OneDrive/Microsoft: لا نعترض أو نخزّن طلبات المصادقة أو محتوى الملفات الخاص
  if(url.includes('graph.microsoft.com')||url.includes('login.microsoftonline.com')||url.includes('login.live.com')||url.includes('msftauth.net')||url.includes('sharepoint.com')||url.includes('onedrive.live.com')||url.includes('.sharepointonline.com'))return;
  // روابط فحص التحديث (?_u=…) فريدة في كل مرة؛ عدم تجاهلها كان يخزّن نسخة index.html
  // بمفتاح مختلف في كل فحص فيتضخّم الكاش بلا حدود حتى يمتلئ ويُطرد تخزين الموقع (ومعه المرفقات).
  if(url.includes('_u=')){e.respondWith(fetch(e.request,{cache:'no-store'}));return;}
  const isHTML=e.request.headers.get('accept')?.includes('text/html');
  if(isHTML){
    e.respondWith((async()=>{
      try{
        const r=await fetch(e.request,{cache:'no-store'});
        const out=await htmlResponse(r);
        if(out&&out.ok)caches.open(CACHE_NAME).then(c=>c.put(e.request,out.clone()).catch(()=>{}));
        return out;
      }catch(_){
        const cached=await caches.match(e.request)||await caches.match('./index.html');
        return htmlResponse(cached);
      }
    })());
    return;
  }
  e.respondWith(fetch(e.request,{cache:'no-store'}).then(r=>{
    if(r&&r.ok)caches.open(CACHE_NAME).then(c=>c.put(e.request,r.clone()).catch(()=>{}));
    return r;
  }).catch(()=>caches.match(e.request)));
});

self.addEventListener('message',e=>{if(e.data?.type==='SKIP_WAITING')self.skipWaiting();});
console.log('✓ هدف التنمية إصدار 1194 — تحديث إجباري + إعدادات مرتبة');
