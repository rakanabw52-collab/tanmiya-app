"""Bulk upload opens an indexed pack, files each entry under its project, and leaves other zips untouched (synthetic data)."""
import http.server,io,json,os,sys,threading,zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright
os.chdir(Path(__file__).resolve().parents[1])
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Quiet)
threading.Thread(target=server.serve_forever,daemon=True).start()
def pack(method,index=True,rows=None):
 out=io.BytesIO()
 with zipfile.ZipFile(out,'w',method) as z:
  z.writestr('محضر تجريبي.txt','نص تجريبي '*50);z.writestr('فاتورة.txt','فاتورة تجريبية')
  if index:z.writestr('archive-manifest.json',json.dumps(rows or [
   {'file':'محضر تجريبي.txt','mime':'text/plain','title':'محضر <b>تجريبي</b>','cat':'coc','date':'2024-03-16','amount':0,'project':'p1'},
   {'file':'فاتورة.txt','mime':'text/plain','title':'فاتورة تجريبية','cat':'not-a-category','date':'bad','amount':125.5,'project':'missing'}],ensure_ascii=False))
 return {'name':'pack.zip','mimeType':'application/zip','buffer':out.getvalue()}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium' if os.path.exists('/usr/bin/chromium') else '/opt/pw-browsers/chromium',args=['--no-sandbox'])
 context=b.new_context(service_workers='block');context.route('https://**',lambda r:r.abort())
 page=context.new_page();page.goto(f'http://127.0.0.1:{server.server_port}/index.html');page.wait_for_function('window.Archive&&typeof projs!=="undefined"');page.wait_for_timeout(800)
 page.evaluate('''()=>{_cloudOn=false;cloudPush=async()=>true;projs=[{id:'p1',name:'مشروع تجريبي',status:'done'}]}''')
 def pick(f):
  page.evaluate('()=>{const l=document.querySelector("#arc-bulk-list");if(l)l.innerHTML=""}')
  with page.expect_file_chooser() as c:page.evaluate('Archive.openBulk()')
  c.value.set_files(f)
 docs=lambda:page.evaluate('Archive.aggregate().map(d=>({title:d.title,cat:d.cat,project:d.project,date:d.date,amount:d.amount,file:d.fileName,size:d.fileSize,hash:d.hash}))')
 done='document.querySelectorAll("#arc-bulk-list select").length===%d&&!document.querySelector("#arc-bulk-head").textContent.includes("يقرأ")'
 for method in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED):
  pick(pack(method));page.wait_for_function(done%2);assert page.locator('#arc-bulk-list b').count()==0
  if method==zipfile.ZIP_STORED:
   page.evaluate('Archive.saveBulk()');page.wait_for_function('Archive.aggregate().length===2')
  else:
   assert page.locator('#arc-bulk-list').inner_text().count('مكرر محتمل')==2;page.evaluate('Archive.closeBulk()')
 got={d['file']:d for d in docs()}
 a,c=got['محضر تجريبي.txt'],got['فاتورة.txt']
 assert (a['cat'],a['project'],a['date'])==('coc','p1','2024-03-16') and a['title']=='محضر <b>تجريبي</b>' and len(a['hash'])==64,a
 assert (c['cat'],c['project'],c['amount'])==('incoming','',125.5),c
 # A zip without an index stays one file, as before.
 pick(pack(zipfile.ZIP_DEFLATED,index=False));page.wait_for_function(done%1);page.evaluate('Archive.saveBulk()');page.wait_for_function('Archive.aggregate().length===3')
 assert 'pack.zip' in {d['file'] for d in docs()}
 # A broken index stores nothing.
 pick(pack(zipfile.ZIP_STORED,rows=[{'file':'غير موجود.pdf','title':'x','cat':'coc'}]));page.wait_for_timeout(500);assert len(docs())==3
 if len(sys.argv)>1:
  pick(sys.argv[1]);page.wait_for_function(done%36,timeout=60000);page.evaluate('Archive.saveBulk()');page.wait_for_function('Archive.aggregate().length===39',timeout=60000)
  from collections import Counter
  page.evaluate('0');d=docs();print(Counter(x['cat'] for x in d),max(x['size'] for x in d))
 print('PASS indexed pack filed by project and category, duplicates flagged, plain zip and broken index handled');b.close()
server.shutdown()
