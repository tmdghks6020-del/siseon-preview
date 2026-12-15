const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const {pathToFileURL}=require('node:url');
const {PGlite}=require('@electric-sql/pglite');
const root=process.env.SISEON_ROLE_ROOT || path.resolve(__dirname,'../..');
const source=fs.readFileSync(path.join(root,'supabase/functions/_shared/ai-role-settings.ts'),'utf8');
const js=stripTypeScriptTypes(source,{mode:'strip'}).replace(/\bexport\s+/g,'');
const roles=vm.runInNewContext(js+'\n;({ROLE_SETTINGS,ROLE_MODELS,isAiRole,allowedProvider,roleForTask,resolveRoleOrder,configuredRoleOrder,roleCatalog})');
const sql=fs.readFileSync(path.join(root,'supabase/migrations/20261215070000_ai_role_preferences.sql'),'utf8');
const db=new PGlite();
const admin='00000000-0000-4000-8000-000000000001';
const member='00000000-0000-4000-8000-000000000002';
before(async()=>{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.user_roles(user_id uuid,role text);
    create table public.integration_connections(provider text,enabled boolean);
    insert into public.user_roles values('00000000-0000-4000-8000-000000000001','admin');
    create table public.content_audit(action text,actor uuid,details jsonb);
    create function public.fail_fixture() returns trigger language plpgsql as
      $$begin if current_setting('fixture.fail',true)='yes' then raise exception 'audit_failed'; end if; return new; end$$;
    create trigger fail_fixture before insert on public.content_audit for each row execute function public.fail_fixture();
  `);
  await db.exec(sql);
});
after(async()=>{await db.close()});
test('catalog keeps public and editorial roles separate and preserves default order',async()=>{
  assert.equal(roles.isAiRole('unknown'),false);
  assert.equal(roles.allowedProvider('topic_rewrite','gemini'),false);
  assert.equal(roles.allowedProvider('public_news_screen','cloudflare'),false);
  const order=['gemini','groq','cloudflare','openrouter'];
  assert.equal(Array.from(roles.resolveRoleOrder('public_social_draft',null,order)).join(),order.join());
  assert.equal(Array.from(roles.resolveRoleOrder('public_social_draft','cloudflare',order)).join(),'cloudflare,gemini,groq,openrouter');
  assert.throws(()=>roles.resolveRoleOrder('topic_rewrite','gemini',['groq','cloudflare','openrouter']));
  assert.equal(roles.roleForTask('social_draft',order),'public_social_draft');
  assert.equal(roles.roleForTask('social_draft',['groq','cloudflare','openrouter']),'editorial_social_draft');
  assert.equal(roles.roleForTask('connection_test',order),null);
  assert.equal(roles.roleForTask('topic_rewrite',['gemini']),null);
  assert.equal(roles.roleForTask('topic_rewrite',['groq','cloudflare','openrouter']),'topic_rewrite');
  await assert.rejects(roles.configuredRoleOrder({from(){return {select(){return this},eq(){return this},async maybeSingle(){return {error:true}}}}},'topic_rewrite',['groq']),/읽지 못했습니다/);
});
test('SQL agrees with every catalog option and rejects unauthorized roles and providers',async()=>{
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from public.ai_role_preferences'),/permission denied/);
  await assert.rejects(db.query("select public.service_set_ai_role_preference($1,'topic_rewrite','groq')",[admin]),/permission denied/);
  await db.exec('reset role; set role service_role');
  await assert.rejects(db.query("select public.service_set_ai_role_preference($1,'topic_rewrite','groq')",[member]),/admin_required/);
  for(const [role,entry] of Object.entries(roles.ROLE_SETTINGS)){
    for(const provider of entry.order){
      await db.query('select public.service_set_ai_role_preference($1,$2,$3)',[admin,role,provider]);
    }
  }
  await assert.rejects(db.query("select public.service_set_ai_role_preference($1,'topic_rewrite','gemini')",[admin]),/check constraint/);
  await assert.rejects(db.query("select public.service_set_ai_role_preference($1,'invalid','groq')",[admin]),/invalid_ai_role/);
  await db.exec("reset role; insert into public.integration_connections values('cloudflare',false); set role service_role");
  await assert.rejects(db.query("select public.service_set_ai_role_preference($1,'topic_rewrite','cloudflare')",[admin]),/ai_provider_disabled/);
  await db.query("select public.service_set_ai_role_preference($1,'topic_rewrite',null)",[admin]);
  const rows=(await db.query("select * from public.ai_role_preferences where role='topic_rewrite'")).rows;
  assert.equal(rows.length,0);
});
test('catalog models match both production function allowlists',()=>{
  const adminSource=fs.readFileSync(path.join(root,'supabase/functions/content-admin/index.ts'),'utf8');
  const betaSource=fs.readFileSync(path.join(root,'supabase/functions/beta-bot-runner/index.ts'),'utf8');
  for(const model of Object.values(roles.ROLE_MODELS)) assert.ok(adminSource.includes(model));
  for(const provider of ['groq','cloudflare','openrouter']) assert.ok(betaSource.includes(roles.ROLE_MODELS[provider]));
  assert.match(adminSource,/configuredRoleOrder\(service,roleForTask\(task.taskName,selectedOrder\),selectedOrder\)/);
  assert.match(betaSource,/configuredRoleOrder\(service,'beta_bot_content',BETA_TEXT_ORDER\)/);
});
test('selected model is tried first and falls back without a live request',async()=>{
  const {routeAi}=await import(pathToFileURL(path.join(root,'supabase/functions/_shared/ai-router.ts')).href);
  const client={from(){return {select(){return this},eq(){return this},async maybeSingle(){return {data:{provider:'cloudflare'},error:null}}}}};
  const order=await roles.configuredRoleOrder(client,'topic_rewrite',['groq','cloudflare','openrouter']);
  const attempts=[];
  const result=await routeAi({taskName:'topic_rewrite',prompt:'synthetic'},{
    order,
    load:async p=>({credentials:{apiKey:'fixture',model:roles.ROLE_MODELS[p],accountId:'a'.repeat(32)}}),
    record:async()=>{},
    fetcher:async url=>{
      const provider=new URL(url).hostname;
      attempts.push(provider);
      if(provider==='api.cloudflare.com') return new Response(JSON.stringify({success:false}),{status:503});
      return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}]}));
    }
  });
  assert.deepEqual(attempts,['api.cloudflare.com','api.groq.com']);
  assert.equal(result.provider,'groq');
  assert.equal(result.parsed.ok,true);
});
test('settings screen renders the saved role and escapes model labels',async()=>{
  const ui=fs.readFileSync(path.join(root,'content-automation.js'),'utf8');
  const start=ui.indexOf('async function loadAiRoleSettings()');
  const end=ui.indexOf('async function loadContents()',start);
  const target={isConnected:true,innerHTML:'',textContent:''};
  const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const load=vm.runInNewContext(ui.slice(start,end)+'\nloadAiRoleSettings',{
    document:{querySelector:()=>target},isAdmin:true,esc,
    call:async()=>({roles:[{role:'topic_rewrite',label:'<label>',preferred:'groq',options:[{provider:'groq',model:'<model>'}]}]})
  });
  await load();
  assert.match(target.innerHTML,/data-ai-role-form="topic_rewrite"/);
  assert.match(target.innerHTML,/value="groq" selected/);
  assert.doesNotMatch(target.innerHTML,/<model>|<label><label>/);
  assert.match(target.innerHTML,/&lt;model&gt;/);
});
test('preference and audit roll back together',async()=>{
  await db.exec("select set_config('fixture.fail','yes',false)");
  await assert.rejects(db.query("select public.service_set_ai_role_preference($1,'topic_rewrite','groq')",[admin]),/audit_failed/);
  await db.exec("select set_config('fixture.fail','no',false)");
  const rows=(await db.query("select * from public.ai_role_preferences where role='topic_rewrite'")).rows;
  assert.equal(rows.length,0);
});
