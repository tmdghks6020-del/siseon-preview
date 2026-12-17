import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const root = () => document.querySelector('#contentAutomationRoot');
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const platformNames = { instagram: '인스타그램', facebook: '페이스북', naver_blog: '네이버 블로그' };
let supabase; let currentUser = null; let isAdmin = false; let contents = [];
let adminAuthRevision = 0;
let contentPage = 1; let contentPageInfo = null;
function topicDraftFromRow(row) {
  return {
    voteOptions: row.vote_options || ['찬성','반대','판단 보류'], id: row.id, batchId: row.batch_id, category: row.category, title: row.title, intro: row.intro,
    trendingReason: row.trending_reason, facts: row.facts || [], source: row.source, sourceUrl: row.source_url,
    sourceDate: row.source_date, forText: row.for_text, againstText: row.against_text,
    imageKeywords: row.data_signals?.imageKeywords || [],
    searchKeywords: row.search_keywords || [], dataSignals: row.data_signals || {},
    selectedField: row.data_signals?.selectedField || '', createdAt: row.created_at
  };
}

function renderNotice(message, isError = false) {
  const target = root();
  if (target) target.innerHTML = `<div class="moderation-guidance"><strong>${isError ? '확인 필요' : '안내'}</strong><span>${esc(message)}</span></div>`;
}
async function call(action, data = {}) {
  const { data: result, error } = await supabase.functions.invoke('content-admin', { body: { ...data, action } });
  if (error) {
    let details = result;
    try { if (!details && error.context?.clone) details = await error.context.clone().json(); } catch { /* keep the SDK message */ }
    const message = details?.error || error.message || '서버 요청에 실패했습니다.';
    const status = error.context?.status;
    throw new Error(status ? `${message} (HTTP ${status})` : message);
  }
  if (result?.error) throw new Error(result.error);
  return result;
}
async function generateWithProgress(data, onProgress, action = 'generate') {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !sessionData.session?.access_token) throw new Error('운영자 로그인이 필요합니다.');
  const config = window.SISEON_SUPABASE_CONFIG;
  const response = await fetch(config.url + '/functions/v1/content-admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: config.publishableKey,
      authorization: 'Bearer ' + sessionData.session.access_token },
    body: JSON.stringify({ ...data, action, progress: true })
  });
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw new Error(details.error || '초안 요청에 실패했습니다. (HTTP ' + response.status + ')');
  }
  if (!response.body || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
    throw new Error('진행 상태를 받지 못했습니다. 중복 생성을 피하려면 목록을 먼저 확인해 주세요.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', result;
  function receive(line) {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === 'attempt') onProgress?.(event);
    else if (event.type === 'result') result = event.result;
    else if (event.type === 'error') throw new Error(event.message || '초안 생성에 실패했습니다.');
  }
  try {
    while (true) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      const lines = buffer.split('\n'); buffer = lines.pop();
      lines.forEach(receive);
      if (chunk.done) break;
    }
    receive(buffer);
  } finally { reader.releaseLock(); }
  if (!result) throw new Error('응답 연결이 종료되었습니다. 중복 생성을 피하려면 초안 목록을 먼저 확인해 주세요.');
  return result;
}
function platformContentShape(item) { return item.content || {}; }
const promoStatus = {review_required:'검토 대기', approved:'승인 완료', rejected:'반려', queued:'발행 예약', publishing:'발행 중', published:'발행 완료', failed:'발행 실패'};
function normalizePromoIssueId(value) { return String(value || '').replace(/^topic-/, '').toLowerCase(); }
function renderPollPromotionStatuses(error = false) {
  for (const target of document.querySelectorAll('[data-promo-status]')) {
    if (error) { target.textContent='홍보 상태를 불러오지 못했습니다.'; continue; }
    const latest = new Map();
    for (const item of contents) {
      if (normalizePromoIssueId(item.issueId) !== normalizePromoIssueId(target.dataset.promoStatus) || item.status === 'rejected') continue;
      const key = item.platform + ':' + (item.content?.facebookDeletedAt ? 'removed' : item.status);
      const record = latest.get(key) || {item,count:0};
      record.count++;
      latest.set(key,record);
    }
    target.innerHTML = [...latest.values()].map(({item,count}) => `<span class="admin-status ${item.status==='failed'?'status-blocked':item.status==='published'?'status-good':'status-warn'}">${esc(platformNames[item.platform] || item.platform)} · ${esc(item.content?.facebookDeletedAt ? '게시물 삭제 완료' : promoStatus[item.status] || item.status)}${count>1?' '+count+'건':''}</span>`).join('') || '홍보 기록 없음';
  }
}
function render() {
  renderPollPromotionStatuses();
  const target = root(); if (!target) return;
  const scoped = contents.filter(item => normalizePromoIssueId(item.issueId) === normalizePromoIssueId(target.dataset.issueId) && item.status !== 'rejected');
  const counts = scoped.reduce((acc, item) => (acc[item.status] = (acc[item.status] || 0) + 1, acc), {});
  const pageInfo = contentPageInfo;
  const pageCount = pageInfo?.total == null ? null : Math.max(1, Math.ceil(pageInfo.total / pageInfo.pageSize));
  const pageNav = pageInfo && (pageInfo.page > 1 || pageInfo.hasMore)
    ? `<nav class="content-auto-pagination" aria-label="홍보 콘텐츠 페이지"><span>${pageInfo.start}–${pageInfo.end}${pageInfo.total == null ? '건' : ` / ${pageInfo.total}건`} · ${pageInfo.page}${pageCount ? ` / ${pageCount}페이지` : '페이지'}</span><div><button type="button" data-content-page="previous" ${pageInfo.page <= 1 ? 'disabled' : ''}>이전</button><button type="button" data-content-page="next" ${!pageInfo.hasMore ? 'disabled' : ''}>다음</button></div></nav>`
    : '';
  target.innerHTML = `
    <div class="content-auto-toolbar"><div><strong>승인 전 자동 발행 차단</strong><p>게시물은 관리자 검토·승인 후에만 예약 대기열에 들어갑니다. 네이버 블로그는 복사·수동 게시 방식입니다.</p><p>서비스 키와 계정 토큰은 API 설정에서 서버에 암호화 저장합니다.</p></div><button type="button" class="table-action" data-content-action="refresh">새로고침</button></div>
    <div class="content-status-strip"><span>현재 페이지 검토 대기 <b>${counts.review_required || 0}</b></span><span>현재 페이지 승인 <b>${counts.approved || 0}</b></span><span>현재 페이지 예약·발행 대기 <b>${counts.queued || 0}</b></span><span>현재 페이지 발행 완료 <b>${counts.published || 0}</b></span><span>현재 페이지 실패 <b>${counts.failed || 0}</b></span></div>
    <div class="content-auto-list">${scoped.map(renderContent).join('') || '<p class="table-empty">아직 생성된 콘텐츠가 없습니다.</p>'}</div>${pageNav}`;
}

async function findPollPhotos(query) {
  const result = await call('search-kakao-images', { query });
  return result.results || [];
}

let cardBrandMark;

async function loadCardBrandMark() {
  if (cardBrandMark) return;
  const image = new Image();
  const headerMark = document.querySelector('.brand-mark');
  image.src = headerMark?.currentSrc || headerMark?.src || new URL('./assets/siseon-mark.svg?v=terracotta', import.meta.url).href;
  try { await image.decode(); } catch { throw new Error('시선 아이콘을 불러오지 못했습니다.'); }
  cardBrandMark = image;
}

async function previewPollPhoto(info, title, color, format, brief) {
  await loadCardBrandMark();
  const response = await fetch(info.imageUrl, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('사진을 불러오지 못했습니다.');
  const photo = await createImageBitmap(await response.blob());
  try { return makePollShareCard({ ...brief, title, color, format, credit: info.sourceName }, photo); } finally { photo.close(); }
}

function naverBlogPreview(data, images, forClipboard = false) {
  const title = '<h2 style="margin:0 0 16px;font-size:28px;font-weight:800;line-height:1.35;color:#2d211d">' + esc(data.title || '') + '</h2>';
  const intro = naverParagraph(data.intro || '');
  const parts = String(data.body || '').split(/(\[사진 [123]\])/);
  const photo = index => forClipboard
    ? '<p style="margin:18px 0;color:#6c5147">[사진 ' + (index + 1) + ']</p>'
    : naverPhotoBlock(images, index);
  const paragraphs = text => text.split(/\n\s*\n/).map(naverParagraph).join('');
  if (parts.length === 1) return title + intro + paragraphs(parts[0]);
  let article = title + intro + paragraphs(parts[0]);
  for (let i=1; i<parts.length; i+=2) {
    const slot = Number(parts[i].match(/[123]/)?.[0]) - 1;
    const section = (parts[i+1] || '').trim();
    const [first = '', ...remaining] = section.split('\n');
    const heading = first.replace(/^#{1,6}\s*/, '').trim();
    article += photo(slot);
    if (heading) article += '<h3 style="margin:14px 0 10px;font-size:22px;line-height:1.4;font-weight:800;color:#963f2a">' + esc(heading) + '</h3>';
    article += paragraphs(remaining.join('\n'));
  }
  return article;
}

function naverParagraph(text) {
  return text.trim() ? '<p style="white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7">' + esc(text.trim()).replace(/\*\*([^*\n]+)\*\*/g, '<strong style="font-weight:800;color:#7e3323">$1</strong>').replace(/(^|\n)([-•]\s*)([^:\n]{1,40}:)/g, '$1$2<strong style="font-weight:800;color:#7e3323">$3</strong>') + '</p>' : '';
}

function naverPhotoBlock(images, index) {
  const alt = ['상황','배경과 조건','선택의 순간'][index];
  return images[index]
    ? '<figure style="margin:16px 0"><img style="display:block;width:100%;height:auto" loading="lazy" src="' + esc(images[index]) + '" alt="' + alt + '"><figcaption><a href="' + esc(images[index]) + '" target="_blank" rel="noopener noreferrer">사진 ' + (index+1) + ' 열기</a></figcaption></figure>'
    : '<p class="admin-footnote">사진 ' + (index+1) + ' · ' + alt + '</p>';
}

function encodeBlogPhoto(photo) {
  const canvas = document.createElement('canvas');
  canvas.width = 1120;
  canvas.height = 630;
  const scale = Math.max(canvas.width/photo.width, canvas.height/photo.height);
  const width = photo.width * scale, height = photo.height * scale;
  canvas.getContext('2d').drawImage(photo,(canvas.width-width)/2,(canvas.height-height)/2,width,height);
  return canvas.toDataURL('image/jpeg',.86).split(',')[1];
}

function backgroundCaption(brief = {}) {
  const intro = String(brief.summary || brief.intro || '').split('확인된 사실')[0].replace(/\s+/g, ' ').trim();
  const fact = String(brief.summary || '').split('확인된 사실')[1]?.split('\n').map(line => line.replace(/^\s*•\s*/, '').trim()).find(Boolean) || '';
  const sentences = (intro || fact).match(/[^.!?]+[.!?]?/g)?.map(line => line.trim()).filter(Boolean) || [];
  const concrete = sentences.filter(line => !/문제가 되고 있습니다[.!]?$|논의가 필요합니다[.!]?$/.test(line));
  const question = String(brief.title || '').trim();
  const context = concrete[0] || intro || fact;
  const shortContext = context.length > 78 ? context.slice(0, 78).replace(/\s+\S*$/, '') + '…' : context;
  const value = question && /[?？]$/.test(question) && !context.includes(question)
    ? shortContext + ' ' + question.slice(0, 60)
    : context;
  if (value.length <= 140) return value;
  const prefix = value.slice(0, 137);
  const end = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('。'));
  return end > 65 ? prefix.slice(0, end + 1) : prefix.replace(/\s+\S*$/, '') + '…';
}
function renderContent(item) {
  const removed = item.platform === 'facebook' && item.status === 'published' && item.content?.facebookDeletedAt;
  const statusLabel = removed ? '게시물 삭제 완료' : ({ review_required: '검토 대기', approved: '승인 완료', rejected: '반려', queued: '게시 대기', publishing: '게시 중', published: '게시 완료', failed: '게시 실패' })[item.status] || item.status;
  const editable = !['published', 'publishing'].includes(item.status);
  const sourceUrls = [...new Set([...(Array.isArray(item.sources) ? item.sources : []), item.publicTopicSource].filter(url => typeof url === 'string' && /^https:\/\//i.test(url)))];
  const sourceLinks = sourceUrls.map(url => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`).join(' · ') || (item.publicSourceLookupFailed ? '공개 안건 출처 조회 실패 · 새로고침해 주세요' : '등록된 출처 없음');
  const jsonValue = JSON.stringify(platformContentShape(item), null, 2);
  const jobState = item.errorMessage ? `<p class="content-error">${esc(item.errorMessage)}</p>` : '';
  const imageUrl = /^https:\/\//i.test(item.content?.imageUrl || '') ? item.content.imageUrl : '';
  const draftCards = Array.isArray(item.content?.imageUrls)
    ? item.content.imageUrls.filter(url => /^https:\/\//i.test(url)) : [];
  const imagePreview = draftCards.length >= 3 && draftCards.length <= 5
    ? '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:10px">' + draftCards.map((url,index) => {
      const label = index === 0 ? '안건 제목' : index === draftCards.length - 1 ? '참여 질문' : '쟁점 ' + index;
      return `<figure style="margin:0"><img class="content-image-preview" src="${esc(url)}" alt="${label}"><figcaption>${label}</figcaption></figure>`;
    }).join('') + '</div>'
    : ['instagram','facebook'].includes(item.platform) && imageUrl ? `<img class="content-image-preview" src="${esc(imageUrl)}" alt="홍보 이미지 시안" loading="lazy">` : '';
  const review = item.content?.imageReview;
  const reviewSummary = review?.summary ? `<details class="admin-image-review"><summary>사진 검수 결과 · ${esc(review.provider || '')} ${esc(review.model || '')}</summary><p>${esc(review.summary)}</p></details>` : '';
  let preview = item.platform === 'naver_blog' ? naverBlogPreview(item.content || {}, draftCards) : imagePreview + '<strong>' + esc(item.content?.title || '') + '</strong>' + naverParagraph(item.content?.body || item.content?.intro || '');
  const facebookIssueId = normalizePromoIssueId(item.issueId);
  if (item.platform === 'facebook' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(facebookIssueId)) {
    const link = 'https://siseontalk.com/?issue=' + encodeURIComponent(facebookIssueId);
    preview += `<p class="admin-footnote">게시 링크 · <a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(link)}</a></p>`;
  }
  const publishedLink = item.externalPostUrl && !removed ? `<p><a href="${esc(item.externalPostUrl)}" target="_blank" rel="noopener noreferrer">게시물 확인 ↗</a></p>` : '';
  const scheduleLabel = item.scheduledAt ? `<p class="admin-footnote">게시 예약 시각: ${esc(new Date(item.scheduledAt).toLocaleString('ko-KR'))} · 작업 ${esc(item.jobStatus || '')} · 재시도 ${Number(item.retryCount || 0)}회</p>` : '';
  const buttons = [
    draftCards.length >= 3 && draftCards.length <= 5 && ['facebook','instagram'].includes(item.platform) && ['review_required','failed'].includes(item.status)
      ? `<button type="button" data-content-action="save-background-caption" data-id="${esc(item.id)}">두 번째 카드 문구 수정</button>` : '',
    ['facebook','instagram'].includes(item.platform) && ['review_required','failed'].includes(item.status)
      ? `<button type="button" data-content-action="attach-finished-image" data-id="${esc(item.id)}">완성 이미지로 첨부</button>` : '',
    ['instagram'].includes(item.platform) && item.status === 'published' && item.external_post_id ? `<button type="button" data-content-action="delete-social-post" data-id="${esc(item.id)}">게시물 삭제</button>` : '',
    item.platform === 'facebook' && item.status === 'published' && item.external_post_id && !removed ? `<button type="button" data-content-action="delete-facebook-post" data-id="${esc(item.id)}">Facebook 게시물 삭제</button>` : '',
    editable ? '<button type="button" data-content-action="save" data-id="' + esc(item.id) + '">수정 저장</button>' : '',
    editable ? '<button type="button" data-content-action="regenerate" data-id="' + esc(item.id) + '">AI 재생성</button>' : '',
    ['instagram','facebook'].includes(item.platform) && ['review_required','failed'].includes(item.status) ? `<button type="button" data-content-action="generate-image" data-id="${esc(item.id)}">${imageUrl ? '투표 카드 다시 만들기' : '투표 카드 만들기'}</button>` : '',
    ['instagram','facebook'].includes(item.platform) && imageUrl && ['review_required','rejected','failed'].includes(item.status) ? `<button type="button" data-content-action="review-image" data-id="${esc(item.id)}">사진 AI 검수</button>` : '',
    ['review_required', 'rejected'].includes(item.status) ? '<button type="button" data-content-action="approve" data-id="' + esc(item.id) + '">검토 후 승인</button>' : '',
    ['review_required', 'approved'].includes(item.status) ? '<button type="button" data-content-action="reject" data-id="' + esc(item.id) + '">반려</button>' : '',
    item.status === 'approved' && item.platform === 'naver_blog' ? '<label class="content-post-url">네이버 게시물 주소<input type="url" data-post-url="' + esc(item.id) + '" placeholder="수동 게시 후 URL 입력"></label><button type="button" data-content-action="manual-publish" data-id="' + esc(item.id) + '">게시 완료 기록</button>' : '',
    item.platform === 'naver_blog' ? '<button type="button" data-content-action="copy" data-id="' + esc(item.id) + '">네이버용 복사</button>' : '',
    item.platform === 'naver_blog' ? '<button type="button" data-content-action="save-images" data-id="' + esc(item.id) + '">이미지 저장</button>' : '',
    item.status === 'approved' && item.platform !== 'naver_blog' ? '<label class="content-schedule">게시 예약<input type="datetime-local" data-schedule="' + esc(item.id) + '"></label><button type="button" data-content-action="publish" data-id="' + esc(item.id) + '">예약 / 지금 게시</button>' : '',
    item.status === 'failed' ? '<button type="button" data-content-action="retry" data-id="' + esc(item.id) + '">재시도</button>' : ''
  ].filter(Boolean).join('');
  const photoSearch = ['facebook', 'instagram'].includes(item.platform) && item.status === 'review_required'
    ? `<div><label>사진 검색어<input type="search" data-photo-keywords maxlength="120" value="${esc((item.issueTitle || item.content?.title || '').slice(0,120))}"></label>
      <button type="button" data-content-action="search-photos" data-id="${esc(item.id)}">웹에서 사진 찾기</button>
      <label>카드 색상<select data-photo-palette><option value="#102b24">딥그린</option><option value="#152742">네이비</option><option value="#352719">웜브라운</option></select></label><div data-photo-results aria-live="polite"></div></div>` : '';
  return `<article class="content-auto-card" data-content-card="${esc(item.id)}"><div class="content-auto-card-head"><div><span class="announcement-category">${esc(platformNames[item.platform] || item.platform)}</span><small>${esc(item.issueTitle || item.issueId || '')}</small></div><span class="admin-status ${['approved','queued','published'].includes(item.status) ? 'status-good' : item.status === 'failed' || item.status === 'rejected' ? 'status-blocked' : 'status-warn'}">${esc(statusLabel)}</span></div>
    <details${['facebook','instagram'].includes(item.platform) ? ' open' : ''}><summary>게시글 미리보기</summary>${preview}</details>
    ${editable ? `<label>플랫폼별 콘텐츠 JSON<textarea data-content-json="${esc(item.id)}" rows="12" spellcheck="false">${esc(jsonValue)}</textarea></label>` : ''}
    ${reviewSummary}${photoSearch}${['facebook','instagram'].includes(item.platform) && ['review_required','failed'].includes(item.status) ? '<label>카드에 넣을 사진<input type="file" accept="image/jpeg,image/png,image/webp" data-poll-photo></label><p class="admin-footnote">사용할 수 있는 사진을 선택한 뒤 ‘투표 카드 만들기’를 누르세요. 사진 없이 만들면 시선 배경에 제목이 표시됩니다.</p>' : ''}<p class="admin-footnote">출처: ${sourceLinks}</p>${scheduleLabel}${jobState}${publishedLink}<div class="content-auto-actions">${buttons}</div></article>`;
}
const integrationMeta = {
  openai: { title: 'OpenAI', group: 'site', description: '홍보 이미지 생성에 사용합니다. Gemini 사진 검수가 실패할 때의 예비 검수 API입니다. 연결 테스트는 이미지 한 장을 생성합니다.', privacy: 'API 입력을 모델 학습에 쓰지 않습니다. 기본 악용 모니터링 로그는 최대 30일 보관될 수 있습니다.', privacyUrl: 'https://developers.openai.com/api/docs/guides/your-data', fields: [{ name: 'apiKey', label: 'OpenAI API 키', type: 'password', placeholder: '저장한 키는 다시 표시되지 않습니다.' }] },
  exaone: { title: 'EXAONE', group: 'site', description: '현재 운영 자동 작성 경로에는 포함되지 않습니다. 공식 API 문서의 model ID는 k-exaone이며, 요금 조건은 EXAONE 계정에서 확인하세요.', privacy: '확인한 API 문서에 입력 보관 조건이 명시되어 있지 않습니다. 계정 약관을 확인하세요.', privacyUrl: 'https://docs.exaone.ai/en/docs/overview', fields: [{name:'apiKey',label:'EXAONE API 키',type:'password',placeholder:'EXAONE에서 발급한 키'},{name:'model',label:'모델 (선택)',type:'text',placeholder:'k-exaone'}] },
  gemini: { title: 'Google Gemini', group: 'site', description: '공개 자료의 SNS·블로그 초안, 자동 뉴스 검토·후보 생성은 Gemini 4 Hydrogen을 우선 사용합니다. 사진 검수와 연결 시험에는 Gemini 3.5 Flash-Lite를 사용합니다. 모델은 운영 경로별로 고정되어 있습니다. 아래 기능별 우선순위에서 공급자를 선택할 수 있습니다. 무료 tier 요청은 제품 개선에 사용될 수 있습니다.', privacy: '무료 단계의 프롬프트·응답은 Google 제품 개선에 사용될 수 있습니다.', privacyUrl: 'https://ai.google.dev/gemini-api/docs/pricing', fields: [{name:'apiKey',label:'Gemini API 키',type:'password',placeholder:'Google AI Studio에서 발급한 키'}] },
  openrouter: { title: 'OpenRouter', group: 'site', description: 'Groq와 Cloudflare 요청이 실패할 때 마지막으로 사용하는 텍스트 모델입니다. 고정 모델: nvidia/nemotron-3-ultra-550b-a55b:free. 무료 모델은 기본 계정 기준 분당 20회·하루 50회이며 실패도 하루 한도에 포함됩니다.', privacy: 'OpenRouter 기본 설정은 프롬프트를 저장하지 않지만, 선택된 모델 제공자의 보관·학습 정책과 계정 설정이 별도로 적용됩니다.', privacyUrl: 'https://openrouter.ai/docs/guides/privacy/provider-logging', fields: [{name:'apiKey',label:'OpenRouter API 키',type:'password',placeholder:'OpenRouter에서 발급한 키'}] },
  groq: { title: 'Groq', group: 'site', description: '공개 자료 Hydrogen 경로의 첫 대체 모델이며 베타 커뮤니티와 기타 텍스트 작업에 우선 사용합니다. 고정 모델: openai/gpt-oss-120b. Free tier는 제공 한도 내 무과금이며 한도를 넘으면 요청이 거부됩니다. Developer tier는 모델별 토큰 단가로 청구됩니다.', privacy: '일반 추론 입력은 기본 미보관입니다. 신뢰성·오용 조사 시 최대 30일 임시 보관될 수 있습니다.', privacyUrl: 'https://console.groq.com/docs/your-data', fields: [{name:'apiKey',label:'Groq API 키',type:'password',placeholder:'Groq Console에서 발급한 키'}] },
  cloudflare: { title: 'Cloudflare Workers AI', group: 'site', description: 'Groq 요청 실패 시 첫 번째 대체 텍스트 모델입니다. 운영 모델은 @cf/meta/llama-3.3-70b-instruct-fp8-fast로 고정되어 있습니다. 아래 기능별 우선순위에서 공급자를 선택할 수 있습니다. Free 요금제는 하루 10,000 Neurons까지 무료이며 초과 요청은 거부됩니다. Paid 요금제는 무료 할당량 초과분에 $0.011/1,000 Neurons가 적용됩니다.', privacy: '일반 추론 입력은 처리 후 보관하지 않으며 모델 학습에 쓰지 않습니다. 로그·상태 저장 기능은 예외입니다.', privacyUrl: 'https://developers.cloudflare.com/workers-ai/platform/data-usage/', fields: [{name:'apiKey',label:'Cloudflare API 토큰',type:'password',placeholder:'Workers AI 사용 권한이 있는 토큰'},{name:'accountId',label:'Cloudflare Account ID',type:'text',placeholder:'32자리 Account ID'}] },
  instagram: { title: 'Instagram', group: 'marketing', description: '비즈니스/크리에이터 계정의 게시 권한 토큰과 계정 ID를 연결합니다.', fields: [{ name: 'accessToken', label: '액세스 토큰', type: 'password', placeholder: 'Meta에서 발급한 액세스 토큰' }, { name: 'accountId', label: 'Instagram 계정 ID', type: 'text', placeholder: 'Instagram professional account ID' }] },
  facebook: { title: 'Facebook 페이지', group: 'marketing', description: '게시 권한이 있는 Facebook 페이지 토큰과 페이지 ID를 연결합니다.', fields: [{ name: 'accessToken', label: '페이지 액세스 토큰', type: 'password', placeholder: 'Meta에서 발급한 페이지 액세스 토큰' }, { name: 'accountId', label: 'Facebook 페이지 ID', type: 'text', placeholder: 'Facebook Page ID' }] }
};
function connectionLight(status) { const label = status === 'connected' ? '마지막 연결 시험 성공' : status === 'error' ? '마지막 연결 시험 실패' : '연결 시험 기록 없음'; return `<span class="connection-light ${status === 'connected' ? 'is-on' : 'is-off'}" aria-label="${label}"></span>`; }
function integrationIdentityLabel(provider) {
  return ['openrouter', 'groq', 'gemini', 'openai', 'exaone', 'cloudflare'].includes(provider)
    ? '마지막 시험 응답 모델' : '연결 계정';
}
async function getIntegrations() {
  if (!isAdmin) throw new Error('운영자 로그인이 필요합니다.');
  const { integrations = [] } = await call('integrations-list');
  return integrations;
}
const aiUsageTaskLabels = {
  topic_news_screen:'뉴스 소재 검수',community_comment_review:'공개 댓글 관점 검수',topic_generation:'안건 후보 생성',
  topic_rewrite:'안건 문안 재작성',social_draft:'홍보 초안 생성',blog_edit:'네이버 블로그 편집',
  image_generation:'이미지 생성',image_review:'이미지 검수',beta_bot_content:'베타 커뮤니티 콘텐츠',connection_test:'연결 테스트',
  role_topic_selection:'역할 시험 · 안건 선별',role_social_draft:'역할 시험 · SNS 문안',role_naver_edit:'역할 시험 · 블로그 편집',
  role_image_generate:'역할 시험 · 이미지 생성',role_image_review:'역할 시험 · 이미지 검수'
};
function renderAiUsageSummaryRow(row) {
  const count = (value) => value == null || !Number.isFinite(Number(value)) ? '미제공' : new Intl.NumberFormat('ko-KR').format(Number(value));
  const latency = (value) => value == null || !Number.isFinite(Number(value)) ? '—' : `${Math.round(Number(value))} ms`;
  const cost = row.estimated_cost_usd == null || !Number.isFinite(Number(row.estimated_cost_usd)) ? '산정 불가' : `$${Number(row.estimated_cost_usd).toFixed(6)}`;
  const rate = row.success_rate == null || !Number.isFinite(Number(row.success_rate)) ? '—' : `${Number(row.success_rate)}%`;
  const taskLabel = aiUsageTaskLabels[row.task] || '기타';
  return `<tr><td>${esc(taskLabel)}</td><td>${esc(row.provider)}</td><td>${esc(row.model)}</td><td>${count(row.attempts)}</td><td>${rate}</td><td>${latency(row.p50_latency_ms)} / ${latency(row.p95_latency_ms)}</td><td>${count(row.input_tokens)}</td><td>${count(row.output_tokens)}</td><td>${cost}</td></tr>`;
}
function renderAiUsageFailureWarning(rows, days=30) {
  const productionTasks = new Set(['topic_news_screen','community_comment_review','topic_generation','topic_rewrite','social_draft','blog_edit','image_generation','image_review','beta_bot_content']);
  const providerFailures = new Map();
  for (const row of rows) {
    const attempts = Number(row.attempts);
    const successRate = Number(row.success_rate);
    if (!productionTasks.has(row.task) || !Number.isFinite(attempts) || attempts < 1 || row.success_rate == null || !Number.isFinite(successRate)) continue;
    const summary = providerFailures.get(row.provider) || { attempts: 0, successes: 0, tasks: new Set() };
    summary.attempts += attempts;
    summary.successes += Math.round(attempts * successRate / 100);
    summary.tasks.add(aiUsageTaskLabels[row.task] || '기타');
    providerFailures.set(row.provider, summary);
  }
  const warnings = [...providerFailures.entries()].filter(([, summary]) => summary.attempts >= 3 && summary.successes / summary.attempts < 0.8);
  if (!warnings.length) return '';
  return `<strong>AI 공급자 오류를 확인해 주세요</strong><ul>${warnings.map(([provider, summary]) => `<li>${esc(provider)} · 선택한 ${Number(days)}일 동안 운영 요청 ${summary.attempts}회 중 ${summary.attempts-summary.successes}회 실패 · ${esc([...summary.tasks].join(', '))}</li>`).join('')}</ul><p>실패 원인은 한도 초과·공급자 장애·응답 형식 오류 등일 수 있습니다. 이 집계만으로 원인을 단정하지 말고 공급자 상태와 연결 시험 결과를 함께 확인하세요.</p>`;
}
let aiUsageRequestVersion = 0;
async function loadAiUsageSummary(days=30) {
  const target = document.querySelector('#aiUsageSummaryRows');
  const status = document.querySelector('#aiUsageSummaryStatus');
  const alert = document.querySelector('#aiUsageSummaryAlert');
  if (!target || !status || !isAdmin) return;
  const requestVersion = ++aiUsageRequestVersion;
  const isCurrent = () => requestVersion === aiUsageRequestVersion && isAdmin && target.isConnected;
  status.textContent = 'AI 사용 현황을 불러오는 중입니다.';
  target.innerHTML = '<tr><td colspan="9">조회 중…</td></tr>';
  if (alert) { alert.hidden = true; alert.textContent = ''; }
  try {
    const { rows = [] } = await call('ai-usage-summary',{days:Number(days)});
    if (!isCurrent()) return;
    target.innerHTML = rows.length ? rows.map(renderAiUsageSummaryRow).join('') : '<tr><td colspan="9">선택한 기간의 AI 호출 기록이 없습니다.</td></tr>';
    const warningMarkup = renderAiUsageFailureWarning(rows, days);
    if (alert && warningMarkup) {
      alert.innerHTML = warningMarkup;
      alert.hidden = false;
    }
    status.textContent = '공급자가 제공한 사용량만 합산합니다. 추정 비용은 공개 단가 기준이며 실제 청구액은 계정 요금제·무료 할당량에 따라 다를 수 있습니다. 토큰·요금 정보가 없는 모델은 산정 불가로 표시됩니다.';
  } catch (error) {
    if (!isCurrent()) return;
    target.innerHTML = '<tr><td colspan="9">사용 현황을 불러오지 못했습니다.</td></tr>';
    if (alert) { alert.hidden = true; alert.textContent = ''; }
    status.textContent = error.message || '권한 또는 데이터베이스 상태를 확인해 주세요.';
  }
}
async function renderApiSettings() {
  const target = document.querySelector('#apiSettingsRoot'); if (!target) return;
  if (!isAdmin) { target.innerHTML = '<div class="content-auth-panel"><h2>운영자 로그인 필요</h2><p>API 연결 정보는 운영자만 확인하고 변경할 수 있습니다.</p></div>'; return; }
  const expandedProviders = new Set([...target.querySelectorAll('details[data-integration-edit][open]')].map(details => details.dataset.integrationEdit));
  target.innerHTML = '<p>연결 상태를 확인하고 있습니다.</p>';
  try {
    const rows = await getIntegrations(); const statusMap = new Map(rows.map((row) => [row.provider, row]));
    const card = (provider) => {
      const meta = integrationMeta[provider]; const row = statusMap.get(provider); const active = row?.status === 'connected';
      const identityLabel = integrationIdentityLabel(provider);
      const runtimeState = window.SISEON_ADMIN_OPERATIONS.integrationRuntimeState(row);
      const runtimeLabel = runtimeState === 'enabled' ? '운영 설정 ON' : runtimeState === 'disabled' ? '운영 설정 OFF' : '운영 설정 확인 필요';
      const runtimeClass = runtimeState === 'enabled' ? 'active' : 'inactive';
      const connectionLabel = active ? '마지막 연결 시험 성공' : row?.status === 'error' ? '마지막 연결 시험 실패' : '연결 시험 기록 없음';
      const fields = meta.fields.map((field) => `<label>${esc(field.label)}<input name="${field.name}" type="${field.type}" ${field.name === 'apiKey' ? 'autocomplete="new-password"' : ''} placeholder="${esc(field.placeholder)}" ${field.name === 'model' ? '' : 'required'}></label>`).join('');
      const privacy = meta.privacy ? `<p class="admin-footnote"><strong>입력 데이터 처리</strong> · ${esc(meta.privacy)} ${meta.privacyUrl ? `<a href="${esc(meta.privacyUrl)}" target="_blank" rel="noopener noreferrer">공식 안내</a>` : ''}</p>` : '';
      const tested = (row?.last_tested_at ? `마지막 확인 ${esc(new Date(row.last_tested_at).toLocaleString('ko-KR'))}` : '아직 연결 테스트를 하지 않았습니다.') + (row?.cooldown_until && Date.parse(row.cooldown_until)>Date.now() ? ` · ${esc(new Date(row.cooldown_until).toLocaleTimeString('ko-KR'))} 이후 재시도` : '');
      const error = row?.status === 'error' && row.last_error ? `<p class="integration-error">${esc(row.last_error)}</p>` : '';
      const accountLabel = active ? `${identityLabel} · ${esc(row.account_label || '연결됨')} · ` : '';
      return `<article class="integration-card"><div class="integration-card-head"><div>${connectionLight(row?.status)}<h3>${esc(meta.title)}</h3></div><span class="integration-state ${runtimeClass}">${runtimeLabel}</span></div><p>${esc(meta.description)}</p>${privacy}<small class="integration-account"><strong>${connectionLabel}</strong> · ${accountLabel}${tested}</small>${error}<div class="integration-actions"><button type="button" class="table-action" data-integration-action="test" data-provider="${provider}">저장된 정보 테스트</button>${row ? `<button type="button" class="table-action" data-integration-action="disconnect" data-provider="${provider}">연결 해제</button>` : ''}</div><p class="admin-footnote" data-integration-message="${provider}" aria-live="polite"></p><details data-integration-edit="${provider}"${expandedProviders.has(provider) ? ' open' : ''}><summary>${row ? '연결 설정 수정' : '연결 설정'}</summary><form data-integration-form="${provider}">${fields}<div class="integration-actions"><button class="primary-button" type="submit">저장하고 연결 테스트</button></div></form></details></article>`;
    };
    const summary = (providers) => {
      const state = window.SISEON_ADMIN_OPERATIONS.summarizeIntegrationStates(rows, providers);
      return `${state.enabled}/${state.total} 운영 설정 ON · ${state.connected}/${state.total} 마지막 시험 기록 성공`;
    };
    const aiProviders = ['openrouter', 'groq', 'gemini', 'openai', 'exaone', 'cloudflare'];
    const socialProviders = ['facebook', 'instagram'];
    target.innerHTML = `
      <section class="integration-group" aria-labelledby="aiRoleSettingsHeading">
        <div class="integration-group-heading"><div><h2 id="aiRoleSettingsHeading">기능별 AI 모델 선택</h2><p>허용된 모델 중 첫 번째 모델을 선택합니다. 실패하면 기존 순서의 나머지 모델을 시도합니다.</p></div></div>
        <div id="aiRoleSettings" aria-live="polite">모델 설정을 불러오는 중입니다.</div>
      </section>
      <section class="integration-group">
        <div class="integration-card"><div class="integration-card-head"><div><h3>역할별 API 테스트</h3></div><span class="integration-state manual">운영 경로 미변경</span></div><p>안건 선별·SNS/네이버 문안·이미지 생성·사진 검수를 역할별 고정 모델로 시험합니다. 실제 요청 결과만 화면에 표시합니다.</p><a href="./ai-api-test.html" class="primary-button" style="display:inline-block;text-decoration:none">테스트 페이지 열기 →</a></div>
      </section>
      <section class="integration-group">
        <div class="integration-group-heading"><div><h2>AI 서비스</h2><p>안건·홍보 문구와 이미지 생성에 사용합니다.</p></div><span class="integration-summary">${summary(aiProviders)}</span></div>
        <div class="integration-card">
          <h3>기본 자동 전환 순서</h3>
          <p>기능별 모델 선택을 저장하면 해당 기능의 첫 모델이 바뀝니다. 나머지는 아래 기본 순서를 유지합니다.</p>
          <p><strong>공개 자료 SNS·블로그 초안, 자동 뉴스 검토·후보 생성</strong> · Gemini (gemini-4-hydrogen) → Groq (openai/gpt-oss-120b) → Cloudflare (@cf/meta/llama-3.3-70b-instruct-fp8-fast) → OpenRouter (nvidia/nemotron-3-ultra-550b-a55b:free)</p>
          <p><strong>베타 커뮤니티·기타 텍스트</strong> · Groq (openai/gpt-oss-120b) → Cloudflare (@cf/meta/llama-3.3-70b-instruct-fp8-fast) → OpenRouter (nvidia/nemotron-3-ultra-550b-a55b:free). 미공개 입력은 Hydrogen 경로에서 제외합니다.</p>
          <p><strong>이미지 생성</strong> · OpenAI API 고정 (현재 운영 모델은 연결 시험 카드와 다를 수 있음)</p>
          <p><strong>사진 검수</strong> · Gemini (gemini-3.5-flash-lite) → OpenAI (gpt-6-luna). OpenAI는 Gemini 검수 실패 때만 대체로 호출됩니다.</p>
          <p>각 공급자의 운영 ON/OFF와 마지막 시험 결과는 별도 정보입니다. 카드의 성공 표시는 저장된 설정을 사용한 과거 시험 응답이며 현재 운영 모델의 정상 작동이나 잔액을 보증하지 않습니다. ‘마지막 시험 응답 모델’은 그 연결 시험이 응답한 모델명이며 운영 경로 모델이라고 단정하지 않습니다. EXAONE은 현재 자동 작성 경로에서 사용하지 않습니다. OFF 공급자와 재시도 대기 중인 공급자는 서버 실행 순서에서 건너뜁니다. 자동 전환 경로 시험은 Groq → Cloudflare → OpenRouter를 실제 호출하며 사용량·요금이 발생할 수 있습니다. Groq Free tier 한도 초과 시 요청은 거부되고 Developer tier는 과금됩니다. Cloudflare Free tier는 무료 한도 초과 요청을 거부하며 Paid 요금제는 초과 사용량을 청구할 수 있습니다. OpenAI 연결 시험은 이미지 한 장을 생성합니다.</p>
          <div class="integration-actions"><button type="button" class="table-action" data-integration-action="fallback-test">자동 전환 경로 테스트</button></div>
          <p id="aiFallbackTestResult" aria-live="polite"></p>
        </div>
        <p class="admin-footnote">각 카드는 공급자의 공개 기본 정책을 요약합니다. 실제 계정 설정·요금제·OpenRouter 경유 모델 제공자의 정책에 따라 달라질 수 있으니 공식 안내와 계정 설정을 확인하세요. 이름·주소·이미지 등 모든 개인정보를 자동으로 가린다는 뜻은 아닙니다.</p>
        <div class="integration-grid">${aiProviders.map(card).join('')}</div>
      </section>
      <section class="integration-group" aria-labelledby="aiUsageHeading">
        <div class="integration-group-heading"><div><h2 id="aiUsageHeading">AI 사용 현황</h2><p>실제 호출 시도별 공급자·모델 사용량과 응답 결과입니다. 프롬프트와 생성 문장은 저장하지 않습니다.</p></div><label>조회 기간 <select data-ai-usage-days><option value="7">최근 7일</option><option value="30" selected>최근 30일</option><option value="90">최근 90일</option></select></label></div>
        <div id="aiUsageSummaryAlert" class="ai-usage-alert" role="alert" hidden></div><p id="aiUsageSummaryStatus" class="admin-footnote" aria-live="polite">조회 중…</p>
        <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>기능</th><th>공급자</th><th>모델</th><th>호출</th><th>성공률</th><th>응답시간 p50/p95</th><th>입력 토큰</th><th>출력 토큰</th><th>추정 비용(USD)</th></tr></thead><tbody id="aiUsageSummaryRows"><tr><td colspan="9">조회 중…</td></tr></tbody></table></div>
      </section>
      <section class="integration-group">
        <div class="integration-group-heading"><div><h2>마케팅·광고 채널</h2><p>연결된 채널만 투표 관리의 홍보 초안 생성에서 선택할 수 있습니다.</p></div><span class="integration-summary">${summary(socialProviders)}</span></div>
        <div class="integration-grid">${socialProviders.map(card).join('')}<article class="integration-card integration-manual"><div class="integration-card-head"><div><span class="connection-light is-manual"></span><h3>네이버 블로그</h3></div><span class="integration-state manual">수동 게시</span></div><p>네이버 공식 블로그 글쓰기 API는 종료되어 직접 자동 게시 연결을 제공할 수 없습니다.</p><small class="integration-account">콘텐츠 자동화에서 원고를 복사해 블로그에 직접 게시할 수 있습니다.</small></article></div>
      </section>
      <details><summary>연결 테스트 및 키 보관 안내</summary><p class="integration-security-note">API 키와 액세스 토큰은 Supabase Vault에 암호화해 저장합니다. 이 화면은 저장된 비밀값을 다시 표시하지 않습니다. AI 연결 테스트는 짧은 실제 생성 요청이며 사용량이 소모될 수 있습니다. 초록색은 마지막 테스트 성공을 뜻하며 무료 한도나 잔액을 보장하지 않습니다. 마케팅 채널 테스트는 계정 접근만 확인합니다.</p></details>`;
    target.querySelector('[data-ai-usage-days]')?.addEventListener('change',(event)=>loadAiUsageSummary(event.target.value));
    void loadAiUsageSummary(30);
    void loadAiRoleSettings();
  } catch (error) { target.innerHTML = `<div class="moderation-guidance"><strong>연결 확인 실패</strong><span>${esc(error.message)}. 새 API 설정 데이터베이스 구조가 아직 배포되지 않았는지 확인해 주세요.</span></div>`; }
}
async function loadAiRoleSettings() {
  const target=document.querySelector('#aiRoleSettings');
  if(!target || !isAdmin) return;
  try {
    const {roles=[]}=await call('ai-role-settings-list');
    if(!target.isConnected) return;
    target.innerHTML=roles.map(role=>`<form class="integration-card" data-ai-role-form="${esc(role.role)}">
      <label>${esc(role.label)} <select name="provider">
        <option value="" ${role.preferred==null?'selected':''}>기본 순서 · ${esc(role.options[0]?.model || '')}</option>
        ${role.options.map(option=>`<option value="${esc(option.provider)}" ${role.preferred===option.provider?'selected':''} ${option.enabled===false?'disabled':''}>${esc(option.provider)} · ${esc(option.model)}${option.enabled===false?' · 운영 OFF':option.cooldownUntil && Date.parse(option.cooldownUntil)>Date.now()?' · 재시도 대기':option.connected?' · 마지막 시험 성공':' · 연결 시험 확인 필요'}</option>`).join('')}
      </select></label><button type="submit" class="table-action">모델 설정 저장</button>
      <p data-ai-role-message role="status"></p></form>`).join('');
  } catch(error) {
    if(target.isConnected) target.textContent='기능별 모델 설정을 불러오지 못했습니다. 운영 설정 배포 상태를 확인해 주세요.';
  }
}
async function loadContents() {
  if (!isAdmin) return;
  renderNotice('콘텐츠와 게시 이력을 불러오는 중입니다.');
  try {
    const target = root();
    const issueId = target?.dataset.issueId || '';
    if (!issueId) contentPage = 1;
    const result = await call('list', { ...(issueId ? { issueId } : {}), page: contentPage });
    contents = result.contents || [];
    contentPageInfo = result.pageInfo || null;
    contentPage = contentPageInfo?.page || 1;
    render();
  }
  catch (error) { renderPollPromotionStatuses(true); renderNotice(error.message || '콘텐츠를 불러오지 못했습니다.', true); }
}
function renderAuthState() {
  const target = root();
  if (!target) { if (isAdmin && document.querySelector('[data-promo-status]')) loadContents(); return; }
  if (!currentUser) {
    target.innerHTML = '<div class="content-auth-panel"><h2>운영자 인증</h2><p>Supabase Auth 운영자 계정으로 로그인합니다. 승인된 관리자 계정만 콘텐츠를 관리할 수 있습니다.</p><form id="contentAdminLogin"><label>이메일<input name="email" type="email" autocomplete="username" required></label><label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label><button class="primary-button" type="submit">관리자 로그인</button></form></div>';
  } else if (!isAdmin) {
    target.innerHTML = `<div class="content-auth-panel"><h2>관리자 권한이 없습니다</h2><p>${esc(currentUser.email || '')} 계정에 서버 관리자 권한이 설정되어 있지 않습니다.</p><button type="button" class="table-action" data-content-action="logout">로그아웃</button></div>`;
  } else loadContents();
}
async function init() {
  const config = window.SISEON_SUPABASE_CONFIG;
  if (!config || !config.url || config.url.includes('YOUR_PROJECT_REF') || !config.publishableKey || config.publishableKey.includes('REPLACE_WITH')) {
    renderNotice('Supabase 프로젝트 URL과 publishable key를 supabase-config.js에 입력해야 관리자 기능을 사용할 수 있습니다.');
    return;
  }
  try {
    supabase = createClient(config.url, config.publishableKey);
    window.SISEON_CONTENT_AUTOMATION = {
      renderApiSettings,
      getIntegrations,
      async loadContents() { return loadContents(); },
      async generateForPoll(issue, selectedPlatforms, onImages, onProgress) {
        if (!isAdmin) throw new Error('운영자 로그인이 필요합니다.');
        const result = onProgress
          ? await generateWithProgress({ ...issue, platforms: selectedPlatforms }, onProgress)
          : await call('generate', { ...issue, platforms: selectedPlatforms });
        const drafts = (result.drafts || []).filter(draft => ['facebook','instagram'].includes(draft.platform));
        const imageErrors = [];
        const backgrounds = [];
        const count = [3,4,5].includes(Number(issue.cardCount)) ? Number(issue.cardCount) : 3;
        const cardRoles = ['main', ...Array.from({length:count-2}, () => 'conflict'), 'choice'];
        try {
          const blogs = (result.drafts || []).filter(draft => draft.platform === 'naver_blog');
          if (drafts.length || blogs.length) onImages?.();
          const reusable = Array.isArray(issue.cardImages) ? issue.cardImages.slice(0,5) : [];
          const roles = cardRoles;
          for (const [index,cardRole] of (drafts.length ? roles : []).entries()) {
            try {
              let source;
              if (reusable.length) source = reusable[index % reusable.length];
              else {
                const generated = await call('promo-background', {
                  issueId: issue.issueId, title: issue.title, summary: issue.summary, cardRole
                });
                source = generated.image;
              }
              const response = await fetch(source);
              if (!response.ok) throw new Error('안건 사진을 불러오지 못했습니다.');
              backgrounds.push(await createImageBitmap(await response.blob()));
            } catch (error) {
              backgrounds.push(null);
              imageErrors.push(cardRole + ' 배경 · ' + error.message);
            }
          }
          for (const draft of drafts) {
            try {
              await loadCardBrandMark();
              const photos = backgrounds.slice(0,count);
              const images = makeSocialCardSet(issue, draft, photos);
              await call('save-poll-share-card', { id: draft.id, images });
            } catch (error) {
              imageErrors.push((platformNames[draft.platform] || draft.platform) + ': ' + error.message);
            }
          }
          for (const draft of blogs) {
            try {
              const images = [];
              const roles = ['naver-situation','naver-context','naver-choice'];
              for (const [index,cardRole] of roles.entries()) {
                const generated = await call('promo-background', {issueId:issue.issueId,title:issue.title,
                  summary:issue.summary,cardRole,imageBrief:draft.content?.imageBriefs?.[index]});
                const photo = await createImageBitmap(await (await fetch(generated.image)).blob());
                try { images.push(encodeBlogPhoto(photo)); } finally { photo.close(); }
              }
              await call('save-poll-share-card', {id:draft.id,images});
            } catch (error) { imageErrors.push('네이버 블로그 사진 · ' + error.message); }
          }
        } finally { backgrounds.forEach(photo => photo?.close()); }
        return {...result, imageErrors};
      }
    };
    window.SISEON_CLEAR_TOPICS_LISTENER?.abort();
    document.querySelector('#clearPendingTopics')?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      if (!window.confirm('모든 분야의 검토 대기 후보를 영구 삭제할까요?')) return;
      button.disabled = true;
      const status = document.querySelector('#topicGenerationStatus');
      try {
        const { deletedCount } = await call('topics-clear-pending');
        if (status) status.textContent = `검토 대기 후보 ${deletedCount}개를 삭제했습니다.`;
        try { await window.SISEON_TOPIC_ADMIN.list(); }
        catch { if (status) status.textContent += ' 목록을 갱신하려면 페이지를 새로고침하세요.'; }
      } catch (error) {
        if (status) status.textContent = error.message || '후보안건을 비우지 못했습니다.';
      } finally {
        button.disabled = false;
      }
    }, { signal: (window.SISEON_CLEAR_TOPICS_LISTENER = new AbortController()).signal });
    window.SISEON_TOPIC_ADMIN = {
      async list() {
        const { candidates, scheduled, hidden, guidelines } = await call('topics-list');
        const guidelineView = document.querySelector('#topicGuidelinesText');
        if (guidelineView) guidelineView.textContent = guidelines?.text ? `적용 버전: ${guidelines.version}\n\n${guidelines.text}` : '서버에 새 작성 지침이 아직 배포되지 않았습니다. content-admin 함수를 업데이트해 주세요.';
        const mapped = (candidates || []).map(topicDraftFromRow);
        const hiddenMapped = (hidden || []).map((row) => ({...topicDraftFromRow(row),status:'hidden',publishedAt:row.published_at,expiresAt:row.expires_at,hiddenAt:row.hidden_at}));
        window.dispatchEvent(new CustomEvent('siseon-topic-candidates-loaded', { detail: { candidates: mapped, scheduled: scheduled || [], hidden: hiddenMapped } }));
        return mapped;
      },
      async discover(keyword, topicField, mode, progress) { const data={keyword,topicField,mode}; return progress ? generateWithProgress(data,progress,'topics-discover') : call('topics-discover',data); },
      async cardAssets(action, payload) { return call(action, payload); },
      async rewrite(draft) {
        const { id, title, intro, facts, voteOptions, forText, againstText } = draft;
        return call('topics-rewrite', { id, title, intro, facts, voteOptions, forText, againstText });
      },
      async createManual(payload) {
        const result = await call('topics-create-manual', payload);
        await this.list();
        return result;
      },
      async generate(payload, progress) {
        const result = progress ? await generateWithProgress(payload,progress,'topics-generate') : await call('topics-generate', payload);
        let candidates;
        try { candidates=await this.list(); } catch { return {...result,generatedCount:result.candidates?.length||0,refreshWarning:true}; }
        return { ...result, generatedCount: result.candidates?.length || 0, candidates };
      },
      async save(draft) {
        await call('topics-save', {
          id: draft.id, imageKeywords: draft.imageKeywords, cardSummary: draft.cardSummary, voteOptions: draft.voteOptions, category: draft.category, title: draft.title, intro: draft.intro,
          trendingReason: draft.trendingReason, facts: draft.facts, source: draft.source,
          sourceDate: draft.sourceDate, sourceUrl: draft.sourceUrl, forText: draft.forText, againstText: draft.againstText
        });
        return this.list();
      },
      async review(id, decision, note = '') {
        const result = await call('topics-review', { id, decision, note });
        const candidates = await this.list();
        return { ...result, candidates };
      },
      async publishNow(id) {
        const result = await call('topics-publish-now', { id });
        await this.list();
        return result;
      },
      async manage(id, managementAction, note = '') {
        const result = await call('topics-manage', { id, managementAction, note });
        try { await this.list(); }
        catch (error) { result.refreshWarning = error.message || '관리자 목록 새로고침에 실패했습니다.'; }
        return result;
      }
    };
    supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user || null;
      // Supabase may emit SIGNED_IN again when the same tab regains focus.
      if (isAdmin && user && currentUser?.id === user.id && ['SIGNED_IN', 'TOKEN_REFRESHED'].includes(event)) {
        currentUser = user;
        return;
      }
      const revision = ++adminAuthRevision;
      const revokeAdminView = isAdmin || !user;
      currentUser = user; isAdmin = false;
      if (revokeAdminView) window.dispatchEvent(new CustomEvent('siseon-admin-signed-out'));
      const updateAuthView = async () => {
        if (revision !== adminAuthRevision) return;
        if (user) {
          let verified = false;
          try { await call('list'); verified = true; } catch { /* 권한 확인 실패 */ }
          if (revision !== adminAuthRevision) return;
          isAdmin = verified;
          if (isAdmin) {
            try { await window.SISEON_TOPIC_ADMIN.list(); }
            catch (error) { if (revision === adminAuthRevision) window.dispatchEvent(new CustomEvent('siseon-topic-candidates-error', { detail: { message: `AI 안건 저장소를 읽지 못했습니다. 새 데이터베이스 구조를 적용했는지 확인해 주세요. (${error.message})` } })); }
          }
        }
        if (revision !== adminAuthRevision) return;
        if (isAdmin) window.dispatchEvent(new CustomEvent('siseon-admin-authenticated'));
        const operatorNote = document.querySelector('.admin-operator small');
        if (operatorNote) operatorNote.textContent = isAdmin ? 'Supabase 관리자 권한 확인 완료 · 각 메뉴의 저장 결과 확인' : user ? '운영자 권한 없음' : '로그인 필요';
        renderAuthState();
      };
      setTimeout(updateAuthView, 0);
    });
  } catch (error) { renderNotice(`Supabase 초기화 실패: ${error.message}`, true); }
}

document.querySelector('#adminAccessLogin')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const message = document.querySelector('#adminLoginMessage');
  const button = event.submitter;
  if (!supabase) { message.textContent = 'Supabase 설정을 확인할 수 없습니다.'; return; }
  button.disabled = true; message.textContent = '운영자 계정을 확인하고 있습니다.';
  const { error } = await supabase.auth.signInWithPassword({ email: form.get('email'), password: form.get('password') });
  if (error) {
    message.textContent = '로그인 정보를 확인해 주세요.';
    button.disabled = false;
    return;
  }
  try {
    await call('list');
    message.textContent = '';
    // 관리자 화면은 인증 상태 변경 검증이 완료된 뒤 열립니다.
  } catch (authError) {
    await supabase.auth.signOut();
    message.textContent = authError.message || '이 계정에는 운영자 권한이 없습니다.';
    button.disabled = false;
  }
});
document.querySelector('#adminLogoutButton')?.addEventListener('click', async () => {
  if (supabase) await supabase.auth.signOut();
});
document.querySelector('#adminLoginDialog')?.addEventListener('close', () => {
  const form = document.querySelector('#adminAccessLogin');
  if (form) form.reset();
  const message = document.querySelector('#adminLoginMessage');
  if (message) message.textContent = '';
  const button = form?.querySelector('button[type="submit"]');
  if (button) button.disabled = false;
});

document.querySelector('.admin-sidebar')?.addEventListener('click', (event) => {
  if (event.target.closest('[data-admin-page="content-automation"]')) setTimeout(() => {
    if (currentUser && isAdmin) loadContents();
    else if (currentUser) renderAuthState();
    else if (!window.SISEON_SUPABASE_CONFIG || window.SISEON_SUPABASE_CONFIG.url.includes('YOUR_PROJECT_REF')) renderNotice('Supabase 프로젝트 설정이 아직 입력되지 않았습니다. README의 Supabase 설정 순서를 먼저 완료하세요.');
    else if (supabase) renderAuthState();
  }, 0);
});
document.querySelector('#adminPageContent')?.addEventListener('change', (event) => {
  const form=event.target.closest('[data-ai-role-form]');
  if(!form || event.target.name!=='provider') return;
  const message=form.querySelector('[data-ai-role-message]');
  if(message) message.textContent='변경 사항을 저장해 주세요.';
});
document.querySelector('#adminPageContent')?.addEventListener('submit', async (event) => {
  const roleForm=event.target.closest('[data-ai-role-form]');
  if(roleForm) {
    event.preventDefault();
    if(roleForm.dataset.saving==='true') return;
    const select=roleForm.querySelector('select');
    const message=roleForm.querySelector('[data-ai-role-message]');
    if(!select || select.selectedOptions[0]?.disabled) {
      if(message) message.textContent='사용 가능한 모델을 선택해 주세요.';
      return;
    }
    const provider=select.value || null;
    if(!window.confirm('이 기능의 우선 모델을 변경할까요? 다음 AI 요청부터 적용됩니다.')) return;
    roleForm.dataset.saving='true';
    const button=event.submitter;
    if(button) button.disabled=true;
    if(select) select.disabled=true;
    if(message) message.textContent='저장 중입니다.';
    try {
      await call('ai-role-settings-save',{role:roleForm.dataset.aiRoleForm,provider});
      if(message) message.textContent='저장했습니다.';
    } catch(error) {
      if(message) message.textContent=error.message || '저장하지 못했습니다.';
    } finally { delete roleForm.dataset.saving; if(button) button.disabled=false; if(select) select.disabled=false; }
    return;
  }
  const integrationForm = event.target.closest('[data-integration-form]');
  if (integrationForm) {
    event.preventDefault();
    const provider = integrationForm.dataset.integrationForm; const formData = new FormData(integrationForm);
    const credentials = ['openai','exaone','openrouter','groq','cloudflare','gemini'].includes(provider)
      ? { apiKey: formData.get('apiKey'), model: formData.get('model'), accountId: formData.get('accountId') }
      : { accessToken: formData.get('accessToken'), accountId: formData.get('accountId') };
    const status = document.querySelector(`[data-integration-message="${CSS.escape(provider)}"]`);
    if (!window.confirm(['openai','gemini','groq','cloudflare','openrouter','exaone'].includes(provider)
      ? '설정 저장 후 '+(provider==='openai'?'이미지 1장 생성':'AI 연결 시험')+'을 실제 실행합니다. 사용량과 요금이 발생할 수 있습니다. 진행할까요?'
      : '설정 저장 후 해당 채널에 연결 확인 요청을 보냅니다. 진행할까요?')) return;
    const button = event.submitter; button.disabled = true; if (status) status.textContent = '암호화 저장 후 연결을 확인하고 있습니다.';
    try {
      await call('integration-save', { provider, credentials });
      await renderApiSettings();
    } catch (error) {
      if (status) status.textContent = error.message || '연결 확인에 실패했습니다.';
      button.disabled = false;
      await renderApiSettings();
      const refreshedStatus = document.querySelector(`[data-integration-message="${CSS.escape(provider)}"]`);
      if (refreshedStatus) refreshedStatus.textContent = error.message || '연결 확인에 실패했습니다.';
    }
    return;
  }
  if (event.target.id === 'contentAdminLogin') {
    event.preventDefault();
    const form = new FormData(event.target);
    const button = event.submitter; button.disabled = true;
    const { error } = await supabase.auth.signInWithPassword({ email: form.get('email'), password: form.get('password') });
    if (error) { window.alert(error.message); button.disabled = false; }
    return;
  }
  if (event.target.id !== 'contentGenerationForm') return;
  event.preventDefault();
  const form = new FormData(event.target);
  const payload = Object.fromEntries(['issueId','title','summary','forView','againstView'].map((key) => [key, form.get(key)]));
  payload.sources = String(form.get('sources') || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const button = event.submitter; button.disabled = true; button.textContent = '콘텐츠 생성 중…';
  try { await call('generate', payload); await loadContents(); }
  catch (error) { window.alert(error.message || '생성에 실패했습니다.'); button.disabled = false; button.textContent = 'AI 플랫폼별 초안 생성'; }
});
document.querySelector('#adminPageContent')?.addEventListener('click', async (event) => {
  const integrationButton = event.target.closest('[data-integration-action]');
  if (integrationButton) {
    const { integrationAction: action, provider } = integrationButton.dataset;
    integrationButton.disabled = true;
    if(action==='fallback-test') {
      if (!window.confirm('Groq, Cloudflare, OpenRouter 자동 전환 경로를 실제 호출합니다. 사용량과 요금이 발생할 수 있습니다. 진행할까요?')) {
        integrationButton.disabled=false; return;
      }
      const output=document.querySelector('#aiFallbackTestResult');
      if(output) output.textContent='연결된 AI를 우선순위대로 실제 호출하고 있습니다…';
      try {
        const result=await call('ai-fallback-test');
        await renderApiSettings();
        const refreshed=document.querySelector('#aiFallbackTestResult');
        if(refreshed) refreshed.textContent=`성공: ${result.provider} (${result.model}) · ${result.attempts.map(item=>`${item.provider}: ${item.status}`).join(' → ')}`;
      } catch(error) {
        await renderApiSettings();
        const refreshed=document.querySelector('#aiFallbackTestResult');
        if(refreshed) refreshed.textContent=error.message;
      } finally {integrationButton.disabled=false;}
      return;
    }
    try {
      if (action === 'disconnect') {
        if (!window.confirm(`${integrationMeta[provider]?.title || provider} 연결을 해제할까요? 저장된 토큰도 삭제됩니다.`)) return;
        await call('integration-disconnect', { provider });
        await renderApiSettings();
      } else if (action === 'test') {
        if (['openai','gemini','groq','cloudflare','openrouter','exaone'].includes(provider) &&
          !window.confirm(provider+'에 실제 연결 시험 요청을 보냅니다. '+(provider==='openai'?'이미지 생성 비용이 발생할 수 있습니다.':'사용량과 요금이 발생할 수 있습니다.')+' 진행할까요?')) {
          integrationButton.disabled=false; return;
        }
        const status = document.querySelector(`[data-integration-message="${CSS.escape(provider)}"]`);
        if (status) status.textContent = '저장된 연결 정보를 확인하고 있습니다.';
        try {
          await call('integration-test', { provider });
          await renderApiSettings();
        } catch (error) {
          await renderApiSettings();
          const refreshedStatus = document.querySelector(`[data-integration-message="${CSS.escape(provider)}"]`);
          if (refreshedStatus) refreshedStatus.textContent = error.message || '연결 확인에 실패했습니다.';
        }
      }
    } catch (error) { window.alert(error.message || 'API 설정을 변경하지 못했습니다.'); }
    finally { integrationButton.disabled = false; }
    return;
  }
  const pageButton = event.target.closest('[data-content-page]');
  if (pageButton) {
    if (pageButton.disabled) return;
    contentPage = Math.max(1, contentPage + (pageButton.dataset.contentPage === 'next' ? 1 : -1));
    await loadContents();
    return;
  }
  const button = event.target.closest('[data-content-action]'); if (!button) return;
  const action = button.dataset.contentAction; const id = button.dataset.id;
  try {
    button.disabled = true;
    if (action === 'logout') await supabase.auth.signOut();
    else if (action === 'refresh') await loadContents();
    else if (action === 'delete-social-post') {
      const item = contents.find(entry => entry.id === id);
      const platform = platformNames[item?.platform] || '외부 채널';
      if (!window.confirm(platform + ' 게시물과 시선의 발행 항목을 영구 삭제할까요?')) { button.disabled = false; return; }
      await call('delete-social-post', { id });
      await loadContents();
    }
    else if (action === 'delete-facebook-post') {
      if (!window.confirm('Facebook 페이지에서 이 게시물을 삭제할까요? 게시물은 복구할 수 없습니다.')) { button.disabled = false; return; }
      await call('delete-facebook-post', { id });
      await loadContents();
    }
    else if (action === 'copy') {
      const item = contents.find((entry) => entry.id === id); const data = item?.content || {};
      const text = [data.title, data.intro, data.body, ...(!/\[사진 [123]\]/.test(data.body || '') ? data.headings || [] : []), ...(data.tags || []).map((tag) => `#${tag}`)].filter(Boolean).join('\n\n');
      const plainText = text.replace(/^#{1,6}\s+/gm, '').replace(/\*\*([^*\n]+)\*\*/g, '$1');
      try {
        const rich = '<div style="font-size:16px;line-height:1.75;color:#2d211d">' + naverBlogPreview(data, [], true)
          + naverParagraph((data.tags || []).map(tag => '#' + tag).join(' ')) + '</div>';
        await navigator.clipboard.write([new ClipboardItem({
          'text/html':new Blob([rich], {type:'text/html'}),
          'text/plain':new Blob([plainText], {type:'text/plain'})
        })]);
      } catch { await navigator.clipboard.writeText(plainText); }
      button.textContent = '복사했어요'; setTimeout(() => { button.textContent = '네이버용 복사'; button.disabled = false; }, 1400);
    }

    else if (action === 'save-images') {
      try {
        const item = contents.find(entry => entry.id === id);
        const urls = item?.content?.imageUrls;
        if (!Array.isArray(urls) || urls.length < 3 || urls.length > 5 || !urls.every(url => typeof url === 'string' && /^https:\/\//i.test(url))) {
          throw new Error('미리보기에 카드 3~5장을 먼저 생성해 주세요.');
        }
        if (!window.showDirectoryPicker) throw new Error('폴더 저장을 지원하는 Chrome 또는 Edge에서 열어 주세요.');
        const parent = await window.showDirectoryPicker({ id: 'siseon-naver-images', mode: 'readwrite', startIn: 'pictures' });
        const images = await Promise.all(urls.map(async url => {
          const response = await fetch(url);
          if (!response.ok) throw new Error('사진을 불러오지 못했습니다.');
          const blob = await response.blob();
          const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[blob.type];
          if (!extension || !blob.size) throw new Error('저장할 수 있는 이미지 형식이 아닙니다.');
          return { blob, extension };
        }));
        const title = String(item.content.title || item.issueTitle || '네이버 블로그').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 100).replace(/[. ]+$/, '');
        const name = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(title) ? '_' + title : title || '네이버 블로그';
        const folder = await parent.getDirectoryHandle(name, { create: true });
        const labels = ['메인 상황', '배경', '선택 질문'];
        for (const [index, { blob, extension }] of images.entries()) {
          const file = await folder.getFileHandle((index + 1) + '-' + labels[index] + '.' + extension, { create: true });
          const writer = await file.createWritable();
          await writer.write(blob);
          await writer.close();
        }
        button.textContent = images.length + '장 저장 완료';
        setTimeout(() => { button.textContent = '이미지 저장'; }, 1600);
      } catch (error) {
        if (error.name !== 'AbortError') throw error;
      } finally {
        button.disabled = false;
      }
    }

    else if (action === 'search-photos') {
      const card = button.closest('[data-content-card]');
      const output = card.querySelector('[data-photo-results]');
      const keywords = card.querySelector('[data-photo-keywords]').value.trim();
      const item = contents.find(entry => entry.id === id);
      if (!keywords || !item) throw new Error('사진 검색어를 입력해 주세요.');
      output.textContent = '카카오 이미지 검색에서 국내 사진을 찾고 있습니다…';
      try {
        const photos = await findPollPhotos(keywords);
        const cards = photos.map((info, index) => `<figure style="margin:0"><label><input type="radio" name="photo-${esc(id)}" data-photo-choice data-photo-url="${esc(info.imageUrl)}" data-photo-credit="${esc(info.sourceName || new URL(info.sourceUrl).hostname)}">후보 ${index + 1}
          <img style="display:block;width:100%;height:auto" alt="사진 후보 ${index + 1}" src="${esc(info.thumbnailUrl)}" referrerpolicy="no-referrer"></label>
          <figcaption><a href="${esc(info.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(info.sourceName || '원문 출처')} ↗</a></figcaption></figure>`);
        output.innerHTML = cards.length
          ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(155px,100%),1fr));gap:12px">${cards.join('')}</div>
            <button type="button" data-content-action="attach-photo" data-id="${esc(id)}">선택한 사진 첨부</button>`
          : '<p>카카오 이미지 검색에서 표시할 후보를 찾지 못했습니다.</p>';
        if (photos.length) {
          try {
            const first = photos[0];
            const preview = await previewPollPhoto(first, item.content?.title || item.issueTitle, card.querySelector('[data-photo-palette]').value, undefined, {...item.brief, platform:item.platform});
            output.insertAdjacentHTML('afterbegin', '<p>첫 번째 사진으로 만든 카드 시안</p><img class="content-image-preview" alt="사진 카드 시안" src="data:image/png;base64,' + preview + '">');
          } catch { /* Thumbnails and original source links remain available. */ }
        }
      } catch (error) {
        output.textContent = error.message || '사진 검색에 실패했습니다.';
      } finally {
        button.disabled = false;
      }
    }
    else if (action === 'attach-photo') {
      const selected = button.closest('[data-photo-results]').querySelector('[data-photo-choice]:checked');
      if (!selected) throw new Error('사진 후보 한 장을 선택해 주세요.');
      const item = contents.find(entry => entry.id === id);
      if (!item) throw new Error('홍보 초안을 찾을 수 없습니다.');
      let image;
      try {
        image = await previewPollPhoto({ imageUrl: selected.dataset.photoUrl, sourceName: selected.dataset.photoCredit }, item.content?.title || item.issueTitle, button.closest('[data-content-card]').querySelector('[data-photo-palette]').value, item.platform === 'instagram' ? 'image/jpeg' : 'image/png', {...item.brief, platform:item.platform});
      } catch {
        throw new Error('이 사진은 원본 사이트에서 직접 불러올 수 없습니다. 사용 가능한 원본 파일을 내려받아 카드에 넣을 사진에서 올려 주세요.');
      }
      await call('save-poll-share-card', { id, image });
      await loadContents();
    }
    else if (action === 'save-background-caption') {
      const item = contents.find(entry => entry.id === id);
      if (!Array.isArray(item?.content?.imageUrls) || item.content.imageUrls.length < 3 || item.content.imageUrls.length > 5) throw new Error('기존 카드 3~5장을 확인해 주세요.');
      const caption = window.prompt('두 번째 카드에 넣을 안건 배경 설명을 입력해 주세요. (최대 140자)', backgroundCaption({ ...item.brief, title: item.issueTitle }));
      if (caption === null) { button.disabled = false; return; }
      if (!caption.trim() || caption.length > 140) throw new Error('배경 설명을 140자 이내로 입력해 주세요.');
      await loadCardBrandMark();
      const images = [];
      for (const [index, url] of item.content.imageUrls.entries()) {
        const response = await fetch(url);
        if (!response.ok) throw new Error('기존 카드를 불러오지 못했습니다.');
        const bitmap = await createImageBitmap(await response.blob());
        try {
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1080;
          const ctx = canvas.getContext('2d'); ctx.drawImage(bitmap, 0, 0, 1080, 1080);
          if (index === 1) {
            ctx.fillStyle = '#203446'; ctx.fillRect(0, 0, 1080, 500);
            const fade = ctx.createLinearGradient(0, 500, 0, 630);
            fade.addColorStop(0, '#203446'); fade.addColorStop(1, '#20344600');
            ctx.fillStyle = fade; ctx.fillRect(0, 500, 1080, 130);
            const family = '"Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
            ctx.fillStyle = '#fff'; ctx.font = '800 54px ' + family; ctx.fillText('안건의 배경', 80, 130);
            ctx.font = '600 38px ' + family;
            const lines = []; let line = '';
            for (const char of caption.trim()) {
              if (line && ctx.measureText(line + char).width > 920) { lines.push(line.trim()); line = ''; }
              line += char;
            }
            if (line.trim()) lines.push(line.trim());
            if (lines.length > 5) throw new Error('배경 설명을 조금 줄여 주세요.');
            lines.forEach((text, n) => ctx.fillText(text, 80, 205 + n * 53));
            ctx.drawImage(cardBrandMark, 960, 30, 80, 80);
          }
          let encoded = canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
          if (encoded.length > 1800000) encoded = canvas.toDataURL('image/jpeg', 0.75).split(',')[1];
          images.push(encoded);
        } finally { bitmap.close(); }
      }
      await call('save-poll-share-card', { id, images });
      await loadContents();
    }
    else if (action === 'review-image') {
      button.textContent = 'Gemini로 사진 검수 중…';
      await call('image-review', {id});
      await loadContents();
    }
    else if (action === 'generate-image' || action === 'attach-finished-image') {
      const item = contents.find(entry => entry.id === id);
      if (!item) throw new Error('홍보 초안을 찾을 수 없습니다.');
      const input = button.closest('[data-content-card]')?.querySelector('[data-poll-photo]');
      const file = input?.files?.[0];
      if (action === 'attach-finished-image' && !file) throw new Error('카드에 넣을 사진에서 완성 이미지 파일을 선택해 주세요.');
      if (file && (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 12000000)) throw new Error('12MB 이하의 JPG, PNG, WebP 사진을 선택해 주세요.');
      const photo = file ? await createImageBitmap(file) : null;
      if (file && !photo) throw new Error('사진을 열 수 없습니다.');
      try {
        const title = item.content?.title || item.issueTitle;
        if (action !== 'attach-finished-image') await loadCardBrandMark();
        const image = action === 'attach-finished-image'
          ? encodeFinishedCard(photo, ['instagram'].includes(item.platform) ? 'image/jpeg' : 'image/png')
          : makePollShareCard({...item.brief, title, platform:item.platform, format: ['instagram'].includes(item.platform) ? 'image/jpeg' : 'image/png', color: button.closest('[data-content-card]')?.querySelector('[data-photo-palette]')?.value},photo);
        await call('save-poll-share-card', {id, image});
      } finally { photo?.close(); }
      await loadContents();
    } else if (action === 'save') {
      const field = document.querySelector(`[data-content-json="${CSS.escape(id)}"]`);
      await call('save', { id, content: JSON.parse(field.value) }); await loadContents();
    } else if (action === 'regenerate') {
      if (!window.confirm('이 플랫폼 초안을 다시 생성할까요? 현재 수정본과 승인은 새 초안으로 바뀝니다.')) return;
      await call('regenerate', { id }); await loadContents();
    } else if (action === 'approve' || action === 'reject') {
      const note = window.prompt(action === 'approve' ? '출처와 균형을 확인했습니다. 검토 메모를 남길 수 있습니다.' : '이 초안을 검토 목록에서 제외할까요? 반려 사유는 비워도 됩니다.', '');
      if (note === null) { button.disabled = false; return; }
      await call('review', { id, decision: action === 'approve' ? 'approve' : 'reject', note }); await loadContents();
    } else if (action === 'publish' || action === 'manual-publish') {
      const scheduleInput = document.querySelector(`[data-schedule="${CSS.escape(id)}"]`);
      const urlInput = document.querySelector(`[data-post-url="${CSS.escape(id)}"]`);
      await call('queue', { id, scheduleAt: scheduleInput?.value ? new Date(scheduleInput.value).toISOString() : null, naverPostUrl: urlInput?.value || '' });
      await loadContents();
    } else if (action === 'retry') { await call('retry', { id }); await loadContents(); }
  } catch (error) { window.alert(error.message || '요청을 처리하지 못했습니다.'); button.disabled = false; }
});

window.addEventListener('siseon-admin-authenticated', () => {
  if (document.querySelector('#apiSettingsRoot')) renderApiSettings();
});

init();


function encodeFinishedCard(photo, format = 'image/png') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  const scale = Math.min(1080 / photo.width, 1080 / photo.height);
  const width = photo.width * scale, height = photo.height * scale;
  ctx.fillStyle = '#102b24';
  ctx.fillRect(0, 0, 1080, 1080);
  ctx.drawImage(photo, (1080 - width) / 2, (1080 - height) / 2, width, height);
  const reduced = document.createElement('canvas');
  for (const size of [1080, 540, 360]) {
    if (size < 1080) {
      reduced.width = reduced.height = size;
      reduced.getContext('2d').drawImage(canvas, 0, 0, size, size);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(reduced, 0, 0, 1080, 1080);
    }
    const encoded = canvas.toDataURL(format, 0.9).split(',')[1];
    if (encoded.length <= 1800000) return encoded;
  }
  throw new Error('이미지 파일이 너무 큽니다. 더 작은 이미지를 선택해 주세요.');
}

function makePollShareCard(issue, photo = null, photoSize = 0) {
  if (photo) {
    const context = [issue.summary, issue.forView, issue.againstView]
      .map(value => String(value || '').split(/\n|(?<=[.!?。])\s/)[0].trim()).filter(Boolean);
    return renderPhotoFocusCard({
      photo, heading: issue.title, lines: issue.platform === 'facebook' ? context.slice(0, 1) : [],
      platform: issue.platform, credit: issue.credit, format: issue.format
    });
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  const font = (size, weight=500) => { ctx.font = weight+' '+size+'px "Malgun Gothic","Apple SD Gothic Neo",sans-serif'; };
  const panel = (x,y,w,h,color) => {
    ctx.fillStyle=color;
    ctx.beginPath();
    ctx.roundRect(x,y,w,h,24);
    ctx.fill();
  };
  const wrap = (value,x,y,width,maxLines,lineHeight,color) => {
    const chars=Array.from(String(value || '').replace(/\s+/g,' ').trim());
    const lines=[];
    let line='';
    for(const char of chars) {
      if(line && ctx.measureText(line+char).width>width) { lines.push(line.trimEnd()); line=''; }
      line+=char;
    }
    if(line.trim()) lines.push(line.trimEnd());
    if(lines.length>maxLines) {
      let last=lines[maxLines-1];
      while(last && ctx.measureText(last+'…').width>width) last=last.slice(0,-1);
      lines[maxLines-1]=last.trimEnd()+'…';
    }
    ctx.fillStyle=color;
    lines.slice(0,maxLines).forEach((entry,i)=>ctx.fillText(entry,x,y+i*lineHeight));
  };
  const accent = issue.color || '#075239';
  ctx.fillStyle = '#faf5e9';
  ctx.fillRect(0,0,1080,1080);
  const originalPhoto = photo;
  const housingIllustration = !photo && /재개발|재건축/.test(issue.title || '');
  if (photo) {
    const photoHeight = 414;
    const ratio = Math.max(1080 / photo.width, photoHeight / photo.height);
    const sourceWidth = 1080 / ratio;
    const sourceHeight = photoHeight / ratio;
    const sourceLeft = (photo.width - sourceWidth) / 2;
    const strip = document.createElement('canvas');
    strip.width = photoSize || 1080;
    strip.height = Math.round(strip.width * photoHeight / 1080);
    strip.getContext('2d').drawImage(photo, sourceLeft, 0, sourceWidth, sourceHeight,
      0, 0, strip.width, strip.height);
    ctx.imageSmoothingEnabled = !photoSize;
    ctx.drawImage(strip, 0, 0, 1080, photoHeight);
    ctx.imageSmoothingEnabled = true;
  }
  if (housingIllustration) {
    const sky = ctx.createLinearGradient(0,0,0,414);
    sky.addColorStop(0,'#bdd9e3'); sky.addColorStop(1,'#f1e6c9');
    ctx.fillStyle = sky; ctx.fillRect(0,0,1080,414);
    const towers = [[35,117,146],[205,71,151],[380,134,153],[545,54,174],[746,98,148],[916,156,127]];
    for (const [x,y,width] of towers) {
      ctx.fillStyle='#d7c6a8'; ctx.fillRect(x+width-20,y+10,24,370-y);
      ctx.fillStyle='#f4e9d4'; ctx.fillRect(x,y,width-20,380-y);
      ctx.fillStyle='#6c858c';
      for(let floor=y+24;floor<359;floor+=31) {
        for(let column=x+13;column<x+width-35;column+=29) ctx.fillRect(column,floor,15,15);
      }
    }
    ctx.fillStyle='#38594b'; ctx.fillRect(0,380,1080,34);
  }
  ctx.drawImage(cardBrandMark, 965, 15, 70, 70);
  const top = photo || housingIllustration ? 420 : 160;
  if (housingIllustration) { font(21,600); wrap('아파트 단지 예시 삽화',55,top+23,950,1,25,accent); }
  if (issue.credit) { font(21,600); wrap('사진 · ' + issue.credit,55,top+23,950,1,25,accent); }
  font(52,800); wrap(issue.title,55,top+91,970,3,58,accent);
  const rows = [['배경',issue.summary],['찬성 의견',issue.forView],['반대 의견',issue.againstView]].filter(([,value])=>String(value || '').trim());
  rows.forEach(([label,value],index)=>{
    const y=top+250+index*99;
    panel(55,y-10,148,57,accent);
    font(25,800); wrap(label,68,y+27,128,1,30,'#fff');
    font(29,600); wrap(value,224,y+15,793,2,34,'#20342c');
    ctx.fillStyle='#d8ded1'; ctx.fillRect(55,y+66,970,1);
  });
  panel(265,986,550,64,accent);
  font(32,800); wrap('시선에서 안건 읽기',405,1028,380,1,36,'#fff');
  const image = canvas.toDataURL(issue.format || 'image/png', 0.9).split(',')[1];
  if (image.length <= 1800000) return image;
  if (photo && photoSize !== 360) return makePollShareCard(issue, originalPhoto, photoSize ? 360 : 540);
  throw new Error('카드 파일이 너무 큽니다. 다른 사진을 선택해 주세요.');
}

function socialCardPlan(issue, count, platform) {
  const size = [3,4,5].includes(Number(count)) ? Number(count) : 3;
  const compact = (value, limit = 115) => {
    const text = String(value || '').split('\n')[0].replace(/^\s*[-•]\s*/, '').replace(/\s+/g, ' ').trim();
    return text.length <= limit ? text : text.slice(0, limit - 1).replace(/\s+\S*$/, '') + '…';
  };
  const context = compact(backgroundCaption({summary:issue.summary || issue.intro || ''}));
  const firstView = compact(issue.forView, size === 5 ? 115 : 60);
  const otherView = compact(issue.againstView, size === 5 ? 115 : 60);
  const contextCard = {heading:'쟁점 · 상황', lines:context ? [context] : []};
  const viewsCard = {heading:'핵심 쟁점', lines:[firstView,otherView].filter(Boolean)};
  const middle = size === 3
    ? [{heading:'핵심 쟁점', lines:[firstView,otherView].filter(Boolean).length ? [firstView,otherView].filter(Boolean) : [context].filter(Boolean)}]
    : size === 4 ? [contextCard, viewsCard]
    : [contextCard, {heading:'쟁점 · 첫 번째 관점',lines:[firstView].filter(Boolean)},
      {heading:'쟁점 · 다른 관점',lines:[otherView].filter(Boolean)}];
  return [{heading:issue.title || '',lines:[]}, ...middle,
    {heading:'당신의 선택은?',lines:[platform === 'instagram' ? '프로필 링크에서 안건 보기' : '시선에서 안건 읽고 투표하기']}];
}

function makeSocialCardSet(issue, draft, photos) {
  const platform = draft.platform;
  const style = pickPhotoCardStyle(photos.find(Boolean));
  return socialCardPlan(issue, photos.length, platform).map((card,index) => renderPhotoFocusCard({
    photo:photos[index], heading:card.heading, lines:card.lines, platform, style, fixedBand:true,
    format:'image/jpeg'
  }));
}

function renderPhotoFocusCard({photo, heading, lines = [], platform, credit, label, highlight, accent, coverLayout, style = pickPhotoCardStyle(photo), fixedBand = false, format = 'image/png'}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  const theme = style;
  ctx.fillStyle = accent || theme.background;
  ctx.fillRect(0,0,1080,1080);
  if (photo) {
    const scale = Math.max(1080 / photo.width,1080 / photo.height);
    ctx.drawImage(photo,(1080-photo.width*scale)/2,0,photo.width*scale,photo.height*scale);
  }
  const putAtTop = Boolean(coverLayout) || theme.top;
  const fontFamily = '"Malgun Gothic","Apple SD Gothic Neo",sans-serif';
  const wrap = (value, size, weight, maxLines) => {
    ctx.font = weight + ' ' + size + 'px ' + fontFamily;
    const rows = [];
    let line = '';
    const words = String(value || '').trim().match(/\S+\s+(?:vs\.?|대)\s+\S+|\S+/gi) || [];
    for (const word of words) {
      const next = line ? line + ' ' + word : word;
      if (line && ctx.measureText(next).width > 890) { rows.push(line); line = word; }
      else line = next;
    }
    if (line) rows.push(line.trim());
    if (rows.length > maxLines) {
      let last = rows[maxLines-1];
      while (last && ctx.measureText(last+'…').width > 890) last=last.slice(0,-1);
      rows[maxLines-1]=last.trimEnd()+'…';
    }
    return rows.slice(0,maxLines);
  };
  let titleSize = coverLayout ? 88 : Math.max(43,Math.min(platform === 'instagram' ? 79 : 72, Math.floor(1240 / Math.sqrt(String(heading || '').length || 1))));
  const maxTitleLines = label ? 2 : 3;
  let titleRows = coverLayout ? [heading] : wrap(heading, titleSize, 800, maxTitleLines);
  // Keep long titles readable without breaking the subjects around “vs”.
  while (!coverLayout && titleSize > 40 && (titleRows.at(-1)?.endsWith('…') || titleRows.some(row => ctx.measureText(row).width > 890))) {
    titleSize -= 2;
    titleRows = wrap(heading, titleSize, 800, maxTitleLines);
  }
  const detailSize = coverLayout ? 43 : !label && highlight ? 54 : 31;
  const detailStep = detailSize * 1.3;
  const detailRows = lines.filter(Boolean).flatMap(line=>wrap(line,detailSize,700,2)).slice(0,4);
  const titleHeight = titleSize * 1.2;
  const heightNeeded = titleRows.length*titleHeight + detailRows.length*detailStep + (detailRows.length ? 18 : 0);
  const textTop = coverLayout ? 129 : putAtTop ? (label ? 164 : 132) : 965-heightNeeded;
  const fade = ctx.createLinearGradient(0,0,0,1080);
  const solid = theme.background;
  if (coverLayout) {
    fade.addColorStop(0, solid+'e8');
    fade.addColorStop(.24, solid+'bd');
    fade.addColorStop(.49, solid+'00');
  } else if (putAtTop) {
    const textEnd = Math.min(.7, (textTop + heightNeeded) / 1080);
    fade.addColorStop(0, solid+'eb');
    fade.addColorStop(textEnd, solid+'ba');
    fade.addColorStop(Math.min(1, textEnd + .17), solid+'00');
  } else {
    const textStart = Math.max(.18, textTop / 1080);
    fade.addColorStop(Math.max(0, textStart - .15), solid+'00');
    fade.addColorStop(textStart, solid+'b0');
    fade.addColorStop(1, solid+'eb');
  }
  ctx.fillStyle = fade; ctx.fillRect(0,0,1080,1080);
  ctx.textBaseline='top';
  ctx.fillStyle='#fff';
  ctx.font='800 '+titleSize+'px '+fontFamily;
  const keywords = /실업급여 부정수급(?: 의혹)?|재개발·재건축|최저임금|실업급여|사전투표|재개발|재건축|주택 공급|인공지능|AI 안경|보유세|투표 결과|투표하기/;
  const titleHighlight = String(heading || '').match(/\S+\s+(?:vs\.?|대)\s+\S+/i)?.[0] || String(heading || '').match(keywords)?.[0];
  const firstFact = String(lines[0] || '');
  const numberWithUnit = firstFact.match(/\d[\d,.]*\s*(?:만\s*)?(?:명|가구|건|%|원)/)?.[0];
  const detailHighlight = highlight || numberWithUnit;
  const drawEmphasis = (rows, firstY, step, phrase) => {
    let highlighted = false;
    rows.forEach((line,i)=>{
      const y=firstY+i*step;
      const at = highlighted || !phrase ? -1 : line.indexOf(phrase);
      ctx.fillStyle='#fff';
      ctx.fillText(line,94,y,890);
      if (at < 0) return;
      ctx.fillStyle=theme.highlight;
      const scale = Math.min(1,890 / ctx.measureText(line).width);
      ctx.fillText(phrase,94+ctx.measureText(line.slice(0,at)).width*scale,y,ctx.measureText(phrase).width*scale);
      highlighted=true;
    });
  };
  if (coverLayout) {
    ctx.font = '700 32px ' + fontFamily;
    ctx.fillStyle = '#fff';
    ctx.fillText(coverLayout.kicker, 94, 75, 890);
    ctx.font = '800 ' + titleSize + 'px ' + fontFamily;
  }
  drawEmphasis(titleRows,textTop,titleHeight,coverLayout ? heading : highlight ? '' : titleHighlight || (!fixedBand ? titleRows[0] : ''));
  ctx.font='700 '+detailSize+'px '+fontFamily;
  drawEmphasis(detailRows,textTop+titleRows.length*titleHeight+18,detailStep,coverLayout ? '' : detailHighlight);
  if(label) {
    ctx.font='800 26px '+fontFamily; ctx.fillStyle=theme.highlight;
    ctx.fillText(label,94,textTop-39);
  }
  ctx.drawImage(cardBrandMark, 960, 30, 80, 80);
  if (credit) {
    ctx.font='500 22px '+fontFamily;
    const label='사진 · '+String(credit).slice(0,70);
    ctx.fillStyle='rgba(8,14,12,.76)'; ctx.fillRect(65,1020,Math.min(950,ctx.measureText(label).width+34),37);
    ctx.fillStyle='#fff'; ctx.fillText(label,82,1025,915);
  }
  const image = canvas.toDataURL(format,.9).split(',')[1];
  if (image.length <= 1800000) return image;
  return encodeFinishedCard(canvas,format);
}

function pickPhotoCardStyle(photo) {
  const palettes = [
    {background:'#102e26',highlight:'#b8f2c5'},
    {background:'#17293d',highlight:'#c6e6ff'},
    {background:'#352316',highlight:'#ffdf9b'},
    {background:'#332139',highlight:'#f1d2ff'}
  ];
  const sample = document.createElement('canvas');
  sample.width=sample.height=12;
  let top = false;
  let index = Math.floor(Math.random()*palettes.length);
  if (photo) {
    const ctx=sample.getContext('2d');
    ctx.drawImage(photo,0,0,12,12);
    const data=ctx.getImageData(0,0,12,12).data;
    const light=i=>(data[i]*.21+data[i+1]*.72+data[i+2]*.07);
    let upper=0, lower=0, warm=0, green=0;
    for(let i=4;i<data.length;i+=4) {
      const row=Math.floor(i/48);
      if(i%48) {
        if(row<4) upper+=Math.abs(light(i)-light(i-4));
        if(row>=8) lower+=Math.abs(light(i)-light(i-4));
      }
      warm+=data[i]-data[i+2];
      green+=data[i+1]-(data[i]+data[i+2])/2;
    }
    top=upper<lower*.78;
    const preferred=green>850?0:warm>2400?2:1;
    index=Math.random()<.78?preferred:index;
  }
  return {...palettes[index],top};
}
