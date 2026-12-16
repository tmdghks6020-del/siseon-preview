const test=require('node:test');
const assert=require('node:assert/strict');
const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
const extract=name=>source.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0];
const render=Function(extract('escapeSiteText')+extract('renderReadableParagraphs')+extract('renderQuickContext')+';return renderQuickContext')();
const issue={intro:'공원이 생깁니다. 주차 공간이 줄어듭니다.',cardFor:'- 걷기 편합니다.\n- 추가 설명',cardAgainst:'- <안전>을 고려합니다.',aiPerspectives:true};
test('home shows context and escaped first reason for each choice',()=>{
 const html=render(issue,['A','B']);
 for(const part of ['주차 공간','걷기 편합니다','&lt;안전&gt;','AI가 작성한 관점'])assert.ok(html.includes(part));
 assert.doesNotMatch(html,/추가 설명|<안전>/);
});
test('home does not present incomplete or multi-option reasons as a binary debate',()=>{
 assert.doesNotMatch(render(issue,['A','B','C']),/quick-reasons/);
 assert.doesNotMatch(render({...issue,cardFor:''},['A','B']),/quick-reasons/);
});
