const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../content-automation.js','utf8');
const part=source.slice(source.indexOf('let aiUsageRequestVersion'),source.indexOf('async function renderApiSettings('));
function setup(){
  const target={isConnected:true,innerHTML:''},status={},alert={};
  const pending=[];
  const context={isAdmin:true,document:{querySelector:s=>s.includes('Rows')?target:s.includes('Status')?status:alert},
    call:(_,args)=>new Promise((resolve,reject)=>pending.push({days:args.days,resolve,reject})),
    renderAiUsageSummaryRow:r=>r.label,renderAiUsageFailureWarning:()=>''};
  const load=vm.runInNewContext(part+'\nloadAiUsageSummary',context);
  return {load,pending,target,status,context};
}
test('older usage response cannot overwrite the selected period',async()=>{
  const {load,pending,target}=setup();
  const first=load(7),second=load(30);
  pending[1].resolve({rows:[{label:'30일'}]});await second;
  pending[0].resolve({rows:[{label:'7일'}]});await first;
  assert.equal(target.innerHTML,'30일');
});
test('late failures and signed-out responses do not update the screen',async()=>{
  const {load,pending,target,status,context}=setup();
  const first=load(7),second=load(30);
  pending[1].resolve({rows:[{label:'30일'}]});await second;
  pending[0].reject(Error('old'));await first;
  assert.equal(target.innerHTML,'30일');
  const third=load(90);context.isAdmin=false;
  const previous=status.textContent;
  pending[2].resolve({rows:[{label:'90일'}]});await third;
  assert.equal(status.textContent,previous);
});
