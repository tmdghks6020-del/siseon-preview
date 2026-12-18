import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicUrl = process.env.SITE_URL;
if (!publicUrl) throw new Error('SITE_URL을 호스팅의 공개 주소로 설정해야 사이트맵을 만들 수 있습니다.');

const site = new URL(publicUrl);
if (site.protocol !== 'https:') throw new Error('SITE_URL은 HTTPS 공개 주소여야 합니다.');
if (!site.pathname.endsWith('/')) site.pathname += '/';
site.search = '';
site.hash = '';

const config = await readFile(path.join(root, 'supabase-config.js'), 'utf8');
const projectUrl = config.match(/url:\s*["']([^"']+)["']/)?.[1];
const publishableKey = config.match(/publishableKey:\s*["']([^"']+)["']/)?.[1];
if (!projectUrl || !publishableKey) throw new Error('supabase-config.js에 Supabase 공개 URL과 publishable key가 필요합니다.');

const response = await fetch(`${projectUrl.replace(/\/$/, '')}/functions/v1/content-admin`, {
  method: 'POST',
  headers: { apikey: publishableKey, 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'topics-public' })
});
if (!response.ok) throw new Error(`승인된 안건을 가져오지 못했습니다 (HTTP ${response.status}).`);
const { topics = [] } = await response.json();
if (!Array.isArray(topics)) throw new Error('공개 안건 응답 형식이 올바르지 않습니다.');

const archivedIds = topics.filter(topic => topic.status === 'archived').map(topic => topic.id).slice(0, 100);
const resultsByTopic = new Map();
if (archivedIds.length) {
  const results = await fetch(new URL('/rest/v1/rpc/get_archived_share_results', projectUrl), {
    method: 'POST',
    headers: { apikey: publishableKey, 'content-type': 'application/json' },
    body: JSON.stringify({ p_topics: archivedIds })
  });
  if (!results.ok) console.warn('보관 투표의 최종 집계를 가져오지 못했습니다.', results.status);
  for (const row of (results.ok ? await results.json() : [])) {
    if (!resultsByTopic.has(row.topic_id)) resultsByTopic.set(row.topic_id, new Map());
    resultsByTopic.get(row.topic_id).set(row.choice, Number(row.vote_count));
  }
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeHttps = (value) => /^https:\/\//i.test(String(value || '')) ? escapeHtml(value) : '';
const xmlEscape = (value) => escapeHtml(value);
const descriptionFor = (topic) => `${topic.intro || ''} 선택의 조건과 다양한 관점을 살펴보세요.`.slice(0, 160);
const slugFor = (title) => String(title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 64).replace(/-$/g, '');
const topicPaths = [];
const seoRoot = path.join(root, 'topics');
await rm(seoRoot, { recursive: true, force: true });
await mkdir(seoRoot, { recursive: true });

for (const topic of topics.filter((item) => item.status === 'approved' || item.status === 'archived')) {
  const id = String(topic.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id) || !topic.title || !topic.intro) continue;
  const topicPath = `topics/${id}/`;
  const legacyPath = `topics/${slugFor(topic.title)}-${id}/`;
  const pageUrl = new URL(topicPath, site).href;
  const appUrl = new URL(site.href);
  appUrl.searchParams.set('issue', `topic-${id}`);
  const facts = Array.isArray(topic.facts) ? topic.facts : [];
  const archived = topic.status === 'archived';
  const options = topic.vote_options || ['찬성','반대','판단 보류'];
  const counts = resultsByTopic.get(id) || new Map();
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const finalResults = archived ? `<section><h2>최종 투표 결과</h2><p>총 ${total}명 참여</p><ul>${options.map(option => {
    const count = counts.get(option) || 0;
    const percent = total ? (100 * count / total).toFixed(1) : '0.0';
    return `<li>${escapeHtml(option)} · ${count}표 (${percent}%)</li>`;
  }).join('')}</ul><p class="note">시선 참여자 집계입니다.</p></section>` : '';
  const deadline = topic.expires_at ? new Intl.DateTimeFormat('ko-KR', {dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Seoul'}).format(new Date(topic.expires_at)) : '';
  if(!archived) appUrl.searchParams.set('from','share');
  const cover=safeHttps(topic.card_images?.find?.(u=>typeof u==='string' && u.startsWith(new URL('/storage/v1/object/public/siseon-social-assets/topics/',projectUrl).href)));
  const list=items=>'<ul>'+items.filter(Boolean).map(x=>'<li>'+escapeHtml(String(x).replace(/^\s*[-•]\s*/,''))+'</li>').join('')+'</ul>';
  const html = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(topic.title)} | 시선</title><meta name="description" content="${escapeHtml(descriptionFor(topic))}">
<meta name="theme-color" content="#f6f7ff"><link rel="icon" type="image/svg+xml" href="${escapeHtml(new URL('assets/siseon-mark.svg?v=terracotta', site).href)}"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${escapeHtml(pageUrl)}">
<meta property="og:type" content="article"><meta property="og:site_name" content="시선"><meta property="og:title" content="${escapeHtml(topic.title)} | 시선"><meta property="og:description" content="${escapeHtml(descriptionFor(topic))}"><meta property="og:url" content="${escapeHtml(pageUrl)}"><meta property="og:image" content="${cover || escapeHtml(new URL('assets/siseon-share.svg', site).href)}">
<meta name="twitter:card" content="summary"><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', headline: topic.title, description: descriptionFor(topic), datePublished: topic.published_at || topic.decided_at, mainEntityOfPage: pageUrl, articleSection: topic.category, publisher: { '@type': 'Organization', name: '시선' } }).replaceAll('<', '\\u003c')}</script>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f7ff;color:#101634;font:16px/1.65 system-ui,"Malgun Gothic",sans-serif;letter-spacing:-.035em;word-break:keep-all;overflow-wrap:anywhere}header{background:white;border-bottom:1px solid #e4e6f3}nav,main{width:min(1100px,92%);margin:auto}nav,.brand,.meta,.cta{display:flex;align-items:center;gap:10px}nav{height:72px;justify-content:space-between}a{text-decoration:none;color:#4131d8;font-weight:700;font-size:14px}.brand{font-size:24px;color:#101634;font-weight:900}.brand img{width:34px;filter:hue-rotate(112deg) saturate(3) brightness(1.25)}
main{display:grid;grid-template-columns:1.6fr 1fr;gap:24px;padding:40px 0 80px;align-items:start}article,aside,section{background:white;border:1px solid #e2e5f5;border-radius:22px;padding:30px}article{padding:0;overflow:hidden}.copy{padding:32px}.meta{font-size:14px;color:#4232dc;font-weight:750;flex-wrap:wrap}.meta span{background:#eeedff;padding:4px 10px;border-radius:7px}h1{font-size:clamp(29px,3vw,39px);line-height:1.32;letter-spacing:-.055em;margin:19px 0}h2{margin:0 0 16px;font-size:23px;line-height:1.4}p,li{color:#43506d}p{margin:12px 0 0}.lead{font-size:17px;line-height:1.8}.art{display:block;width:100%;height:clamp(185px,20vw,260px);object-fit:cover;background:#e8eaff}figure{position:relative;margin:0}figcaption{position:absolute;right:12px;bottom:10px;color:white;background:#111833ba;border-radius:15px;font-size:11px;padding:4px 10px}aside{position:sticky;top:20px;grid-column:2;grid-row:1/3;box-shadow:0 12px 38px #23207209}.note{color:#626c86;font-size:13px}.cta{justify-content:center;background:#4028ec;color:white;font-size:17px;padding:14px;border-radius:12px;box-shadow:0 5px 14px #4028ec24}.actions{margin-top:20px}.actions p{text-align:center;margin-top:9px}ol,ul{padding:0;margin:0;list-style:none}ol li{display:flex;align-items:center;gap:12px;font-weight:650;color:#192042;margin:10px 0;padding:13px;background:#f6f7ff;border-radius:12px}ol b{color:#4937e1;font-size:14px}section{grid-column:1}ul li{padding-left:18px;position:relative;margin-top:10px}ul li:before{content:"";position:absolute;background:#7666ee;border-radius:50%;width:6px;height:6px;left:0;top:10px}.reason{border-top:1px solid #eceefa;margin-top:24px;padding-top:20px}h3{color:#3927c6;margin:0 0 10px;font-size:18px}.reason:last-child h3{color:#146e78}.reason:last-child li:before{background:#17878b}
@media(max-width:800px){nav{height:58px}main{display:flex;flex-direction:column;gap:14px;padding:16px 0 calc(150px + env(safe-area-inset-bottom))}main>*{width:100%}aside{position:static}.copy,aside,section{padding:20px}h1{font-size:26px;margin:14px 0}.lead{font-size:16px}.art{height:clamp(130px,42vw,215px)}.actions{position:fixed;bottom:0;left:0;width:100%;background:white;z-index:2;padding:12px 4% calc(10px + env(safe-area-inset-bottom));box-shadow:0 -5px 22px #16206110}.actions p{font-size:12px;margin-top:6px}body{scroll-padding-bottom:130px}}
</style></head>
<body><header><nav><a class="brand" href="${site.href}"><img src="${site.href}assets/siseon-mark.svg" alt="">시선</a><a href="${site.href}">다른 투표 보기 ↗</a></nav></header>
<main><article>
${cover ? `<figure><img class="art" src="${cover}" alt=""><figcaption>주제 이해를 돕는 AI 이미지</figcaption></figure>` : `<svg class="art" viewBox="0 0 620 200" aria-hidden="true"><circle cx="306" cy="120" r="155" fill="#d8dcff"/><g transform="rotate(-7 225 98)"><path fill="#4934ef" d="M150 30h140q30 0 30 30v53q0 30-30 30h-65l-44 29 6-29h-37q-30 0-30-30V60q0-30 30-30"/><path d="m194 85 19 19 37-40" fill="none" stroke="white" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/></g><g transform="rotate(7 397 110)"><path fill="#10928d" d="M338 50h135q28 0 28 28v47q0 28-28 28h-30l5 26-42-26h-68q-28 0-28-28V78q0-28 28-28"/><g fill="white"><circle cx="373" cy="102" r="8"/><circle cx="405" cy="102" r="8"/><circle cx="437" cy="102" r="8"/></g></g></svg>`}
<div class="copy"><div class="meta"><span>${escapeHtml(topic.category || '토론')}</span>${archived?'투표 종료':'투표 진행 중'}</div><h1>${escapeHtml(topic.title)}</h1><p class="lead">${escapeHtml(topic.intro)}</p>${deadline?`<p class="note">마감 · ${escapeHtml(deadline)} (한국 시간)</p>`:''}</div></article>
<aside><h2>${archived?'투표 선택지':'어떤 선택을 하시겠어요?'}</h2><ol>${options.map((option,i)=>`<li><b>${String(i+1).padStart(2,'0')}</b>${escapeHtml(option)}</li>`).join('')}</ol>
<div class="actions"><a class="cta" ${archived?'':`data-share-topic="${id}"`} href="${escapeHtml(appUrl.href)}">${archived?'종료된 토론 보기':'투표 참여하기'} →</a>${archived?'':'<p class="note">로그인 후 투표하면 결과와 의견을 볼 수 있어요.</p>'}</div></aside>
${finalResults}
<section>${facts.length?`<h2>무슨 일이 있었나요?</h2>${list(facts)}`:''}
${[topic.for_text,topic.against_text].map((s,i)=>s?`<div class="reason"><h3>${escapeHtml(options[i]||('관점 '+(i+1)))}</h3>${list(String(s).split('\n'))}</div>`:'').join('')}</section></main>
<script src="${site.href}supabase-config.js"></script><script src="${site.href}share-flow.js?v=1"></script></body></html>`;
  const directory = path.join(root, topicPath);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'index.html'), html, 'utf8');
  if (legacyPath !== topicPath) {
    const legacyDirectory = path.join(root, legacyPath);
    await mkdir(legacyDirectory, { recursive: true });
    await writeFile(path.join(legacyDirectory, 'index.html'), html, 'utf8');
  }
  topicPaths.push({ url: pageUrl, title: topic.title, date: String(topic.published_at || topic.decided_at || '').slice(0, 10) });
}

const urls = [{url:site.href}, ...topicPaths];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(({url}) => `  <url><loc>${xmlEscape(url)}</loc></url>`).join('\n')}\n</urlset>\n`;
const robots = `User-agent: *\nAllow: /\nSitemap: ${new URL('sitemap.xml', site).href}\n`;
await Promise.all([writeFile(path.join(root, 'sitemap.xml'), sitemap, 'utf8'), writeFile(path.join(root, 'robots.txt'), robots, 'utf8')]);
console.log(`사이트맵·robots.txt·안건 SEO 페이지 ${topicPaths.length}개 생성 완료 · ${site.href}`);

