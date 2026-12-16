const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const automation=fs.readFileSync('content-automation.js','utf8');
const backend=fs.readFileSync('supabase/functions/content-admin/index.ts','utf8');
const start=automation.indexOf('      async generateForPoll(');
const end=automation.indexOf('\n    };',start);

test('social cards reuse topic images without generating new backgrounds',async()=>{
  const calls=[];
  const context={isAdmin:true,
    call:async(action,body)=>{
      calls.push({action,body});
      if(action==='generate')return {drafts:[{id:'fb',platform:'facebook'},{id:'ig',platform:'instagram'}]};
      return {};
    },
    fetch:async url=>({ok:true,blob:async()=>url}),
    createImageBitmap:async url=>({url,close(){}}),
    loadCardBrandMark:async()=>{},
    makeSocialCardSet:(_issue,_draft,photos)=>photos.map(p=>p.url),
    platformNames:{}
  };
  const run=vm.runInNewContext('({'+automation.slice(start,end)+'})',context).generateForPoll;
  const urls=['a','b','c','d','e'];
  await run({cardImages:urls,cardCount:5},['facebook','instagram']);
  assert.equal(calls.filter(c=>c.action==='promo-background').length,0);
  const saved=calls.filter(c=>c.action==='save-poll-share-card');
  assert.deepEqual(Array.from(saved[0].body.images),['a','b','c','d','e']);
  assert.deepEqual(Array.from(saved[1].body.images),['a','b','c','d','e']);
});

test('topic assets are stored on pending candidates and published through a limited mapping',()=>{
  const route=backend.slice(backend.indexOf("if (action === 'topics-card-summary'"),backend.indexOf("if (action === 'promo-background'"));
  assert.match(route,/candidate\.status !== 'pending'/);
  assert.match(route,/\[3,4,5\]\.includes\(count\)/);
  assert.match(route,/\['gemini'\]/);
  assert.match(route,/\.eq\('updated_at',candidate\.updated_at\)/);
  assert.match(route,/generateSocialImage/);
  assert.match(backend,/card_images:.*cardImages/);
});

test('pending editorial text never supplies external card AI context',()=>{
  const route=backend.slice(backend.indexOf("if (action === 'topics-card-summary'"),backend.indexOf("if (action === 'promo-background'"));
  assert.match(route,/verifiedPublicCardSource\(candidate\.source_url\)/);
  assert.match(route,/redactTextFieldsForAi\(publicSource\)/);
  assert.doesNotMatch(route,/visualBrief:publicBrief/);
  assert.match(route,/if \(!publicSource\) return fail\(/);
  assert.doesNotMatch(route,/redactTextFieldsForAi\(\{title:candidate/);
  assert.match(route,/cardSummaryProvider:publicSource\?'gemini':'local'/);
});
