const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','content-automation.js'),'utf8');
const submitStart=source.indexOf("document.querySelector('#adminPageContent')?.addEventListener('submit'");
const clickStart=source.indexOf("document.querySelector('#adminPageContent')?.addEventListener('click'",submitStart);
function listener(fragment,confirmResult=false) {
  let handler,calls=0,confirmations=0;
  const context={document:{querySelector:()=>({addEventListener:(_,fn)=>handler=fn})},
    window:{confirm:()=>{confirmations++;return confirmResult;},alert:()=>{}},
    CSS:{escape:x=>x},FormData:class {get(){return 'fixture';}},
    call:async()=>{calls++;return {};},setTimeout:()=>{}};
  vm.runInNewContext(fragment,context);
  return {run:e=>handler(e),counts:()=>({calls,confirmations})};
}
test('cancelled integration save never submits credentials or tests',async()=>{
  const end=source.indexOf('\n});',submitStart)+4;
  const h=listener(source.slice(submitStart,end));
  await h.run({preventDefault(){},target:{closest:s=>s==='[data-integration-form]'?{dataset:{integrationForm:'openai'}}:null}});
  assert.deepEqual(h.counts(),{calls:0,confirmations:1});
});
test('cancelled AI test and fallback never call the server',async()=>{
  const end=source.indexOf('\n});',clickStart)+4;
  for(const action of ['test','fallback-test']) {
    const h=listener(source.slice(clickStart,end));
    const button={dataset:{integrationAction:action,provider:'openai'},disabled:false};
    await h.run({target:{closest:()=>button}});
    assert.deepEqual(h.counts(),{calls:0,confirmations:1});
    assert.equal(button.disabled,false);
  }
});
test('cancelled provider connection test restores the button and sends no request',async()=>{
  const end=source.indexOf('\n});',clickStart)+4;
  const h=listener(source.slice(clickStart,end));
  const button={dataset:{integrationAction:'test',provider:'groq'},disabled:false};
  await h.run({target:{closest:()=>button}});
  assert.deepEqual(h.counts(),{calls:0,confirmations:1});
  assert.equal(button.disabled,false);
});
test('role test asks before reading or transmitting an image',()=>{
  const html=fs.readFileSync(path.join(__dirname,'..','ai-api-test.html'),'utf8');
  const handler=html.slice(html.indexOf("document.addEventListener('click',async e=>{const b="));
  assert.ok(handler.indexOf('window.confirm(')>0);
  assert.ok(handler.indexOf('window.confirm(')<handler.indexOf('new FileReader()'));
  assert.ok(handler.indexOf('window.confirm(')<handler.indexOf("invoke('api-role-test'"));
});

