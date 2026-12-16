const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const edge=fs.readFileSync(__dirname+'/../supabase/functions/content-admin/index.ts','utf8');
const shared=fs.readFileSync(__dirname+'/../supabase/functions/_shared/privacy-redaction.ts','utf8');
const patterns=shared.slice(shared.indexOf('const emailPattern'),shared.indexOf('/** Redacts common direct identifiers'));
const redact=shared.slice(shared.indexOf('export function redactPublicTextForAi'),shared.indexOf('/** Redacts identifiers in every string')).replace('export function','function');
const community=edge.slice(edge.indexOf('async function collectCommunityTopics('),edge.indexOf('async function reviewCommunityTopic('));
function setup(html){
  const requests=[];
  const context={
    URL,AbortSignal,newsFieldTerms:{},
    clean:(value,max=10000)=>String(value??'').trim().slice(0,max),
    stripHtml:value=>String(value??'').replace(/<[^>]*>/g,''),
    fetch:async()=>({ok:true,text:async()=>html}),
    runAi:async task=>{requests.push(task);return {parsed:{topics:[]}}}
  };
  const api=vm.runInNewContext(stripTypeScriptTypes(patterns+'\n'+redact+'\n'+community,{mode:'strip'})+'\ncollectCommunityTopics',context);
  return {api,requests};
}
test('community discovery keeps public posts out of provider requests',async()=>{
  const {api,requests}=setup('<a href="/board/view/?id=dcbest&amp;no=123">문의 test@example.com 010-1234-5678 @sample_user</a>');
  const result=await api('','전체 분야');
  assert.equal(requests.length,0);
  assert.equal(result.articles.length,1);
  assert.doesNotMatch(result.articles[0].title,/test@example.com|010-1234-5678|@sample_user/);
});
test('image review topic is masked before prompt construction',()=>{
  assert.match(edge,/안건: '\+redactPublicTextForAi\(clean\(topic,500\)\)/);
});
