"""Five statements balance, reconcile to the bank and never double count (synthetic data only)."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
script = r'''
const assert=require('node:assert/strict');require('./financial-statements.js');
const projs=[{id:'a',name:'أ',status:'done',contractValue:1000,paidAmount:1150},
 {id:'b',name:'ب',status:'done',contractValue:2000,paidAmount:0,siteExpensesTotal:460,siteExpensesVAT:60,siteVATRecoverable:true,siteExpensesDate:'2025-03-01'},
 {id:'s',name:'دراسة',status:'study',contractValue:9999}];
const year={a:2024,b:2025,s:2025};
const invs=[{id:'1',type:'expense',projectId:'a',date:'2024-02-01',total:230,vat:30,vatRecoverable:true},
 {id:'2',type:'expense',projectId:'b',date:'2025-02-01',total:300,vat:0},               // replaced by site total
 {id:'3',type:'purchase',date:'2025-02-01',total:115,vat:15,vatOnly:true},              // VAT only, not a cost
 {id:'4',type:'purchase',projectId:'a',date:'2024-02-01',total:500,vat:0,status:'cancelled'}];
const bank={opening:10,closing:560,to:'2025-12-31',tx:[
 {i:0,d:'2024-05-01',a:900,c:'client',p:[{id:'a',a:900}]},{i:1,d:'2024-05-02',a:-100,c:'supplier'},
 {i:2,d:'2024-05-03',a:-5,c:'fees'},{i:3,d:'2024-05-04',a:-600,c:'owner'},
 {i:4,d:'2025-05-01',a:575,c:'client',p:[{id:'b',a:575}]},{i:5,d:'2025-05-02',a:-20,c:'gov'},{i:6,d:'2025-05-03',a:-200,c:'related'}]};
const run=b=>HDStatements.compute({projs,invs,ops:{},bank:b||bank,recognized:p=>p.contractValue,yearOfProject:p=>year[p.id]});
const r=run(),x=r.by[2024],y=r.by[2025];
assert.deepEqual(r.issues,[]);assert.ok(x.balanced&&y.balanced);
assert.equal(x.profit,(1000-200-5)*100);assert.equal(y.profit,(2000-400)*100);
assert.equal(x.close.cash,20500);assert.equal(y.close.cash,56000);
assert.equal(x.close.ar,0);assert.equal(x.outside,25000);          // recorded collected, not in this account
assert.equal(y.close.ar,(2300-575)*100);
assert.equal(x.close.vat,(150-30)*100);assert.equal(y.close.vat,(120+300-60-15-20)*100);
// Reclassifying a transfer as a loan moves equity to liabilities without touching profit.
const loan=JSON.parse(JSON.stringify(bank));loan.tx[6].c='loan';const l=run(loan).by[2025];
assert.equal(l.profit,y.profit);assert.equal(l.liab,y.liab-20000);assert.ok(l.balanced);
// Owner's personal-account payments: matched/pending never change results, extra is a cost, gov settles VAT.
const mine=JSON.parse(JSON.stringify(bank));mine.personal=[{i:0,d:'2025-01-05',a:-70,s:'match'},{i:1,d:'2025-01-06',a:-80,s:'check'},{i:2,d:'2025-01-07',a:-90,s:'none'}];
const m0=run(mine).by[2025];assert.equal(m0.profit,y.profit);assert.equal(m0.equity,y.equity);assert.equal(m0.own.match,7000);
mine.personal[1].s='extra';mine.personal.push({i:3,d:'2025-02-01',a:-25,s:'gov'});const m1=run(mine),m2=m1.by[2025];
assert.equal(m2.profit,y.profit-8000);assert.equal(m2.close.vat,y.close.vat-2500);assert.equal(m2.close.capital,y.close.capital+10500);
assert.equal(m2.close.cash,y.close.cash);assert.ok(m2.balanced);assert.deepEqual(m1.issues,[]);
mine.personal.push({i:4,d:'2030-01-01',a:-1,s:'match'});assert.equal(run(mine).issues.length,1);
// Costs the client paid on our behalf settle the receivable without passing through bank or owner.
const off=(v,cost)=>HDStatements.compute({projs:projs.map(p=>p.id==='a'?{...p,clientPaidCosts:v}:p),invs:cost?invs.concat([{id:'9',type:'expense',projectId:'a',date:'2024-03-01',total:cost,vat:0}]):invs,ops:{},bank,recognized:p=>p.contractValue,yearOfProject:p=>year[p.id]}).by[2024];
const o0=off(0,200),o1=off(200,200),o2=off(9999,200);
assert.equal(o1.offset,20000);assert.equal(o1.outside,o0.outside-20000);assert.equal(o1.paidOwner,o0.paidOwner-20000);
assert.equal(o1.profit,o0.profit);assert.equal(o1.equity,o0.equity);assert.equal(o1.close.ar,o0.close.ar);assert.ok(o1.balanced);
assert.equal(o2.offset,25000);assert.ok(o2.balanced);                // never more than the unbanked part
// Problems surface instead of being hidden.
const bad=JSON.parse(JSON.stringify(bank));bad.closing=1;bad.tx[4].p=[];const e=run(bad).issues;
assert.ok(e.some(m=>m.includes('الختامي'))&&e.some(m=>m.includes('غير موزع')));
'''


def test_financial_statements():
    subprocess.run(['node', '-e', script], cwd=ROOT, check=True)


if __name__ == '__main__':
    test_financial_statements()
