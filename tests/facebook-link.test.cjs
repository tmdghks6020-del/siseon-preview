const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const read=p=>fs.readFileSync(p,'utf8');
const admin=read('supabase/functions/content-admin/index.ts');
const scheduled=read('supabase/functions/publish-scheduled/index.ts');
const linkSource=admin.slice(admin.indexOf('function draftWithChannelLink('),admin.indexOf('async function publicSocialInput'))
  .replace('platform: string','platform').replace('content: Record<string, any>','content').replace('issueId: string','issueId');
const normalizer=admin.slice(admin.indexOf('const normalizeTopicUuid'),admin.indexOf('};',admin.indexOf('const normalizeTopicUuid'))+2).replace('(value: unknown)','(value)');
const draftLink=vm.runInNewContext(normalizer+'\n'+linkSource+';draftWithChannelLink',{
  clean:v=>String(v??'').trim()
});
const targetSource=scheduled.slice(scheduled.indexOf('function targetUrl('),scheduled.indexOf('async function post(')).replace('row: any','row');
const target=vm.runInNewContext(targetSource+';targetUrl',{URL,Deno:{env:{get:()=> 'https://example.org/'}}});
const id='57e14ac9-7391-4af5-9ffb-870defb6ef5f';
test('Facebook draft links use the production domain and normalize topic routes',()=>{
  assert.equal(draftLink('facebook',{title:'제목'},'topic-'+id).linkUrl,'https://siseontalk.com/?issue='+id);
  assert.equal(draftLink('instagram',{title:'제목'},id).linkUrl,undefined);
  assert.equal(draftLink('facebook',{title:'제목'},'invalid').linkUrl,undefined);
});
test('Facebook publishing links retain tracking and ignore alternate site configuration',()=>{
  const url=new URL(target({platform:'facebook',issue_id:id,id:'draft'}));
  assert.equal(url.origin,'https://siseontalk.com');
  assert.equal(url.searchParams.get('issue'),id);
  assert.equal(url.searchParams.get('utm_source'),'facebook');
  assert.equal(url.searchParams.get('utm_content'),'draft');
});
