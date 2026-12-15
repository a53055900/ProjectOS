const {start,go}=require('./check.cjs'),assert=require('node:assert/strict');
(async()=>{const {p,b,errors}=await start('chromium',1440,900);try{
for(const [page,name] of [['reports','填写日报'],['inventory','调拨到项目'],['costs','月结核对']]){
 await go(p,page);const trigger=p.getByRole('button',{name,exact:true}).first();await trigger.focus();await p.keyboard.press('Enter');const d=p.getByRole('dialog');await d.waitFor();await p.waitForTimeout(260);
 const inside=()=>d.evaluate(el=>el.contains(document.activeElement));assert.ok(await inside(),name+': focus not inside');
 for(const key of ['Shift+Tab','Tab','Tab','Shift+Tab']){await p.keyboard.press(key);assert.ok(await inside(),name+': '+key)}
 await p.keyboard.press('Escape');await d.waitFor({state:'hidden'});assert.ok(await trigger.evaluate(e=>document.activeElement===e),name+': return');console.log(name,'PASS')}
 console.log('errors',errors)}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)})
