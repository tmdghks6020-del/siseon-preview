const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const app=fs.readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
const methods=app.slice(app.indexOf('function activeHomeIds'),app.indexOf('function mapPublishedTopic'));
const rank=Function('homePlacement',methods+';return {activeHomeIds,homeOrder}');
const topics=Array.from({length:36},(_,i)=>({id:'topic-'+i,topicUuid:String(i),status:i===34?'archived':'approved'}));
test('feature and ranked cards remain reachable in the 30-item carousel without duplicating the hero',()=>{
 const placement={slots:['35','31','1','2']};
 const {activeHomeIds,homeOrder}=rank(placement);
 const ids=activeHomeIds(topics);
 assert.equal(ids.length,30);
 assert.equal(ids[0],'topic-0');
 const entries=topics.filter(t=>ids.includes(t.id)).map(t=>[t.id,t]);
 const ordered=homeOrder(entries,placement);
 assert.deepEqual(ordered.slice(0,4).map(x=>x[1].topicUuid),placement.slots);
 assert.equal(new Set(ordered).size,30);
 assert.ok(!ids.includes('topic-34'));
});
test('ranking outages fall back to latest live topics and missing slots are skipped',()=>{
 const {activeHomeIds,homeOrder}=rank(null);
 assert.equal(activeHomeIds(topics).length,30);
 const entries=topics.slice(0,3).map(t=>[t.id,t]);
 assert.deepEqual(homeOrder(entries,null),entries);
 assert.deepEqual(homeOrder(entries,{slots:['34','1','1']}),[entries[1],entries[0],entries[2]]);
});
