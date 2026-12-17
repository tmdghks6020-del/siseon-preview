const test=require('node:test'),assert=require('node:assert/strict');
const src=require('node:fs').readFileSync('supabase/functions/content-admin/index.ts','utf8');
const part=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const code=part('function debatePool','async function collectTopicNews')+part('async function screenNewsTopics','async function collectCommunityTopics');
const build=Function('collectTopicNews','runAi','clean','HYDROGEN_PRODUCTION_ENABLED','HYDROGEN_TEXT_ORDER',require('node:module').stripTypeScriptTypes(code)+';return {debatePool,screenNewsTopics}');
const rows=['시장 취임식 개최','학교 휴대폰 금지 논란','학교 휴대폰 금지 논란','버스 요금 인상 반발','돌봄 지원금 확대'].map((title,i)=>({article:{title,description:'',source:i<4?'A':'B'},score:0}));
test('balance publishers, deduplicate and exclude routine events',()=>{
 const list=build().debatePool(rows);
 assert.equal(list.length,3);assert.ok(list.some(a=>a.source==='B'));
});
test('only questions with two distinct arguments survive screening',async()=>{
 const good={id:1,anchor:'버스',decision:'버스 요금을 인상할까?',left:'시민들의 교통비 부담을 덜 수 있다.',right:'노선 운행을 유지할 재원을 마련할 수 있다.'};
 const {screenNewsTopics}=build(async()=>({articles:rows.map(()=>({title:'버스 요금 인상',description:''})),warnings:[]}),async()=>({parsed:{topics:[good,{...good,id:2,right:good.left},{...good,id:3,left:''},{...good,id:4,decision:'버스 요금 발표했다.'},{...good,id:5,anchor:'보육',decision:'일반 보육을 선택할까?'}]}}),String,true,[]);
 assert.equal((await screenNewsTopics('','')).articles.length,1);
});
