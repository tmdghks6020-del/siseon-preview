// Run with SISEON_BROWSER pointing to the installed Edge or Chromium executable.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n');
const menu = html.match(/<button[^>]*id="adminMobileMenu"[\s\S]*?<\/nav>/)?.[0];
assert.ok(menu, 'admin navigation markup');
const browser = process.env.SISEON_BROWSER;
assert.ok(browser, 'Set SISEON_BROWSER to an Edge or Chromium executable');
const dir = fs.mkdtempSync(path.join(path.dirname(root), 'siseon-render-'));
async function run() {
let child;
try {
  const fixture = path.join(dir, 'fixture.html');
  fs.writeFileSync(fixture, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${styles}</style><main class="admin-view"><div class="admin-layout">${menu}</div></main>
    <pre id="result"></pre><script>
      const nav=document.querySelector('#adminSidebar'), button=document.querySelector('#adminMobileMenu');
      const visible=el=>getComputedStyle(el).display!=='none';
      const closed=!visible(nav), toggle=visible(button);
      nav.classList.add('is-open');
      const open=visible(nav), buttons=[...nav.querySelectorAll('.admin-nav')];
      const targets=buttons.every(b=>b.getBoundingClientRect().height>=44);
      document.querySelector('#result').textContent=JSON.stringify({closed,toggle,open,targets,width:innerWidth});
    </script>`);
  const url = require('node:url').pathToFileURL(fixture).href;
  const profile = path.join(dir,'profile');
  child = spawn(browser, ['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=375,800',url],
    {stdio:'ignore',windowsHide:true});
  const portFile=path.join(profile,'DevToolsActivePort');
  for(let i=0;i<150&&!fs.existsSync(portFile);i++) await new Promise(r=>setTimeout(r,200));
  assert.ok(fs.existsSync(portFile),'browser debugging endpoint unavailable');
  const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
  const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const page=pages.find(p=>p.type==='page');
  assert.ok(page,'browser page unavailable');
  const socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});
  await new Promise((resolve,reject)=>{
    socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.id===2) m.error?reject(Error(m.error.message)):resolve()};
    socket.send(JSON.stringify({id:2,method:'Emulation.setDeviceMetricsOverride',params:{width:375,height:800,deviceScaleFactor:1,mobile:true}}));
  });
  const evaluate=expression=>new Promise((resolve,reject)=>{
    socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.id===1)resolve(m.result?.result?.value)};
    socket.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression,returnByValue:true}}));
    setTimeout(()=>reject(Error('evaluation timeout')),10000).unref();
  });
  let value;
  for(let i=0;i<100&&!value;i++){
    value=await evaluate("document.querySelector('#result')?.textContent");
    if(!value) await new Promise(r=>setTimeout(r,100));
  }
  socket.send(JSON.stringify({id:2,method:'Browser.close'}));
  await new Promise(r=>setTimeout(r,1500));
  socket.close();
  assert.ok(value,'fixture result unavailable');
  const state = JSON.parse(value);
  console.log(state);
  assert.ok(state.width===375 && state.closed && state.toggle && state.open && state.targets);
} finally {
  if(child) child.kill();
  await new Promise(r=>setTimeout(r,1000));
  // Only remove the unique temporary directory created above.
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
}
run().catch(error=>{console.error(error);process.exitCode=1});
