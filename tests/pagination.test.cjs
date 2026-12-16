const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fetchPagedRows}=require('../admin-operations.js');
test('an empty page before the reported count cannot silently succeed',async()=>{
  const result=await fetchPagedRows(async from=>({data:from?[]:[{id:1}],count:2}),{pageSize:1,maxRows:10});
  assert.equal(result.data,null);
  assert.match(result.error.message,/다시 조회/);
});
test('malformed response cannot appear as an empty list',async()=>{
  for(const response of [undefined,{data:null},{data:{}}]){
    const result=await fetchPagedRows(async()=>response);
    assert.equal(result.data,null);
    assert.ok(result.error);
  }
});
test('complete and genuinely empty lists remain valid',async()=>{
  const empty=await fetchPagedRows(async()=>({data:[],count:0}));
  assert.deepEqual(empty,{data:[],error:null,count:0,truncated:false});
  const full=await fetchPagedRows(async()=>({data:[{id:1}],count:1}));
  assert.equal(full.data.length,1);
  assert.equal(full.error,null);
});

