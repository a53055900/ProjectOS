const fs=require('fs'),assert=require('node:assert/strict'),{dbdir}=JSON.parse(fs.readFileSync(__dirname+'/sample-local')),DB=require('../server/node_modules/better-sqlite3'),db=new DB(dbdir+'/projectos.db',{readonly:true});
const test=(key,sql,value)=>{const actual=db.prepare(sql).pluck().get();assert.equal(actual,value,key);console.log('PASS',key,actual)};
test('签证后合同额',"SELECT contractAmount FROM projects WHERE id='p'",380200);
test('采购金额',"SELECT amount FROM orders WHERE pointSource='pt' and approver='赵库管' AND applicantId='keeper'",330);
test('送审、审定、结算与验收单关联',"SELECT COUNT(*) FROM settlements s JOIN acceptances a ON s.acceptanceId=a.id WHERE s.pointQty=11 AND a.pointQty=s.pointQty AND s.bomItemId=a.bomItemId AND s.submittedAmount=2200 AND s.approvedAmount=2150 AND s.status='已结算'",1);
test('面板领用成本',"SELECT SUM(c.amount) FROM costs c JOIN stockTx t ON c.sourceId=t.id WHERE t.materialId='socket' AND c.deletedAt IS NULL",330);
test('面板库存',"SELECT stock FROM materials WHERE id='socket'",0);
test('施工员本人日报',"SELECT COUNT(*) FROM reports WHERE employeeId='e' AND projectId='p' AND deletedAt IS NULL AND content LIKE '%11 个点位%'",1);
test('实完',"SELECT sum(quantity) FROM workQty WHERE employeeId='e' AND projectId='p' AND bomItemId='pt' AND deletedAt IS NULL",11);
test('旧机故障',"SELECT status FROM devices WHERE serial='OLD-101'",'fault');test('新机位置',"SELECT location FROM devices WHERE serial='NEW-102' AND status='accepted' AND projectId='p'",'三层机房');test('复验关闭后工单费用',"SELECT SUM(amount) FROM costs WHERE sourceId='replace' AND deletedAt IS NULL",95);
test('两笔到账合计，结算未自动增加到账',"SELECT SUM(received) FROM payments WHERE projectId='p' AND deletedAt IS NULL",100000);
test('并发后网线余量',"SELECT stock FROM materials WHERE id='m'",4);db.close()
