const {start,shot,go}=require('./check.cjs'),assert=require('assert/strict'),fs=require('fs'),{dbdir}=JSON.parse(fs.readFileSync(__dirname+'/sample-local')),DB=require('../server/node_modules/better-sqlite3');
const db=new DB(dbdir+'/projectos.db',{fileMustExist:true});
assert.ok(db.prepare("SELECT 1 FROM projects WHERE id='p' AND code='GC-01' AND name='科创园综合布线'").get());
db.transaction(()=>{
 const put=db.prepare('INSERT OR IGNORE INTO laborEntries(id,projectId,subcontractorId,type,amount,date) VALUES (?, ?, ?, ?, ?, ?)');
 for(const [i,p,t,n,d] of [[1,'p','进度确认',100000,'11-01'],[2,'p','付款',60000,'11-15'],[3,'p','扣款',0.01,'12-01'],[4,'p','付款',39999.99,'12-05'],[5,'q','进度确认',6850,'11-21']]){
 put.run('qa-'+i,p,'sc-'+p,t,n,'2026-'+d);
 if(t==='付款')db.prepare("INSERT OR IGNORE INTO costs(id,projectId,category,amount,date,title,sourceType,sourceId) VALUES (?,?,'subcontract',?,?,'分包付款','laborEntry',?)").run('qa-'+i,p,n,'2026-'+d,'qa-'+i)
 }
 db.prepare("INSERT OR IGNORE INTO payments(id,projectId,amount,received,receipts) VALUES ('qa-p','p',100000,100000,?)").run(JSON.stringify([{id:'a',date:'2026-11-05',amount:30000},{id:'b',date:'2026-12-05',amount:70000}]))
})();db.close();
(async()=>{const {p,b,errors}=await start('chromium',390,844,'刘会计');try{
 await go(p,'costs');await p.getByRole('button',{name:'月结核对'}).click();const d=p.getByRole('dialog');await d.waitFor();
 for(const [id,mo,opening,closing,received] of [['p','11',0,40000,30000],['q','11',0,6850,0],['p','12',40000,0,70000]]){
 await d.locator('select').selectOption(id);await d.locator('input[type=month]').fill('2026-'+mo);await d.locator('dd').first().waitFor();const values=(await d.locator('dd').allTextContents()).map(s=>Number(s.replace(/[^\d.-]/g,'')));assert.deepEqual([values[0],values[4],values[6],values[8]],[opening,closing,0,received]);console.log(id,mo,values);if(id==='p'&&mo==='11')await shot(p,'month3-sample');}
 console.log('PASS 3',errors)}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)})
