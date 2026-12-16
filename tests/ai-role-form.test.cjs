const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../content-automation.js','utf8');
const start=source.indexOf('  const roleForm=event.target.closest');
const end=source.indexOf('  const integrationForm =',start);
function setup(disabled=false){
  const select={value:'groq',selectedOptions:[{disabled}],disabled:false};
  const message={},button={disabled:false},form={dataset:{aiRoleForm:'topic_rewrite'},
    querySelector:s=>s==='select'?select:message};
  let calls=0,finish;
  const context={window:{confirm:()=>true},call:()=>{calls++;return new Promise(resolve=>{finish=resolve;});}};
  const submit=vm.runInNewContext('(async function(event){'+source.slice(start,end)+'})',context);
  const event={target:{closest:()=>form},submitter:button,preventDefault(){}};
  return {submit,event,form,select,message,button,calls:()=>calls,finish:()=>finish()};
}
test('disabled model cannot be saved as a default preference',async()=>{
  const f=setup(true);await f.submit(f.event);
  assert.equal(f.calls(),0);assert.match(f.message.textContent,/사용 가능한 모델/);
});
test('duplicate submissions are ignored until the first save finishes',async()=>{
  const f=setup();const first=f.submit(f.event);await f.submit(f.event);
  assert.equal(f.calls(),1);assert.equal(f.select.disabled,true);
  f.finish();await first;
  assert.equal(f.select.disabled,false);assert.equal(f.form.dataset.saving,undefined);
  assert.equal(f.message.textContent,'저장했습니다.');
});
