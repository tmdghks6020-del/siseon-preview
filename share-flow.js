(() => {
  const day = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  const key = id => 'siseon:share:'+id;
  function send(flow,step,client) {
    try {
      if(flow.day!==day()) return;
      const body={p_topic:flow.id,p_channel:flow.channel,p_visitor:flow.visitor,p_step:step};
      if(client) { Promise.resolve(client.rpc('record_share_step',body)).catch(()=>{}); return; }
      const {url,publishableKey}=window.SISEON_SUPABASE_CONFIG;
      fetch(new URL('/rest/v1/rpc/record_share_step',url),{method:'POST',keepalive:true,referrerPolicy:'no-referrer',
        headers:{apikey:publishableKey,'Content-Type':'application/json'},body:JSON.stringify(body)}).catch(()=>{});
    } catch {}
  }
  window.trackSharedIssue=(issue,step,client)=>{
    try {
      const id=issue.replace(/^topic-/,'');
      const flow=JSON.parse(sessionStorage.getItem(key(id)));
      if(flow?.id===id && Date.now()-flow.time<3600000) send(flow,step,client);
    } catch {}
  };
  const link=document.querySelector('[data-share-topic]');
  if(!link) return;
  const id=link.dataset.shareTopic;
  const tag=new URLSearchParams(location.search).get('utm_source')?.toLowerCase();
  let host='';
  try { host=new URL(document.referrer).hostname; } catch {}
  const channel=tag ? ({fb:'facebook',ig:'instagram',facebook:'facebook',instagram:'instagram',kakao:'kakao',kakaotalk:'kakao'})[tag] || 'other'
    : /(^|\.)(facebook|fb)\.com$/.test(host)?'facebook':/(^|\.)instagram\.com$/.test(host)?'instagram'
    : /(^|\.)kakao\.com$/.test(host)?'kakao':host?'other':'direct';
  const flow={day:day(),visitor:crypto.randomUUID(),id,channel};
  try {
    const old=JSON.parse(localStorage.getItem('siseon:share-day'));
    if(old?.day===flow.day) flow.visitor=old.visitor;
    else localStorage.setItem('siseon:share-day',JSON.stringify({day:flow.day,visitor:flow.visitor}));
  } catch {}
  const target=new URL(link.href);
  target.searchParams.set('utm_source',channel);
  link.href=target.href;
  send(flow,1);
  link.addEventListener('click',()=>{
    try {sessionStorage.setItem(key(id),JSON.stringify({...flow,time:Date.now()}));} catch {}
    send(flow,2);
  });
})();
