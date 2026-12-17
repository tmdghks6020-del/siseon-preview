const homeView = document.querySelector('#homeView');
let memberPageLoad = 0;
const issueView = document.querySelector('#issueView');
const pollBoardView = document.querySelector('#pollBoardView');
const announcementsView = document.querySelector('#announcementsView');
const archiveView = document.querySelector('#archiveView');
const openTalkView = document.querySelector('#openTalkView');
const topicSuggestionsView = document.querySelector('#topicSuggestionsView');
const loginDialog = document.querySelector('#loginDialog');
const nicknameDialog = document.querySelector('#nicknameDialog');
const postDialog = document.querySelector('#postDialog');
const loginButton = document.querySelector('#loginButton');
const previousStoragePrefix = 'dugyeon:';
const storagePrefix = 'siseon:';
localStorage.removeItem(`${storagePrefix}demo-auth`);
const previousStorageKeys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter((key) => key?.startsWith(previousStoragePrefix));
previousStorageKeys.forEach((key) => {
  const migratedKey = `${storagePrefix}${key.slice(previousStoragePrefix.length)}`;
  if (localStorage.getItem(migratedKey) === null) localStorage.setItem(migratedKey, localStorage.getItem(key));
  localStorage.removeItem(key);
});
let pendingMemberAction = null;
let memberSession = null;
const memberVoteChoices = new Map();
const memberVoteResults = new Map();
let homepageVoteStatusCacheKey = '';
const issuePostsCache = new Map();
const issueCommentsCache = new Map();
const visitRecordedFor = new Set();
const memberInterestedSuggestions = new Set();
let activityTrackingInterval = null;
const authConfig = window.SISEON_SUPABASE_CONFIG;
const memberAuth = window.supabase?.createClient && authConfig?.url && authConfig?.publishableKey
  ? window.supabase.createClient(authConfig.url, authConfig.publishableKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;
const trafficChannels = {direct:'직접 방문 / 출처 미확인',google:'Google',naver:'네이버',daum:'다음',facebook:'Facebook',instagram:'Instagram',kakao:'카카오톡·카카오',other:'기타 유입'};
function visitChannel() {
  const campaign = new URLSearchParams(location.search).get('utm_source')?.trim().toLowerCase();
  if (campaign && Object.hasOwn(trafficChannels, campaign)) return campaign;
  if (campaign === 'kakaotalk') return 'kakao';
  if (campaign === 'fb') return 'facebook';
  if (campaign === 'ig') return 'instagram';
  if (campaign) return 'other';
  if (!document.referrer) return 'direct';
  try {
    const referrer = new URL(document.referrer);
    if (referrer.origin === location.origin) return 'direct';
    const host = referrer.hostname.toLowerCase();
    if (/(^|\.)google\.[a-z.]+$/.test(host)) return 'google';
    const domains = {naver:['naver.com','naver.me'],daum:['daum.net'],facebook:['facebook.com','fb.com'],instagram:['instagram.com'],kakao:['kakao.com','kakaocorp.com']};
    return Object.keys(domains).find(channel => domains[channel].some(domain => host === domain || host.endsWith('.' + domain))) || 'other';
  } catch { return 'direct'; }
}
async function recordSiteVisit() {
  if (!memberAuth || new URLSearchParams(location.search).get('view') === 'admin') return;
  try {
    const day = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date());
    const storageKey = 'siseon:daily-visitor';
    const previous = JSON.parse(localStorage.getItem(storageKey) || 'null');
    const visitor = previous?.day === day ? previous.id : crypto.randomUUID();
    if (previous?.day !== day) localStorage.setItem(storageKey, JSON.stringify({day,id:visitor}));
    await memberAuth.rpc('record_site_visit', {visitor, origin_channel:visitChannel()});
  } catch { /* Visit tracking is optional for browsing. */ }
}
void recordSiteVisit();

async function renderTodayTraffic(panel) {
  try {
    const {data,error} = await memberAuth.rpc('admin_today_site_visits');
    if (error) throw error;
    const rows = data || [];
    const total = rows.reduce((sum,row) => sum + Number(row.visitors), 0);
    panel.querySelector('[data-visit-total]').textContent = total.toLocaleString('ko-KR') + '명';
    const paths = panel.querySelector('[data-visit-paths]');
    paths.textContent = rows.length ? '' : '오늘 집계된 유입이 없습니다.';
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'activity-row';
      line.textContent = (trafficChannels[row.source] || trafficChannels.other) + ' · ' + Number(row.visitors).toLocaleString('ko-KR') + '명';
      paths.append(line);
    }
  } catch {
    panel.querySelector('[data-visit-paths]').textContent = '방문 통계를 불러오지 못했습니다.';
  }
}
const memberAppRootUrl = new URL('./', document.querySelector('script[src*="app.js"]')?.src || window.location.href).href;
function stableMemberReturnUrl(path) {
  const url = new URL(path, memberAppRootUrl);
  const root = new URL(memberAppRootUrl);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return root;
  const relativePath = url.pathname.slice(root.pathname.length);
  const topicId = relativePath.match(/^topics\/[^/]*?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/?$/i)?.[1];
  if (topicId) root.searchParams.set('issue', 'topic-' + topicId.toLowerCase());
  return topicId ? root : url;
}
const getMemberNickname = () => String(memberSession?.user?.user_metadata?.nickname || '').trim();
const isMemberSignedIn = () => Boolean(memberSession?.user && getMemberNickname());
function refreshMemberControls() {
  document.querySelector('#headerLogoutButton').classList.toggle('hidden', !memberSession?.user);
  if (loginButton) loginButton.textContent = isMemberSignedIn() ? '내 정보' : memberSession?.user ? '닉네임 설정' : '로그인';
}
function openNicknameSetup() {
  document.querySelector('#memberNickname').value = getMemberNickname();
  document.querySelector('#nicknameMessage').textContent = '';
  nicknameDialog.querySelector('h2').textContent = getMemberNickname() ? '닉네임 변경' : '시선에서 사용할 닉네임을 정해주세요.';
  nicknameDialog.querySelector('[type=submit]').textContent = '닉네임 저장';
  if (nicknameDialog && !nicknameDialog.open) nicknameDialog.showModal();
}
function syncMemberAuth(session) {
  memberSession = session;
  if(!session?.user){memberVoteChoices.clear();memberVoteResults.clear();issuePostsCache.clear();issueCommentsCache.clear();memberInterestedSuggestions.clear();homepageVoteStatusCacheKey='';}
  if(!session?.user&&activityTrackingInterval){clearInterval(activityTrackingInterval);activityTrackingInterval=null;}
  refreshMemberControls();
  if (['member','profile'].includes(window.history.state?.siseonRoute)) renderMemberPage();
  renderCommunityAccess();
  activeIssueIds.forEach(renderHomepageVoteState);
  if (activeIssueId) renderVoteState();
  if (session?.user) {
    if (!visitRecordedFor.has(session.user.id)) {
      visitRecordedFor.add(session.user.id);
      memberAuth?.rpc('record_member_visit', { p_active_seconds: 0 }).then(({ error }) => { if (error) console.warn('방문 기록 저장 실패:', error.message); });
    }
    if(!activityTrackingInterval) activityTrackingInterval=setInterval(()=>{if(document.visibilityState==='visible'&&isMemberSignedIn())memberAuth?.rpc('record_member_active_seconds',{p_seconds:60}).then(({error})=>{if(error)console.warn('이용 시간 저장 실패:',error.message);});},60000);
    if (loginDialog?.open) loginDialog.close();
    if (!getMemberNickname()) {
      openNicknameSetup();
      return;
    }
    loadHomepageVoteStatuses().catch((error) => console.warn('메인 투표 상태를 불러오지 못했습니다:', error.message));
    // Close the editor only after both profile saves finish.
    const returnPath = sessionStorage.getItem('siseon:auth-return-path');
    if (returnPath) {
      sessionStorage.removeItem('siseon:auth-return-path');
      const returnUrl = stableMemberReturnUrl(returnPath);
      const appRootPath = new URL(memberAppRootUrl).pathname;
      if (returnUrl.origin === window.location.origin && returnUrl.pathname.startsWith(appRootPath)) {
        window.location.replace(returnUrl.href);
        return;
      }
    }
    refreshCommunityFromSupabase().catch((error)=>console.warn('커뮤니티 데이터 동기화 실패:',error.message));
    if(activeIssueId) loadMemberIssueData(activeIssueId).then(resumePendingAuthVote).catch((error)=>console.warn('투표/토론 데이터를 동기화하지 못했습니다:',error.message));
  } else if (nicknameDialog?.open) {
    nicknameDialog.close();
  }
}

function resumePendingAuthVote() {
  const requestedVote = sessionStorage.getItem('siseon:pending-auth-vote') || pendingVote;
  if (!requestedVote || !isMemberSignedIn() || !activeIssueId) return;
  sessionStorage.removeItem('siseon:pending-auth-vote');
  pendingVote = null;
  if (!memberVoteChoices.has(activeIssueId)) castMemberVote(requestedVote);
}
if (memberAuth) {
  memberAuth.auth.getSession().then(({ data, error }) => {
    if (error) console.error('회원 인증 상태 확인 실패:', error.message);
    syncMemberAuth(data?.session ?? null);
  });
  memberAuth.auth.onAuthStateChange((_event, session) => syncMemberAuth(session));
} else {
  console.error('회원 로그인을 시작할 수 없습니다. Supabase 설정 또는 supabase-js 로드를 확인해 주세요.');
}
const callbackQuery = new URLSearchParams(window.location.search);
const callbackFragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
const authCallbackError = callbackQuery.get('error_description') || callbackFragment.get('error_description');
if (authCallbackError) {
  document.querySelector('#authDialogMessage').textContent = `카카오 인증에 실패했습니다: ${authCallbackError}`;
  sessionStorage.removeItem('siseon:auth-return-path');
  sessionStorage.removeItem('siseon:pending-auth-vote');
  loginDialog.showModal();
}
let activeIssueId = null;
let activeIssueIsArchived = false;
let activeIssueIsReadOnly = false;
let pollBoardCategoryFilter = '전체';
let pollBoardSearchQuery = '';
let pendingVote = null;
let pendingReportContext = null;

function escapeSiteText(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function splitReadablePoints(value) {
  const normalized = String(value ?? '').replace(/\r/g, '').trim();
  if (!normalized) return [];
  const marked = normalized.replace(/(^|\s)([①②③④⑤⑥⑦⑧⑨⑩]|\d{1,2}[.)、])\s*/gu, '\n$2 ');
  const lines = marked.split(/\n+/).map((line) => line.trim().replace(/^(?:[①②③④⑤⑥⑦⑧⑨⑩]|\d{1,2}[.)、]|[-•])\s*/u, '').trim()).filter(Boolean);
  return lines.length ? lines : [normalized];
}

function renderReadablePoints(value, className = 'readable-points') {
  const points = splitReadablePoints(value);
  if (!points.length) return '';
  return `<ul class="${className}">${points.map((point) => `<li>${escapeSiteText(point)}</li>`).join('')}</ul>`;
}

function renderReadableParagraphs(value, className) {
  const text = String(value ?? '').replace(/\r/g, '').trim();
  if (!text) return `<div class="${className}"></div>`;
  const chunks = text.includes('\n')
    ? text.split(/\n+/).map((part) => part.trim()).filter(Boolean)
    : text.split(/(?<=[.!?])\s+(?=[가-힣A-Z0-9“"'‘(])/u).map((part) => part.trim()).filter(Boolean);
  return `<div class="${className}">${chunks.map((part) => `<p>${escapeSiteText(part)}</p>`).join('')}</div>`;
}

function routeUrl(route, params = {}) {
  const url = stableMemberReturnUrl(window.location.href);
  url.searchParams.delete('issue');
  url.searchParams.delete('view');
  url.searchParams.delete('notice');
  url.searchParams.delete('share');
  url.searchParams.delete('adminPage');
  if (route === 'public-share') { url.searchParams.set('share', params.uuid); return url.pathname + url.search; }
  url.hash = '';
  if (route === 'issue' && params.issueId) url.searchParams.set('issue', params.issueId);
  else if (route !== 'home') url.searchParams.set('view', route);
  if (params.noticeId) url.searchParams.set('notice', params.noticeId);
  if (route === 'admin' && params.adminPage === 'announcements') url.searchParams.set('adminPage','announcements');
  return `${url.pathname}${url.search}${params.hash || ''}`;
}

function pushAppRoute(route, params = {}, replace = false) {
  if (route !== 'public-share') {
    document.querySelector('#publicSharedPoll')?.classList.add('hidden');
    document.querySelector('#publicSharedPoll')?.style.removeProperty('display');
    homeView.style.removeProperty('display');
  }
  const state = { siseonRoute: route, ...params };
  const method = replace ? 'replaceState' : 'pushState';
  window.history[method](state, '', routeUrl(route, params));
}

function restoreHomeView(hash = '') {
  homeView.style.removeProperty('display');
  homeView.classList.remove('hidden');
  pollBoardView.classList.add('hidden'); issueView.classList.add('hidden'); announcementsView.classList.add('hidden'); archiveView.classList.add('hidden');
  openTalkView.classList.add('hidden'); topicSuggestionsView.classList.add('hidden'); adminView.classList.add('hidden');
  setTopNavActive(hash === '#archive' ? 'archive' : hash === '#polls' ? 'polls' : 'home');
  if (hash) requestAnimationFrame(() => document.querySelector(hash)?.scrollIntoView({ behavior: 'instant', block: 'start' }));
  else window.scrollTo({ top: 0, behavior: 'instant' });
}

function goBackWithinApp(fallback = 'home') {
  const route = window.history.state?.siseonRoute;
  if (route && route !== 'home') { window.history.back(); return; }
  if (fallback === 'home') restoreHomeView();
}

function restoreRouteFromHistory(state = {}) {
  const route = state.siseonRoute || 'home';
  if (state.siseonRoot && !state.siseonExitGuard) {
    restoreHomeView();
    window.history.pushState({ siseonRoute: 'home', siseonExitGuard: true }, '', window.location.href);
    const dialog = document.querySelector('#exitConfirmDialog');
    if (dialog && !dialog.open) dialog.showModal();
    return;
  }
  if (route === 'public-share' && state.uuid) return showPublicSharedPoll(state.uuid);
  if (route === 'issue') { const id = state.issueId || new URLSearchParams(window.location.search).get('issue'); if (id && getIssueData(id)) return openIssue(id, 'none'); }
  if (route === 'member' || route === 'profile') return showMemberPage(route, false);
  if (['about','principles','privacy'].includes(route)) return openSiteInfo(route, false);
  if (route === 'poll-board') return showPollBoard(false);
  if (route === 'archive') return showArchiveBoard(false);
  if (route === 'open-talk' || route === 'suggestions') return showCommunitySubpage(route, false);
  if (route === 'admin') { showAdminView(false); if (isVerifiedAdmin && state.adminPage && state.adminPage !== 'overview') renderAdminPage(state.adminPage); return; }
  if (route === 'announcements') {
    openAnnouncements(null, false);
    if (state.noticeId) openAnnouncementDetail(state.noticeId, false);
    return;
  }
  restoreHomeView(state.hash || '');
  syncSeoMetadata(null, 'none');
}

function setTopNavActive(key) {
  if (history.state?.siseonRoute !== 'public-share') document.querySelector('#publicSharedPoll')?.classList.add('hidden');
  document.querySelector('#siteInfoView').classList.add('hidden');
  document.querySelector('#memberView')?.classList.add('hidden');
  document.querySelectorAll('.desktop-nav [data-nav-key], .site-map-panel [data-nav-key], .home-mobile-nav [data-nav-key]').forEach((link) => {
    const isGroupSummary = link.matches('.nav-dropdown > summary');
    const groupedActive = isGroupSummary && (
      (link.dataset.navKey === 'polls' && key === 'archive') ||
      (link.dataset.navKey === 'discussion' && ['open-talk', 'community'].includes(key))
    );
    const mobileCommunityActive = link.closest('.home-mobile-nav') && link.dataset.navKey === 'community' && ['community', 'open-talk'].includes(key);
    const active = link.dataset.navKey === key || groupedActive || mobileCommunityActive;
    link.classList.toggle('nav-active', active);
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
}
setTopNavActive('home');

let homeNavFrame = 0;
window.addEventListener('scroll', () => {
  if (homeNavFrame || homeView.classList.contains('hidden')) return;
  homeNavFrame = requestAnimationFrame(() => {
    homeNavFrame = 0;
    const marker = window.innerHeight * .34;
    const section = ['home', 'polls', 'communityBoards']
      .map((id) => document.getElementById(id))
      .find((item) => item && item.getBoundingClientRect().top <= marker && item.getBoundingClientRect().bottom > marker);
    if (section) setTopNavActive(section.id === 'communityBoards' ? 'community' : section.id);
  });
}, { passive: true });

function showCommunitySubpage(page, pushHistory = true) {
  homeView.classList.add('hidden'); pollBoardView.classList.add('hidden'); issueView.classList.add('hidden'); announcementsView.classList.add('hidden'); archiveView.classList.add('hidden'); adminView.classList.add('hidden'); openTalkView.classList.add('hidden'); topicSuggestionsView.classList.add('hidden');
  closeSiteMap();
  const write = document.querySelector('[data-board-tools="' + page + '"] [data-board-write]');
  if (write) setCommunityComposer(write, false);
  if (pushHistory) pushAppRoute(page);
  if (page === 'open-talk') { setTopNavActive('open-talk'); openTalkView.classList.remove('hidden'); document.querySelector('#openTalkDetail').classList.add('hidden'); document.querySelector('#openTalkBoardContent').classList.remove('hidden'); renderOpenTalkList(); }
  if (page === 'suggestions') { setTopNavActive('suggestions'); topicSuggestionsView.classList.remove('hidden'); document.querySelector('#topicSuggestionDetail').classList.add('hidden'); document.querySelector('#topicSuggestionBoardContent').classList.remove('hidden'); renderTopicSuggestions(); }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function closeSiteMap() {
  const panel = document.querySelector('#siteMapPanel');
  const button = document.querySelector('#menuButton');
  panel?.classList.add('hidden');
  document.querySelectorAll('.desktop-nav .nav-dropdown[open]').forEach((menu) => menu.removeAttribute('open'));
  button?.setAttribute('aria-expanded', 'false');
  button?.setAttribute('aria-label', '사이트맵 열기');
}

function goHome() {
  pushAppRoute('home');
  restoreHomeView();
  activeIssueId = null;
  activeIssueIsArchived = false; activeIssueIsReadOnly = false;
  syncSeoMetadata(null, 'replace');
  setTopNavActive('polls');
  closeSiteMap();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

document.querySelectorAll('.brand').forEach((brand) => brand.addEventListener('click', (event) => { event.preventDefault(); goHome(); }));
document.querySelector('#issueHomeButton').addEventListener('click', goHome);

const issues = {};
const archivedSampleIssues = {};

const editorialStorageKey = `${storagePrefix}editorial-ai-review-v2`;
const demoCleanupVersionKey = `${storagePrefix}demo-cleanup-version`;
if (localStorage.getItem(demoCleanupVersionKey) !== '2026-11-24-cleanup-1') {
  // 게시판/운영 메뉴의 시연 글과 댓글은 브라우저 로컬 저장값이므로
  // 배포 후 각 브라우저에서 한 번만 비우고 이후 작성한 내용은 유지합니다.
  const keysToClear = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
    .filter((key) => key && (key.startsWith(`${storagePrefix}posts:`) || key.startsWith(`${storagePrefix}comments:`)));
  keysToClear.forEach((key) => localStorage.removeItem(key));
  localStorage.removeItem(editorialStorageKey);
  try {
    const stored = JSON.parse(localStorage.getItem(`${storagePrefix}admin-operations-demo`) || 'null');
    if (stored) {
      ['reports', 'inquiries', 'partnerships', 'topicSuggestions', 'openTalkPosts', 'hiddenDiscussionPosts'].forEach((key) => {
        stored[key] = [];
      });
      localStorage.setItem(`${storagePrefix}admin-operations-demo`, JSON.stringify(stored));
    }
  } catch { /* 손상된 시연 저장값은 기본 빈 목록으로 다시 시작합니다. */ }
  localStorage.setItem(demoCleanupVersionKey, '2026-11-24-cleanup-1');
}


function loadEditorialState() {
  try {
    const stored = JSON.parse(localStorage.getItem(editorialStorageKey) || 'null');
    if (stored) {
      const activeIds = Array.isArray(stored.activeIssueIds) ? stored.activeIssueIds : null;
      const preferences = { activeIssueIds: activeIds };
      localStorage.setItem(editorialStorageKey, JSON.stringify(preferences));
      return { pending: [], history: [], approved: [], archived: [], ...preferences };
    }
  } catch (error) {
    console.warn('편집 상태를 불러오지 못했습니다.', error);
  }
  return { pending: [], history: [], approved: [], archived: [], activeIssueIds: null };
}

const editorialState = loadEditorialState();
// Published/archive topics and editorial history are server-owned. Remove any
// stale copies left by older browser-only admin implementations.
editorialState.pending = [];
editorialState.history = [];
editorialState.approved = [];
editorialState.archived = [];
const handledDraftTitles = new Set([...editorialState.history.map((entry) => entry.title), ...editorialState.approved.map((entry) => entry.issue?.title)]);
const handledDraftIds = new Set(editorialState.history.map((entry) => entry.draftId).filter(Boolean));
const pendingDraftIds = new Set(editorialState.pending.map((entry) => entry.id));
// 후보는 자동 배포 파일이나 브라우저 샘플에서 읽지 않고 Supabase 검토 대기열에서만 불러옵니다.
editorialState.approved.forEach((entry) => {
  if (entry?.id && entry.issue) issues[entry.id] = entry.issue;
});
let activeIssueIds = Array.isArray(editorialState.activeIssueIds)
  ? editorialState.activeIssueIds.filter((id) => issues[id])
  : [];

let currentAdminPage = 'overview';
let activeDraftId = editorialState.pending[0]?.id || null;
let activeReviewCategory = '전체 분야';
let reviewQueuePage = 1;
const reviewQueuePageSize = 10;
let scheduledTopicQueue = [];
let hiddenTopicsForAdmin = [];
let adminDiscussionPosts = [];
let memberTotalCount = 0;
let memberStatusCounts = { active: null, sanctioned: null };
let memberCountRefreshVersion = 0;
const seedAdminOperations = {
  members: [
    { id: 'm-1042', nickname: '생각나눔', joined: '2026.11.20', status: '정상', reports: 0 },
    { id: 'm-1039', nickname: '푸른산책', joined: '2026.11.19', status: '정상', reports: 0 },
    { id: 'm-1028', nickname: '한쪽만봐', joined: '2026.11.16', status: '검토 중', reports: 3 },
    { id: 'm-1014', nickname: '동네기록자', joined: '2026.11.13', status: '주의', reports: 1 },
    { id: 'm-0997', nickname: '편한말', joined: '2026.11.08', status: '7일 정지', reports: 5 },
    { id: 'm-0982', nickname: '차분한토론', joined: '2026.11.04', status: '정상', reports: 0 },
    { id: 'm-0961', nickname: '오늘의질문', joined: '2026.10.29', status: '정상', reports: 1 }
  ],
  reports: [],
  inquiries: [],
  partnerships: [],
  audit: [],
  auditError: null,
  auditWriteError: null,
  loadError: null,
  hiddenDiscussionPosts: [],
  topicSuggestions: [],
  openTalkPosts: [],
  truncatedSources: [],
  announcements: [
    { id: 'notice-respect', category: '운영 원칙', title: '시선은 사람보다 주장에 집중합니다', summary: '근거를 나누고 서로 다른 관점을 존중하는 대화를 지향합니다.', body: '시선은 찬반 의견을 같은 기준으로 소개하고, 참여자가 근거를 살펴볼 수 있도록 운영합니다.\n\n비판은 주장·자료·정책을 대상으로 해 주세요. 의견이 다르다는 이유만으로 상대를 공격하거나 조롱하지 말고, 사실과 해석을 구분해 주세요. 운영진은 양측 의견의 분량과 순서를 균형 있게 관리하고, 오류가 확인되면 정정 내역을 안내합니다.', createdAt: '2026-11-21T09:00:00.000Z', published: true, pinned: true },
    { id: 'notice-sanctions', category: '신고와 제재', title: '신고 접수와 단계별 조치 기준을 안내합니다', summary: '신고 내용을 검토한 뒤 위반 정도와 반복 여부에 따라 조치합니다.', body: '문제가 있는 게시글의 신고하기를 눌러 사유와 필요한 설명을 보내 주세요. 신고자 정보는 신고 대상 회원에게 공개하지 않습니다. 신고만으로 자동 제재하지 않고, 게시글과 앞뒤 대화의 맥락을 운영자가 확인합니다.\n\n조치는 위반 아님 처리, 안내 또는 경고, 게시글 숨김·삭제, 반복적이거나 중대한 위반에 대한 일시 이용 정지 순으로 검토합니다. 협박, 개인정보 노출, 혐오·차별 등 피해가 큰 사안은 즉시 임시 제한할 수 있습니다. 조치 사유는 기록하며, 회원 문의를 통해 재검토를 요청할 수 있습니다.', createdAt: '2026-11-19T09:00:00.000Z', published: true, pinned: false },
    { id: 'notice-voting', category: '투표 안내', title: '투표 결과는 투표한 뒤 확인할 수 있습니다', summary: '이슈마다 한 번 투표하고, 이후 결과와 토론을 확인할 수 있습니다.', body: '인증된 계정은 각 이슈에 투표할 수 있으며, 마감 전 선택을 한 번 바꿀 수 있습니다. 투표 전에는 해당 이슈의 집계 결과를 볼 수 없고, 투표한 뒤 결과와 토론 글을 확인할 수 있습니다.\n\n각 투표는 매일 오전 7시에 공개되고 30일차 마지막 날 자정 직전에 마감되어 지난 투표 보관함으로 이동합니다. 안건 공개일로부터 90일 동안 댓글을 작성할 수 있고, 이후에는 읽기 전용으로 전환됩니다. 투표 결과에는 베타 기간 AI 운영봇의 표가 포함될 수 있습니다. 전체 국민의 여론이나 과학적 여론조사를 뜻하지 않습니다.', createdAt: '2026-11-18T09:00:00.000Z', published: true, pinned: false },
    { id: 'notice-reporting', category: '안전과 개인정보', title: '안전한 토론을 위해 신고와 개인정보를 보호합니다', summary: '신고 내용은 운영 검토에만 사용하고 개인정보 노출 게시물은 신속히 처리합니다.', body: '다른 회원의 전화번호, 주소, 계정 정보 등 개인을 식별하거나 찾아낼 수 있는 정보를 허락 없이 게시하지 마세요. 개인정보가 노출된 게시물은 피해 확산을 막기 위해 우선 숨긴 뒤 검토할 수 있습니다.\n\n신고 내용과 신고자 정보는 운영 업무에 필요한 범위에서만 확인합니다. 계정 정보 처리와 보관에 관한 상세한 내용은 개인정보 처리방침에서 안내합니다. 긴급한 위협이나 안전 문제가 있으면 신고와 함께 회원 문의로 알려 주세요.', createdAt: '2026-11-17T09:00:00.000Z', published: true, pinned: false }
  ]
};

function loadAdminOperations() {
  const empty = JSON.parse(JSON.stringify(seedAdminOperations));
  Object.keys(empty).forEach((key) => { if (Array.isArray(empty[key])) empty[key] = []; });
  return empty;
}
const adminOperations = loadAdminOperations();
try {
  if (window.SISEON_ADMIN_OPERATIONS.hasAuditWarning(window.sessionStorage)) {
    adminOperations.auditWriteError = '이번 관리자 세션에서 운영 기록 저장 여부가 확인되지 않은 작업이 있습니다. 이력을 확인한 뒤 확인 완료를 눌러 주세요.';
  }
} catch {}
let editingAnnouncementId = null;
const homeTalkExamples = [];
const homeSuggestionExamples = [];

function boardOpenTalkPosts() {
  const actual = adminOperations.openTalkPosts.filter((post) => post.status === '공개').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return [...actual, ...homeTalkExamples.slice(0, Math.max(0, 5 - actual.length))];
}

function homeTalkPosts() { return boardOpenTalkPosts().slice(0, 5); }

function boardTopicSuggestions() {
  const actual = [...adminOperations.topicSuggestions].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return [...actual, ...homeSuggestionExamples.slice(0, Math.max(0, 5 - actual.length))];
}

function getDemoAnonymousAlias() {
  return '익명';
}

async function refreshCommunityFromSupabase() {
  if (!memberAuth) return;
  const authenticated = isMemberSignedIn();
  const talkFields = authenticated ? 'id,author_id,author_nickname,category,title,body,status,created_at' : 'id,author_nickname,category,title,status,created_at';
  const [{ data: talkRows, error: talkError }, { data: suggestionRows, error: suggestionError }] = await Promise.all([
    memberAuth.from('open_talk_posts').select(talkFields).eq('status','published').order('created_at',{ascending:false}).limit(100),
    memberAuth.from('topic_suggestions').select(authenticated ? 'id,author_id,author_nickname,category,title,rationale,for_text,against_text,status,created_at,qualified_at,candidate_id' : 'id,author_nickname,category,title,status,created_at').in('status',['pending','approved']).order('created_at',{ascending:false}).limit(100)
  ]);
  // Public board refreshes share these arrays with admin pages. If an admin
  // session is verified while this request is in flight, preserve the complete
  // admin datasets loaded by refreshAdminOperations instead of replacing them
  // with the public 100-row slices and simplified statuses below.
  if (isVerifiedAdmin) return;
  if (talkError) console.warn('자유게시판 목록 동기화 실패:',talkError.message);
  else adminOperations.openTalkPosts=(talkRows||[]).map(row=>({id:row.id,category:row.category,title:row.title,body:row.body||'',author:row.author_nickname||'익명',memberRef:row.author_id||'',status:'공개',createdAt:row.created_at,comments:[]}));
  if (suggestionError) console.warn('주제 제안 목록 동기화 실패:',suggestionError.message);
  else adminOperations.topicSuggestions=(suggestionRows||[]).map(row=>({id:row.id,category:row.category,title:row.title,rationale:row.rationale||'',forText:row.for_text||'',againstText:row.against_text||'',sender:row.author_nickname || '참여자',memberRef:row.author_id||'',interestCount:0,status:row.status==='pending'?'검토 대기':row.status,createdAt:row.created_at}));
  if (authenticated) {
    const {data:ownInterests}=await memberAuth.from('topic_suggestion_interests').select('suggestion_id').eq('user_id',memberSession.user.id);
    memberInterestedSuggestions.clear(); (ownInterests||[]).forEach(x=>memberInterestedSuggestions.add(x.suggestion_id));
  }
  const {data:counts}=await memberAuth.rpc('get_topic_suggestion_counts');
  communitySuggestionCounts = new Map((counts || []).map(x => [x.suggestion_id, Number(x.interest_count)]));
  for (const item of adminOperations.topicSuggestions) item.interestCount = communitySuggestionCounts.get(item.id) || 0;
  renderHomeCommunityBoard(); renderOpenTalkList(); renderTopicSuggestions();
}


const communityPageSize = 15;
let communitySuggestionCounts = new Map();
const communityPages = {
  'open-talk': { prefix: 'openTalk', table: 'open_talk_posts', page: 1, query: '', scope: 'title', request: 0, rows: [] },
  suggestions: { prefix: 'topicSuggestion', table: 'topic_suggestions', page: 1, query: '', scope: 'title', request: 0, rows: [] }
};

function renderOpenTalkList() { return loadCommunityPage('open-talk'); }
function renderTopicSuggestions() { return loadCommunityPage('suggestions'); }

async function loadCommunityPage(board) {
  const state = communityPages[board];
  const view = document.getElementById(state.prefix + (board === 'open-talk' ? 'View' : 'sView'));
  if (!memberAuth || view.classList.contains('hidden')) return;
  const talk = board === 'open-talk';
  const signedIn = isMemberSignedIn();
  const request = ++state.request;
  const list = document.getElementById(state.prefix + 'List');
  const tools = view.querySelector('[data-board-tools]');
  const pager = tools.querySelector('[data-board-pages]');
  const search = tools.querySelector('form');
  const count = document.getElementById(state.prefix + 'Count');
  const bodyOption = search.elements.scope.querySelector('option[value="content"]');
  bodyOption.disabled = talk && !signedIn;
  bodyOption.textContent = bodyOption.disabled ? '제목+내용 (로그인 필요)' : '제목+내용';
  if (talk && !signedIn && state.scope === 'content') {
    state.scope = search.elements.scope.value = 'title';
    state.page = 1;
  }
  let rows = [];
  let total = 0;
  const fields = talk || !signedIn
    ? 'id,author_nickname,category,title,status,created_at'
    : 'id,author_id,author_nickname,category,title,rationale,for_text,against_text,status,created_at,qualified_at,candidate_id';
  const displayedAlias = '참여자';
  const publicRows = (options) => {
    const query = memberAuth.from(state.table).select(fields, options);
    return talk ? query.eq('status', 'published') : query.in('status', ['pending', 'approved']);
  };
  let query = publicRows({ count: 'exact' });
  let highlighted = [];
  if (!state.query) {
    const {data: scores} = await memberAuth.rpc('get_community_highlights', {p_board: board});
    if (request !== state.request) return;
    if (scores?.length) {
      const {data: rankedRows} = await publicRows().in('id', scores.map(row => row.post_id));
      if (request !== state.request) return;
      const byId = new Map((rankedRows || []).map(row => [row.id,row]));
      highlighted = scores.filter(row => byId.has(row.post_id)).map((row, index) => ({
        ...byId.get(row.post_id), rank:index+1, score:Number(row.score)
      }));
      if (highlighted.length) query = query.not('id','in','(' + highlighted.map(row => row.id).join(',') + ')');
    }
  }
  if (state.query) {
    // Quote the OR operands using PostgREST's quoted-value syntax.
    const value = '%' + state.query.replace(/[\\%_*]/g, character => '\\' + character) + '%';
    if (state.scope === 'content') {
      const columns = talk ? ['title','body'] : ['title','rationale','for_text','against_text'];
      query = query.or(columns.map(column => column + '.ilike.' + JSON.stringify(value)).join(','));
    } else {
      query = query.ilike(state.scope === 'nickname' ? 'author_nickname' : 'title', value);
    }
  }
  const start = Math.max(0, (state.page - 1) * communityPageSize - highlighted.length);
  const size = state.page === 1 ? communityPageSize - highlighted.length : communityPageSize;
  const result = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(start, start + size - 1);
  if (request !== state.request) return;
  if (result.error) {
    count.textContent = '';
    pager.replaceChildren();
    list.innerHTML = '<div class="community-empty">목록을 불러오지 못했어요. 검색하거나 페이지를 다시 열어 주세요.</div>';
    return;
  }
  total = (result.count ?? 0) + highlighted.length;
  rows = state.page === 1 ? [...highlighted, ...(result.data || [])] : (result.data || []);
  const pages = Math.max(1, Math.ceil(total / communityPageSize));
  if (state.page > pages) {
    state.page = pages;
    return loadCommunityPage(board);
  }
  const source = talk ? adminOperations.openTalkPosts : adminOperations.topicSuggestions;
  const previous = new Map([...state.rows, ...source].map(item => [item.id, item]));
  state.rows = rows.map(row => {
    const base = { ...previous.get(row.id), id:row.id, title:row.title, category:row.category, createdAt:row.created_at, rank:row.rank, score:row.score };
    return talk
      ? { ...base, author:row.author_nickname || displayedAlias, status:'공개', comments:base.comments || [] }
      : { ...base, rationale:row.rationale ?? base.rationale ?? '', forText:row.for_text ?? base.forText ?? '', againstText:row.against_text ?? base.againstText ?? '', memberRef:row.author_id ?? base.memberRef ?? '', qualifiedAt:row.qualified_at ?? base.qualifiedAt, candidateId:row.candidate_id ?? base.candidateId, sender:row.author_nickname || displayedAlias, status:row.status === 'pending' ? '검토 대기' : row.status, interestCount:row.score ?? communitySuggestionCounts.get(row.id) ?? base.interestCount ?? 0 };
  });
  if (talk) drawOpenTalkList(state.rows, total);
  else drawTopicSuggestions(state.rows, total);
  if (state.query && !total) list.textContent = '검색 결과가 없어요.';
  const startPage = Math.max(1, Math.min(state.page - 2, pages - 4));
  const pageButtons = [];
  if (state.page > 1) pageButtons.push('<button type="button" data-board-page="' + (state.page - 1) + '">이전</button>');
  for (let page = startPage; page <= Math.min(pages, startPage + 4) && pages > 1; page++) {
    pageButtons.push('<button type="button" data-board-page="' + page + '" ' + (page === state.page ? 'aria-current="page"' : '') + '>' + page + '</button>');
  }
  if (state.page < pages) pageButtons.push('<button type="button" data-board-page="' + (state.page + 1) + '">다음</button>');
  pager.innerHTML = pageButtons.join('');
}

function setCommunityComposer(button, open) {
  const card = document.getElementById(button.getAttribute('aria-controls'));
  card.classList.toggle('hidden', !open);
  button.setAttribute('aria-expanded', String(open));
  if (open) {
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'start' });
  }
}

document.querySelectorAll('[data-board-tools]').forEach(tools => {
  const board = tools.dataset.boardTools;
  const state = communityPages[board];
  const form = tools.querySelector('form');
  const clear = form.querySelector('[data-board-clear]');
  form.addEventListener('submit', event => {
    event.preventDefault();
    state.query = form.elements.query.value.trim();
    state.scope = form.elements.scope.value;
    state.page = 1;
    clear.hidden = !state.query;
    loadCommunityPage(board);
  });
  clear.addEventListener('click', () => {
    form.reset();
    state.query = '';
    state.scope = 'title';
    state.page = 1;
    clear.hidden = true;
    loadCommunityPage(board);
  });
  tools.addEventListener('click', event => {
    const page = event.target.closest('[data-board-page]');
    if (page) {
      state.page = Number(page.dataset.boardPage);
      loadCommunityPage(board);
      document.getElementById(state.prefix + 'List').scrollIntoView({ block: 'start' });
    }
    const write = event.target.closest('[data-board-write]');
    if (write) setCommunityComposer(write, write.getAttribute('aria-expanded') !== 'true');
  });
});

function communityRankBadge(item, label) {
  return item.rank ? `<strong class="suggestion-status">${label} ${item.rank}위 · ${item.score}</strong>` : '';
}

function drawOpenTalkList(posts, total) {
  const list = document.querySelector('#openTalkList');
  document.querySelector('#openTalkCount').textContent = total + '개 글';
  list.innerHTML = posts.map((post) => `<article class="open-talk-card open-talk-list-row"><div class="open-talk-meta"><span >${escapeAdminHtml(post.category)}</span>${communityRankBadge(post, '공감')}${post.sample ? '<em class="suggestion-status">예시</em>' : ''}<time>${new Date(post.createdAt).toLocaleDateString('ko-KR')}</time></div><button type="button" class="open-talk-title-button" data-open-talk-open="${escapeAdminHtml(post.id)}">${escapeAdminHtml(post.title)} <span>상세 보기 →</span></button><div class="open-talk-row-foot">${post.sample ? '예시 글' : escapeAdminHtml(post.author)} · 댓글 ${(post.comments || []).length}개</div></article>`).join('') || '<div class="community-empty">아직 공개된 글이 없습니다. 첫 대화를 시작해 보세요.</div>';
}

async function openOpenTalkDetail(id) {
  if (!isMemberSignedIn()) { openLogin(() => openOpenTalkDetail(id)); return; }
  let post = boardOpenTalkPosts().find((item) => item.id === id) || communityPages['open-talk'].rows.find(item => item.id === id);
  const {data:fullPost,error:postError}=await memberAuth.from('open_talk_posts').select('id,author_id,author_nickname,category,title,body,status,created_at').eq('id',id).maybeSingle();
  if(postError||!fullPost){showUserActionToast('게시글을 불러오지 못했습니다.');return;}
  const {data:comments}=await memberAuth.from('open_talk_comments').select('id,author_nickname,body,created_at').eq('post_id',id).eq('status','published').order('created_at');
  post={...post,id:fullPost.id,category:fullPost.category,title:fullPost.title,body:fullPost.body,author:fullPost.author_nickname,memberRef:fullPost.author_id,createdAt:fullPost.created_at,comments:(comments||[]).map(x=>({author:x.author_nickname,text:x.body,id:x.id}))};
  communityPages['open-talk'].rows = communityPages['open-talk'].rows.map(item => item.id === id ? post : item);
  adminOperations.openTalkPosts=adminOperations.openTalkPosts.map(x=>x.id===id?post:x);
  if (!post) return;
  document.querySelector('#openTalkBoardContent').classList.add('hidden');
  const detail = document.querySelector('#openTalkDetail');
  detail.classList.remove('hidden');
  detail.dataset.openTalkId = post.id;
  detail.innerHTML = `<button type="button" class="announcement-detail-back" data-open-talk-detail-back>← 자유게시판 목록</button><div class="open-talk-detail-card"><div class="open-talk-meta"><span>${escapeAdminHtml(post.category)}</span><b>${post.sample ? '예시 글' : escapeAdminHtml(post.author)}</b><time>${new Date(post.createdAt).toLocaleDateString('ko-KR')}</time></div><h1>${escapeAdminHtml(post.title)}</h1>${post.sample ? '<p class="suggestion-example-note">화면 구성을 위한 예시 글입니다.</p>' : ''}<p class="open-talk-detail-body">${escapeAdminHtml(post.body)}</p><div class="open-talk-reaction-mount"></div><div class="open-talk-detail-comments"><h2>댓글 ${(post.comments || []).length}개</h2>${(post.comments || []).map((comment) => `<p><b>${escapeAdminHtml(comment.author)}</b>${escapeAdminHtml(comment.text)}</p>`).join('') || '<p class="home-no-comments">아직 댓글이 없습니다.</p>'}</div>${post.sample ? '' : `<form class="open-talk-comment-form"><input name="comment" maxlength="500" required placeholder="댓글 남기기 · 닉네임 공개"/><button type="submit">등록</button></form><button type="button" class="open-talk-report" data-open-talk-report>신고하기</button>`}</div>`;
  detail.querySelector('.open-talk-reaction-mount').append(createReactionBar('talk', post.id));
  refreshPostReactions(detail, 'talk');
}

function drawTopicSuggestions(suggestions, total) {
  const list = document.querySelector('#topicSuggestionList');
  const interested = memberInterestedSuggestions;
  document.querySelector('#topicSuggestionCount').textContent = total + '개 제안';
  list.innerHTML = suggestions.map((item) => `<article class="topic-suggestion-row"><div class="open-talk-meta"><span >${escapeAdminHtml(item.category)}</span>${communityRankBadge(item, '관심')}${item.sample ? '<em class="suggestion-status">예시</em>' : ''}<time>${new Date(item.createdAt).toLocaleDateString('ko-KR')}</time></div><button type="button" class="topic-suggestion-title" data-topic-suggestion-open="${escapeAdminHtml(item.id)}">${escapeAdminHtml(item.title)} <span>상세 보기 →</span></button><div class="suggestion-footer"><small>${item.sample ? '예시 제안' : escapeAdminHtml(item.sender || '참여자')}</small><button type="button" data-interest-id="${escapeAdminHtml(item.id)}" ${interested.has(item.id) ? 'class="interested"' : ''} ${item.sample || item.status !== '검토 대기' || Date.now() >= Date.parse(item.createdAt) + 15 * 86400000 ? 'disabled' : ''}>투표해 보고 싶어요 · ${item.interestCount}</button></div></article>`).join('') || '<div class="community-empty">아직 등록된 제안이 없습니다.</div>';
}

async function openTopicSuggestionDetail(id) {
  let item = boardTopicSuggestions().find((suggestion) => suggestion.id === id) || communityPages.suggestions.rows.find(suggestion => suggestion.id === id);
  const selection = isMemberSignedIn()
    ? 'id,author_id,author_nickname,category,title,rationale,for_text,against_text,status,created_at,qualified_at,candidate_id'
    : 'id,author_nickname,category,title,rationale,for_text,against_text,status,created_at';
  const {data:row,error}=await memberAuth.from('topic_suggestions').select(selection).eq('id',id).maybeSingle();
  if(error||!row){showUserActionToast('제안 내용을 불러오지 못했습니다.');return;}
  const {data:count}=await memberAuth.rpc('get_topic_suggestion_count',{p_suggestion_id:id});
  item={...item,id:row.id,category:row.category,title:row.title,rationale:row.rationale,forText:row.for_text,againstText:row.against_text,sender:row.author_nickname || '참여자',memberRef:row.author_id||'',status:row.status==='pending'?'검토 대기':row.status,createdAt:row.created_at,qualifiedAt:row.qualified_at,candidateId:row.candidate_id,interestCount:Number(count)||0};
  communityPages.suggestions.rows = communityPages.suggestions.rows.map(suggestion => suggestion.id === id ? item : suggestion);
  adminOperations.topicSuggestions=adminOperations.topicSuggestions.map(x=>x.id===id?item:x);
  if (!item) return;
  const interested = memberInterestedSuggestions;
  let publicTopicId = item.candidateId || '';
  if (item.status === 'approved' && !publicTopicId) {
    const {data: publicId} = await memberAuth.rpc('get_public_topic_suggestion_poll', {p_suggestion_id:id});
    publicTopicId = publicId || '';
  }
  const publicTopics = item.status === 'approved' ? await loadPublishedTopics() : [];
  const publishedTopic = item.status === 'approved' && publicTopicId
    ? publicTopics.find(topic => topic.topicUuid === publicTopicId)
    : null;
  document.querySelector('#topicSuggestionBoardContent').classList.add('hidden');
  const detail = document.querySelector('#topicSuggestionDetail');
  detail.classList.remove('hidden');
  detail.innerHTML = `<button type="button" class="announcement-detail-back" data-suggestion-detail-back>← 제안 목록</button><div class="topic-suggestion-detail-card"><div class="open-talk-meta"><span>${escapeAdminHtml(item.category)}</span><b>${item.sample ? '예시 제안' : escapeAdminHtml(item.sender || '참여자')}</b><time>${new Date(item.createdAt).toLocaleDateString('ko-KR')}</time></div><h1>${escapeAdminHtml(item.title)}</h1>${item.sample ? '<p class="suggestion-example-note">화면 구성을 위한 예시 제안입니다.</p>' : ''}<p class="suggestion-detail-rationale">${escapeAdminHtml(item.rationale)}</p><div class="suggestion-balance"><p><b>가능한 찬성 관점</b>${escapeAdminHtml(item.forText)}</p><p><b>가능한 반대 관점</b>${escapeAdminHtml(item.againstText)}</p></div><div class="suggestion-footer"><small>${item.status === 'approved' ? (publishedTopic ? '투표 열림' : '채택 · 공개 예정') : item.qualifiedAt ? '목표 달성 · 검토 대기' : `참여 ${item.interestCount}명 / 목표 10명 · ${Math.max(0, Math.ceil((Date.parse(item.createdAt) + 15 * 86400000 - Date.now()) / 86400000))}일 남음`}</small><button type="button" data-interest-id="${escapeAdminHtml(item.id)}" ${interested.has(item.id) ? 'class="interested"' : ''} ${item.sample || item.status !== '검토 대기' ? 'disabled' : ''}>${interested.has(item.id) ? '관심 표시됨' : '투표해 보고 싶어요'} · ${item.interestCount}</button></div></div>`;
  if (publishedTopic) {
    const link = document.createElement('a');
    const url = new URL(memberAppRootUrl);
    url.searchParams.set('share', publishedTopic.topicUuid);
    link.href = url.href;
    link.textContent = '투표 열기';
    detail.querySelector('.suggestion-footer').append(link);
  }
}

async function toggleTopicSuggestionInterest(id) {
  if (!isMemberSignedIn()) { openLogin(() => toggleTopicSuggestionInterest(id)); return; }
  const item = adminOperations.topicSuggestions.find((suggestion) => suggestion.id === id) || communityPages.suggestions.rows.find(suggestion => suggestion.id === id);
  if (!item || item.status !== '검토 대기' || Date.now() >= Date.parse(item.createdAt) + 15 * 86400000) return;
  const {data:existing}=await memberAuth.from('topic_suggestion_interests').select('suggestion_id').eq('suggestion_id',id).eq('user_id',memberSession.user.id).maybeSingle();
  if(existing){const {error}=await memberAuth.from('topic_suggestion_interests').delete().eq('suggestion_id',id).eq('user_id',memberSession.user.id);if(error){showUserActionToast(`관심 표시를 취소하지 못했습니다: ${error.message}`);return;}memberInterestedSuggestions.delete(id);item.interestCount=Math.max(0,item.interestCount-1);}
  else {const {error}=await memberAuth.from('topic_suggestion_interests').insert({suggestion_id:id,user_id:memberSession.user.id});if(error){showUserActionToast(`관심 표시를 저장하지 못했습니다: ${error.message}`);return;}memberInterestedSuggestions.add(id);item.interestCount+=1;}
  communitySuggestionCounts.set(id, item.interestCount);
  renderHomeCommunityBoard();
  renderTopicSuggestions();
  if (!document.querySelector('#topicSuggestionDetail').classList.contains('hidden')) openTopicSuggestionDetail(id);
}

function renderCommunityAccess() {
  const signedIn = isMemberSignedIn();
  [
    ['#openTalkForm', '#openTalkLoginButton'],
    ['#topicSuggestionForm', '#topicSuggestionLoginButton']
  ].forEach(([formSelector, buttonSelector]) => {
    const form = document.querySelector(formSelector);
    const button = document.querySelector(buttonSelector);
    if (form) form.classList.toggle('hidden', !signedIn);
    if (button) button.classList.toggle('hidden', signedIn);
  });
}

const activeHomeBoardCategories = { 'open-talk': '전체', suggestions: '전체' };

function renderHomeCommunityBoard() {
  const talkCategoryBar = document.querySelector('#homeOpenTalkCategories');
  const suggestionCategoryBar = document.querySelector('#homeSuggestionCategories');
  const openTalkBoard = document.querySelector('#homeOpenTalkBoard');
  const suggestionsBoard = document.querySelector('#homeSuggestionsBoard');
  if (!talkCategoryBar || !suggestionCategoryBar || !openTalkBoard || !suggestionsBoard) return;
  const allTalkPosts = homeTalkPosts();
  const allSuggestions = boardTopicSuggestions().slice(0, 5);
  document.querySelector('#homeOpenTalkCount').textContent = String(allTalkPosts.length);
  document.querySelector('#homeSuggestionCount').textContent = String(allSuggestions.length);
  const talkCategories = ['전체', ...new Set(allTalkPosts.map((post) => post.category).filter(Boolean))];
  const suggestionCategories = ['전체', ...new Set(allSuggestions.map((item) => item.category).filter(Boolean))];
  if (!talkCategories.includes(activeHomeBoardCategories['open-talk'])) activeHomeBoardCategories['open-talk'] = '전체';
  if (!suggestionCategories.includes(activeHomeBoardCategories.suggestions)) activeHomeBoardCategories.suggestions = '전체';
  const makeCategoryButtons = (board, categories, selected) => categories.map((category) => `<button type="button" data-home-board-category="${board}" data-home-category="${escapeAdminHtml(category)}" class="${selected === category ? 'active' : ''}" aria-pressed="${selected === category}">${escapeAdminHtml(category)}</button>`).join('');
  talkCategoryBar.innerHTML = makeCategoryButtons('open-talk', talkCategories, activeHomeBoardCategories['open-talk']);
  suggestionCategoryBar.innerHTML = makeCategoryButtons('suggestions', suggestionCategories, activeHomeBoardCategories.suggestions);
  const filteredTalk = allTalkPosts.filter((post) => activeHomeBoardCategories['open-talk'] === '전체' || post.category === activeHomeBoardCategories['open-talk']).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const filteredSuggestions = allSuggestions.filter((item) => activeHomeBoardCategories.suggestions === '전체' || item.category === activeHomeBoardCategories.suggestions).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const unavailable = new Set(adminOperations.reports.filter((item) => item.issueId === 'open-talk' && item.postStatus !== '공개').map((item) => item.postId));
  openTalkBoard.innerHTML = filteredTalk.filter((post) => !unavailable.has(post.id)).map((post) => `<article class="home-suggestion-row home-talk-row"><div class="home-suggestion-row-meta"><span>${escapeAdminHtml(post.category)}</span>${post.sample ? '<em>예시</em>' : `<small>${escapeAdminHtml(post.author || '참여자')}</small>`}</div><button type="button" class="home-suggestion-title" data-open-talk-open="${escapeAdminHtml(post.id)}">${escapeAdminHtml(post.title)}</button><span class="home-talk-comment-count">${post.sample ? '예시 글' : '댓글'} · ${(post.comments || []).length}</span></article>`).join('') || '<div class="community-empty">이 분야에 아직 글이 없습니다.</div>';
  const interested = memberInterestedSuggestions;
  suggestionsBoard.innerHTML = filteredSuggestions.map((item) => `<article class="home-suggestion-row"><div class="home-suggestion-row-meta"><span>${escapeAdminHtml(item.category)}</span>${item.sample ? '<em>예시</em>' : `<small>${escapeAdminHtml(item.sender || '참여자')}</small>`}</div><button type="button" class="home-suggestion-title" data-topic-suggestion-open="${escapeAdminHtml(item.id)}">${escapeAdminHtml(item.title)}</button><button type="button" class="home-suggestion-interest" data-interest-id="${escapeAdminHtml(item.id)}" ${interested.has(item.id) ? 'class="interested"' : ''} ${item.sample || item.status !== '검토 대기' ? 'disabled' : ''}>투표해 보고 싶어요 · ${item.interestCount}</button></article>`).join('') || '<div class="community-empty">이 분야에 아직 제안이 없습니다.</div>';
}

function showHomeCommunityBoard(board) {
  homeView.classList.remove('hidden');
  pollBoardView.classList.add('hidden'); issueView.classList.add('hidden'); announcementsView.classList.add('hidden'); archiveView.classList.add('hidden');
  openTalkView.classList.add('hidden'); topicSuggestionsView.classList.add('hidden'); adminView.classList.add('hidden');
  closeSiteMap();
  pushAppRoute('home', { hash: '#communityBoards' });
  setTopNavActive(board === 'open-talk' ? 'open-talk' : 'suggestions');
  renderHomeCommunityBoard();
  const target = document.querySelector(board === 'open-talk' ? '#homeOpenTalkHeading' : '#homeSuggestionsHeading');
  window.scrollTo({ top: target.offsetTop - 70, behavior: 'smooth' });
}
document.querySelector('#communityBoards').addEventListener('click', (event) => {
  const talkButton = event.target.closest('[data-open-talk-open]');
  if (talkButton) {
    showCommunitySubpage('open-talk');
    openOpenTalkDetail(talkButton.dataset.openTalkOpen);
    window.scrollTo({ top: 0, behavior: 'instant' });
    return;
  }
  const detailButton = event.target.closest('[data-topic-suggestion-open]');
  if (detailButton) {
    showCommunitySubpage('suggestions');
    openTopicSuggestionDetail(detailButton.dataset.topicSuggestionOpen);
    window.scrollTo({ top: 0, behavior: 'instant' });
    return;
  }
  const button = event.target.closest('[data-home-category]');
  if (button) {
    activeHomeBoardCategories[button.dataset.homeBoardCategory] = button.dataset.homeCategory;
    renderHomeCommunityBoard();
    return;
  }
  const toggle = event.target.closest('[data-home-comments-toggle]');
  if (!toggle) return;
  const comments = toggle.closest('.home-board-post').querySelector('.home-board-comments');
  const isHidden = comments.classList.toggle('hidden');
  toggle.innerHTML = isHidden ? '댓글 보기 <span>⌄</span>' : '댓글 접기 <span>⌃</span>';
});
document.querySelector('#communityBoards').addEventListener('submit', async (event) => {
  const form = event.target.closest('.open-talk-comment-form');
  if (!form) return;
  event.preventDefault();
  if (!isMemberSignedIn()) { openLogin(); return; }
  const post = adminOperations.openTalkPosts.find((item) => item.id === form.closest('[data-open-talk-id]')?.dataset.openTalkId);
  const text = new FormData(form).get('comment')?.trim();
  if (!post || !text) return;
  const {error}=await memberAuth.from('open_talk_comments').insert({post_id:post.id,author_id:memberSession.user.id,author_nickname:getMemberNickname(),body:text});
  if(error){showUserActionToast(`댓글을 저장하지 못했습니다: ${error.message}`);return;}
  post.comments ||= []; post.comments.push({ author: getMemberNickname(), text });
  renderHomeCommunityBoard();
  renderOpenTalkList();
});
document.querySelector('#communityBoards').addEventListener('click', (event) => {
  const interestButton = event.target.closest('[data-interest-id]');
  if (!interestButton) return;
  toggleTopicSuggestionInterest(interestButton.dataset.interestId);
});

document.querySelectorAll('[data-community-home]').forEach((button) => button.addEventListener('click', () => {
  goBackWithinApp();
}));
document.querySelector('#openTalkForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!isMemberSignedIn()) { openLogin(); return; }
  const form = event.currentTarget; const values = Object.fromEntries(new FormData(form).entries());
  const {data,error}=await memberAuth.from('open_talk_posts').insert({author_id:memberSession.user.id,author_nickname:getMemberNickname(),category:values.category,title:values.title.trim(),body:values.body.trim()}).select('id,created_at').single();
  if(error){showUserActionToast(`글을 저장하지 못했습니다: ${error.message}`);return;}
  adminOperations.openTalkPosts.unshift({ id:data.id, category: values.category, title: values.title.trim(), body: values.body.trim(), author:getMemberNickname(), memberRef:memberSession.user.id,status:'공개',createdAt:data.created_at,comments:[] });
  form.reset(); document.querySelector('[data-board-tools="open-talk"] [data-board-clear]').click(); setCommunityComposer(document.querySelector('[data-board-tools="open-talk"] [data-board-write]'), false); renderHomeCommunityBoard(); showUserActionToast('글이 게시됐습니다.');
});
document.querySelector('#openTalkLoginButton').addEventListener('click', () => openLogin(() => {
  renderCommunityAccess();
  document.querySelector('#openTalkTitle').focus();
}));
document.querySelector('#topicSuggestionLoginButton').addEventListener('click', () => openLogin(() => {
  renderCommunityAccess();
  document.querySelector('#suggestionTitle').focus();
}));

document.querySelector('#openTalkList').addEventListener('submit', async (event) => {
  const form = event.target.closest('.open-talk-comment-form'); if (!form) return;
  event.preventDefault();
  if (!isMemberSignedIn()) { openLogin(); return; }
  const card = form.closest('[data-open-talk-id]'); const post = [...adminOperations.openTalkPosts, ...communityPages['open-talk'].rows].find((item) => item.id === card.dataset.openTalkId);
  const text = new FormData(form).get('comment')?.trim(); if (!post || !text) return;
  const {error}=await memberAuth.from('open_talk_comments').insert({post_id:post.id,author_id:memberSession.user.id,author_nickname:getMemberNickname(),body:text});
  if(error){showUserActionToast(`댓글을 저장하지 못했습니다: ${error.message}`);return;}
  post.comments ||= []; post.comments.push({ author: getMemberNickname(), text }); renderOpenTalkList(); renderHomeCommunityBoard();
});
document.querySelector('#openTalkList').addEventListener('click', (event) => {
  const detailButton = event.target.closest('[data-open-talk-open]');
  if (detailButton) { openOpenTalkDetail(detailButton.dataset.openTalkOpen); window.scrollTo({ top: 0, behavior: 'instant' }); return; }
  if (event.target.closest('[data-open-talk-report]')) {
    if (!isMemberSignedIn()) { openLogin(); return; }
    const card = event.target.closest('[data-open-talk-id]'); const post = [...adminOperations.openTalkPosts, ...communityPages['open-talk'].rows].find((item) => item.id === card.dataset.openTalkId);
    pendingReportContext = { issueId: 'open-talk', postId: post.id, postTitle: post.title, author: post.author, memberRef: post.memberRef };
    document.querySelector('#reportTargetTitle').textContent = `“${post.title}” · ${post.author}`; document.querySelector('#userReportForm').reset(); document.querySelector('#userReportDialog').showModal();
  }
});
document.querySelector('#openTalkDetail').addEventListener('click', (event) => {
  if (event.target.closest('[data-open-talk-detail-back]')) {
    document.querySelector('#openTalkDetail').classList.add('hidden');
    document.querySelector('#openTalkBoardContent').classList.remove('hidden');
    return;
  }
  if (event.target.closest('[data-open-talk-report]')) {
    if (!isMemberSignedIn()) { openLogin(); return; }
    const post = [...adminOperations.openTalkPosts, ...communityPages['open-talk'].rows].find((item) => item.id === document.querySelector('#openTalkDetail').dataset.openTalkId);
    if (!post) return;
    pendingReportContext = { issueId: 'open-talk', postId: post.id, postTitle: post.title, author: post.author, memberRef: post.memberRef };
    document.querySelector('#reportTargetTitle').textContent = `“${post.title}” · ${post.author}`; document.querySelector('#userReportForm').reset(); document.querySelector('#userReportDialog').showModal();
  }
});
document.querySelector('#openTalkDetail').addEventListener('submit', async (event) => {
  const form = event.target.closest('.open-talk-comment-form');
  if (!form) return;
  event.preventDefault();
  if (!isMemberSignedIn()) { openLogin(); return; }
  const post = [...adminOperations.openTalkPosts, ...communityPages['open-talk'].rows].find((item) => item.id === document.querySelector('#openTalkDetail').dataset.openTalkId);
  const text = new FormData(form).get('comment')?.trim();
  if (!post || !text) return;
  const {error}=await memberAuth.from('open_talk_comments').insert({post_id:post.id,author_id:memberSession.user.id,author_nickname:getMemberNickname(),body:text});
  if(error){showUserActionToast(`댓글을 저장하지 못했습니다: ${error.message}`);return;}
  post.comments ||= []; post.comments.push({ author: getMemberNickname(), text });
  renderOpenTalkList(); renderHomeCommunityBoard(); openOpenTalkDetail(post.id);
});
document.querySelector('#topicSuggestionList').addEventListener('click', (event) => {
  const detailButton = event.target.closest('[data-topic-suggestion-open]');
  if (detailButton) { openTopicSuggestionDetail(detailButton.dataset.topicSuggestionOpen); window.scrollTo({ top: 0, behavior: 'instant' }); return; }
  const interestButton = event.target.closest('[data-interest-id]');
  if (interestButton) toggleTopicSuggestionInterest(interestButton.dataset.interestId);
});
document.querySelector('#topicSuggestionDetail').addEventListener('click', (event) => {
  if (event.target.closest('[data-suggestion-detail-back]')) {
    document.querySelector('#topicSuggestionDetail').classList.add('hidden');
    document.querySelector('#topicSuggestionBoardContent').classList.remove('hidden');
    return;
  }
  const interestButton = event.target.closest('[data-interest-id]');
  if (interestButton) toggleTopicSuggestionInterest(interestButton.dataset.interestId);
});

document.querySelector('#topicSuggestionForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!isMemberSignedIn()) { openLogin(); return; }
  const form = event.currentTarget; const values = Object.fromEntries(new FormData(form).entries());
  if (/(선거|대선|총선|지방선거|공천)/.test(values.title)) { showUserActionToast('선거 관련 주제는 제안 대상에서 제외됩니다.'); return; }
  const payload={author_id:memberSession.user.id,author_nickname:getMemberNickname(),category:values.category,title:values.title.trim(),rationale:values.rationale.trim(),for_text:values.forText.trim(),against_text:values.againstText.trim()};
  const {data,error}=await memberAuth.from('topic_suggestions').insert(payload).select('id,created_at').single();
  if(error){showUserActionToast(`제안을 저장하지 못했습니다: ${error.message}`);return;}
  adminOperations.topicSuggestions.unshift({ id:data.id,category:payload.category,title:payload.title,rationale:payload.rationale,forText:payload.for_text,againstText:payload.against_text,sender:getMemberNickname(),memberRef:memberSession.user.id,interestCount:0,status:'검토 대기',createdAt:data.created_at });
  form.reset(); document.querySelector('[data-board-tools="suggestions"] [data-board-clear]').click(); setCommunityComposer(document.querySelector('[data-board-tools="suggestions"] [data-board-write]'), false); renderHomeCommunityBoard(); showUserActionToast('주제 제안을 접수했습니다.');
});

function sortedPublicAnnouncements() {
  return adminOperations.announcements.filter((item) => item.published).sort((a, b) => Number(b.pinned) - Number(a.pinned) || new Date(b.createdAt) - new Date(a.createdAt));
}

function renderAnnouncementTicker() {
  const item = sortedPublicAnnouncements()[0];
  const title = document.querySelector('#announcementTickerTitle');
  const ticker = document.querySelector('#announcementTicker');
  if (!ticker || !title) return;
  if (!item) {
    ticker.classList.remove('hidden');
    title.textContent = '공지사항 전체 보기';
    document.querySelector('#announcementTickerDate').textContent = '';
    delete ticker.dataset.announcementId;
    return;
  }
  ticker.classList.remove('hidden');
  title.textContent = item.title;
  document.querySelector('#announcementTickerDate').textContent = new Date(item.createdAt).toLocaleDateString('ko-KR');
  document.querySelector('#announcementTicker').dataset.announcementId = item.id;
}

function renderAnnouncementList(state = 'ready') {
  const list = document.querySelector('#announcementList');
  if (!list) return;
  if (state === 'loading') {
    list.innerHTML = '<div class="announcement-empty" role="status">공지사항을 불러오는 중입니다.</div>';
    return;
  }
  if (state === 'error') {
    list.innerHTML = '<div class="announcement-empty" role="alert">공지사항을 불러오지 못했습니다. <button type="button" class="text-link" data-retry-announcements>다시 불러오기</button></div>';
    return;
  }
  const items = sortedPublicAnnouncements();
  list.innerHTML = items.map((item) => `<a class="announcement-row" href="#announcement" data-announcement-id="${escapeAdminHtml(item.id)}"><div class="announcement-row-meta"><span class="announcement-category">${escapeAdminHtml(item.category)}</span><time>${new Date(item.createdAt).toLocaleDateString('ko-KR')}</time>${item.pinned ? '<b>고정</b>' : ''}</div><h2>${escapeAdminHtml(item.title)}</h2><p>${escapeAdminHtml(item.summary)}</p></a>`).join('') || '<div class="announcement-empty">게시된 공지사항이 없습니다.</div>';
}

function openAnnouncements(id = null, pushHistory = true) {
  setTopNavActive('announcements');
  homeView.classList.add('hidden'); pollBoardView.classList.add('hidden'); issueView.classList.add('hidden'); archiveView.classList.add('hidden'); openTalkView.classList.add('hidden'); topicSuggestionsView.classList.add('hidden'); adminView.classList.add('hidden');
  if (pushHistory) pushAppRoute('announcements');
  announcementsView.classList.remove('hidden');
  const hasItems = sortedPublicAnnouncements().length > 0;
  renderAnnouncementList(!id && !hasItems && !isVerifiedAdmin ? 'loading' : 'ready');
  if (id) openAnnouncementDetail(id); else backAnnouncementList();
  if (!id && !hasItems && !isVerifiedAdmin) {
    refreshAnnouncementsFromSupabase().then((loaded) => { if (!loaded) renderAnnouncementList('error'); });
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function openAnnouncementDetail(id, pushHistory = true) {
  const item = sortedPublicAnnouncements().find((entry) => entry.id === id);
  if (!item) return backAnnouncementList();
  if (pushHistory) pushAppRoute('announcements', { noticeId: id });
  document.querySelector('#announcementListView').classList.add('hidden');
  const detail = document.querySelector('#announcementDetailView');
  detail.classList.remove('hidden');
  detail.innerHTML = `<button type="button" class="announcement-detail-back" id="announcementDetailBack">← 공지 목록</button><div class="announcement-row-meta"><span class="announcement-category">${escapeAdminHtml(item.category)}</span><time>${new Date(item.createdAt).toLocaleDateString('ko-KR')}</time></div><h1>${escapeAdminHtml(item.title)}</h1><p class="announcement-lead">${escapeAdminHtml(item.summary)}</p><div class="announcement-body">${escapeAdminHtml(item.body)}</div>`;
}

function backAnnouncementList() {
  document.querySelector('#announcementDetailView').classList.add('hidden');
  document.querySelector('#announcementListView').classList.remove('hidden');
}

document.querySelectorAll('[data-open-announcements]').forEach((link) => link.addEventListener('click', (event) => {
  event.preventDefault(); closeSiteMap(); document.querySelector('.desktop-nav').classList.remove('mobile-open'); openAnnouncements(link.dataset.announcementId || null);
}));
function showPollBoard(pushHistory = true) {
  closeSiteMap();
  document.querySelector('.desktop-nav').classList.remove('mobile-open');
  homeView.classList.add('hidden'); issueView.classList.add('hidden'); announcementsView.classList.add('hidden'); archiveView.classList.add('hidden'); openTalkView.classList.add('hidden'); topicSuggestionsView.classList.add('hidden'); adminView.classList.add('hidden');
  pollBoardView.classList.remove('hidden');
  setTopNavActive('polls');
  renderPollBoard();
  if (pushHistory) pushAppRoute('poll-board');
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function renderPollBoard() {
  const list = document.querySelector('#pollBoardList');
  if (!list) return;
  const search = document.querySelector('#pollBoardSearch');
  const categoryFilters = document.querySelector('#pollBoardCategories');
  const resultCount = document.querySelector('#pollBoardResultCount');
  const activeIssues = activeIssueIds.map((id) => [id, issues[id]]).filter(([, issue]) => Boolean(issue));
  if (publishedTopicsLoadState !== 'loaded') {
    if (resultCount) resultCount.textContent = publishedTopicsLoadState === 'loading' ? '투표 목록을 불러오는 중입니다.' : '투표 목록 연결을 확인해 주세요.';
    list.replaceChildren(publicTopicsStateNode());
    return;
  }
  const categories = ['전체', ...new Set(activeIssues.map(([, issue]) => String(issue.category || '').trim()).filter(Boolean))];
  if (!categories.includes(pollBoardCategoryFilter)) pollBoardCategoryFilter = '전체';
  if (categoryFilters && categoryFilters.dataset.categories !== JSON.stringify(categories)) {
    categoryFilters.dataset.categories = JSON.stringify(categories);
    categoryFilters.replaceChildren(...categories.map((category) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'topic-category-chip'; button.textContent = category;
      button.setAttribute('aria-pressed', String(pollBoardCategoryFilter === category));
      button.addEventListener('click', () => { pollBoardCategoryFilter = category; renderPollBoard(); });
      return button;
    }));
  } else if (categoryFilters) {
    categoryFilters.querySelectorAll('button').forEach((button) => button.setAttribute('aria-pressed', String(button.textContent === pollBoardCategoryFilter)));
  }
  if (search && search.value !== pollBoardSearchQuery) search.value = pollBoardSearchQuery;
  const query = pollBoardSearchQuery.trim().toLocaleLowerCase('ko-KR');
  const filtered = activeIssues.filter(([, issue]) => {
    const categoryMatch = pollBoardCategoryFilter === '전체' || issue.category === pollBoardCategoryFilter;
    const searchable = [issue.title, issue.category, issue.intro, ...(issue.voteOptions || [])].join(' ').toLocaleLowerCase('ko-KR');
    return categoryMatch && (!query || searchable.includes(query));
  });
  if (resultCount) resultCount.textContent = `진행 중인 질문 ${filtered.length}개${query || pollBoardCategoryFilter !== '전체' ? ` · 전체 ${activeIssues.length}개 중` : ''}`;
  const rows = filtered.map(([id, issue]) => {
    const row = document.createElement('a');
    row.className = 'archive-row poll-board-row'; row.href = `?issue=${encodeURIComponent(id)}`; row.dataset.openIssue = id;
    const main = document.createElement('div'); main.className = 'archive-main';
    const title = document.createElement('strong'); title.textContent = issue.title;
    const meta = document.createElement('span'); meta.textContent = `${issue.category} · ${formatPollDeadline(issue)} 마감`;
    const summary = document.createElement('small'); summary.textContent = issue.intro;
    main.append(title, meta, summary);
    const arrow = document.createElement('div'); arrow.className = 'archive-arrow'; arrow.textContent = '→';
    row.append(main, arrow); return row;
  });
  if (!rows.length) {
    const empty = document.createElement('p'); empty.className = 'topic-explorer-empty';
    empty.textContent = activeIssues.length ? '조건에 맞는 질문이 없어요. 다른 분야나 검색어를 선택해 보세요.' : '현재 진행 중인 투표가 없습니다.';
    rows.push(empty);
  }
  list.replaceChildren(...rows);
}
function showArchiveBoard(pushHistory = true) {
  closeSiteMap();
  document.querySelector('.desktop-nav').classList.remove('mobile-open');
  homeView.classList.add('hidden'); pollBoardView.classList.add('hidden'); issueView.classList.add('hidden'); announcementsView.classList.add('hidden'); openTalkView.classList.add('hidden'); topicSuggestionsView.classList.add('hidden'); adminView.classList.add('hidden');
  archiveView.classList.remove('hidden');
  setTopNavActive('archive');
  renderEditorialArchives();
  if (pushHistory) pushAppRoute('archive');
  window.scrollTo({ top: 0, behavior: 'instant' });
}
document.querySelectorAll('[data-open-archive]').forEach((link) => link.addEventListener('click', (event) => { event.preventDefault(); showArchiveBoard(); }));
document.querySelectorAll('[data-open-poll-board]').forEach((link) => link.addEventListener('click', (event) => { event.preventDefault(); showPollBoard(); }));
document.querySelector('#pollBoardBackHome').addEventListener('click', goHome);
document.querySelector('#pollBoardList').addEventListener('click', (event) => {
  const row = event.target.closest('[data-open-issue]');
  if (row) { event.preventDefault(); openIssue(row.dataset.openIssue); }
});
document.querySelector('#pollBoardSearch')?.addEventListener('input', (event) => { pollBoardSearchQuery = event.currentTarget.value; renderPollBoard(); });
document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const archiveButton = event.target.closest('[data-load-more-archive]');
  if (archiveButton) { void loadMoreArchivedTopics(); return; }
  const button = event.target.closest('[data-retry-public-topics]');
  if (!button) return;
  button.disabled = true;
  publishedTopicsLoadState = 'loading';
  renderPollCards(); renderPollBoard(); renderEditorialArchives();
  loadPublishedTopics({ retry: true }).then((topics) => {
    topics.forEach((issue) => { issues[issue.id] = issue; });
    activeIssueIds = activeHomeIds(topics);
    renderPollCards(); renderPollBoard(); renderEditorialArchives(); syncPollCarousel();
  }).catch((error) => {
    console.warn('공개 안건 다시 불러오기 실패:', error.message);
    renderPollCards(); renderPollBoard(); renderEditorialArchives();
  });
});
document.querySelectorAll('.desktop-nav [data-nav-key]:not(summary):not([data-open-announcements]):not([data-open-archive]):not([data-open-poll-board]), .site-map-panel [data-nav-key]:not(summary):not([data-open-announcements]):not([data-open-archive]):not([data-open-poll-board])').forEach((link) => link.addEventListener('click', (event) => {
  event.preventDefault();
  const key = link.dataset.navKey;
  if (key === 'open-talk' || key === 'suggestions') { showHomeCommunityBoard(key); return; }
  pushAppRoute('home', { hash: link.getAttribute('href') });
  setTopNavActive(key);
  closeSiteMap();
  document.querySelector('.desktop-nav').classList.remove('mobile-open');
  announcementsView.classList.add('hidden'); archiveView.classList.add('hidden'); pollBoardView.classList.add('hidden'); openTalkView.classList.add('hidden'); topicSuggestionsView.classList.add('hidden'); issueView.classList.add('hidden'); adminView.classList.add('hidden'); homeView.classList.remove('hidden');
  const target = document.querySelector(link.getAttribute('href'));
  if (target) requestAnimationFrame(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}));
document.querySelectorAll('[data-community-page]').forEach((link) => link.addEventListener('click', (event) => {
  event.preventDefault();
  document.querySelector('.desktop-nav').classList.remove('mobile-open');
  showCommunitySubpage(link.dataset.communityPage);
}));
window.addEventListener('scroll', () => {
  if (homeView.classList.contains('hidden')) return;
  const sections = [['polls', '#polls'], ['archive', '#archive'], ['principles', '#principles'], ['community', '#guidelines']];
  let current = 'home';
  sections.forEach(([key, selector]) => { const section = document.querySelector(selector); if (section && section.getBoundingClientRect().top <= 150) current = key; });
  setTopNavActive(current);
}, { passive: true });
document.querySelector('#announcementBackHome').addEventListener('click', goHome);
document.querySelector('#archiveBackHome').addEventListener('click', goHome);
document.querySelector('#announcementListTop').addEventListener('click', backAnnouncementList);
document.querySelector('#announcementList').addEventListener('click', (event) => {
  const retry = event.target.closest('[data-retry-announcements]');
  if (retry) {
    retry.disabled = true;
    renderAnnouncementList('loading');
    refreshAnnouncementsFromSupabase().then((loaded) => { if (!loaded) renderAnnouncementList('error'); });
    return;
  }
  const link = event.target.closest('[data-announcement-id]'); if (link) { event.preventDefault(); openAnnouncementDetail(link.dataset.announcementId); }
});
document.querySelector('#announcementDetailView').addEventListener('click', (event) => { if (event.target.closest('#announcementDetailBack')) goBackWithinApp(); });

function saveAdminOperations() {
  // Operational records are now persisted by their typed Supabase table at the point of each action.
  void refreshAdminQueueCounts();
}

let adminQueueCounts = { reports: null, inquiries: null, partnerships: null, suggestions: null, talk: null };
let adminQueueCountVersion = 0;
async function refreshAdminQueueCounts() {
  if (!isVerifiedAdmin || !memberAuth) return;
  const version = ++adminQueueCountVersion;
  const counts = await window.SISEON_ADMIN_OPERATIONS.loadAdminQueueCounts(memberAuth);
  if (!isVerifiedAdmin || version !== adminQueueCountVersion) return;
  adminQueueCounts = counts;
  updateAdminQueueBadges();
  if (currentAdminPage === 'overview') renderAdminPage('overview');
}

function updateAdminQueueBadges() {
  const set = window.SISEON_ADMIN_OPERATIONS.setAdminBadgeCount;
  set(document.querySelector('[data-admin-page="reports"] .nav-alert'), adminQueueCounts.reports);
  set(document.querySelector('[data-admin-page="inquiries"] b'), adminQueueCounts.inquiries);
  set(document.querySelector('[data-admin-page="partnerships"] b'), adminQueueCounts.partnerships);
  set(document.querySelector('#navTopicSuggestionCount'), adminQueueCounts.suggestions);
  set(document.querySelector('#navOpenTalkCount'), adminQueueCounts.talk);
}

async function logAdminAction(action, target, reason = '') {
  const entry = { action, target, reason, at: new Date().toISOString(), operator: '운영 관리자' };
  return window.SISEON_ADMIN_OPERATIONS.persistAdminAuditAction({
    persist: () => {
      if (!isVerifiedAdmin || !memberSession?.user || !memberAuth) throw new Error('운영자 인증 상태를 확인할 수 없습니다.');
      return memberAuth.from('admin_audit_log').insert({ actor_id: memberSession.user.id, action, target, reason });
    },
    onSaved: () => {
      adminOperations.audit.unshift(entry);
      saveAdminOperations();
    },
    onFailure: () => {
      adminOperations.auditWriteError = '이번 관리자 세션에서 운영 기록 저장 여부가 확인되지 않은 작업이 있습니다. 이력을 확인한 뒤 확인 완료를 눌러 주세요.';
      try { window.SISEON_ADMIN_OPERATIONS.setAuditWarning(window.sessionStorage, true); } catch {}
      showUserActionToast('관리 작업은 반영됐을 수 있지만 운영 기록 저장 여부가 확인되지 않았습니다. 운영 기록을 확인해 주세요.');
    }
  });
}

async function refreshAnnouncementsFromSupabase(admin=false) {
  if(!memberAuth)return false;
  let query=memberAuth.from('announcements').select(admin?'id,category,title,summary,body,published,pinned,created_at,updated_at':'id,category,title,summary,body,published,pinned,created_at').order('pinned',{ascending:false}).order('created_at',{ascending:false});
  if(!admin)query=query.eq('published',true);
  const {data,error}=await query;
  if(error){console.warn('공지 동기화 실패:',error.message);return false;}
  if (!admin && isVerifiedAdmin) return true;
  adminOperations.announcements=(data||[]).map(row=>({id:row.id,category:row.category,title:row.title,summary:row.summary,body:row.body,published:row.published,pinned:row.pinned,createdAt:row.created_at,updatedAt:row.updated_at}));
  renderAnnouncementTicker();renderAnnouncementList();
  return true;
}

async function refreshMemberStatusCounts(expiryReady) {
  const version=++memberCountRefreshVersion;
  const counts=await window.SISEON_ADMIN_OPERATIONS.loadMemberStatusCounts(memberAuth,expiryReady);
  if(version===memberCountRefreshVersion)memberStatusCounts=counts;
}

async function refreshAdminOperations() {
  const revision=++adminDataRevision;
  const isCurrent=()=>isVerifiedAdmin&&revision===adminDataRevision;
  if(!memberAuth)throw new Error('Supabase 설정이 없습니다.');
  if(!memberSession?.user){const {data}=await memberAuth.auth.getSession();memberSession=data?.session||null;}
  if(!memberSession?.user)throw new Error('운영자 인증 세션이 없습니다. 다시 로그인해 주세요.');
  const fetchPagedRows=window.SISEON_ADMIN_OPERATIONS.fetchPagedRows;
  const paged=(buildQuery,maxRows=1000)=>fetchPagedRows((from,to)=>buildQuery().range(from,to),{pageSize:100,maxRows});
  const memberQuery=memberAuth.from('member_profiles');
  let suspensionExpirySchemaReady=true;
  let memberRows=await paged(()=>memberQuery.select('user_id,nickname,status,suspended_until,trust_level,created_at',{count:'exact'}).order('created_at',{ascending:false}));
  function isMissingSuspensionExpiryColumn(error) {
    const description=`${error?.message||''} ${error?.details||''} ${error?.hint||''}`;
    return ['42703','PGRST204'].includes(error?.code) && description.includes('suspended_until');
  }
  if(memberRows.error&&isMissingSuspensionExpiryColumn(memberRows.error)){
    suspensionExpirySchemaReady=false;
    memberRows=await paged(()=>memberQuery.select('user_id,nickname,status,trust_level,created_at',{count:'exact'}).order('created_at',{ascending:false}));
  }
  const queries=await Promise.all([
    memberRows,
    paged(()=>memberAuth.from('user_reports').select('id,target_type,target_id,reason,details,status,created_at',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false})),
    paged(()=>memberAuth.from('user_inquiries').select('id,category,title,sender,user_id,message,status,admin_note,created_at,answered_at',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false})),
    paged(()=>memberAuth.from('partnership_inquiries').select('id,category,title,organization,user_id,message,status,admin_note,admin_reply,replied_at,created_at',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false})),
    paged(()=>memberAuth.from('announcements').select('id,category,title,summary,body,published,pinned,created_at,updated_at',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false})),
    paged(()=>memberAuth.from('open_talk_posts').select('id,author_id,author_nickname,category,title,body,status,created_at',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false})),
    paged(()=>memberAuth.from('topic_suggestions').select('id,author_id,author_nickname,category,title,rationale,for_text,against_text,status,created_at,qualified_at,candidate_id,review_note',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false})),
    paged(()=>memberAuth.from('issue_posts').select('id,topic_id,author_id,author_nickname,stance,kind,title,body,status,created_at',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false}))
  ]);
  const auditQueries=await Promise.all([
    paged(()=>memberAuth.from('admin_audit_log').select('id,action,target,reason,created_at',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false}),1000),
    paged(()=>memberAuth.from('content_audit').select('id,action,content_id,actor,details,created_at',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false}),1000)
  ]);
  if(!isCurrent())return;
  const failed=queries.slice(0,8).find(x=>x.error);if(failed)throw failed.error;
  adminOperations.suspensionExpirySchemaReady=suspensionExpirySchemaReady;
  await refreshMemberStatusCounts(suspensionExpirySchemaReady);
  if(!isCurrent())return;
  const [members,reports,inquiries,partners,notices,talk,suggestions,posts]=queries.map(x=>x.data||[]);
  const [audit,contentAudit]=auditQueries.map(x=>x.data||[]);
  Object.assign(adminListViews.reports, { loadedRows: reports.length, totalRows: queries[1].count, hasMoreOlder: Boolean(queries[1].truncated), loadingOlder: false, loadOlderError: '' });
  Object.assign(adminListViews.inquiries, { loadedRows: inquiries.length, totalRows: queries[2].count, hasMoreOlder: Boolean(queries[2].truncated), loadingOlder: false, loadOlderError: '' });
  Object.assign(adminListViews.partnerships, { loadedRows: partners.length, totalRows: queries[3].count, hasMoreOlder: Boolean(queries[3].truncated), loadingOlder: false, loadOlderError: '' });
  for (const [key,index,rows] of [['announcements',4,notices],['open-talk',5,talk],['topic-suggestions',6,suggestions],['discussion-management',7,posts]]) {
    Object.assign(adminListViews[key], { loadedRows: rows.length, totalRows: queries[index].count, hasMoreOlder: Boolean(queries[index].truncated), loadingOlder: false, loadOlderError: '' });
  }
  adminOperations.truncatedSources=queries.map((result,index)=>result.truncated?['회원','신고','문의','제휴','공지','자유게시판','주제 제안','이슈 토론 글'][index]:null).filter(Boolean);
  if(auditQueries.some(result=>result.truncated))adminOperations.truncatedSources.push('운영 기록');
  const suggestionMemberCounts=new Map();
  let suggestionMemberCountsAvailable=suggestions.length===0;
  if(suggestions.length){
    const [eligibleMembers,interestRows]=await Promise.all([
      suspensionExpirySchemaReady
        ? paged(()=>memberAuth.from('member_profiles').select('user_id,status,suspended_until').in('status',['active','warned','suspended']),10000)
        : paged(()=>memberAuth.from('member_profiles').select('user_id,status').in('status',['active','warned']),10000),
      paged(()=>memberAuth.from('topic_suggestion_interests').select('suggestion_id,user_id').in('suggestion_id',suggestions.map(x=>x.id)),10000)
    ]);
    if(!isCurrent())return;
    const counts=window.SISEON_ADMIN_OPERATIONS.summarizeSuggestionInterests(eligibleMembers,interestRows,suspensionExpirySchemaReady);
    if(!counts) {
      console.warn('제안 실제 회원 반응 집계를 완전히 확인하지 못했습니다.');
      if(eligibleMembers.truncated||interestRows.truncated)adminOperations.truncatedSources.push('주제 제안 반응 집계');
    } else {
      suggestionMemberCountsAvailable=true;
      for(const [id,count] of counts) suggestionMemberCounts.set(id,count);
    }
  }
  memberTotalCount=queries[0].count ?? members.length;
  const targetMap=await window.SISEON_ADMIN_OPERATIONS.loadReportedTargets(memberAuth,reports,talk,posts);
  if(!isCurrent())return;
  adminOperations.reportTargetsIncomplete = targetMap.incomplete;
  adminOperations.members=members.map(x=>mapAdminMember(x,suspensionExpirySchemaReady,targetMap.incomplete ? null : reports.filter(r=>targetMap.get(r.target_type+':'+r.target_id)?.owner===x.user_id).length));
  adminOperations.reports=reports.map(x=>mapAdminReport(x,targetMap));
  adminOperations.inquiries=inquiries.map(x=>mapSupportRecord('inquiries',x));
  adminOperations.partnerships=partners.map(x=>mapSupportRecord('partnerships',x));
  adminOperations.announcements=notices.map(x=>mapAdminCommunityRow('announcements',x));
  adminOperations.openTalkPosts=talk.map(x=>mapAdminCommunityRow('open-talk',x));
  adminOperations.topicSuggestions=suggestions.map(x=>mapAdminCommunityRow('topic-suggestions',x,suggestionMemberCountsAvailable?(suggestionMemberCounts.get(x.id)||0):null));
  adminDiscussionPosts=posts.map(x=>mapAdminCommunityRow('discussion-management',x));
  const talkCommentsResult=await paged(()=>memberAuth.from('open_talk_comments').select('id,post_id,author_nickname,body,created_at').order('created_at'),10000);
  if(!isCurrent())return;
  const {data:talkComments,error:talkCommentsError}=talkCommentsResult;
  const loadedTalkComments=window.SISEON_ADMIN_OPERATIONS.normalizeAdminComments({data:talkComments,error:talkCommentsError});
  if(talkCommentsError) console.warn('자유토론 댓글을 불러오지 못했습니다:',talkCommentsError.message);
  if(talkCommentsResult.truncated)adminOperations.truncatedSources.push('자유게시판 댓글');
  if(loadedTalkComments===null || talkCommentsResult.truncated) adminOperations.openTalkPosts.forEach(post=>{post.comments=null;});
  else for(const row of loadedTalkComments){const post=adminOperations.openTalkPosts.find(x=>x.id===row.post_id);if(post)post.comments.push({id:row.id,author:row.author_nickname,text:row.body,createdAt:row.created_at});}
  const auditError=auditQueries[0].error || auditQueries[1].error;
  adminOperations.auditError=auditError ? '일부 운영 기록을 불러오지 못했습니다. 권한 또는 데이터베이스 구성을 확인해 주세요.' : null;
  adminOperations.audit=[
    ...audit.map(x=>mapAdminAuditRow('admin',x)),
    ...contentAudit.map(x=>mapAdminAuditRow('content',x))
  ].sort((a,b)=>new Date(b.at)-new Date(a.at));
  adminAuditSources = {
    admin: { cursor: audit.at(-1), hasMore: Boolean(auditQueries[0].truncated) },
    content: { cursor: contentAudit.at(-1), hasMore: Boolean(auditQueries[1].truncated) }
  };
  Object.assign(adminListViews.audit, {
    loadedRows: adminOperations.audit.length,
    totalRows: auditQueries.every(x=>Number.isFinite(x.count)) ? auditQueries[0].count+auditQueries[1].count : null,
    hasMoreOlder: Object.values(adminAuditSources).some(x=>x.hasMore),
    loadingOlder: false, loadOlderError: ''
  });
  adminOperations.loadError=null;
  await refreshAdminQueueCounts();
  invalidateMemberPage();
}

function saveEditorialState() {
  editorialState.activeIssueIds = activeIssueIds;
  // This legacy helper now persists view preferences only; editorial records
  // are read from topic_candidates, published topics, and server audit rows.
  localStorage.setItem(editorialStorageKey, JSON.stringify({ activeIssueIds }));
}

function getIssueData(issueId) {
  return issues[issueId] || archivedSampleIssues[issueId] || null;
}

function getIssueArchiveRecord(issueId) {
  const publishedArchive = publishedArchiveTopics.find((topic) => topic.id === issueId);
  if (publishedArchive) return { id: issueId, archivedAt: publishedArchive.archivedAt || publishedArchive.publishedAt };
  return editorialState.archived.find((record) => record.id === issueId) || null;
}

function getPersistedTopicUuid(issueId) {
  const direct = String(issueId).match(/^topic-([0-9a-f-]{36})$/i);
  if (direct) return direct[1];
  const approved = editorialState.approved.find((entry) => entry.id === issueId);
  const history = editorialState.history.find((entry) => entry.status === '승인' && entry.title === approved?.issue?.title);
  return /^[0-9a-f-]{36}$/i.test(history?.draftId || '') ? history.draftId : null;
}

function voteKey(issueId = activeIssueId) {
  return `${storagePrefix}vote:${issueId}`;
}

function syncSeoMetadata(issueId = null, historyMode = 'none') {
  const issue = issueId ? getIssueData(issueId) : null;
  const baseUrl = new URL(memberAppRootUrl);
  if (issue && String(issueId).startsWith('topic-')) {
    const slug = String(issue.title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 64).replace(/-$/g, '');
    baseUrl.pathname = `${baseUrl.pathname.replace(/\/$/, '')}/topics/${encodeURIComponent(`${slug}-${String(issueId).slice(6)}`)}/`;
  } else if (issue) baseUrl.searchParams.set('issue', issueId);
  const canonicalUrl = baseUrl.href;
  const title = issue ? `${issue.title} | 시선` : '시선 — 다른 관점이 모이는 곳';
  const description = (issue ? `${issue.intro} 여러 관점의 근거를 살펴보고 의견을 나눠보세요.` : '사회 쟁점을 여러 관점에서 살펴보고 근거와 함께 대화하는 커뮤니티, 시선.').slice(0, 160);
  document.title = title;
  document.querySelector('meta[name="description"]').content = description;
  document.querySelector('meta[property="og:title"]').content = title;
  document.querySelector('meta[property="og:description"]').content = description;
  document.querySelector('meta[property="og:url"]').content = canonicalUrl;
  document.querySelector('link[rel="canonical"]').href = canonicalUrl;
  const websiteUrl = `${window.location.origin}${window.location.pathname}`;
  const schema = issue
    ? { '@context': 'https://schema.org', '@type': 'Article', headline: issue.title, description, articleSection: issue.category, articleBody: `${issue.intro} ${(issue.facts || []).join(' ')} ${(issue.cardFor || '')} ${(issue.cardAgainst || '')}`.slice(0, 5000), url: canonicalUrl, mainEntityOfPage: canonicalUrl, isPartOf: { '@type': 'WebSite', name: '시선', url: websiteUrl } }
    : { '@context': 'https://schema.org', '@type': 'WebSite', name: '시선', url: websiteUrl, description };
  document.querySelector('#seoStructuredData').textContent = JSON.stringify(schema);
  if (historyMode === 'push') window.history.pushState({ issueId, siseonRoute: 'issue' }, '', routeUrl('issue', { issueId }));
  if (historyMode === 'replace') window.history.replaceState({ ...(window.history.state || {}), issueId, siseonRoute: issueId ? 'issue' : (window.history.state?.siseonRoute || 'home') }, '', issueId ? routeUrl('issue', { issueId }) : memberAppRootUrl);
}

let publishedTopicsPromise;
let publishedArchiveTopics = [];
let publishedArchiveHasMore = false;
let archivePageLoading = false;
let archivePageError = false;
let publishedTopicsLoadState = 'loading';
let homePlacement=null;
function activeHomeIds(topics) {
  const active=topics.filter(t=>t.status==='approved');
  const reserved=new Set(active.filter(t=>homePlacement?.slots.includes(t.topicUuid)).map(t=>t.id));
  for(const t of active)if(reserved.size<30)reserved.add(t.id);
  return active.filter(t=>reserved.has(t.id)).map(t=>t.id);
}
function homeOrder(entries,placement) {
  const byId=new Map(entries.map(entry=>[entry[1].topicUuid,entry]));
  const ranked=(placement?.slots||[]).map(id=>byId.get(id)).filter(Boolean);
  return [...new Set([...ranked,...entries])];
}
function mapPublishedTopic(row) {
  const id = `topic-${row.id}`;
  return { id, cardImages:topicAssetUrls(row.card_images), cardSummary:row.card_summary || '', aiPerspectives:row.ai_perspectives === true, voteOptions:row.vote_options || ['찬성','반대','판단 보류'], isHypothetical:row.is_hypothetical, generationMode:row.generation_mode, category: row.category, title: row.title, intro: row.intro, facts: row.facts || [], source: row.source, sourceUrl: row.source_url,
    forArguments: [['주요 논거', row.for_text]], againstArguments: [['주요 논거', row.against_text]], cardFor: row.for_text, cardAgainst: row.against_text,
    demoResults: [0, 0, 0], samplePosts: [], publishedAt: row.published_at || row.decided_at, archiveCursorAt: row.archived_at, expiresAt: row.expires_at, topicUuid: row.id, status: row.status, archivedAt: row.archived_at };
}
function loadPublishedTopics({ retry = false } = {}) {
  if (retry) { publishedTopicsPromise = null; publishedArchiveTopics = []; publishedArchiveHasMore = false; archivePageError = false; }
  if (!publishedTopicsPromise) publishedTopicsPromise = (async () => {
    const config = window.SISEON_SUPABASE_CONFIG;
    if (!config?.url || !config?.publishableKey) throw new Error('공개 안건 연결 설정을 찾지 못했습니다.');
    publishedTopicsLoadState = 'loading';
    const response = await fetch(`${config.url.replace(/\/$/, '')}/functions/v1/content-admin`, {
      method: 'POST', headers: { apikey: config.publishableKey, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'topics-public' })
    });
    if (!response.ok) throw new Error(`공개 안건을 불러오지 못했습니다. (HTTP ${response.status})`);
    const { topics = [], home, has_more_archived: hasMoreArchived = false } = await response.json();
    homePlacement=Array.isArray(home?.slots)?home:null;
    const mapped = topics.map(mapPublishedTopic);
    publishedArchiveTopics = mapped.filter((item) => item.status === 'archived');
    publishedArchiveHasMore = hasMoreArchived === true;
    publishedTopicsLoadState = 'loaded';
    return mapped;
  })().catch((error) => {
    publishedTopicsLoadState = 'error';
    publishedTopicsPromise = null;
    throw error;
  });
  return publishedTopicsPromise;
}

async function loadMoreArchivedTopics() {
  if (!publishedArchiveHasMore || archivePageLoading) return;
  const last = publishedArchiveTopics.at(-1);
  if (!last?.topicUuid || !last?.archiveCursorAt) {
    archivePageError = true;
    renderEditorialArchives();
    return;
  }
  archivePageLoading = true;
  archivePageError = false;
  renderEditorialArchives();
  try {
    const config = window.SISEON_SUPABASE_CONFIG;
    if (!config?.url || !config?.publishableKey) throw new Error('archive configuration unavailable');
    const response = await fetch(`${config.url.replace(/\/$/, '')}/functions/v1/content-admin`, {
      method: 'POST', headers: { apikey: config.publishableKey, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'topics-public', archive_page: true, archive_cursor: { archived_at: last.archiveCursorAt, id: last.topicUuid } })
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { topics = [], has_more_archived: hasMoreArchived = false } = await response.json();

    const next = topics.map(mapPublishedTopic).filter((item) => item.status === 'archived');
    const merged = window.SISEON_ADMIN_OPERATIONS.appendUniqueById(publishedArchiveTopics, next);
    if (merged.length === publishedArchiveTopics.length && hasMoreArchived) throw new Error('archive cursor did not advance');
    publishedArchiveTopics = merged;
    next.forEach((issue) => { issues[issue.id] = issue; });
    publishedArchiveHasMore = hasMoreArchived === true;
  } catch (error) {
    archivePageError = true;
    console.warn('보관함 다음 페이지를 불러오지 못했습니다:', error.message);
  } finally {
    archivePageLoading = false;
    renderEditorialArchives();
  }
}

function createPublicTopicsState(message, retry = false) {
  const state = document.createElement('div');
  state.className = `poll-data-state${retry ? ' is-error' : ''}`;
  state.setAttribute('role', retry ? 'alert' : 'status');
  state.setAttribute('aria-live', retry ? 'assertive' : 'polite');
  const text = document.createElement('p');
  text.textContent = message;
  state.append(text);
  if (retry) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-link';
    button.dataset.retryPublicTopics = 'true';
    button.textContent = '다시 불러오기';
    state.append(button);
  }
  return state;
}

function publicTopicsStateNode() {
  if (publishedTopicsLoadState === 'loading') return createPublicTopicsState('진행 중인 투표를 불러오고 있어요.');
  if (publishedTopicsLoadState === 'error') return createPublicTopicsState('투표 목록을 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요.', true);
  return createPublicTopicsState('현재 진행 중인 투표가 없습니다.');
}

async function openIssue(issueId, historyMode = 'push') {
  let issue = getIssueData(issueId);
  if (!issue && String(issueId).startsWith('topic-')) {
    const topics = await loadPublishedTopics();
    issue = topics.find((item) => item.id === issueId);
    if (issue) {
      issues[issueId] = issue;
      if (issue.status !== 'archived') activeIssueIds = [issueId, ...activeIssueIds.filter((id) => id !== issueId)].slice(0, 30);
      renderPollCards();
      syncPollCarousel();
    }
  }
  if (!issue) return;
  const archiveRecord = getIssueArchiveRecord(issueId);
  activeIssueId = issueId;
  activeIssueIsArchived = Boolean(archiveRecord || (issue.expiresAt && Date.parse(issue.expiresAt) <= Date.now()));
  const readOnlyAt = issue.publishedAt ? new Date(issue.publishedAt) : null;
  if (readOnlyAt && !Number.isNaN(readOnlyAt.getTime())) readOnlyAt.setTime(readOnlyAt.getTime() + 90 * 24 * 60 * 60 * 1000);
  activeIssueIsReadOnly = Boolean(readOnlyAt && Date.now() >= readOnlyAt.getTime());
  setTopNavActive('polls');
  syncSeoMetadata(issueId, historyMode);
  renderIssueContent();
  homeView.classList.add('hidden'); pollBoardView.classList.add('hidden');
  document.querySelector('#adminView').classList.add('hidden');
  announcementsView?.classList.add('hidden'); archiveView?.classList.add('hidden');
  openTalkView?.classList.add('hidden'); topicSuggestionsView?.classList.add('hidden');
  issueView.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'instant' });
  await loadMemberIssueData(issueId);
  renderVoteState();
  resumePendingAuthVote();
}

function openLogin(afterLogin = null) {
  pendingMemberAction = typeof afterLogin === 'function' ? afterLogin : null;
  if (memberSession?.user && !isMemberSignedIn()) { openNicknameSetup(); return; }
  if (!loginDialog.open) loginDialog.showModal();
}

function castDemoVote(choice) {
  return castMemberVote(choice);
}

const memberVoteChangesUsed = new Set();

function mapIssuePost(row) {
  return {id:row.id, stance:row.stance, kind:row.kind, title:row.title, content:row.body,
     author:row.author_nickname, createdAt:row.created_at, likes:Number(row.likes || 0)};
}

async function loadMemberIssueData(issueId, { voteOnly = false } = {}) {
  const topicId = getPersistedTopicUuid(issueId);
  if (!topicId || !memberAuth) return;
  if (activeIssueId === issueId && activeIssueIsArchived) {
    const {data, error} = await memberAuth.rpc('get_closed_poll_discussion', {p_topic_id:topicId});
    if (error) { showUserActionToast('마감된 안건을 불러오지 못했습니다.'); return; }
    memberVoteResults.set(issueId, data.counts);
    issuePostsCache.set(issueId, data.posts.map(mapIssuePost));
    const comments = {};
    for (const row of data.comments) (comments[row.post_id] ||= []).push({
      id:row.id, author:row.author_nickname, text:row.body, createdAt:row.created_at
    });
    issueCommentsCache.set(issueId, comments);
    if (activeIssueId === issueId) renderVoteState();
    return;
  }
  if (!isMemberSignedIn()) return;
  const userId = memberSession.user.id;
  const { data: ownVote, error: voteError } = await memberAuth.from('topic_votes').select('choice,changed_at').eq('topic_id', topicId).eq('user_id', userId).maybeSingle();
  if (memberSession?.user?.id !== userId) return;
  if (voteError) {
    if (voteOnly) throw voteError;
    console.warn('투표 여부를 불러오지 못했습니다:', voteError.message);
    return;
  }
  if (ownVote?.choice) memberVoteChoices.set(issueId, ownVote.choice); else memberVoteChoices.delete(issueId);
  if (ownVote?.changed_at) memberVoteChangesUsed.add(issueId); else memberVoteChangesUsed.delete(issueId);
  if (voteOnly) return;
  const choice = ownVote?.choice;
  if (choice || activeIssueIsArchived) {
    const { data: counts, error: resultError } = await memberAuth.rpc('get_beta_poll_results', { p_topic_id: topicId });
    if (!resultError) memberVoteResults.set(issueId, counts || []);
    else console.warn('투표 결과를 불러오지 못했습니다:', resultError.message);
  }
  if (choice || activeIssueIsArchived) {
    const { data: posts, error: postError } = await memberAuth.from('issue_posts').select('id,topic_id,author_id,author_nickname,stance,kind,title,body,created_at').eq('topic_id', topicId).eq('status','published').order('created_at',{ascending:false});
    if (postError) console.warn('토론 글을 불러오지 못했습니다:', postError.message);
    const mapped = (posts || []).map((row) => ({ id: row.id, stance: row.stance, kind: row.kind, title: row.title, content: row.body, sourceUrl: row.source_url, author: row.author_nickname, createdAt: row.created_at }));
    issuePostsCache.set(issueId, mapped);
    const ids = (posts || []).map((row) => row.id);
    issueCommentsCache.set(issueId, {});
    if (ids.length) {
      const { data: comments, error: commentError } = await memberAuth.from('issue_comments').select('id,post_id,author_nickname,body,created_at').in('post_id', ids).eq('status','published').order('created_at');
      if (commentError) console.warn('댓글을 불러오지 못했습니다:', commentError.message);
      for (const row of comments || []) (issueCommentsCache.get(issueId)[row.post_id] ||= []).push({ id: row.id, author: row.author_nickname, text: row.body, createdAt: row.created_at });
    }
  }
  if (activeIssueId === issueId) renderVoteState();
}

async function loadHomepageVoteStatuses() {
  if (!isMemberSignedIn() || !memberAuth) return;
  const entries = activeIssueIds.map((issueId) => [issueId, getPersistedTopicUuid(issueId)]).filter(([, topicId]) => topicId);
  const topicIds = [...new Set(entries.map(([, topicId]) => topicId))];
  if (!topicIds.length) return;
  const userId = memberSession.user.id;
  const cacheKey = `${userId}:${topicIds.slice().sort().join(',')}`;
  if (homepageVoteStatusCacheKey === cacheKey) {
    entries.forEach(([issueId]) => renderHomepageVoteState(issueId));
    return;
  }
  const { data, error } = await memberAuth.from('topic_votes').select('topic_id,choice,changed_at').eq('user_id', userId).in('topic_id', topicIds);
  if (error) throw error;
  if (memberSession?.user?.id !== userId) return;
  const issueByTopicId = new Map(entries.map(([issueId, topicId]) => [topicId, issueId]));
  entries.forEach(([issueId]) => { memberVoteChoices.delete(issueId); memberVoteChangesUsed.delete(issueId); });
  for (const vote of data || []) {
    const issueId = issueByTopicId.get(vote.topic_id);
    if (!issueId) continue;
    memberVoteChoices.set(issueId, vote.choice);
    if (vote.changed_at) memberVoteChangesUsed.add(issueId);
  }
  homepageVoteStatusCacheKey = cacheKey;
  entries.forEach(([issueId]) => renderHomepageVoteState(issueId));
}

function renderHomepageVoteState(issueId) {
  const card = [...document.querySelectorAll('#activePollList .poll-card-story')].find((item) => item.dataset.issueId === issueId);
  if (!card) return;
  const choice = memberVoteChoices.get(issueId);
  const changed = memberVoteChangesUsed.has(issueId);
  const signedIn = isMemberSignedIn();
  const status = card.querySelector('.poll-story-status');
  if (status) status.textContent = !signedIn
    ? '로그인 후 메인에서 바로 투표할 수 있어요.'
    : choice ? `투표 완료 · ${choice}${changed ? ' · 선택 변경 완료' : ' · 한 번 변경 가능'}`
      : '선택지를 누르면 바로 투표됩니다.';
  card.querySelectorAll('[data-home-vote]').forEach((button) => {
    const selected = choice === button.dataset.homeVote;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
    button.disabled = card.dataset.voting === 'true' || Boolean(signedIn && choice && (selected || changed));
  });
}

async function castMemberVote(choice, issueId = activeIssueId) {
  const topicId = getPersistedTopicUuid(issueId);
  if (!memberAuth || !memberSession?.user || !topicId) { showUserActionToast('투표 서버 연결을 확인할 수 없습니다.'); return false; }
  const previous = memberVoteChoices.get(issueId);
  const issue = getIssueData(issueId);
  const archived = issueId === activeIssueId
    ? activeIssueIsArchived
    : Boolean(getIssueArchiveRecord(issueId) || (issue?.expiresAt && Date.parse(issue.expiresAt) <= Date.now()));
  if (archived || previous === choice || memberVoteChangesUsed.has(issueId)) return false;
  if (previous && !window.confirm('이 안건에서 투표 변경은 한 번만 할 수 있습니다. 선택을 바꿀까요?')) return false;
  const voterId = memberSession.user.id;
  const { error } = previous
    ? await memberAuth.rpc('change_topic_vote', {p_topic_id:topicId, p_choice:choice})
    : await memberAuth.from('topic_votes').insert({ topic_id: topicId, user_id: voterId, choice });
  if (memberSession?.user?.id !== voterId) return false;
  if (!error && previous) memberVoteChangesUsed.add(issueId);
  if (error) {
    showUserActionToast(error.code === '23505' ? '이미 이 안건에 투표했습니다. 같은 카카오 계정으로 재가입해도 다시 투표할 수 없습니다.' : `투표를 저장하지 못했습니다: ${error.message}`);
    await loadMemberIssueData(issueId);
    renderHomepageVoteState(issueId);
    return false;
  }
  memberVoteChoices.set(issueId, choice);
  pendingVote = null;
  renderHomepageVoteState(issueId);
  if (activeIssueId === issueId) {
    renderVoteState();
    try { await loadMemberIssueData(issueId); }
    catch (error) { console.warn('저장한 투표의 결과를 불러오지 못했습니다:', error.message); }
  }
  return true;
}

function stanceInfo(choice) {
  if (choice === '찬성') return { className: 'for', label: '찬성 의견', icon: '+' };
  if (choice === '반대') return { className: 'against', label: '반대 의견', icon: '−' };
  return { className: 'hold', label: escapeSiteText(choice || '판단 보류'), icon: '…' };
}

function opinionTag(choice) {
  const stance = stanceInfo(choice);
  return `<span class="tag ${stance.className}"><i class="opinion-icon">${stance.icon}</i>${stance.label}</span>`;
}

function readLocalList(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function savedPostsKey(issueId) {
  return `${storagePrefix}posts:${issueId}`;
}

function savedCommentsKey(issueId, postId) {
  return `${storagePrefix}comments:${issueId}:${postId}`;
}

function appendCommentElement(list, comment) {
  const entry = document.createElement('p');
  entry.className = 'comment-entry';
  const author = document.createElement('b');
  author.textContent = comment.author || '참여자';
  const text = document.createElement('span');
  text.textContent = comment.text || '';
  entry.append(author, text);
  list.append(entry);
}

function createDiscussionPost(post) {
  const article = document.createElement('article');
  article.className = 'discussion-post';
  article.dataset.postId = post.id;
  article.dataset.postAuthor = post.author || '참여자';
  article.dataset.postTitle = post.title || '';
  article.dataset.stance = post.stance;
  article.dataset.kind = post.kind || 'opinion';
  article.append(createOpinionTag(stanceInfo(post.stance)));
  if (post.kind && post.kind !== 'opinion') {
    const kindTag = document.createElement('span'); kindTag.className = 'tag discussion-kind-tag';
    kindTag.textContent = ({ question: '질문', source: '자료', correction: '정정 요청' })[post.kind] || '토론';
    article.append(kindTag);
  }

  const titleButton = document.createElement('button');
  titleButton.className = 'post-title-toggle';
  titleButton.type = 'button';
  titleButton.setAttribute('aria-expanded', 'false');
  titleButton.setAttribute('aria-controls', `post-body-${post.id}`);
  const title = document.createElement('span');
  title.textContent = post.title;
  const icon = document.createElement('span');
  icon.className = 'post-toggle-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '⌄';
  titleButton.append(title, icon);

  const meta = document.createElement('p');
  meta.className = 'discussion-post-meta';
  const initialComments = (post.initialComments || []).map((text) => ({ author: '참여자', text }));
  const savedComments = issueCommentsCache.get(activeIssueId)?.[post.id] || [];
  const commentCount = initialComments.length + savedComments.length;
  meta.dataset.commentCount = String(commentCount);
  meta.textContent = `${post.author || '참여자'} · 댓글 ${commentCount}`;

  const postTools = document.createElement('div');
  postTools.className = 'discussion-post-tools';
  const reportButton = document.createElement('button');
  reportButton.type = 'button';
  reportButton.className = 'post-report-button';
  reportButton.dataset.reportPost = 'true';
  reportButton.textContent = '신고하기';
  reportButton.setAttribute('aria-label', `${post.title} 게시글 신고하기`);
  postTools.append(meta, reportButton);
  if (article.dataset.kind === 'opinion') postTools.append(createReactionBar('issue', post.id));

  const expanded = document.createElement('div');
  expanded.className = 'post-expanded hidden';
  expanded.id = `post-body-${post.id}`;
  const body = document.createElement('p');
  body.className = 'post-body';
  body.textContent = post.content;
  expanded.append(body);

  const form = document.createElement('form');
  form.className = 'comment-form';
  const textarea = document.createElement('textarea');
  textarea.name = 'comment';
  textarea.rows = 3;
  textarea.maxLength = 1000;
  textarea.required = true;
  textarea.placeholder = '댓글을 입력하세요';
  textarea.setAttribute('aria-label', `${post.title} 댓글`);
  const formFooter = document.createElement('div');
  formFooter.className = 'comment-form-footer';
  const hint = document.createElement('small');
  hint.textContent = '최대 1,000자';
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'primary-button';
  submit.textContent = '댓글 등록';
  formFooter.append(hint, submit);
  form.append(textarea, formFooter);

  const comments = document.createElement('div');
  comments.className = 'comment-list';
  comments.setAttribute('aria-live', 'polite');
  [...initialComments, ...savedComments].forEach((comment) => appendCommentElement(comments, comment));
  expanded.append(form, comments);
  article.append(titleButton, postTools, expanded);
  return article;
}

const storyPilotTopicId = '4479877f-d1a2-42f1-8477-832d1dd33b2b';
const storyTopicCovers = new Map([
  ['22dbb509-58c0-4702-aeb0-e01e83923251', ['story-covers/d9d2ea66.jpg', '소년법과 형사 처벌 논의를 상징하는 법정']],
  ['cc760f1b-cf32-403a-9a9b-0435a9e5d274', ['story-covers/193b0974.png', '학교 접근 제한과 안전을 상징하는 교실']],
  ['d9d2ea66-4b9b-4d00-aebb-ded72cdf5f16', ['story-covers/d9d2ea66.jpg', '빈 법정']],
  ['d5fb44f6-a6da-4933-a5ec-3049d1ddcd50', ['story-covers/d5fb44f6.png', '카페에서 마주 앉은 두 친구']],
  ['5fef57f0-5238-4ce1-9a81-319d4cce9636', ['story-covers/5fef57f0.png', '투자 선택을 상징하는 봉투와 서류']],
  ['b790979c-3571-4804-8d66-38cb584689f0', ['story-covers/b790979c.png', '봉투와 익명 신고함']],
  ['3ac2079c-bb3f-4c1d-9eef-713e1373f57e', ['story-covers/3ac2079c.png', '커피 컵과 투표함']],
  ['193b0974-2c69-4618-8a46-537d6bb03b2c', ['story-covers/193b0974.png', '시험장 책상과 감시 카메라']],
  ['0e09b51f-d119-4a1b-9552-5f332e17d712', ['story-covers/0e09b51f.png', '라면과 통조림']],
  ['d76c1429-c56c-45c0-85ed-f5092113588a', ['story-covers/d76c1429.png', '건설용 안전모와 급여 서류']],
  ['79570e18-b8a9-4dce-9cac-14365aa0b968', ['story-covers/79570e18.png', '급여 봉투와 계산기']],
  ['b969bbf2-5a9f-4f3c-9fdf-27825785b993', ['story-covers/b969bbf2.png', '저층 도시형 주택']],
  ['45369efa-dbdc-42f7-aeb2-6276a2429a8e', ['story-covers/45369efa.png', '기표소와 투표함']],
  ['fa000787-852e-4f75-8641-f076f390a461', ['story-covers/fa000787.png', '노후 아파트와 공사 현장']],
  ['6cead7ec-ec05-4885-a4db-a7ba970f5b0d', ['story-covers/6cead7ec.png', '작은 원룸 내부']],
  ['6104a7e3-a722-4a00-8dd5-0f910dfd3a3b', ['story-covers/6104a7e3.png', '스마트폰의 뉴스 목록']],
  ['470e7e11-8d23-4c5b-b2a4-0e6f73072701', ['story-covers/470e7e11.png', '안전 교육 장비']],
  ['1acc8330-a145-4d2a-977a-e6df161e76e7', ['story-covers/1acc8330.png', '검체 용기가 놓인 연구실']],
  ['ae11d1d3-49d1-4033-a052-83b9bc31a2de', ['story-covers/ae11d1d3.png', '기사와 토론을 상징하는 편집 책상']],
  ['45a96ce9-fe40-4117-940c-1533d40e0811', ['story-covers/environment-water-sample.jpg', '산업단지 주변 저수지를 살피는 환경 조사원']],
]);

function topicSlideHeadlines(issue, options, count) {
  const shorten = (value, limit) => {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    const chars = Array.from(text);
    return chars.length > limit ? chars.slice(0, limit - 1).join('').trimEnd() + '…' : text;
  };
  const choices = (Array.isArray(options) ? options : []).map(value => shorten(value, 25)).filter(Boolean);
  const summary = shorten(issue.cardSummary || issue.intro, 65);
  const captions = [
    shorten(issue.title, 80),
    summary || shorten(issue.title, 65),
    choices.length ? '선택지\n' + choices.join(' · ') : shorten(issue.title, 65),
    choices[0] ? choices[0] + '\n' + shorten(issue.cardFor || issue.intro, 60) : summary,
    choices[1] ? choices[1] + '\n' + shorten(issue.cardAgainst || issue.intro, 60) : summary
  ];
  return Array.from({length: count}, (_, index) => captions[index] || summary || shorten(issue.title, 65));
}

function mountStoryPilot(detail, issue, options, topicUuid) {
  const story = document.createElement('section');
  story.className = 'story-pilot';
  story.setAttribute('aria-label', '안건 사진과 핵심 문구');
  story.innerHTML = `<figure><div class="story-pilot-photo">
    <img alt="" width="1672" height="941"><div class="story-pilot-overlay" aria-hidden="true"></div>
    </div><figcaption>AI 생성 예시 이미지</figcaption></figure>
    <div class="story-pilot-controls"><button type="button" aria-label="이전 사진">‹</button><div><span aria-live="polite"></span><div class="story-pilot-dots" aria-hidden="true"></div></div><button type="button" aria-label="다음 사진">›</button></div>`;
  if (topicUuid === storyPilotTopicId) {
    const reading = document.createElement('div');
    reading.className = 'story-pilot-reading';
    const sections = [
      {
        title: '공직 참여를 제한해야 할까?',
        text: issue.intro || '김건희 여사의 부패 사건을 계기로 대통령 배우자가 공직을 맡는 경우에 대한 규제 필요성이 제기되고 있습니다. 제한 여부를 두고 논의가 활발합니다.'
      },
      {
        title: '선택이 갈리는 지점',
        text: '배우자의 공직 참여를 제한할지, 제한 없이 유지할지 선택해 보세요.',
        options: options.slice(0, 2)
      },
      {
        title: '어떤 기준을 적용할까?',
        text: '공직의 책임성과 배우자의 직업 선택 자유를 어떤 기준으로 함께 볼지 생각해 보세요. 아래에서 각 선택의 이유를 읽고 의견을 남길 수 있습니다.'
      }
    ];
    sections.forEach(({ title, text, options: choices }) => {
      const section = document.createElement('section');
      const heading = document.createElement('h2');
      heading.textContent = title;
      section.append(heading);
      if (text) {
        const paragraph = document.createElement('p');
        paragraph.textContent = text;
        section.append(paragraph);
      }
      if (choices?.length) {
        const list = document.createElement('ul');
        choices.forEach((choice) => {
          const item = document.createElement('li');
          item.textContent = choice;
          list.append(item);
        });
        section.append(list);
      }
      reading.append(section);
    });
    story.append(reading);
  }
  const cover = storyTopicCovers.get(topicUuid);
  const captions = topicSlideHeadlines(issue, options, issue.cardImages?.length || 0);
  const slides = issue.cardImages?.length ? issue.cardImages.map((image,index)=>({image,remote:true,alt:issue.title,headline:captions[index]})) : topicUuid === storyPilotTopicId ? [
    { image: 'story-public-role.png', alt: '빈 회의실', headline: '공직 참여를\n제한해야 할까?' },
    { image: 'story-public-role-choices.png', alt: '책상 양쪽에 놓인 문서철', headline: '제한한다 vs\n제한 없이 유지한다' },
    { image: 'story-public-role-decision.png', alt: '비어 있는 공청회 발언대', headline: '공정성과 직업 자유,\n어떤 기준을 적용할까?' }
  ] : cover ? [{ image: cover[0], alt: cover[1], headline: issue.title }] : [];
  if (!slides.length) return;
  const photo = story.querySelector('img');
  photo.addEventListener('error', () => {
    story.querySelector('figure').hidden = true;
    story.querySelector('.story-pilot-controls').hidden = true;
  });
  const [previous, next] = story.querySelectorAll('button');
  let index = 0;
  const show = () => {
    const { image, alt, headline } = slides[index];
    const src = slides[index].remote ? image : new URL(`assets/${image}`, memberAppRootUrl).href;
    if (photo.src !== src) photo.src = src;
    photo.alt = alt;
    story.querySelector('.story-pilot-overlay').textContent = headline;
    story.querySelector('.story-pilot-overlay').classList.toggle('is-detail', Boolean(slides[index].remote && index > 0));
    story.querySelector('.story-pilot-controls span').textContent = `사진 ${index + 1} / ${slides.length}`;
    story.querySelector('.story-pilot-dots').replaceChildren(...slides.map((_, i) => {
      const dot = document.createElement('i');
      dot.classList.toggle('current', i === index);
      return dot;
    }));
    previous.disabled = index === 0;
    next.disabled = index === slides.length - 1;
  };
  const move = (direction) => {
    index = Math.max(0, Math.min(slides.length - 1, index + direction));
    show();
  };
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  let start;
  story.querySelector('figure').addEventListener('touchstart', (event) => {
    const touch = event.touches[0];
    start = [touch.clientX, touch.clientY];
  }, { passive: true });
  story.querySelector('figure').addEventListener('touchend', (event) => {
    if (!start) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start[0], dy = touch.clientY - start[1];
    start = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
  }, { passive: true });
  show();
  detail.querySelector('h1').after(story);
}

function renderIssueContent() {
  const issue = getIssueData(activeIssueId);
  const archiveRecord = activeIssueIsArchived ? getIssueArchiveRecord(activeIssueId) : null;
  const archivedDate = archiveRecord?.archivedAt ? new Date(archiveRecord.archivedAt).toLocaleDateString('ko-KR') : '';
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const options = issue.voteOptions || ['찬성','반대','판단 보류'];
  
  const standard = JSON.stringify(options) === JSON.stringify(['찬성','반대','판단 보류']);
  const facts = issue.facts.map((fact) => `<li>${escapeHtml(fact)}</li>`).join('');
  const argumentCards = (items, side, title) => `<article class="argument-card ${side}"><h3><span>${side === 'for' ? '+' : '−'}</span> ${escapeHtml(title)}</h3><div class="argument-body"><ol class="argument-points">${items.flatMap(([heading, text]) => splitReadablePoints(text).map((point) => ({ heading, point }))).map(({ heading, point }) => `<li>${heading && heading !== '주요 논거' ? `<b>${escapeHtml(heading)}</b>` : ''}<p>${escapeHtml(point)}</p></li>`).join('')}</ol><small>각 항목은 토론용 관점이며, 사실은 출처에서 확인해 주세요.</small></div></article>`;
  const detail = document.querySelector('#issueView .issue-content');
  detail.innerHTML = `
    <div class="issue-meta"><span class="category">${escapeHtml(issue.category || '오늘의 토론')}</span><span>${activeIssueIsArchived ? `${activeIssueIsReadOnly ? '지난 투표 · 읽기 전용' : '지난 투표 · 댓글 가능'}${archivedDate ? ` · 보관 ${archivedDate}` : ''}` : `투표 마감 ${formatPollDeadline(issue)}`}</span><span>·</span><span>읽는 시간 3분</span></div>
    <h1>${escapeHtml(issue.title)}</h1>${renderReadableParagraphs(issue.intro, 'issue-intro')}
    <section class="facts-card"><div class="card-eyebrow">${issue.isHypothetical ? '가상 상황 · 선택의 조건' : '안건 안내'}</div><h2>배경</h2><ul>${facts}</ul></section>
    <h2 class="subhead">선택 전에 읽어볼 이유</h2>${issue.aiPerspectives ? '<p>AI 작성 관점 · 운영자 검토</p>' : ''}<div class="arguments">${argumentCards(issue.forArguments, 'for', options[0] || '첫 번째 관점')}${argumentCards(issue.againstArguments, 'against', options[1] || '두 번째 관점')}</div>
    <section class="vote-card"><div class="card-eyebrow">${activeIssueIsArchived ? 'ARCHIVE RESULTS' : 'YOUR VOICE'}</div><h2>${activeIssueIsArchived ? '지난 투표 결과' : '당신의 생각은 어떤가요?'}</h2><p>${activeIssueIsArchived ? '투표가 종료된 주제의 결과와 토론 기록입니다.' : '투표하면 결과와 토론이 열립니다. 마감 전까지 선택을 한 번 바꿀 수 있어요.'}</p><div class="vote-options ${activeIssueIsArchived ? 'hidden' : ''}">${options.map((option,index)=>`<button data-vote="${escapeHtml(option)}" class="${index === 0 ? 'for' : index === 1 ? 'against' : 'hold'}"><span>${index+1}</span> ${escapeHtml(option)}</button>`).join('')}</div><div id="voteMessage" class="vote-message">${activeIssueIsArchived ? '지난 투표 결과와 토론을 보고 있습니다.' : '투표 후 결과와 토론이 열립니다.'}</div><div id="postVoteResults" class="hidden"></div></section>
    <section class="discussion hidden" id="discussionSection"><div class="discussion-title"><div class="card-eyebrow">COMMUNITY VOICES</div><h2>이 이슈의 토론</h2><p class="discussion-demo-note">입장 글과 질문·자료·정정 요청을 나누어 살펴보세요.</p></div><div class="tabs"><button class="active" data-discussion-filter="all">전체</button>${standard ? '<button data-discussion-filter="for">찬성 입장</button><button data-discussion-filter="against">반대 입장</button>' : ''}<button data-discussion-filter="question">질문 · 자료</button><button data-discussion-filter="correction">정정 요청</button></div><div id="discussionPosts" class="discussion-post-list"></div><button class="primary-button write-button" id="writeButton">의견 남기기 <span>→</span></button></section>`;
  const topicUuid = getPersistedTopicUuid(activeIssueId);
  const hasTopicStory = Boolean(issue.cardImages?.length || (topicUuid && (topicUuid === storyPilotTopicId || storyTopicCovers.has(topicUuid))));
  const storyLayout = hasTopicStory && !activeIssueIsArchived;
  detail.classList.toggle('issue-story-layout', storyLayout);
  if (storyLayout) {
    mountStoryPilot(detail, issue, options, topicUuid);
    if (topicUuid === storyPilotTopicId) detail.querySelector('.issue-intro')?.remove();
    const factsCard = detail.querySelector('.facts-card');
    const argumentsBlock = detail.querySelector('.arguments');
    const perspectiveHeading = detail.querySelector('.subhead');
    const check = document.createElement('section');
    check.className = 'story-before-vote';
    check.innerHTML = '<h2>선택 전 확인</h2>';
    factsCard.before(check);
    const perspectiveNote = perspectiveHeading.nextElementSibling;
    check.append(factsCard, perspectiveHeading);
    if (perspectiveNote !== argumentsBlock) check.append(perspectiveNote);
    check.append(argumentsBlock);
  }
  if (topicUuid) {
    const share = document.createElement('button');
    share.type = 'button';
    share.className = 'text-link';
    share.textContent = '공유하기';
    detail.querySelector('.issue-meta').append(share);
    const fallbackShare = new URL(memberAppRootUrl);
    fallbackShare.searchParams.set('share', topicUuid);
    const topicPage = new URL(`topics/${encodeURIComponent(topicUuid)}/`, memberAppRootUrl);
    let shareUrl = fallbackShare.href;
    // Newly published polls may precede the next GitHub Pages build.
    void fetch(topicPage.href, { method: 'HEAD', cache: 'no-cache', redirect: 'error' })
      .then(response => { if (response.ok) shareUrl = topicPage.href; })
      .catch(() => {});
    share.addEventListener('click', async () => {
      const url = shareUrl;
      try {
        if (navigator.share) {
          const desktop = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
          await navigator.share(desktop ? { title: issue.title, text: issue.title, url } : { url });
          return;
        }
        await navigator.clipboard.writeText(`${issue.title}\n${url}`);
        showUserActionToast('안건 제목과 공유 링크를 복사했습니다.');
      } catch (error) {
        if (error.name !== 'AbortError') window.prompt('안건 제목과 공유 링크를 복사해 주세요.', `${issue.title} ${url}`);
      }
    });
  }
  renderPrivateDiscussion();
}

function renderPrivateDiscussion() {
  const postList = document.querySelector('#discussionPosts');
  if (!postList) return;
  postList.replaceChildren();
  const isMember = isMemberSignedIn();
  const hasVoted = Boolean(memberVoteChoices.get(activeIssueId));
  if (!activeIssueIsArchived && (!isMember || !hasVoted)) return;
  const issue = getIssueData(activeIssueId);
  if (!issue) return;
  const unavailablePostIds = new Set([...adminOperations.reports.filter((report) => report.issueId === activeIssueId && report.postStatus !== '공개').map((report) => report.postId), ...adminOperations.hiddenDiscussionPosts]);
  [...(issuePostsCache.get(activeIssueId) || [])]
    .filter((post) => !unavailablePostIds.has(post.id))
    .forEach((post) => postList.append(createDiscussionPost(post)));
  const popular = document.createElement('section');
  popular.className = 'popular-opinions hidden';
  postList.prepend(popular);
  refreshPostReactions(postList, 'issue');
  applyDiscussionFilter('all');
  if (activeIssueIsReadOnly || !isMember) postList.querySelectorAll('.comment-form').forEach(form => form.classList.add('hidden'));
  if (!isMember && !activeIssueIsReadOnly) {
    const login = document.createElement('button'); login.type = 'button';
    login.textContent = '로그인 후 댓글 남기기'; login.addEventListener('click', () => openLogin());
    postList.prepend(login);
  }
}

function applyDiscussionFilter(filter) {
  const popular = document.querySelector(".popular-opinions");
  if (popular) popular.hidden = false;
  document.querySelectorAll('#discussionSection [data-discussion-filter]').forEach((button) => button.classList.toggle('active', button.dataset.discussionFilter === filter));
  document.querySelectorAll('#discussionPosts .discussion-post').forEach((post) => {
    const kind = post.dataset.kind; const stance = post.dataset.stance;
    const show = filter === 'all' || (filter === 'for' && stance === '찬성' && kind === 'opinion') || (filter === 'against' && stance === '반대' && kind === 'opinion') || (filter === 'question' && ['question','source'].includes(kind)) || (filter === 'correction' && kind === 'correction');
    post.classList.toggle('hidden', !show);
  });
}

function renderVoteState() {
  if (!activeIssueId) return;
  const isMember = isMemberSignedIn();
  if (activeIssueIsArchived) {
    renderDemoResults(memberVoteResults.has(activeIssueId));
    document.querySelector('#discussionSection').classList.remove('hidden');
    document.querySelectorAll('#issueView .vote-options').forEach((options) => options.classList.add('hidden'));
    document.querySelector('#voteMessage').textContent = activeIssueIsReadOnly ? '안건 공개일로부터 90일이 지나 읽기 전용으로 열람 중입니다.' : '투표가 종료된 주제입니다. 결과와 토론을 확인할 수 있습니다.';
    renderPrivateDiscussion();
    const writeButton = document.querySelector('#writeButton');
    writeButton.classList.add('hidden');
    return;
  }
  const choice = memberVoteChoices.get(activeIssueId);
  const canSeePrivate = Boolean(isMember && choice);
  const discussion = document.querySelector('#discussionSection');
  const message = document.querySelector('#voteMessage');
  const voteButtons = [...document.querySelectorAll('#issueView [data-vote]')];
  renderDemoResults(canSeePrivate);
  discussion.classList.toggle('hidden', !isMember);
  const discussionNote = discussion.querySelector('.discussion-demo-note');
  if (discussionNote) discussionNote.textContent = !isMember
    ? '로그인 후 투표하면 결과와 토론 글을 확인할 수 있습니다.'
    : choice ? '입장 글과 질문·자료·정정 요청을 나누어 살펴보세요.' : '투표를 마치면 이곳에서 결과와 토론을 확인하고 의견을 남길 수 있습니다.';
  discussion.querySelector('.tabs')?.classList.toggle('hidden', !canSeePrivate);
  document.querySelector('#discussionPosts')?.classList.toggle('hidden', !canSeePrivate);
  document.querySelector('#writeButton')?.classList.toggle('hidden', !canSeePrivate || activeIssueIsReadOnly);
  voteButtons.forEach((button) => {
    button.disabled = Boolean(choice && (button.dataset.vote === choice || memberVoteChangesUsed.has(activeIssueId)));
    button.setAttribute('aria-pressed', String(choice === button.dataset.vote));
  });
  message.textContent = !isMember
    ? '로그인하면 투표할 수 있습니다. 안건과 양쪽 의견은 공개되어 있습니다.'
    : choice ? `투표 완료: ${choice}. 결과와 토론이 열렸습니다.` : '투표 후 결과와 토론이 열립니다.';
  renderPrivateDiscussion();
}

function renderDemoResults(visible) {
  const target = document.querySelector('#postVoteResults');
  target.replaceChildren();
  target.classList.toggle('hidden', !visible);
  if (!visible) return;
  const rows = memberVoteResults.get(activeIssueId) || [];
  const counts = Object.fromEntries(rows.map((row) => [row.choice, Number(row.vote_count)]));
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const percent = (choice) => total ? Math.round((counts[choice] || 0) * 100 / total) : 0;
  const options = getIssueData(activeIssueId)?.voteOptions || ['찬성','반대','판단 보류'];
  target.innerHTML = `<div class="result-heading"><strong>현재 결과</strong><span>총 ${total}표</span></div>${options.map(option=>`<div class="option-result"><div><b>${escapeSiteText(option)}</b><span>${counts[option] || 0}표 · ${percent(option)}%</span></div><progress max="100" value="${percent(option)}" aria-label="${escapeSiteText(option)}"></progress></div>`).join('')}<small>베타테스트 동안 AI 표가 합계에 포함될 수 있습니다. 전체 여론을 대표하지 않습니다. 반올림으로 합계가 100%와 다를 수 있습니다.</small>`;

}

function renderPollCards() {
  const list = document.querySelector('#activePollList');
  const countBadge = document.querySelector('.count-pill');
  if (!list) return;
  const entries = activeIssueIds.map((id) => [id, issues[id]]).filter(([, issue]) => Boolean(issue));
  selectedHomeIssueId = entries[0]?.[0] || '';
  const featured=homeOrder(entries,homePlacement);
  renderHomeIssueLinks(featured);
  renderHomeFeature(featured[0] || null);
  if (!entries.length || publishedTopicsLoadState !== 'loaded') {
    list.replaceChildren(publicTopicsStateNode());
    if (countBadge) countBadge.textContent = publishedTopicsLoadState === 'loaded' ? '0개' : '';
    syncPollCarousel();
    return;
  }
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  list.replaceChildren(...entries.map(([id, issue], index) => {
    const card = document.createElement('article');
    const topicId = getPersistedTopicUuid(id);
    const options = issue.voteOptions?.length ? issue.voteOptions : ['찬성', '반대'];
    const headline = topicId === storyPilotTopicId ? '공직 참여를\n제한해야 할까?' : issue.title;
    card.className = 'poll-card poll-card-story';
    card.dataset.issueId = id;
    card.innerHTML = `<div class="poll-top"><span class="live-label"><i></i> 진행 중인 투표 <b>${String(index + 1).padStart(2, '0')} / ${entries.length}</b></span><span class="deadline" data-poll-deadline="${escapeHtml(id)}">${formatPollDeadline(issue)}</span></div><div class="poll-body poll-story-body"><div class="quick-context"><div class="poll-meta"><span class="category">${escapeHtml(issue.category || '오늘의 토론')}</span><span>핵심 선택</span></div><h3 class="poll-home-title">${escapeHtml(headline).replace(/\n/g, '<br>')}</h3>${renderQuickContext(issue,options)}</div><div class="quick-options"><p class="poll-story-question">당신이라면 어떤 선택을 할까요?</p><div class="poll-story-options" role="group" aria-label="투표 선택지">${options.map((option, optionIndex) => `<button type="button" class="${optionIndex === 0 ? 'for' : optionIndex === 1 ? 'against' : 'other'}" data-home-vote="${escapeHtml(option)}" data-issue-id="${escapeHtml(id)}">${escapeHtml(option)}</button>`).join('')}</div><p class="poll-story-status" aria-live="polite">로그인 후 메인에서 바로 투표할 수 있어요.</p></div><div class="poll-footer"><a class="primary-button" data-open-issue="${escapeHtml(id)}" href="?issue=${encodeURIComponent(id)}">배경과 양쪽 이유 보기 <span>→</span></a></div></div>`;
    return card;
  }));
  if (countBadge) countBadge.textContent = `${entries.length}개`;
  list.scrollLeft = 0;
  syncPollCarousel();
  entries.forEach(([id]) => renderHomepageVoteState(id));
  if (isMemberSignedIn()) loadHomepageVoteStatuses().catch((error) => console.warn('메인 투표 상태를 불러오지 못했습니다:', error.message));
}

let selectedHomeIssueId = '';

function renderHomeIssueLinks(entries) {
  const list = document.querySelector('#homeIssueLinks');
  if (!list) return;
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]);
  const rows = entries.slice(1, 4);
  list.closest('section')?.toggleAttribute('hidden',entries.length===1);
  if (!rows.length || publishedTopicsLoadState !== 'loaded') {
    list.innerHTML = `<p class="home-issue-empty">${publishedTopicsLoadState === 'loaded' ? '아직 진행 중인 투표가 없습니다.' : '진행 중인 질문을 불러오고 있어요.'}</p>`;
    return;
  }
  list.innerHTML = rows.map(([id, issue]) => {
    const topicId = getPersistedTopicUuid(id);
    const cover = topicId === storyPilotTopicId ? ['story-public-role.png', '공직 참여 규범을 논의하는 공공 회의실'] : storyTopicCovers.get(topicId);
    const thumbnail = issue.cardImages?.[0] ? `<img src="${escape(issue.cardImages[0])}" alt="" width="320" height="180" loading="lazy" decoding="async">` : cover ? `<img src="assets/${escape(homeThumbnailPath(cover[0]))}" alt="${escape(cover[1])}" width="320" height="180" loading="lazy" decoding="async">` : '<span class="home-issue-thumb" aria-hidden="true"></span>';
    const href = `?issue=${encodeURIComponent(id)}`;
    return `<a class="home-issue-row" href="${href}" data-select-home-issue="${escape(id)}" aria-pressed="${String(id === selectedHomeIssueId)}">${thumbnail}<span><strong>${escape(issue.title)}</strong><small>${escape(issue.category || '진행 중인 투표')} · ${escape(formatPollDeadline(issue))}</small></span><span aria-hidden="true">›</span></a>`;
  }).join('');
  list.querySelectorAll('.home-issue-row').forEach(row => row.setAttribute('aria-pressed', String(row.dataset.selectHomeIssue === selectedHomeIssueId)));
}

function homeThumbnailPath(coverPath) {
  const fileName = coverPath.split('/').pop().replace(/\.[^.]+$/, '.jpg');
  return `story-thumbnails/${fileName}`;
}

function renderQuickContext(issue,options) {
  const intro=String(issue.intro||'').trim();
  const background=intro.length>240 ? window.SISEON_ADMIN_OPERATIONS.summarizePollIntro(issue.intro) : intro;
  const reasons=[issue.cardFor,issue.cardAgainst].map(value=>String(value||'').split(/\r?\n/).map(line=>line.replace(/^\s*(?:[-•]|\d+[.)])\s*/,'').trim()).find(Boolean));
  const summary=renderReadableParagraphs(background,'poll-summary');
  if(options.length!==2 || !reasons.every(Boolean))return summary;
  const rows=reasons.map((reason,i)=>'<li><b>'+escapeSiteText(options[i])+'</b> '+escapeSiteText(reason)+'</li>').join('');
  return summary+'<div class="quick-reasons"><strong>핵심 쟁점'+(issue.aiPerspectives?' · AI가 작성한 관점':'')+'</strong><ul>'+rows+'</ul></div>';
}

function homePhotoMessage(topic,index,total) {
 const short=(value,n)=>{
   const text=String(value||'').replace(/\s+/g,' ').trim();
   return Array.from(text).length>n ? Array.from(text).slice(0,n-1).join('').trimEnd()+'…' : text;
 };
 const [a,b]=topic.voteOptions||[];
 const context=short(topic.cardSummary||topic.intro||topic.title,62);
 if(!index)return ['오늘의 질문',short(topic.title,60)];
 if(index===total-1)return ['당신의 선택','어떤 이유가 더 설득력 있나요?'];
 if(total===3 && a && b && topic.voteOptions.length===2){
   return ['두 가지 관점',short(topic.cardFor||a,28)+'\n'+short(topic.cardAgainst||b,28)];
 }
 if(total===3)return ['핵심 쟁점',context];
 if(total===5 && index===1)return ['쟁점의 배경',context];
 const first=index===(total===5?2:1);
 return [short((first?a:b)||'핵심 쟁점',22),short((first?topic.cardFor:topic.cardAgainst)||context,62)];
}

function renderHomeFeature(entry) {
 const title=document.querySelector('#homeTitle'), kicker=document.querySelector('#homeFeatureKicker'), summary=document.querySelector('#homeFeatureSummary'), cta=document.querySelector('#homeFeatureCta'), image=document.querySelector('#homeFeatureImage'), caption=document.querySelector('#homeFeatureImageCaption');
 if(!title||!kicker||!summary||!cta||!image)return;
 image.querySelector('.feature-controls')?.remove();
 const choices=document.querySelector('#featureChoices');
 if(choices) {
   choices.replaceChildren();
   if(entry) {
     const [key,topic]=entry;
     for(const option of topic.voteOptions?.length ? topic.voteOptions : ['찬성','반대']){
       const link=document.createElement('a');
       link.href='?issue='+encodeURIComponent(key);
       link.textContent=option;
       link.setAttribute('aria-label',option+' 등 선택지와 이유 읽기');
       link.onclick=e=>{if(!e.ctrlKey&&!e.metaKey){e.preventDefault();openIssue(key);}};
       choices.append(link);
     }
   }
 }
 const photos=entry?.[1]?.cardImages?.slice(0,5);
 image.querySelector('.feature-message')?.remove();
 const message=document.createElement('div');
 message.className='feature-message';
 message.setAttribute('aria-live','polite');
 const showMessage=index=>{
   const [label,copy]=homePhotoMessage(entry[1],index,photos.length);
   const tag=document.createElement('small'),line=document.createElement('strong');
   tag.textContent=label;
   line.textContent=copy;
   message.replaceChildren(tag,line);
 };
 if(photos?.length){image.append(message);showMessage(0);}
 if(photos?.length>1){
   const controls=document.createElement('div');
   controls.className='feature-controls';
   let current=0;
   const count=document.createElement('span');
   count.setAttribute('aria-live','polite');
   count.textContent='1 / '+photos.length;
   for(const step of [-1,1]){
     const button=document.createElement('button');
     button.type='button';
     button.textContent=step<0?'‹':'›';
     button.setAttribute('aria-label',step<0?'이전 사진':'다음 사진');
     button.onclick=()=>{
       current=(current+step+photos.length)%photos.length;
       image.querySelector('img').src=photos[current]; showMessage(current);
       count.textContent=(current+1)+' / '+photos.length;
     };
     controls.append(button);
     if(step<0)controls.append(count);
   }
   image.append(controls);
 }
 const setCaption=(text='')=>{if(!caption)return;caption.textContent=text;caption.classList.toggle('hidden',!text);};
 if(!entry){title.innerHTML='하나의 질문,<br /><em>서로 다른 선택.</em>';kicker.textContent='다른 생각이 모이는 곳, 시선';summary.innerHTML='상황을 읽고 내 선택을 남겨요.<br />다른 사람은 왜 다르게 생각하는지도 살펴보세요.';cta.href='#polls';cta.removeAttribute('data-open-issue');cta.innerHTML='오늘의 질문 보기 <span aria-hidden="true">↓</span>';const img=image.querySelector('img');if(img){img.src='assets/siseon-discussion.webp';img.alt='서로 다른 색의 선택지 카드와 양쪽에서 뻗은 손';}image.dataset.topicImage='concept';setCaption('시선의 공통 상징 이미지');return;}
 const [id,issue]=entry,topicId=getPersistedTopicUuid(id);
 const cover=topicId===storyPilotTopicId?['story-public-role.png','공공 회의실']:storyTopicCovers.get(topicId);
 title.textContent=issue.title||'오늘의 질문';kicker.textContent=`${issue.category||'오늘의 토론'} · 투표 진행 중`;
 const introText=String(issue.cardSummary||issue.intro||'배경과 서로 다른 관점을 살펴보고, 내 선택을 남겨보세요.').replace(/\s+/g,' ').trim();
 summary.textContent=introText.length>180?`${introText.slice(0,177).trimEnd()}…`:introText;
 cta.href=`?issue=${encodeURIComponent(id)}`;cta.dataset.openIssue=id;cta.innerHTML='양쪽 이유 읽고 투표하기 <span aria-hidden="true">→</span>';
 const img=image.querySelector('img');
 if(issue.cardImages?.[0]&&img){img.src=issue.cardImages[0];img.alt=issue.title;image.dataset.topicImage='topic';setCaption('주제 이해를 돕기 위한 생성 이미지');}
 else if(cover&&img){img.src=`assets/${cover[0]}`;img.alt=cover[1];image.dataset.topicImage='topic';setCaption(topicId==='45a96ce9-fe40-4117-940c-1533d40e0811'?'주제 이해를 돕기 위한 생성 이미지':'');}
 else{if(img){img.src='assets/siseon-discussion.webp';img.alt='서로 다른 색의 선택지 카드와 양쪽에서 뻗은 손';}image.dataset.topicImage='concept';setCaption('시선의 공통 상징 이미지');}
}
document.querySelector('#homeFeatureCta')?.addEventListener('click',event=>{const id=event.currentTarget.dataset.openIssue;if(!id)return;event.preventDefault();openIssue(id);});
function formatPollDeadline(issue) {
  const expiresAt = issue?.expiresAt ? new Date(issue.expiresAt) : null;
  if (!expiresAt || Number.isNaN(expiresAt.getTime())) return '마감일 확인 중';
  const remaining = expiresAt.getTime() - Date.now();
  if (remaining <= 0) return '투표 종료';
  const day = 24 * 60 * 60 * 1000;
  if (remaining < 60 * 60 * 1000) return `D-day · ${Math.max(1, Math.ceil(remaining / 60000))}분`;
  if (remaining < day) return `D-day · ${Math.ceil(remaining / (60 * 60 * 1000))}시간`;
  return `D-${Math.ceil(remaining / day)}`;
}

function refreshPollDeadlines() {
  const expiredIds = activeIssueIds.filter((id) => {
    const expiresAt = issues[id]?.expiresAt ? Date.parse(issues[id].expiresAt) : NaN;
    return Number.isFinite(expiresAt) && expiresAt <= Date.now();
  });
  if (expiredIds.length) {
    expiredIds.forEach((id) => {
      const issue = issues[id];
      const archivedAt = issue.expiresAt;
      issues[id] = { ...issue, status: 'archived', archivedAt };
      publishedArchiveTopics = [issues[id], ...publishedArchiveTopics.filter((item) => item.id !== id)];
    });
    activeIssueIds = activeIssueIds.filter((id) => !expiredIds.includes(id));
    renderPollCards(); renderPollBoard(); renderEditorialArchives(); syncPollCarousel();
    if (activeIssueId && expiredIds.includes(activeIssueId)) {
      activeIssueIsArchived = true;
      const readOnlyAt = new Date(issues[activeIssueId].archivedAt).getTime() + 90 * 24 * 60 * 60 * 1000;
      activeIssueIsReadOnly = Date.now() >= readOnlyAt;
      renderIssueContent(); renderVoteState();
    }
    return;
  }
  document.querySelectorAll('[data-poll-deadline]').forEach((element) => {
    const issue = issues[element.dataset.pollDeadline];
    if (issue) element.textContent = formatPollDeadline(issue);
  });
}
window.setInterval(refreshPollDeadlines, 60 * 1000);

function renderEditorialArchives() {
  const createRows = (topics) => topics.map((issue, index) => {
    const row = document.createElement('a');
    row.className = 'archive-row'; row.href = `?issue=${encodeURIComponent(issue.id)}`; row.dataset.openIssue = issue.id; row.dataset.serverArchive = 'true';
    const main = document.createElement('div'); main.className = 'archive-main';
    const title = document.createElement('strong'); title.textContent = issue.title;
    const meta = document.createElement('span'); meta.textContent = `보관함 이동 ${new Date(issue.archivedAt || issue.publishedAt || Date.now()).toLocaleDateString('ko-KR')} · ${issue.category}`;
    const note = document.createElement('small'); note.textContent = '승인된 투표 · 보관 중';
    main.append(title, meta, note);
    const arrow = document.createElement('div'); arrow.className = 'archive-arrow'; arrow.textContent = '↗';
    const number = document.createElement('div'); number.className = 'archive-icon'; number.textContent = String(index + 1).padStart(2, '0');
    row.append(number, main, arrow);
    return row;
  });
  const renderList = (target, topics, { pagination = false, teaser = false } = {}) => {
    if (!target) return;
    const children = createRows(topics);
    if (!children.length) {
      const empty = document.createElement('div');
      empty.className = 'community-empty';
      if (publishedTopicsLoadState === 'loading') empty.textContent = '보관된 투표를 불러오고 있어요.';
      else if (publishedTopicsLoadState === 'error') {
        empty.textContent = '보관된 투표를 불러오지 못했습니다.';
        empty.setAttribute('role', 'alert');
        const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'text-link'; retry.dataset.retryPublicTopics = 'true'; retry.textContent = '다시 불러오기';
        children.push(empty, retry);
      } else empty.textContent = '아직 보관된 투표가 없습니다.';
      if (children.length === 0) children.push(empty);
    }
    if (pagination && publishedTopicsLoadState === 'loaded') {
      if (archivePageError) {
        const error = document.createElement('p'); error.className = 'admin-footnote'; error.setAttribute('role', 'alert'); error.textContent = '다음 보관 투표를 불러오지 못했습니다. 다시 시도해 주세요.'; children.push(error);
      }
      if (publishedArchiveHasMore) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'outline-button'; button.dataset.loadMoreArchive = 'true';
        button.disabled = archivePageLoading;
        button.textContent = archivePageLoading ? '불러오는 중…' : archivePageError ? '다시 시도' : '더 많은 투표 불러오기';
        children.push(button);
      }
    }
    target.replaceChildren(...children);
    if (teaser && publishedArchiveHasMore) {
      const hint = document.createElement('p'); hint.className = 'admin-footnote'; hint.textContent = '최근 투표를 보여드려요. 지난 투표 전체 보기에서 모든 기록을 확인할 수 있습니다.';
      target.append(hint);
    }
  };
  renderList(document.querySelector('#archive .archive-list'), publishedArchiveTopics.slice(0, 4), { teaser: true });
  const fullTopics = publishedArchiveTopics;
  renderList(document.querySelector('#archivePageList'), fullTopics, { pagination: true });
  renderList(document.querySelector('#adminArchiveList'), fullTopics, { pagination: true });
}

async function managePollFromAdmin(issueId, managementAction, button) {
  const isHide = managementAction === 'hide';
  const isRestore = managementAction === 'restore-hidden';
  const isVisibilityChange = isHide || isRestore;
  const hiddenUuid = isRestore ? issueId.replace(/^topic-/, '') : '';
  const hiddenRecord = isRestore ? hiddenTopicsForAdmin.find((item) => item.id === hiddenUuid) : null;
  const issue = getIssueData(issueId) || hiddenRecord;
  if (!issue || !isVerifiedAdmin) return;
  const isArchive = managementAction === 'archive';
  const label = isHide ? '임시 숨김' : isRestore ? '공개 복구' : isArchive ? '지난 투표 보관함으로 이동' : '삭제';
  const confirmText = isHide
    ? `“${issue.title}” 안건을 관리자 검토를 위해 임시 숨길까요? 숨김 중에는 새 투표와 토론 작성이 막힙니다. 기존 표와 데이터는 보존되고, 검토 후 투표 기간 안에 복구할 수 있습니다.`
    : isRestore
      ? `“${issue.title}” 안건을 다시 공개할까요? 기존 표와 원래 마감 시각이 유지됩니다.`
      : isArchive
        ? `“${issue.title}”을(를) 진행 중인 투표에서 내리고 지난 투표 보관함으로 이동할까요?`
        : `“${issue.title}”을(를) 삭제할까요? 삭제한 안건은 사용자 화면과 검색용 사이트맵에서 내려갑니다.`;
  if (!window.confirm(confirmText)) return;
  const uuid = isRestore ? hiddenUuid : getPersistedTopicUuid(issueId);
  if (isVisibilityChange && !uuid) { showUserActionToast('Supabase에 저장된 투표만 임시 숨김하거나 복구할 수 있습니다.'); return; }
  const originalText = button?.textContent;
  if (button) { button.disabled = true; button.textContent = isHide ? '숨기는 중…' : isRestore ? '복구 중…' : isArchive ? '이동 중…' : '삭제 중…'; }
  try {
    let managementResult = null;
    if (uuid) {
      if (!window.SISEON_TOPIC_ADMIN?.manage) throw new Error('투표 관리 API가 없습니다. content-automation.js를 최신 버전으로 배포해 주세요.');
      const note = isHide ? '운영원칙 사실 확인: 투표 선택지와 확인된 절차가 일치하는지 관리자 재검토' : isRestore ? '관리자 재검토 완료 후 공개 복구' : '';
      managementResult = await window.SISEON_TOPIC_ADMIN.manage(uuid, managementAction, note);
    }
    if (isVisibilityChange) {
      const canonicalId = `topic-${uuid}`;
      if (isHide) {
        delete issues[canonicalId];
        activeIssueIds = activeIssueIds.filter((id) => id !== canonicalId);
        hiddenTopicsForAdmin = [{...issue,id:uuid,topicUuid:uuid,status:'hidden',hiddenAt:new Date().toISOString()},...hiddenTopicsForAdmin.filter((item)=>item.id!==uuid)];
      } else {
        hiddenTopicsForAdmin = hiddenTopicsForAdmin.filter((item) => item.id !== uuid);
        const forText = issue.cardFor || issue.forText || '';
        const againstText = issue.cardAgainst || issue.againstText || '';
        issues[canonicalId] = {...issue,id:canonicalId,topicUuid:uuid,status:'approved',cardFor:forText,cardAgainst:againstText,
          forArguments:[['주요 논거',forText]],againstArguments:[['주요 논거',againstText]]};
        activeIssueIds = [canonicalId,...activeIssueIds.filter((id)=>id!==canonicalId)].slice(0,30);
      }
      publishedTopicsPromise = null;
      let refreshWarning = null;
      try {
        const topics = await loadPublishedTopics();
        topics.forEach((item) => { issues[item.id] = item; });
        activeIssueIds = activeHomeIds(topics);
      } catch (error) { refreshWarning = error.message || '공개 투표 목록 새로고침에 실패했습니다.'; }
      saveEditorialState();
      renderPollCards(); renderPollBoard(); renderEditorialArchives(); syncPollCarousel();
      renderAdminPage('polls'); renderAdminDashboard();
      if (managementResult?.refreshWarning || refreshWarning) showUserActionToast(`상태는 저장됐지만 목록 새로고침에 실패했습니다. 새로고침해 주세요. ${managementResult?.refreshWarning || refreshWarning}`);
      else showUserActionToast(isHide ? '투표를 임시 숨겼습니다. 기존 표와 데이터는 보존됐습니다.' : '투표를 다시 공개했습니다. 기존 표와 원래 마감 시각을 유지합니다.');
      return;
    }
    const canonicalId = uuid ? `topic-${uuid}` : issueId;
    if (uuid && canonicalId !== issueId) {
      issues[canonicalId] = { ...issue, id: canonicalId, topicUuid: uuid };
      delete issues[issueId];
      editorialState.approved = editorialState.approved.filter((entry) => entry.id !== issueId);
    }
    activeIssueIds = activeIssueIds.filter((id) => id !== issueId && id !== canonicalId);
    if (isArchive) {
      const archivedAt = new Date().toISOString();
      if (uuid) {
        publishedArchiveTopics = [
          { ...issues[canonicalId], id: canonicalId, topicUuid: uuid, status: 'archived', archivedAt },
          ...publishedArchiveTopics.filter((entry) => entry.id !== canonicalId)
        ];
      } else {
        editorialState.archived.unshift({ id: canonicalId, title: issue.title, category: issue.category, archivedAt });
      }
      editorialState.history.unshift({ status: '보관', draftId: uuid || canonicalId, title: issue.title, category: issue.category, at: archivedAt });
    } else {
      publishedArchiveTopics = publishedArchiveTopics.filter((entry) => entry.id !== canonicalId);
      editorialState.archived = editorialState.archived.filter((entry) => entry.id !== canonicalId && entry.id !== issueId);
      editorialState.approved = editorialState.approved.filter((entry) => entry.id !== canonicalId && entry.id !== issueId);
      delete issues[canonicalId]; delete issues[issueId];
      editorialState.history.unshift({ status: '삭제', draftId: uuid || canonicalId, title: issue.title, category: issue.category, at: new Date().toISOString() });
    }
    saveEditorialState();
    await logAdminAction(isArchive ? '투표를 지난 보관함으로 이동' : '투표 삭제', issue.title, `투표 ID: ${uuid || issueId}`);
    renderPollCards(); renderPollBoard(); renderEditorialArchives();
    renderAdminPage('polls');
    renderAdminDashboard();
  } catch (error) {
    window.alert(`${label} 처리에 실패했습니다.\n\n${error.message || error}`);
    if (button) { button.disabled = false; button.textContent = originalText; }
  }
}

document.querySelector('#activePollList').addEventListener('click', (event) => {
  const voteButton = event.target.closest('[data-home-vote]');
  if (voteButton) {
    event.preventDefault();
    const issueId = voteButton.dataset.issueId;
    const choice = voteButton.dataset.homeVote;
    if (!isMemberSignedIn()) {
      pendingVote = choice;
      openIssue(issueId).then(() => openLogin());
      return;
    }
    const card = voteButton.closest('.poll-card-story');
    if (!card || card.dataset.voting === 'true') return;
    card.dataset.voting = 'true';
    renderHomepageVoteState(issueId);
    const voterId = memberSession.user.id;
    loadMemberIssueData(issueId, { voteOnly: true }).then(async () => {
      if (memberSession?.user?.id !== voterId) return;
      renderHomepageVoteState(issueId);
      const previous = memberVoteChoices.get(issueId);
      if (previous === choice) {
        showUserActionToast(`이미 “${choice}”에 투표했어요.`);
        return;
      }
      if (previous && memberVoteChangesUsed.has(issueId)) {
        showUserActionToast('이 안건의 투표 변경은 이미 사용했습니다.');
        return;
      }
      if (await castMemberVote(choice, issueId)) showUserActionToast(`“${choice}”에 투표했어요.`);
    }).catch((error) => showUserActionToast(`투표 상태를 확인하지 못했습니다: ${error.message}`)).finally(() => {
      delete card.dataset.voting;
      renderHomepageVoteState(issueId);
    });
    return;
  }
  const link = event.target.closest('[data-open-issue]');
  if (link) { event.preventDefault(); openIssue(link.dataset.openIssue); }
});
document.querySelector('#homeIssueLinks')?.addEventListener('click', (event) => {
  const row = event.target.closest('.home-issue-row[data-select-home-issue]');
  if (!row) return;
  event.preventDefault();
  const issueId = row.dataset.selectHomeIssue;
  const card = [...pollTrack.querySelectorAll('.poll-card')].find(item => item.dataset.issueId === issueId);
  if (!card) return;
  selectedHomeIssueId = issueId;
  document.querySelectorAll('#homeIssueLinks .home-issue-row').forEach(item => item.setAttribute('aria-pressed', String(item === row)));
  document.querySelector('#polls')?.scrollIntoView({behavior:'smooth',block:'center'});
  const gap = Number.parseFloat(getComputedStyle(pollTrack).columnGap) || 0;
  const stride = card.getBoundingClientRect().width + gap;
  const index = [...pollTrack.querySelectorAll('.poll-card')].indexOf(card);
  pollTrack.scrollTo({left: index * stride, behavior: 'smooth'});
});
document.querySelector('#archive .archive-list').addEventListener('click', (event) => {
  const row = event.target.closest('[data-open-issue]');
  if (row) { event.preventDefault(); openIssue(row.dataset.openIssue); }
});
document.querySelector('#archivePageList').addEventListener('click', (event) => {
  const row = event.target.closest('[data-open-issue]');
  if (row) { event.preventDefault(); openIssue(row.dataset.openIssue); }
});

const adminView = document.querySelector('#adminView');
const adminEntryButton = document.querySelector('#adminEntryButton');
const editorialForm = document.querySelector('#editorialForm');
const editorialFieldNames = ['category', 'title', 'intro', 'facts', 'imageKeywords', 'source', 'sourceDate', 'sourceUrl', 'forText', 'againstText'];
let isVerifiedAdmin = false;
let adminDataRevision = 0;
let requestedAdminPage = new URLSearchParams(window.location.search).get('adminPage') === 'announcements' ? 'announcements' : 'overview';

function showAdminView(pushHistory = true) {
  document.querySelector('#publicSharedPoll')?.classList.add('hidden');
  document.querySelector('#siteInfoView').classList.add('hidden');
  document.querySelector('#memberView').classList.add('hidden');
  if (!isVerifiedAdmin) {
    const dialog = document.querySelector('#adminLoginDialog');
    if (dialog && !dialog.open) dialog.showModal();
    return;
  }
  homeView.classList.add('hidden');
  pollBoardView.classList.add('hidden');
  issueView.classList.add('hidden');
  announcementsView.classList.add('hidden'); archiveView.classList.add('hidden');
  openTalkView.classList.add('hidden'); topicSuggestionsView.classList.add('hidden');
  adminView.classList.remove('hidden');
  currentAdminPage = requestedAdminPage;
  requestedAdminPage = 'overview';
  renderAdminPage(currentAdminPage);
  refreshAdminOperations().then(()=>{renderAdminDashboard();renderAdminPage(currentAdminPage);}).catch((error)=>{console.error('관리자 데이터를 불러오지 못했습니다:',error);adminOperations.loadError='운영 데이터를 불러오지 못했습니다. 연결과 권한을 확인한 뒤 다시 시도해 주세요.';showUserActionToast(`운영 데이터를 불러오지 못했습니다: ${error.message}`);renderAdminDashboard();});
  if (pushHistory || currentAdminPage === 'announcements') pushAppRoute('admin', { adminPage: currentAdminPage }, !pushHistory);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function currentDraftFromForm() {
  const values = Object.fromEntries(new FormData(editorialForm).entries());
  const savedMetadata = editorialState.pending.find((draft) => draft.id === activeDraftId) || {};
  return {
    ...savedMetadata,
    cardSummary: String(values.cardSummary || '').trim(),
    imageKeywords: values.imageKeywords.split(/[,\n]/).map(value => value.trim()).filter(Boolean).slice(0, 5),
    voteOptions: [...editorialForm.querySelectorAll('[name="voteOption"]')].map(input => input.value.normalize('NFC').trim()),
    id: activeDraftId || editorialState.pending[0]?.id || `editorial-${Date.now()}`,
    category: values.category.trim(), title: values.title.trim(), intro: values.intro.trim(),
    facts: values.facts.split('\n').map((fact) => fact.trim()).filter(Boolean),
    source: values.source.trim(), sourceDate: values.sourceDate.trim() || null, sourceUrl: values.sourceUrl.trim(),
    forText: values.forText.trim(), againstText: values.againstText.trim()
  };
}

function updateAdminPreview() {
  if (!editorialForm || editorialForm.classList.contains('hidden')) return;
  const draft = currentDraftFromForm();
  document.querySelector('#previewCategory').textContent = draft.category || '카테고리';
  document.querySelector('#previewTitle').textContent = draft.title || '투표 제목';
  document.querySelector('#previewIntro').textContent = draft.intro || '주제 설명';
  document.querySelector('#previewRecency').textContent = draft.trendingReason ? `최근 이슈 근거: ${draft.trendingReason}` : '최근 이슈 근거가 별도로 기록되지 않았습니다. 보도 날짜와 출처의 시의성을 확인해 주세요.';
  document.querySelector('#previewFor').textContent = [draft.voteOptions[0], draft.forText].filter(Boolean).join(' · ');
  document.querySelector('#previewAgainst').textContent = [draft.voteOptions[1], draft.againstText].filter(Boolean).join(' · ');
  const facts = document.querySelector('#previewFacts');
  facts.replaceChildren(...(draft.facts.length ? draft.facts : ['배경을 입력해 주세요.']).map((fact) => {
    const item = document.createElement('li'); item.textContent = fact; return item;
  }));
}

function renderEditorialHistory() {
  const container = document.querySelector('#editorialHistory');
  const records = [...editorialState.history].filter((record) => record.status !== '미선택').reverse();
  container.replaceChildren();
  if (!records.length) {
    const empty = document.createElement('p'); empty.className = 'history-empty'; empty.textContent = '아직 승인하거나 반려한 기록이 없습니다.'; container.append(empty); return;
  }
  records.slice(0, 12).forEach((record) => {
    const row = document.createElement('article'); row.className = 'history-row';
    const marker = document.createElement('span'); marker.className = `history-status ${record.status.startsWith('승인') ? 'approved' : 'rejected'}`; marker.textContent = record.status;
    const details = document.createElement('div');
    const title = document.createElement('strong'); title.textContent = record.title;
    const meta = document.createElement('small'); meta.textContent = `${record.category} · ${new Date(record.at).toLocaleString('ko-KR')}${record.replacedTitle ? ` · 보관함 이동: ${record.replacedTitle}` : ''}`;
    details.append(title, meta); row.append(marker, details); container.append(row);
  });
}

function renderAdminDashboard() {
  renderAdminPage(currentAdminPage);
}

function escapeAdminHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function safeHttpsUrl(value) {
  const url = String(value || '').trim();
  return /^https:\/\//i.test(url) ? url : '';
}

function renderReviewQueue() {
  const queue = document.querySelector('#reviewQueueList');
  const categoryFilter = document.querySelector('#reviewCategoryFilter');
  const searchQuery = document.querySelector('#reviewQueueSearch')?.value.trim().toLocaleLowerCase('ko-KR') || '';
  const categories = [...new Set(editorialState.pending.map((draft) => draft.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  categoryFilter.innerHTML = ['전체 분야', ...categories].map((category) => `<option value="${escapeAdminHtml(category)}">${escapeAdminHtml(category)}</option>`).join('');
  if (activeReviewCategory !== '전체 분야' && !categories.includes(activeReviewCategory)) activeReviewCategory = '전체 분야';
  categoryFilter.value = activeReviewCategory;
  const categoryDrafts = editorialState.pending.filter((draft) => activeReviewCategory === '전체 분야' || draft.category === activeReviewCategory);
  const matchingDrafts = categoryDrafts.filter((draft) => {
    if (!searchQuery) return true;
    const fields = [draft.title, draft.category, draft.intro, draft.rationale, draft.forText, draft.againstText,
      ...(Array.isArray(draft.facts) ? draft.facts : []), ...(Array.isArray(draft.voteOptions) ? draft.voteOptions : [])];
    return fields.some((value) => String(value || '').toLocaleLowerCase('ko-KR').includes(searchQuery));
  });
  const pageCount = Math.max(1, Math.ceil(matchingDrafts.length / reviewQueuePageSize));
  reviewQueuePage = Math.max(1, Math.min(reviewQueuePage, pageCount));
  const visibleDrafts = matchingDrafts.slice((reviewQueuePage - 1) * reviewQueuePageSize, reviewQueuePage * reviewQueuePageSize);
  document.querySelector('#pendingCount').textContent = String(editorialState.pending.length);
  document.querySelector('#navPendingCount').textContent = String(editorialState.pending.length);
  if (!categoryDrafts.some((draft) => draft.id === activeDraftId)) activeDraftId = categoryDrafts[0]?.id || null;
  const resultCount = document.querySelector('#reviewQueueResultCount');
  const selectedDraft = editorialState.pending.find((draft) => draft.id === activeDraftId);
  if (resultCount) resultCount.textContent = `검색 결과 ${matchingDrafts.length}건 · 전체 대기 ${editorialState.pending.length}건${selectedDraft ? ` · 편집 중: ${selectedDraft.title}` : ''}`;
  const pagination = document.querySelector('#reviewQueuePagination');
  if (pagination) pagination.innerHTML = `<span>페이지 ${reviewQueuePage} / ${pageCount}</span><div><button type="button" data-review-queue-page="${reviewQueuePage - 1}" ${reviewQueuePage <= 1 ? 'disabled' : ''}>이전</button><button type="button" data-review-queue-page="${reviewQueuePage + 1}" ${reviewQueuePage >= pageCount ? 'disabled' : ''}>다음</button></div>`;
  const pendingMarkup = visibleDrafts.map((draft) => {
    const batch = draft.batchId ? editorialState.pending.filter((item) => item.batchId === draft.batchId) : [];
    const batchPosition = batch.findIndex((item) => item.id === draft.id) + 1;
    const batchLabel = draft.dataSignals?.generationMode === 'manual' ? '운영자 직접 작성 · 검토 필요' : batch.length ? `이번 생성 후보 ${batch.length}개 중 ${batchPosition}번` : 'AI 검토 안건';
    const recency = draft.trendingReason ? `<small>주제 선정 이유 · ${escapeAdminHtml(draft.trendingReason)}</small>` : '';
    const selectedField = (draft.dataSignals?.manualReviewRequired ? '<small>관리자 직접 승인 필요 · 자동 승인 제외</small>' : '') + (draft.selectedField ? `<small>후보 생성 분야 · ${escapeAdminHtml(draft.selectedField)}</small>` : '');
    const sourceCandidates = [
      ...(draft.sourceUrl ? [{ title: draft.source || '대표 기사', publisher: draft.source || '', publishedAt: draft.sourceDate || '', url: draft.sourceUrl, kind: '대표 기사' }] : []),
      ...(Array.isArray(draft.dataSignals?.coverageSources) ? draft.dataSignals.coverageSources.map((source) => ({ ...source, kind: '수집 기사', publisher: source.source || source.publisher })) : []),
      ...(Array.isArray(draft.dataSignals?.primarySources) ? draft.dataSignals.primarySources.map((source) => ({ ...source, kind: '원자료' })) : [])
    ].filter((source) => safeHttpsUrl(source.url));
    const seenSourceUrls = new Set();
    const sourceRows = sourceCandidates.filter((source) => {
      const url = safeHttpsUrl(source.url);
      if (seenSourceUrls.has(url)) return false;
      seenSourceUrls.add(url);
      return true;
    }).slice(0, 10);
    const evidence = sourceRows.length
      ? `<section class="review-source-list"><strong>검토 출처</strong><ul>${sourceRows.map((source) => `<li><span>${escapeAdminHtml(source.kind)}${source.publisher ? ` · ${escapeAdminHtml(source.publisher)}` : ''}${source.publishedAt ? ` · ${escapeAdminHtml(source.publishedAt)}` : ''}</span><a href="${escapeAdminHtml(safeHttpsUrl(source.url))}" target="_blank" rel="noopener noreferrer">${escapeAdminHtml(source.title || source.url)}</a>${source.supports ? `<small>${escapeAdminHtml(source.supports)}</small>` : ''}</li>`).join('')}</ul></section>`
      : '<p class="review-source-warning">검증 가능한 출처 링크가 없습니다. 원자료를 확인하기 전에는 공개하지 마세요.</p>';
    const reviewNote = [draft.dataSignals?.aiProvider ? `생성 AI: ${draft.dataSignals.aiProvider} · ${draft.dataSignals.aiModel || ''}` : '', draft.dataSignals?.editorialReview].filter(Boolean).join('\n');
    const guidelineNote = draft.dataSignals?.guidelineVersion ? `<small>작성 지침 · ${escapeAdminHtml(draft.dataSignals.guidelineVersion)}</small>` : '<small>새 작성 지침 적용 전 후보</small>';
    const bingEvidence = `${guidelineNote}${reviewNote ? `<details><summary>AI 편집 검토 의견</summary><p style="white-space:pre-wrap">${escapeAdminHtml(reviewNote)}</p></details>` : ''}`;
    return `<article class="review-queue-item ${draft.id === activeDraftId ? 'selected' : ''}"><div><span class="ai-recommend-tag">${batchLabel} · 운영자 검토 필요</span><strong>${escapeAdminHtml(draft.title)}</strong><small>${escapeAdminHtml(draft.category)}</small>${draft.intro ? `<p style="white-space:pre-line;overflow-wrap:anywhere">${escapeAdminHtml(draft.intro)}</p>` : ''}${Array.isArray(draft.voteOptions) && draft.voteOptions.length ? `<ul>${draft.voteOptions.map(option => `<li>${escapeAdminHtml(option)}</li>`).join('')}</ul>` : ''}<small class="topic-quality">${topicQuality(draft,sourceRows)}</small><details><summary>편집 정보</summary>${selectedField}${recency}${evidence}${bingEvidence}</details></div><button type="button" data-review-draft="${escapeAdminHtml(draft.id)}">${draft.id === activeDraftId ? '검토 중' : '검토하기'} <span>→</span></button></article>`;
  }).join('') || `<div class="empty-draft">${matchingDrafts.length ? '이 페이지에 표시할 후보가 없습니다.' : searchQuery ? '검색 조건에 맞는 검토 후보가 없습니다.' : categoryDrafts.length ? '선택한 분야의 검토 대기 안건이 없습니다.' : '검토 대기 안건이 없습니다.'}</div>`;
  const scheduledMarkup = scheduledTopicQueue.length ? `<section class="scheduled-topic-queue"><h3>예약 공개 안건 ${scheduledTopicQueue.length}건</h3>${scheduledTopicQueue.map((topic) => `<article><strong>${escapeAdminHtml(topic.title)}</strong><span>${escapeAdminHtml(topic.category)} · ${new Date(topic.scheduled_for).toLocaleString('ko-KR')} 공개 예정</span></article>`).join('')}</section>` : '';
  queue.innerHTML = `${pendingMarkup}${scheduledMarkup}`;
  const draft = editorialState.pending.find((item) => item.id === activeDraftId) || categoryDrafts[0] || null;
  if (draft && activeDraftId !== draft.id) activeDraftId = draft.id;
  document.querySelector('#adminReviewWorkflow').classList.toggle('hidden', currentAdminPage !== 'reviews');
  document.querySelector('#adminPageContent').classList.toggle('hidden', currentAdminPage === 'reviews');
  editorialForm.classList.toggle('hidden', !draft);
  document.querySelector('.admin-preview-panel').classList.toggle('hidden', !draft);
  document.querySelector('#emptyDraftState').classList.toggle('hidden', Boolean(draft));
  document.querySelector('#draftStatus').classList.toggle('hidden', !draft);
  if (draft) {
    editorialFieldNames.forEach((name) => {
      const field = editorialForm.elements.namedItem(name);
      field.value = name === 'facts' ? draft.facts.join('\n') : name === 'imageKeywords' ? (draft.imageKeywords || []).join(', ') : draft[name] || '';
    });
    renderDraftVoteOptions(draft.voteOptions);
    renderTopicCardAssets(draft);
    updateAdminPreview();
  }
  renderEditorialHistory();
}

let topicAssetBusy = false;
let topicAssetDraftId = null;
function topicAssetUrls(value) {
  const base = window.SISEON_SUPABASE_CONFIG?.url;
  if (!base || !Array.isArray(value)) return [];
  const prefix = base.replace(/\/$/, '') + '/storage/v1/object/public/siseon-social-assets/topics/';
  return value.filter(url => typeof url === 'string' && url.startsWith(prefix)).slice(0,5);
}
function renderTopicCardAssets(draft) {
  const summary = document.querySelector('#topicCardSummary');
  const images = document.querySelector('#topicCardImages');
  if (!summary || !images) return;
  if (topicAssetDraftId !== draft?.id) {
    topicAssetDraftId = draft?.id || null;
    document.querySelector('#topicPublicBrief').value = '';
    document.querySelector('#topicAssetsStatus').textContent = '';
  }
  summary.value = draft?.dataSignals?.cardSummary || '';
  images.replaceChildren(...topicAssetUrls(draft?.dataSignals?.cardImages).map((url,index) => {
    const image = document.createElement('img');
    image.src = url; image.alt = index ? '안건 사진 ' + (index+1) : '메인 대표 사진';
    image.loading = 'lazy'; return image;
  }));
}
async function runTopicCardAssets(kind) {
  if (topicAssetBusy || !isVerifiedAdmin) return;
  const id = activeDraftId;
  const api = window.SISEON_TOPIC_ADMIN;
  const status = document.querySelector('#topicAssetsStatus');
  if (!id || !api?.cardAssets) return;
  const count = Number(document.querySelector('#topicImageCount').value);
  const publicBrief = document.querySelector('#topicPublicBrief').value.trim();
  const message = kind === 'images'
    ? count + '장의 OpenAI 이미지를 생성합니다. 이미지마다 API 비용이 발생합니다. 요약이 없으면 Gemini 요약도 생성합니다. 기존 사진을 교체할까요?'
    : 'Gemini로 저장된 안건의 요약을 생성할까요? 계정 요금제에 따라 비용이 발생할 수 있습니다.';
  if (!window.confirm(message)) return;
  topicAssetBusy = true;
  const buttons = ['#topicSummaryButton','#topicImagesButton'].map(s=>document.querySelector(s));
  buttons.forEach(button=>button.disabled=true);
  try {
    const batch = crypto.randomUUID();
    const initial = editorialState.pending.find(item=>item.id===id);
    if (kind === 'images' && !initial?.dataSignals?.cardSummary) {
      status.textContent = '요약 생성 중입니다.';
      const result = await api.cardAssets('topics-card-summary',{id});
      if (initial) initial.dataSignals = result.dataSignals;
      if (!isVerifiedAdmin || activeDraftId !== id) return;
      renderTopicCardAssets(initial);
    }
    for (let index=0; index < (kind === 'images' ? count : 1); index++) {
      status.textContent = kind === 'images' ? '사진 생성 중 ' + (index+1) + ' / ' + count : '요약 생성 중입니다.';
      const result = await api.cardAssets(kind === 'images' ? 'topics-card-image' : 'topics-card-summary', {id,count,index,batch,publicBrief});
      const draft = editorialState.pending.find(item=>item.id===id);
      if (draft) draft.dataSignals = result.dataSignals;
      if (!isVerifiedAdmin || activeDraftId !== id) break;
      renderTopicCardAssets(draft);
    }
    status.textContent = '생성 결과를 안건에 저장했습니다.';
  } catch (error) {
    status.textContent = '생성을 중단했습니다. 저장된 사진은 유지됩니다. ' + error.message;
  } finally {
    topicAssetBusy = false; buttons.forEach(button=>button.disabled=false);
  }
}
document.querySelector('#topicSummaryButton')?.addEventListener('click',()=>runTopicCardAssets('summary'));
document.querySelector('#topicImagesButton')?.addEventListener('click',()=>runTopicCardAssets('images'));

function rerenderReviewQueuePreservingEditor() {
  const controls = [...editorialForm.elements].filter((element) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName));
  const snapshot = controls.map((element) => ({ value: element.value, checked: element.type === 'checkbox' ? element.checked : undefined }));
  renderReviewQueue();
  const nextControls = [...editorialForm.elements].filter((element) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName));
  snapshot.forEach((saved, index) => {
    const element = nextControls[index];
    if (!element) return;
    element.value = saved.value;
    if (saved.checked !== undefined) element.checked = saved.checked;
  });
  updateAdminPreview();
}

window.addEventListener('siseon-topic-candidates-loaded', (event) => {
  const candidates = Array.isArray(event.detail?.candidates) ? event.detail.candidates : [];
  scheduledTopicQueue = Array.isArray(event.detail?.scheduled) ? event.detail.scheduled : [];
  hiddenTopicsForAdmin = Array.isArray(event.detail?.hidden) ? event.detail.hidden : [];
  editorialState.pending = candidates;
  const selectedDraftStillPending = candidates.some((draft) => draft.id === activeDraftId);
  activeDraftId = selectedDraftStillPending ? activeDraftId : (candidates[0]?.id || null);
  saveEditorialState();
  if (currentAdminPage === 'reviews') renderReviewQueue();
  if (currentAdminPage === 'polls') renderAdminPage('polls');
});

window.addEventListener('siseon-topic-candidates-error', (event) => {
  const status = document.querySelector('#topicGenerationStatus');
  if (status) status.textContent = event.detail?.message || 'Supabase 안건 대기열을 불러오지 못했습니다.';
});

const rssResults = document.querySelector('#topicRssResults');
const rssDirections = document.querySelector('#topicRssDirections');
let discoveredNews = [];
const selectedTopicNews = new Map();
const rssSelection = document.querySelector('#topicRssSelection');
const rssSelectionSummary = document.querySelector('#topicSelectionSummary');
const finishTopicSelection = document.querySelector('#finishTopicSelection');
const editTopicSelection = document.querySelector('#editTopicSelection');

function showTopicSelection(expanded) {
  rssSelection.classList.toggle('hidden', !expanded);
  rssSelectionSummary.classList.toggle('hidden', expanded);
  editTopicSelection.setAttribute('aria-expanded', String(expanded));
}

finishTopicSelection.addEventListener('click', () => {
  if (!selectedTopicNews.size) return;
  document.querySelector('#topicSelectionCount').textContent = `주제 ${selectedTopicNews.size}개 선택 완료`;
  showTopicSelection(false);
  (rssDirections.querySelector('input') || editTopicSelection).focus();
});

editTopicSelection.addEventListener('click', () => {
  showTopicSelection(true);
  rssResults.querySelector('input:checked')?.focus();
});

const topicAiLabels={gemini:'Gemini',groq:'Groq',cloudflare:'Cloudflare',openrouter:'OpenRouter',openai:'OpenAI',exaone:'EXAONE'};
function topicQuality(draft, sources) {
  const missing=[];
  const clean=v=>String(v||'').trim();
  if(!clean(draft.title)) missing.push('질문');
  if(!clean(draft.intro)) missing.push('배경');
  if(!Array.isArray(draft.voteOptions)||new Set(draft.voteOptions.map(clean).filter(Boolean)).size<2) missing.push('서로 다른 선택지 2개');
  if(!clean(draft.forText)||!clean(draft.againstText)||clean(draft.forText)===clean(draft.againstText)) missing.push('양측 논거');
  if(!sources.length && !draft.dataSignals?.isHypothetical && draft.dataSignals?.generationMode!=='manual') missing.push('출처 링크');
  return missing.length?'확인 필요 · '+missing.join(', '):'기본 항목 확인 · 사실과 균형은 직접 검토해 주세요';
}
function topicFailureHint(reason) {
  if(/429|한도 초과/.test(reason))return '사용 한도 초과 · 잠시 후 재시도';
  if(/401|403|권한|로그인/.test(reason))return '로그인과 API 권한 확인';
  if(/시간 초과|네트워크/.test(reason))return '연결 또는 응답 시간 초과';
  if(/형식|누락|검증|잘렸/.test(reason))return '응답 형식 또는 필수 항목 확인';
  return '상세 안내 확인';
}
function topicRetry(target, label, action) {
  const retry=document.createElement('button');
  retry.type='button';retry.className='table-action';retry.textContent=label;
  retry.onclick=async()=>{
    retry.disabled=true;
    try { await action(); } catch { retry.disabled=false;retry.textContent='목록 조회 실패 · 다시 확인'; }
  };
  target.append(' ',retry);
}
function topicProgressDisplay(target, initial) {
  const attempts=new Map(), start=Date.now();
  const discovery=target.id==='topicDiscoverProgress';
  const elapsed=t=>((Date.now()-t)/1000).toFixed(1)+'초';
  function draw(){
    const rows=[...attempts.values()].map(x=>x.done||x.label+' '+(discovery?'주제 검토 중':'후보 생성 중')+' · '+elapsed(x.start));
    target.textContent=rows.length?rows.join(' → '):initial+' · '+elapsed(start);
  }
  target.dataset.state='running';
  draw();
  const timer=setInterval(draw,1000);
  return {
    attempt(event) {
      const label=(topicAiLabels[event.provider]||event.provider)+(event.model?' · '+event.model:'');
      const item=attempts.get(event.provider)||{label,start:Date.now()};
      if(event.status==='skipped')item.done=label+' 건너뜀 ('+event.reason+')';
      if(event.status==='failed')item.done=item.label+' 실패 · '+elapsed(item.start)+' · '+topicFailureHint(event.reason);
      if(event.status==='succeeded')item.done=item.label+' 응답 완료 · '+elapsed(item.start);
      attempts.set(event.provider,item);
      draw();
    },
    finish(ok,message) {
      clearInterval(timer);
      target.dataset.state=ok?'complete':'failed';
      target.textContent=[...[...attempts.values()].map(x=>x.done||x.label+' 응답 미확인'),message+' · 총 '+elapsed(start)].join(' → ');
    }
  };
}

document.querySelector('#discoverTopicNews')?.addEventListener('click', async event => {
  const button = event.currentTarget;
  const status = document.querySelector('#topicGenerationStatus');
  button.disabled = true;
  const mode = document.querySelector('#topicGenerationMode').value;
  const progress=topicProgressDisplay(document.querySelector('#topicDiscoverProgress'),mode==='community'?'커뮤니티 소재 수집 중…':'공개 RSS 수집 중 · 이후 AI 검토');
  status.textContent = mode === 'community' ? '실시간 베스트에서 토론 소재를 찾고 공개 댓글을 검토하고 있습니다…' : '국내 언론사의 최근 보도에서 판단할 만한 소재를 찾고 있습니다…';
  try {
    const result = await window.SISEON_TOPIC_ADMIN.discover(document.querySelector('#topicGenerationKeyword').value, document.querySelector('#topicGenerationField').value, mode, event=>progress.attempt(event));
    progress.finish(true,mode==='community'?'소재 수집 완료':'수집 완료');
    if (mode !== document.querySelector('#topicGenerationMode').value) return;
    discoveredNews = result.articles || [];
    selectedTopicNews.clear();
    finishTopicSelection.disabled = true;
    showTopicSelection(true);
    rssDirections.replaceChildren();
    const commentPreview = item => {
      const review = item.commentReview;
      if (mode !== 'community') return '';
      if (review?.status === 'ready') return `<small><strong>질문 방향</strong> ${escapeAdminHtml(review.direction)}</small><small>${escapeAdminHtml(review.views.join(' / '))} · 공개 댓글 ${review.reviewed}개 검토</small>`;
      return '<small>' + (review?.status === 'no_split' ? '공개 댓글에서 뚜렷한 대립을 확인하지 못했습니다.' : '공개 원문이나 댓글을 충분히 읽지 못했습니다.') + '</small>';
    };
    const rows = discoveredNews.map((item, index) =>
      `<div class="topic-news-choice"><label><input type="checkbox" value="${index}"><span><strong>${escapeAdminHtml(item.title)}</strong><small>${escapeAdminHtml(item.source)}${mode === 'community' && item.description ? ' · ' + escapeAdminHtml(item.description) : ''}</small>${item.decision ? '<small>판단할 결정 · ' + escapeAdminHtml(item.decision) + '</small>' : ''}${commentPreview(item)}</span></label><a href="${escapeAdminHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeAdminHtml(item.title)} 원문">원문 ↗</a></div>`
    );
    rssResults.innerHTML = rows.length
      ? rows.slice(0, 8).join('') + (rows.length > 8 ? `<details><summary>주제 ${rows.length - 8}개 더 보기</summary>${rows.slice(8).join('')}</details>` : '')
      : '<p>조건에 맞는 소재가 없습니다. 검색어를 바꾸거나 다른 분야로 다시 수집해 주세요.</p>';
    status.textContent =  `${mode === 'community' ? '토론 소재' : '최근 기사'} ${discoveredNews.length}건 · ${(result.warnings || []).join(' · ')}`;
  } catch (error) { progress.finish(false,'수집 실패 · '+topicFailureHint(error.message)+' · 수집 버튼으로 재시도'); status.textContent = '수집 실패: ' + error.message; topicRetry(document.querySelector('#topicDiscoverProgress'),'다시 수집',()=>button.click()); }
  finally { button.disabled = false; }
});

rssResults?.addEventListener('change', event => {
  const input = event.target;
  if (!input.matches('input[type=checkbox]')) return;
  const index = Number(input.value);
  const article = discoveredNews[index];
  if (!article) return;
  if (input.checked) {
    if (selectedTopicNews.size >= 5) {
      input.checked = false;
      document.querySelector('#topicGenerationStatus').textContent = '주제는 최대 5개까지 선택할 수 있습니다.';
      return;
    }
    const group = document.createElement('fieldset');
    group.innerHTML = `<legend>${escapeAdminHtml(article.title)}</legend><label>투표 제목<input data-draft-title maxlength="240" placeholder="예: 퇴근 후 상사 카톡, 지금 답할까 내일 답할까? (선택)"></label><label>질문 방향<textarea data-draft-direction maxlength="600" rows="2"></textarea></label>`;
    selectedTopicNews.set(index, { article, group });
    rssDirections.append(group);
    if (article.commentReview?.status === 'ready') {
      group.querySelector('[data-draft-direction]').value = article.commentReview.direction;
    }
  } else {
    selectedTopicNews.get(index)?.group.remove();
    selectedTopicNews.delete(index);
  }
  finishTopicSelection.disabled = selectedTopicNews.size === 0;
});

document.querySelector('#generateTopicCandidatesButton')?.addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const status = document.querySelector('#topicGenerationStatus');
  const api = window.SISEON_TOPIC_ADMIN;
  if (!api) { status.textContent = '관리자 Supabase 연결을 먼저 확인해 주세요.'; return; }
  const newsMode = ['news','community'].includes(document.querySelector('#topicGenerationMode').value);
  if (newsMode && !selectedTopicNews.size) { status.textContent = '최근 보도를 수집한 뒤 주제를 하나 이상 선택해 주세요.'; return; }
  const selectedNews = newsMode ? [...selectedTopicNews.values()].map(({article, group}) => ({
    ...article, draftTitle: group.querySelector('[data-draft-title]').value,
    direction: group.querySelector('[data-draft-direction]').value
  })) : undefined;
  const topicField = document.querySelector('#topicGenerationField').value;
  const progress=topicProgressDisplay(document.querySelector('#topicGenerateProgress'),'요청 준비 중…');
  button.disabled = true; status.textContent = '선택한 방식으로 질문과 선택지를 만들고 있습니다…';
  try {
    const result = await api.generate({ topicField, selectedNews, generationMode: document.querySelector('#topicGenerationMode').value, topicKeyword: document.querySelector('#topicGenerationKeyword').value, sourceText: document.querySelector('#topicGenerationSourceText').value, sourceUrl: document.querySelector('#topicGenerationSourceUrl').value, brief: document.querySelector('#topicGenerationBrief').value, existingTitles: activeIssueIds.map((id) => issues[id]?.title).filter(Boolean) },event=>progress.attempt(event));

    if(!result.generatedCount){progress.finish(false,"추가된 후보 없음");status.textContent=result.discoveryWarnings?.join(" · ")||"중복 여부와 기사 내용을 확인해 주세요.";return;}
    if(result.refreshWarning){
      progress.finish(true,'저장 완료 · 목록 갱신 실패');
      status.textContent='후보가 저장됐습니다. 검토 목록만 다시 불러오세요.';
      topicRetry(document.querySelector('#topicGenerateProgress'),'목록 새로고침',async()=>{
        await api.list(); renderReviewQueue();
        progress.finish(true,'저장 및 목록 갱신 완료');
        status.textContent='검토 목록을 갱신했습니다.';
      });
      return;
    }
    progress.finish(true,`완료 · 후보 ${result.generatedCount}개`);
    status.textContent = `후보 ${result.generatedCount}개를 추가했습니다. 질문·선택지·가상 표시와 참고 자료를 확인해 주세요.${result.discoveryWarnings?.length ? " 일부 검색에 실패하여 수집된 자료만 사용했습니다." : ""}`;
    renderReviewQueue();
  } catch (error) {
    progress.finish(false,'생성 실패 · '+topicFailureHint(error.message));
    topicRetry(document.querySelector('#topicGenerateProgress'),'목록 확인 후 재시도',async()=>{
      await api.list();
      if(confirm('검토 목록에 같은 후보가 없는지 확인하셨나요? 현재 입력으로 다시 생성합니다.')) button.click();
      else document.querySelector('#topicGenerateProgress button')?.removeAttribute('disabled');
    });
    status.textContent = `생성에 실패했습니다: ${error.message}`;
  } finally { button.disabled = false; }
});

document.querySelector('#registerManualTopicButton')?.addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const status = document.querySelector('#topicGenerationStatus');
  const api = window.SISEON_TOPIC_ADMIN;
  const title = document.querySelector('#manualTopicTitle').value.trim();
  const intro = document.querySelector('#manualTopicIntro').value.trim();
  const facts = document.querySelector('#manualTopicFacts').value.split('\n').map(value => value.trim()).filter(Boolean);
  const voteOptions = document.querySelector('#manualTopicOptions').value.split('\n').map(value => value.normalize('NFC').trim()).filter(Boolean);
  const forText = document.querySelector('#manualTopicFor').value.trim();
  const againstText = document.querySelector('#manualTopicAgainst').value.trim();
  const category = document.querySelector('#topicGenerationField').value;
  const required = [['안건 제목', title], ['배경과 질문', intro], ['찬성 관점', forText], ['반대 관점', againstText]];
  const missing = required.find(([, value]) => !value);
  if (missing || category === '전체 분야' || facts.length < 2 || facts.length > 3 || voteOptions.length < 2 || voteOptions.length > 5) {
    status.textContent = missing ? missing[0] + '을 입력해 주세요.' : category === '전체 분야' ? '직접 입력 안건의 분야를 선택해 주세요.' : facts.length < 2 || facts.length > 3 ? '사실 또는 가정 조건을 2~3개 입력해 주세요.' : '투표 선택지는 2~5개 입력해 주세요.';
    return;
  }
  if (!api?.createManual) { status.textContent = '직접 입력 저장 기능을 불러오지 못했습니다. 페이지를 새로고침해 주세요.'; return; }
  button.disabled = true;
  status.textContent = '직접 작성한 주제 카드를 검토 대기 목록에 등록하고 있습니다…';
  try {
    await api.createManual({ category, title, intro, facts, voteOptions, forText, againstText });
    document.querySelector('#manualTopicTitle').value = '';
    document.querySelector('#manualTopicIntro').value = '';
    document.querySelector('#manualTopicFacts').value = '';
    document.querySelector('#manualTopicOptions').value = '';
    document.querySelector('#manualTopicFor').value = '';
    document.querySelector('#manualTopicAgainst').value = '';
    status.textContent = '주제 카드 초안을 Supabase 검토 대기 목록에 등록했습니다. 승인 전에는 공개되지 않습니다.';
  } catch (error) {
    status.textContent = '직접 입력 초안 등록에 실패했습니다: ' + error.message;
  } finally { button.disabled = false; }
});

const adminListPageSize = 25;
const memberPageState = { key: null, rows: [], total: 0, loading: false, error: '', version: 0, timer: null };

function mapAdminMember(row, expiryReady, reportCount = 0) {
  const expiry = row.suspended_until ? Date.parse(row.suspended_until) : null;
  const status = row.status === 'suspended'
    ? (!expiryReady || expiry === null ? '정지(기한 미설정)' : expiry <= Date.now() ? '정지 기간 만료' : '7일 정지')
    : ({ active: '정상', warned: '주의', deleted: '탈퇴' })[row.status] || '상태 확인 필요';
  return { id: row.user_id, nickname: row.nickname, authRef: row.user_id, joined: new Date(row.created_at).toLocaleDateString('ko-KR'), status, suspendedUntil: row.suspended_until || null, role: row.trust_level === 'trusted' ? '신뢰 회원' : '일반 회원', reports: reportCount };
}

function findAdminMember(id) {
  return memberPageState.rows.find(row => row.id === id) || adminOperations.members.find(row => row.id === id);
}

async function resolveAdminMember(id) {
  const existing = findAdminMember(id);
  if (existing) return existing;
  try {
    const expiryReady = adminOperations.suspensionExpirySchemaReady !== false;
    const result = await window.SISEON_ADMIN_OPERATIONS.loadAdminMemberPage(memberAuth, { query: id, expiryReady });
    const row = result.data.find(item => item.user_id === id);
    if (!row) return null;
    const member = mapAdminMember(row, expiryReady);
    adminOperations.members.push(member);
    return member;
  } catch {
    showUserActionToast('회원 정보를 확인하지 못했습니다. 다시 불러와 주세요.');
    return null;
  }
}
function invalidateMemberPage() {
  clearTimeout(memberPageState.timer);
  memberPageState.version++;
  Object.assign(memberPageState, { key: null, rows: [], total: 0, loading: false, error: '' });
}

const adminListViews = {
  members: { query: '', status: '전체', page: 1 },
  reports: { query: '', page: 1, loadedRows: 0, totalRows: null, hasMoreOlder: false, loadingOlder: false, loadOlderError: '' },
  inquiries: { query: '', status: '전체', page: 1, loadedRows: 0, totalRows: null, hasMoreOlder: false, loadingOlder: false, loadOlderError: '' },
  partnerships: { query: '', status: '전체', page: 1, loadedRows: 0, totalRows: null, hasMoreOlder: false, loadingOlder: false, loadOlderError: '' },
  announcements: { query: '', page: 1, loadedRows: 0, totalRows: null, hasMoreOlder: false, loadingOlder: false, loadOlderError: '' },
  'topic-suggestions': { query: '', page: 1, loadedRows: 0, totalRows: null, hasMoreOlder: false, loadingOlder: false, loadOlderError: '' },
  'discussion-management': { query: '', page: 1, loadedRows: 0, totalRows: null, hasMoreOlder: false, loadingOlder: false, loadOlderError: '' },
  'open-talk': { query: '', page: 1, loadedRows: 0, totalRows: null, hasMoreOlder: false, loadingOlder: false, loadOlderError: '' },
  audit: { query: '', page: 1, loadedRows: 0, totalRows: null, hasMoreOlder: false, loadingOlder: false, loadOlderError: '' }
};

let adminAuditSources = {};

function mapAdminCommunityRow(key, row, interestCount = null) {
  const status = ({ published: '공개', hidden: '숨김', removed: '삭제됨' })[row.status] || '상태 확인 불가';
  if (key === 'announcements') return {
    id: row.id, category: row.category, title: row.title, summary: row.summary, body: row.body,
    published: row.published, pinned: row.pinned, createdAt: row.created_at, updatedAt: row.updated_at
  };
  if (key === 'open-talk') return {
    id: row.id, category: row.category, title: row.title, body: row.body, author: row.author_nickname,
    memberRef: row.author_id, status, createdAt: row.created_at, comments: []
  };
  if (key === 'discussion-management') return {
    id: row.id, issueId: `topic-${row.topic_id}`, stance: row.stance, kind: row.kind, title: row.title,
    content: row.body, author: row.author_nickname, createdAt: row.created_at, status
  };
  return {
    id: row.id, category: row.category, title: row.title, rationale: row.rationale,
    forText: row.for_text, againstText: row.against_text, sender: row.author_nickname || '참여자',
    memberRef: row.author_id, interestCount,
    status: row.status === 'pending' ? (row.qualified_at ? '후보 등록됨' : '반응 모집 중')
      : row.status === 'approved' ? '투표 등록됨'
      : row.status === 'rejected' ? (row.review_note === '기간 만료 · 목표 미달' ? row.review_note : '반려')
      : row.status === 'withdrawn' ? '철회' : row.status,
    createdAt: row.created_at, reviewNote: row.review_note, qualifiedAt: row.qualified_at, candidateId: row.candidate_id
  };
}

async function loadOlderAdminCommunity(key) {
  const configs = {
    announcements: ['announcements','id,category,title,summary,body,published,pinned,created_at,updated_at'],
    'open-talk': ['open_talk_posts','id,author_id,author_nickname,category,title,body,status,created_at'],
    'topic-suggestions': ['topic_suggestions','id,author_id,author_nickname,category,title,rationale,for_text,against_text,status,created_at,qualified_at,candidate_id,review_note'],
    'discussion-management': ['issue_posts','id,topic_id,author_id,author_nickname,stance,kind,title,body,status,created_at']
  };
  const state = adminListViews[key];
  if (!configs[key] || !state?.hasMoreOlder || state.loadingOlder) return;
  const collection = key === 'announcements' ? 'announcements' : key === 'open-talk' ? 'openTalkPosts' : 'topicSuggestions';
  const current = key === 'discussion-management' ? adminDiscussionPosts : adminOperations[collection];
  const cursor = current.at(-1);
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cursor?.id || '') ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/i.test(cursor?.createdAt || '')) {
    state.loadOlderError = '기록 기준값을 확인할 수 없습니다. 새로고침해 주세요.';
    rerenderAdminList(key);
    return;
  }
  state.loadingOlder = true;
  state.loadOlderError = '';
  rerenderAdminList(key);
  try {
    const [table,columns] = configs[key];
    const date = cursor.createdAt;
    const { data, error, count } = await memberAuth.from(table).select(columns,{count:'exact'})
      .or(`created_at.lt.${date},and(created_at.eq.${date},id.lt.${cursor.id})`)
      .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1000);
    if (error) throw error;
    if (!Array.isArray(data) || !Number.isFinite(count) || (!data.length && count > 0)) throw new Error('조회 결과 확인 실패');
    if (!isVerifiedAdmin || (key === 'discussion-management' ? adminDiscussionPosts : adminOperations[collection]) !== current) return;
    const batch = data.map(row => {
      const mapped = mapAdminCommunityRow(key,row);
      if (key === 'open-talk') mapped.comments = null;
      return mapped;
    });
    const merged = window.SISEON_ADMIN_OPERATIONS.appendUniqueById(current,batch);
    if (key === 'discussion-management') adminDiscussionPosts = merged;
    else adminOperations[collection] = merged;
    state.loadedRows = merged.length;
    state.hasMoreOlder = count > data.length;
    if (!state.hasMoreOlder) {
      const label = {announcements:'공지','open-talk':'자유게시판','topic-suggestions':'주제 제안','discussion-management':'이슈 토론 글'}[key];
      adminOperations.truncatedSources = (adminOperations.truncatedSources || []).filter(x=>x!==label);
    }
  } catch {
    state.loadOlderError = '이전 기록을 불러오지 못했습니다. 연결과 권한을 확인해 주세요.';
  } finally {
    state.loadingOlder = false;
    if (isVerifiedAdmin && currentAdminPage === key) rerenderAdminList(key);
  }
}

async function loadAdminTalkComments(id) {
  const post = adminOperations.openTalkPosts.find(item=>item.id===id);
  if (!post || post.commentsLoading || !isVerifiedAdmin) return;
  post.commentsExpanded = true;
  post.commentsLoading = true;
  post.commentsError = '';
  renderAdminPage('open-talk');
  try {
    let request = memberAuth.from('open_talk_comments').select('id,author_nickname,body,created_at',{count:'exact'})
      .eq('post_id',id).order('created_at',{ascending:false}).order('id',{ascending:false});
    if (post.commentCursor) {
      const { id: cursorId, created_at: date } = post.commentCursor;
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cursorId) ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/i.test(date)) throw new Error('댓글 기준값 확인 실패');
      request = request.or(`created_at.lt.${date},and(created_at.eq.${date},id.lt.${cursorId})`);
    }
    const {data,error,count} = await request.limit(100);
    if (error || !Array.isArray(data) || !Number.isFinite(count) || (!data.length && count>0)) throw new Error('댓글 조회 실패');
    if (!isVerifiedAdmin) return;
    const batch = data.map(row=>({id:row.id,author:row.author_nickname,text:row.body,createdAt:row.created_at}));
    post.comments = window.SISEON_ADMIN_OPERATIONS.appendUniqueById(post.comments || [],batch);
    post.commentCursor = data.at(-1) || post.commentCursor;
    post.commentsHasMore = count > data.length;
  } catch {
    post.commentsError = '댓글을 불러오지 못했습니다. 다시 시도해 주세요.';
  } finally {
    post.commentsLoading = false;
    if (isVerifiedAdmin && currentAdminPage === 'open-talk') renderAdminPage('open-talk');
  }
}

function mapAdminAuditRow(source, row) {
  return source === 'admin'
    ? { id: 'admin:' + row.id, action: row.action, target: row.target, reason: row.reason, at: row.created_at, operator: '운영 관리자' }
    : { id: 'content:' + row.id, action: row.action, target: row.details?.title || row.content_id || '콘텐츠', reason: row.details?.note || '', at: row.created_at, operator: row.actor ? '운영 관리자' : '자동 작업' };
}

async function loadOlderAdminAudit() {
  const state = adminListViews.audit;
  if (state.loadingOlder || !state.hasMoreOlder) return;
  state.loadingOlder = true;
  state.loadOlderError = '';
  renderAdminPage(currentAdminPage);
  const sources = adminAuditSources;
  try {
    const pages = await Promise.all(Object.entries(sources).filter(([,value])=>value.hasMore).map(async ([source,value]) => {
      const page = await window.SISEON_ADMIN_OPERATIONS.loadOlderAuditSource(memberAuth, source, value.cursor);
      return { source, ...page };
    }));
    if (!isVerifiedAdmin || sources !== adminAuditSources) return;
    for (const page of pages) {
      adminOperations.audit = window.SISEON_ADMIN_OPERATIONS.appendUniqueById(adminOperations.audit, page.rows.map(row=>mapAdminAuditRow(page.source,row)));
      sources[page.source].cursor = page.rows.at(-1) || sources[page.source].cursor;
      sources[page.source].hasMore = page.hasMore;
    }
    adminOperations.audit.sort((a,b)=>new Date(b.at)-new Date(a.at));
    state.loadedRows = adminOperations.audit.length;
    state.hasMoreOlder = Object.values(sources).some(x=>x.hasMore);
    if (!state.hasMoreOlder) adminOperations.truncatedSources = (adminOperations.truncatedSources || []).filter(x=>x!=='운영 기록');
  } catch {
    state.loadOlderError = '이전 운영 기록을 불러오지 못했습니다. 연결과 권한을 확인해 주세요.';
  } finally {
    state.loadingOlder = false;
    if (isVerifiedAdmin) renderAdminPage(currentAdminPage);
  }
}

function adminListPaginationMarkup(key, view, label) {
  return `<nav class="admin-list-pagination" aria-label="${escapeAdminHtml(label)} 페이지 이동"><span>${view.total.toLocaleString('ko-KR')}건 · ${view.page}/${view.pageCount}페이지</span><div><button type="button" data-admin-list-page="${key}" data-page-value="${view.page - 1}" aria-label="이전 페이지" ${view.page <= 1 ? 'disabled' : ''}>이전</button><button type="button" data-admin-list-page="${key}" data-page-value="${view.page + 1}" aria-label="다음 페이지" ${view.page >= view.pageCount ? 'disabled' : ''}>다음</button></div></nav>`;
}

function adminListSearchMarkup(key, view, label, placeholder) {
  const scope = adminListViews[key]?.hasMoreOlder ? '불러온 ' : '';
  return `<div class="admin-list-toolbar"><label><span>${scope}${escapeAdminHtml(label)} 검색</span><input type="search" data-admin-list-search="${key}" aria-label="${scope}${escapeAdminHtml(label)} 검색" placeholder="${escapeAdminHtml(placeholder)}" value="${escapeAdminHtml(adminListViews[key].query || '')}"></label>${adminListPaginationMarkup(key, view, label)}</div>`;
}

function adminListOlderMarkup(key, label) {
  const state = adminListViews[key];
  if (!state?.hasMoreOlder && !state?.loadingOlder && !state?.loadOlderError) return '';
  const total = Number.isFinite(state.totalRows) ? state.totalRows.toLocaleString('ko-KR') : '확인 중';
  return `<div class="admin-list-older"><span>최근 불러온 ${state.loadedRows.toLocaleString('ko-KR')} / 전체 ${total}건</span><button type="button" data-admin-load-older="${key}" aria-label="${escapeAdminHtml(label)} 더 오래된 기록 불러오기" ${state.loadingOlder ? 'disabled' : ''}>${state.loadingOlder ? '불러오는 중…' : state.loadOlderError ? '다시 시도' : '더 오래된 기록 불러오기'}</button>${state.loadOlderError ? `<p role="alert">${escapeAdminHtml(state.loadOlderError)}</p>` : ''}</div>`;
}

function mapAdminReport(row, targets) {
  const target = targets.get(row.target_type + ':' + row.target_id);
  return {
    id: row.id, targetType: row.target_type, memberId: target?.owner || '',
    nickname: target?.nickname || '작성자 확인 불가',
    area: row.target_type === 'open_talk_post' ? '자유게시판' : '토론 게시글',
    summary: row.details, reason: row.reason, count: 1,
    status: ({ pending: '미검토', reviewing: '검토 중', resolved: '조치 완료', dismissed: '위반 아님' })[row.status] || '상태 확인 필요',
    postStatus: ({ published: '공개', hidden: '숨김', removed: '삭제됨' })[target?.status] || '상태 확인 불가',
    postId: row.target_id, postTitle: target?.title,
    issueId: row.target_type === 'open_talk_post' ? 'open-talk' : target?.topicId ? 'topic-' + target.topicId : '',
    reportedAt: row.created_at, createdAt: row.created_at
  };
}

function mapSupportRecord(key, row) {
  if (key === 'inquiries') return { id: row.id, type: row.category, title: row.title, sender: row.sender, memberId: row.user_id, received: new Date(row.created_at).toLocaleString('ko-KR'), status: ({ pending: '미답변', answered: '답변 완료', closed: '완료' })[row.status], message: row.message, reply: row.admin_note, answeredAt: row.answered_at, createdAt: row.created_at };
  return { id: row.id, type: row.category, title: row.title, sender: row.organization, memberId: row.user_id, received: new Date(row.created_at).toLocaleString('ko-KR'), status: row.status === 'answered' ? (row.replied_at ? '답변 완료' : '답변 상태 확인') : ({ pending: '미확인', reviewing: '검토 중', closed: '완료' })[row.status], message: row.message, note: row.admin_note, reply: row.admin_reply, repliedAt: row.replied_at, createdAt: row.created_at };
}

async function loadOlderSupportRecords(key) {
  const state = adminListViews[key];
  if (!state || state.loadingOlder || (!state.hasMoreOlder && !state.loadOlderError)) return;
  if (!['inquiries','partnerships','reports'].includes(key)) return;
  const current = adminOperations[key];
  const cursorRow = current.at(-1);
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cursorRow?.id || '') || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/i.test(cursorRow?.createdAt || '') || !Number.isFinite(Date.parse(cursorRow.createdAt))) {
    state.loadOlderError = '기록 기준값을 확인할 수 없습니다. 새로고침 후 다시 시도해 주세요.';
    renderAdminPage(currentAdminPage);
    return;
  }
  state.loadingOlder = true;
  state.loadOlderError = '';
  renderAdminPage(currentAdminPage);
  try {
    const table = key === 'reports' ? 'user_reports' : key === 'inquiries' ? 'user_inquiries' : 'partnership_inquiries';
    const columns = key === 'reports' ? 'id,target_type,target_id,reason,details,status,created_at' : key === 'inquiries'
      ? 'id,category,title,sender,user_id,message,status,admin_note,created_at,answered_at'
      : 'id,category,title,organization,user_id,message,status,admin_note,admin_reply,replied_at,created_at';
    const cursorDate = cursorRow.createdAt;
    const { data, error, count } = await memberAuth.from(table).select(columns, { count: 'exact' })
      .or(`created_at.lt.${cursorDate},and(created_at.eq.${cursorDate},id.lt.${cursorRow.id})`)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000);
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [];
    if (!rows.length && Number.isFinite(count) && count > 0) throw new Error('조회 결과를 확인할 수 없습니다.');
    const targets = key === 'reports' ? await window.SISEON_ADMIN_OPERATIONS.loadReportedTargets(memberAuth, rows, [], []) : null;
    const batch = rows.map((row) => key === 'reports' ? mapAdminReport(row, targets) : mapSupportRecord(key, row));
    const merged = window.SISEON_ADMIN_OPERATIONS.appendUniqueById(current, batch);
    adminOperations[key] = merged;
    state.loadedRows = merged.length;
    state.hasMoreOlder = Number.isFinite(count) ? count > rows.length : rows.length > 0;
    state.totalRows = Math.max(Number.isFinite(state.totalRows) ? state.totalRows : 0, merged.length);
    if (!state.hasMoreOlder) {
      const sourceLabel = key === 'reports' ? '신고' : key === 'inquiries' ? '문의' : '제휴';
      adminOperations.truncatedSources = (adminOperations.truncatedSources || []).filter((source) => source !== sourceLabel);
    }
  } catch (error) {
    state.loadOlderError = `기록을 더 불러오지 못했습니다. 연결과 권한을 확인해 주세요.`;
    console.warn('관리자 과거 문의 페이지 조회 실패:', error.message);
  } finally {
    state.loadingOlder = false;
    renderAdminPage(currentAdminPage);
  }
}

function rerenderAdminList(key) {
  const form = key === 'announcements' ? document.querySelector('#announcementEditor') : null;
  const savedFormState = form ? [...form.elements].filter((element) => element.name).map((element) => ({ name: element.name, value: element.value, checked: element.type === 'checkbox' ? element.checked : undefined })) : [];
  renderAdminPage(currentAdminPage);
  if (!savedFormState.length) return;
  const replacementForm = document.querySelector('#announcementEditor');
  for (const saved of savedFormState) {
    const element = replacementForm?.elements.namedItem(saved.name);
    if (!element) continue;
    element.value = saved.value;
    if (saved.checked !== undefined) element.checked = saved.checked;
  }
}

function ensureMemberPage(query, status, page) {
  const expiryReady = adminOperations.suspensionExpirySchemaReady !== false;
  const key = JSON.stringify([query, status, page, expiryReady]);
  if (memberPageState.key === key) return;
  clearTimeout(memberPageState.timer);
  const version = ++memberPageState.version;
  Object.assign(memberPageState, { key, rows: [], total: 0, loading: true, error: '' });
  memberPageState.timer = setTimeout(async () => {
    try {
      const result = await window.SISEON_ADMIN_OPERATIONS.loadAdminMemberPage(memberAuth, { query, status, page, pageSize: adminListPageSize, expiryReady });
      if (version !== memberPageState.version) return;
      const lastPage = Math.max(1, Math.ceil(result.count / adminListPageSize));
      if (page > lastPage) {
        adminListViews.members.page = lastPage;
        invalidateMemberPage();
        if (isVerifiedAdmin && currentAdminPage === 'members') renderMembersTable();
        return;
      } else {
        memberPageState.rows = result.data.map(row => mapAdminMember(row, expiryReady, adminOperations.reportTargetsIncomplete ? null : adminOperations.reports.filter(report => report.memberId === row.user_id).length));
        memberPageState.total = result.count;
      }
    } catch {
      if (version !== memberPageState.version) return;
      memberPageState.error = '회원 목록을 불러오지 못했습니다. 연결과 권한을 확인한 뒤 다시 시도해 주세요.';
    }
    if (version !== memberPageState.version) return;
    memberPageState.loading = false;
    if (isVerifiedAdmin && currentAdminPage === 'members') renderMembersTable();
  }, query ? 250 : 0);
}

function renderMembersTable() {
  const body = document.querySelector('#memberTableBody');
  if (!body) return;
  const query = document.querySelector('#memberSearch')?.value.trim().toLowerCase() || adminListViews.members.query;
  const status = document.querySelector('#memberStatusFilter')?.value || adminListViews.members.status;
  adminListViews.members.query = query;
  adminListViews.members.status = status;
  ensureMemberPage(query, status, adminListViews.members.page);
  const view = { rows: memberPageState.rows, total: memberPageState.total, page: adminListViews.members.page, pageCount: Math.max(1, Math.ceil(memberPageState.total / adminListPageSize)) };
  if (memberPageState.loading || memberPageState.error) {
    body.innerHTML = `<tr><td colspan="6" class="table-empty" role="status">${memberPageState.loading ? '회원 목록을 불러오는 중입니다.' : escapeAdminHtml(memberPageState.error) + ' <button type="button" data-retry-member-page>다시 시도</button>'}</td></tr>`;
    const pagination = document.querySelector('#memberPagination');
    if (pagination) pagination.innerHTML = '';
    return;
  }
  body.innerHTML = view.rows.map((member) => {
    const blocked=member.status==='7일 정지'||member.status==='정지(기한 미설정)';
    const good=member.status==='정상'||member.status==='정지 기간 만료';
    const canRestore=['7일 정지','정지 기간 만료','정지(기한 미설정)'].includes(member.status);
    const statusDetail=member.suspendedUntil&&member.status==='7일 정지'?`<small>해제 예정 ${new Date(member.suspendedUntil).toLocaleString('ko-KR')}</small>`:'';
    const expiryReady=adminOperations.suspensionExpirySchemaReady!==false;
    return `<tr><td><strong>${escapeAdminHtml(member.nickname)}</strong><small>${escapeAdminHtml(member.id)}</small></td><td>${escapeAdminHtml(member.joined)}</td><td><span class="admin-status ${good?'status-good':blocked?'status-blocked':'status-warn'}">${escapeAdminHtml(member.status)}</span>${statusDetail}</td><td>${member.reports === null ? '확인 불가' : member.reports + '건'}</td><td><select class="member-role-select" data-member-role="${escapeAdminHtml(member.id)}" aria-label="${escapeAdminHtml(member.nickname)} 권한"><option ${!member.role || member.role === '일반 회원' ? 'selected' : ''}>일반 회원</option><option ${member.role === '신뢰 회원' ? 'selected' : ''}>신뢰 회원</option></select></td><td class="row-actions"><button data-admin-action="warn-member" data-id="${member.id}">경고</button><button data-admin-action="suspend-member" data-id="${member.id}" ${expiryReady?'':'disabled title="데이터베이스 적용 후 사용할 수 있습니다"'}>7일 정지</button>${canRestore ? `<button data-admin-action="restore-member" data-id="${member.id}">정지 해제</button>` : ''}</td></tr>`;
  }).join('') || '<tr><td colspan="6" class="table-empty">검색 결과가 없습니다.</td></tr>';
  const pagination = document.querySelector('#memberPagination');
  if (pagination) pagination.innerHTML = adminListPaginationMarkup('members', view, '회원 목록');
}

function renderAdminPage(page = currentAdminPage) {
  currentAdminPage = page;
  document.querySelectorAll('.admin-nav').forEach((button) => {
    const active = button.dataset.adminPage === page;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  const pollNavCount = document.querySelector('#navPollCount');
  window.SISEON_ADMIN_OPERATIONS.setAdminBadgeCount(pollNavCount, activeIssueIds.length);
  window.SISEON_ADMIN_OPERATIONS.setAdminBadgeCount(document.querySelector('#navPendingCount'), editorialState.pending.length);
  updateAdminQueueBadges();
  const content = document.querySelector('#adminPageContent');
  if (adminOperations.loadError) {
    document.querySelectorAll('.admin-nav .nav-alert,.admin-nav b').forEach((badge)=>{badge.textContent='!';badge.setAttribute('aria-label','목록을 불러오지 못했습니다');});
    document.querySelector('#adminReviewWorkflow').classList.add('hidden');
    content.classList.remove('hidden');
    content.innerHTML = `<section class="admin-card admin-load-error" role="alert"><h1>운영 데이터를 불러오지 못했습니다</h1><p>${escapeAdminHtml(adminOperations.loadError)}</p><p>목록을 확인할 수 없을 때는 기존 데이터를 잘못 변경하지 않도록 관리자 조치를 잠시 막았습니다.</p><button class="primary-button" id="retryAdminLoad" type="button">다시 불러오기</button></section>`;
    return;
  }
  if (page === 'reviews') { renderReviewQueue(); return; }
  document.querySelector('#adminReviewWorkflow').classList.add('hidden');
  content.classList.remove('hidden');
  if (page === 'withdrawals') { renderWithdrawals(content); return; }
  const latestAudit = [...adminOperations.audit].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 5);
  const auditRows = (entries) => entries.length ? entries.map((entry) => `<div class="activity-row"><span class="activity-dot"></span><div><strong>${escapeAdminHtml(entry.action)} · ${escapeAdminHtml(entry.target)}</strong><small>${escapeAdminHtml(entry.operator || '운영 편집')} · ${new Date(entry.at).toLocaleString('ko-KR')}${entry.reason ? ` · ${escapeAdminHtml(entry.reason)}` : ''}</small></div></div>`).join('') : '<p class="table-empty">아직 운영 기록이 없습니다.</p>';
  const header = (eyebrow, title, description, action = '') => `<div class="admin-page-heading"><div><span class="section-kicker">${eyebrow}</span><h1>${title}</h1><p>${description}</p></div>${action}</div>`;
  if (page === 'content-automation') {
    const issueId = history.state?.promoIssueId;
    const issue = issueId && getIssueData(issueId);
    if (!issue) { renderAdminPage('polls'); return; }
    content.innerHTML = `<button class="table-action" type="button" data-admin-page="polls">← 투표 관리</button>
      ${header('PROMOTION', escapeAdminHtml(issue.title), '이 안건의 채널별 초안, 예약과 발행 결과를 확인합니다.', `<div class="poll-promo-actions"><button class="primary-button" type="button" data-poll-promo="${escapeAdminHtml(issueId)}">새 홍보 초안 만들기</button> <button class="primary-button" type="button" data-poll-naver-draft="${escapeAdminHtml(issueId)}">네이버 블로그 초안 만들기</button></div>`)}
      <section class="admin-card"><div id="contentAutomationRoot" data-issue-id="${escapeAdminHtml(issueId)}"><p>홍보 기록을 불러오는 중입니다.</p></div></section>`;
    window.SISEON_CONTENT_AUTOMATION?.loadContents();
    return;
  } else if (page === 'api-settings') {
    content.innerHTML = `${header('API & CHANNEL SETTINGS', 'API 설정', '사이트 기능과 마케팅 채널 연결을 분리해 관리합니다. 키와 토큰은 서버에 암호화해 보관합니다.')}<section class="admin-card"><div id="apiSettingsRoot"><p>연결 상태를 확인하고 있습니다.</p></div></section>`;
    window.SISEON_CONTENT_AUTOMATION?.renderApiSettings();
    return;
  } else if (page === 'overview') {
    const openReports = adminQueueCounts.reports ?? '—';
    const unanswered = adminQueueCounts.inquiries ?? '—';
    const openPartners = adminQueueCounts.partnerships ?? '—';
    content.innerHTML = `${header('OPERATIONS OVERVIEW', '운영 대시보드', '오늘의 커뮤니티 현황과 우선 처리할 업무를 확인하세요.', '<span class="today-date">Supabase 운영 데이터</span>')}<div class="overview-metrics"><button class="overview-metric" data-admin-page="members"><span>총 회원수</span><strong>${memberTotalCount.toLocaleString('ko-KR')}<small>명</small></strong><em>인증 회원 프로필 집계</em><i>회원 관리 →</i></button><button class="overview-metric" data-admin-page="polls"><span>진행 중인 투표</span><strong>${activeIssueIds.length}<small>건</small></strong><em>30일 운영 · 승인 시 30개 유지</em><i>투표 관리 →</i></button><button class="overview-metric attention" data-admin-page="reviews"><span>검토할 AI 안건</span><strong>${editorialState.pending.length}<small>건</small></strong><em>관리자 승인 전에는 공개되지 않음</em><i>안건 검토 →</i></button><button class="overview-metric" data-admin-page="inquiries"><span>회원 문의 접수</span><strong>${adminListViews.inquiries.totalRows ?? '—'}<small>건</small></strong><em>미답변 ${unanswered}건</em><i>문의 확인 →</i></button><button class="overview-metric" data-admin-page="partnerships"><span>제휴 문의 접수</span><strong>${adminListViews.partnerships.totalRows ?? '—'}<small>건</small></strong><em>미완료 ${openPartners}건</em><i>제휴 검토 →</i></button><button class="overview-metric attention" data-admin-page="reports"><span>미검토 신고</span><strong>${openReports}<small>건</small></strong><em>모욕·혐오 표현 신고 포함</em><i>신고 처리 →</i></button></div><section class="admin-card" data-today-traffic style="margin-top:14px"><div class="admin-card-heading"><h2>오늘 방문자</h2><strong data-visit-total>—</strong></div><p class="admin-footnote">한국 시간 기준 · 익명 브라우저 식별자 기반 추정치입니다. 저장값 초기화나 자동화 호출로 실제 사람 수와 다를 수 있습니다.</p><h3>유입 경로</h3><div class="activity-list" data-visit-paths aria-live="polite">방문 통계를 불러오는 중입니다.</div></section><div class="overview-columns"><section class="admin-card"><div class="admin-card-heading"><div><span class="section-kicker">NEEDS ATTENTION</span><h2>먼저 확인할 업무</h2></div></div><button class="priority-link" data-admin-page="reviews"><span class="priority-mark">✦</span><span><strong>AI 추천 안건 검토</strong><small>${editorialState.pending.length}건 · 출처와 양측 관점을 확인하고 승인</small></span><b>→</b></button><button class="priority-link" data-admin-page="reports"><span class="priority-mark danger">⚑</span><span><strong>회원 신고 검토</strong><small>${openReports}건 · 모욕·혐오·도배 신고 대기</small></span><b>→</b></button><button class="priority-link" data-admin-page="inquiries"><span class="priority-mark">✉</span><span><strong>미답변 문의</strong><small>${unanswered}건 · 접수 순으로 확인</small></span><b>→</b></button><button class="priority-link" data-admin-page="partnerships"><span class="priority-mark">◇</span><span><strong>제휴 문의 확인</strong><small>${openPartners}건 · 협력 제안 검토</small></span><b>→</b></button></section><section class="admin-card"><div class="admin-card-heading"><div><span class="section-kicker">RECENT ACTIVITY</span><h2>최근 운영 기록</h2></div><button data-admin-page="audit">전체 보기 →</button></div><div class="activity-list">${auditRows(latestAudit)}</div></section></div>`;
    void renderTodayTraffic(content.querySelector('[data-today-traffic]'));
  } else if (page === 'reviews') {
    document.querySelector('#adminPageContent').classList.add('hidden');
    renderReviewQueue();
    return;
  } else if (page === 'polls') {
    const activePollRows = activeIssueIds.map((id) => {
      const item = issues[id];
      return `<tr><td><strong>${escapeAdminHtml(item.title)}</strong><small>${formatPollDeadline(item)} 마감 · 진행 중</small></td><td>${escapeAdminHtml(item.category)}</td><td><span class="admin-status status-good">진행 중</span></td><td>${escapeAdminHtml(item.source)}</td><td><div class="row-actions"><button type="button" class="table-action" data-home-pin="${escapeAdminHtml(id)}" ${homePlacement ? '' : 'disabled'}>${!homePlacement ? '대표 설정 확인 필요' : homePlacement.pinned===item.topicUuid ? '메인 고정 해제' : '메인 대표 고정'}</button><button data-poll-promo-manage="${escapeAdminHtml(id)}" class="table-action">홍보 관리</button><button data-poll-management="hide" data-id="${escapeAdminHtml(id)}" class="table-action">임시 숨김</button><button data-poll-management="archive" data-id="${escapeAdminHtml(id)}" class="table-action">지난 투표로 이동</button><button data-poll-management="delete" data-id="${escapeAdminHtml(id)}" class="table-action danger-action" style="color:#a74d3a;border-color:#ead1ca">삭제</button></div><button type="button" class="table-action" data-beta-tally="${escapeAdminHtml(id)}">회원·AI 집계 보기</button><div class="poll-promo-status" role="status" data-beta-tally-result></div><div class="poll-promo-status" data-promo-status="${escapeAdminHtml(id)}">홍보 상태 확인 중</div></td></tr>`;
    }).join('');
    const hiddenPollRows = hiddenTopicsForAdmin.map((item) => {
      const canRestore = Number.isFinite(Date.parse(item.expiresAt || '')) && Date.parse(item.expiresAt) > Date.now();
      const action = canRestore
        ? `<button data-poll-management="restore-hidden" data-id="topic-${escapeAdminHtml(item.id)}" class="table-action">투표 기간 중 공개 복구</button>`
        : '<button class="table-action" disabled>투표 기간 종료 · 검토 필요</button>';
      return `<tr><td><strong>${escapeAdminHtml(item.title)}</strong><small>임시 숨김 · ${item.hiddenAt ? new Date(item.hiddenAt).toLocaleString('ko-KR') : '시간 확인 중'} · 기존 마감 ${item.expiresAt ? new Date(item.expiresAt).toLocaleDateString('ko-KR') : '확인 중'}</small></td><td>${escapeAdminHtml(item.category)}</td><td><span class="admin-status">${canRestore ? '관리자 검토 중' : '투표 기간 종료'}</span></td><td>${escapeAdminHtml(item.source || '출처 확인 필요')}</td><td>${action}</td></tr>`;
    }).join('');
    content.innerHTML = `${header('POLL MANAGEMENT', '투표 관리', `진행 중인 안건 ${activeIssueIds.length}건 · 임시 숨김은 투표와 기존 데이터를 보존하고, 숨김 동안 신규 참여를 막습니다.`)}<div class="table-toolbar"><span>진행 중 <b>${activeIssueIds.length}</b>건</span><input id="pollSearch" placeholder="투표 제목 검색" aria-label="투표 검색" /></div><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>주제</th><th>분야</th><th>상태</th><th>출처</th><th>관리</th></tr></thead><tbody>${activePollRows || '<tr><td colspan="5">진행 중인 투표가 없습니다.</td></tr>'}</tbody></table></div><section class="admin-card" style="margin-top:18px"><div class="admin-card-heading"><div><span class="section-kicker">HIDDEN FOR REVIEW</span><h2>임시 숨김 · 관리자 검토</h2></div><strong>${hiddenTopicsForAdmin.length}</strong></div><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>주제</th><th>분야</th><th>상태</th><th>출처</th><th>관리</th></tr></thead><tbody>${hiddenPollRows || '<tr><td colspan="5">임시 숨김 안건이 없습니다.</td></tr>'}</tbody></table></div><p class="admin-footnote">숨김 중에는 공개 목록과 직접 링크에서 안건을 열 수 없고 신규 투표·토론 작성이 차단됩니다. 기존 투표·토론 데이터와 원래 마감 시각은 유지됩니다. 투표 기간이 끝나면 공개 복구 대신 종료 안건으로 재검토해야 합니다.</p></section><p class="admin-footnote">‘지난 투표로 이동’은 투표를 즉시 종료하고 결과를 보관함에 공개합니다. ‘삭제’는 사용자 화면과 검색용 사이트맵에서 내립니다. 승인된 Supabase 안건의 서버 변경은 운영 기록에 남습니다.</p>`;
    window.SISEON_CONTENT_AUTOMATION?.loadContents();
  } else if (page === 'archive') {
    content.innerHTML = `${header('PAST CONVERSATIONS', '지난 투표 보관함', '종료된 투표의 결과와 토론을 확인합니다. 보관 기간이 지난 투표는 읽기 전용으로 표시됩니다.')}<div class="archive-list admin-archive-list" id="adminArchiveList"></div>`;
    const adminList = document.querySelector('#adminArchiveList');
    const archiveRows = document.querySelector('#archivePageList');
    if (adminList && archiveRows) adminList.replaceChildren(...[...archiveRows.children].map((row) => row.cloneNode(true)));
    if (adminList && !adminList.children.length) adminList.innerHTML = '<div class="community-empty">보관된 투표가 없습니다.</div>';
  } else if (page === 'members') {
    const memberStatuses = ['전체', '정상', '주의', '7일 정지', '정지 기간 만료', '정지(기한 미설정)', '탈퇴'];
    content.innerHTML = `${header('COMMUNITY MEMBERS', '회원 관리', '회원별 신고 이력과 제재 상태를 살펴보고 필요한 조치를 기록합니다.')}<div class="member-summary"><span>회원 <b>${memberTotalCount.toLocaleString('ko-KR')}명</b></span><span>정상 <b>${window.SISEON_ADMIN_OPERATIONS.formatAdminCount(memberStatusCounts.active)}</b></span><span>주의·정지 적용 중 <b>${window.SISEON_ADMIN_OPERATIONS.formatAdminCount(memberStatusCounts.sanctioned)}</b></span></div><div class="table-toolbar"><input id="memberSearch" data-admin-list-search="members" placeholder="닉네임 또는 전체 회원 번호 검색" aria-label="회원 검색" value="${escapeAdminHtml(adminListViews.members.query)}" /><select id="memberStatusFilter" aria-label="회원 상태 필터">${memberStatuses.map((status) => `<option value="${escapeAdminHtml(status)}" ${adminListViews.members.status === status ? 'selected' : ''}>${escapeAdminHtml(status)}</option>`).join('')}</select></div><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>회원</th><th>가입일</th><th>상태</th><th>조회된 신고</th><th>권한</th><th>조치</th></tr></thead><tbody id="memberTableBody"></tbody></table></div><nav id="memberPagination" class="admin-list-pagination" aria-label="회원 목록 페이지 이동"></nav><p class="admin-footnote">${adminOperations.suspensionExpirySchemaReady===false?'7일 정지 기간 설정 기능은 데이터베이스 적용 후 사용할 수 있습니다. 현재 기존 정지 상태의 만료 시각을 확인할 수 없습니다.':'7일 정지는 정지 시각부터 정확히 7일 동안 적용됩니다. 만료 시 자동 해제되며, 과거에 설정된 정지는 만료 시각이 없을 수 있습니다.'} 제재 사유를 남기고 회원 문의를 통해 재검토를 요청할 수 있게 안내하세요.</p>`;
    renderMembersTable();
  } else if (page === 'reports') {
    const reportView = window.SISEON_ADMIN_OPERATIONS.filterAndPaginateRows(adminOperations.reports, { query: adminListViews.reports.query, fields: ['summary', 'reason', 'area', 'nickname', 'postTitle', 'status'], page: adminListViews.reports.page, pageSize: adminListPageSize });
    adminListViews.reports.page = reportView.page;
    content.innerHTML = `${header('SAFETY & MODERATION', '신고·게시글 관리', '신고 맥락을 확인하고 게시글과 회원에 각각 비례한 조치를 적용하세요.')}<div class="moderation-guidance"><strong>검토 기준</strong><span>비판 의견과 인격 모독을 구분하고, 표현의 맥락·반복성·피해 정도를 살핀 뒤 사유를 기록합니다.</span></div>${adminListSearchMarkup('reports', reportView, '신고', '내용·사유·작성자 검색')}<div class="report-list">${reportView.rows.map((report) => {
      const actionable = ['미검토', '검토 중'].includes(report.status);
      const supportedTarget = ['open_talk_post','issue_post'].includes(report.targetType);
      const knownPost = ['공개','숨김','삭제됨'].includes(report.postStatus);
      const postActions = !knownPost ? '<span>게시글 상태를 확인할 수 없습니다. 다시 불러와 주세요.</span>' : report.postStatus !== '공개' ? `<button data-admin-action="restore-post" data-id="${report.id}">게시글 복구</button>` : `<button data-admin-action="hide-post" data-id="${report.id}">게시글 숨김</button><button data-admin-action="delete-post" data-id="${report.id}">삭제 처리</button>`;
      const actions = actionable && supportedTarget ? `<div class="report-actions"><button data-admin-action="dismiss-report" data-id="${report.id}">위반 아님</button>${postActions}${report.memberId ? `<button class="danger-action" data-admin-action="suspend-member" data-id="${escapeAdminHtml(report.memberId)}">회원 제재 검토</button>` : ''}</div>` : !actionable ? '<p class="admin-footnote">처리가 완료된 신고입니다. 게시글 복구가 필요하면 게시글 관리 메뉴를 이용하세요.</p>' : '<p class="admin-footnote">신고 대상을 확인해 주세요.</p>';
      return `<article class="report-card"><div class="report-card-top"><span class="report-reason">${escapeAdminHtml(report.reason)}</span><span class="admin-status ${actionable ? 'status-warn' : 'status-good'}">${escapeAdminHtml(report.status)}</span></div>${report.postTitle ? `<p class="reported-object">신고 대상 글: ${escapeAdminHtml(report.postTitle)}</p>` : ''}<h2>${escapeAdminHtml(report.summary)}</h2><p>${escapeAdminHtml(report.area)} · 작성자 ${escapeAdminHtml(report.nickname)} · 신고 ${report.count}건 · 게시글 ${escapeAdminHtml(report.postStatus)}</p><details class="report-detail"><summary>신고 맥락과 검토 안내</summary><p>신고 원문과 관련 대화, 반복 여부, 대상 회원의 설명 및 기존 운영 기록을 함께 확인하세요. 회원 정보는 필요한 범위에서만 열람하고, 조치 사유와 검토 결과를 운영 기록에 남기세요.</p></details>${actions}</article>`;
    }).join('') || '<div class="community-empty">검색 조건에 맞는 신고가 없습니다.</div>'}</div>${adminListOlderMarkup('reports', '신고')}`;
  } else if (page === 'inquiries' || page === 'partnerships') {
    const isInquiry = page === 'inquiries'; const items = isInquiry ? adminOperations.inquiries : adminOperations.partnerships;
    const inboxState = adminListViews[page];
    const statusItems = items.filter((item) => inboxState.status === '전체' || item.status === inboxState.status);
    const inboxView = window.SISEON_ADMIN_OPERATIONS.filterAndPaginateRows(statusItems, { query: inboxState.query, fields: ['title', 'type', 'sender', 'message', 'reply', 'note', 'status', 'id'], page: inboxState.page, pageSize: adminListPageSize });
    inboxState.page = inboxView.page;
    const statusOptions = (isInquiry ? ['전체', '미답변', '답변 완료', '완료'] : ['전체', '미확인', '검토 중', '답변 상태 확인', '답변 완료', '완료']).map((value) => `<option value="${escapeAdminHtml(value)}" ${inboxState.status === value ? 'selected' : ''}>${escapeAdminHtml(value)}</option>`).join('');
    const totalSupportRows = Number.isFinite(inboxState.totalRows) ? inboxState.totalRows : items.length;
    content.innerHTML = `${header(isInquiry ? 'SUPPORT INBOX' : 'PARTNERSHIPS', isInquiry ? '회원 문의' : '제휴 문의', isInquiry ? '접수 내용을 확인하고 답변 진행 상태를 관리하세요.' : '회원에게 마이페이지 답변을 보내거나 내부 검토 메모를 남기세요.')}<div class="table-toolbar"><span>검색 결과 <b>${inboxView.total}</b>건 · 전체 ${totalSupportRows.toLocaleString('ko-KR')}건</span><input type="search" data-admin-list-search="${page}" aria-label="${isInquiry ? '회원 문의' : '제휴 문의'} 검색" placeholder="제목·분류·보낸 사람 검색" value="${escapeAdminHtml(inboxState.query)}" /><select id="inboxStatusFilter" aria-label="상태 필터">${statusOptions}</select></div><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>접수 내용</th><th>분류</th><th>보낸 사람</th><th>접수 시각</th><th>상태·처리</th></tr></thead><tbody>${inboxView.rows.map((item) => `<tr><td><strong>${escapeAdminHtml(item.title)}</strong><small>접수번호 ${escapeAdminHtml(item.id)}</small><details class="inbox-message"><summary>접수 내용${item.reply || item.note ? ' · 답변/메모 확인' : ' 보기'}</summary><p>${escapeAdminHtml(item.message || '상세 내용이 저장되지 않은 문의입니다. 추가 확인이 필요합니다.')}</p>${item.note ? `<p class="saved-reply"><b>내부 검토 메모</b>${escapeAdminHtml(item.note)}</p>` : ''}${item.reply ? `<p class="saved-reply"><b>운영자 답변</b>${escapeAdminHtml(item.reply)}</p>` : ''}${!isInquiry && !item.memberId ? '<p class="member-caption">기존 비회원 접수라 마이페이지 회신을 전달할 회원 계정이 없습니다.</p>' : ''}</details></td><td>${escapeAdminHtml(item.type)}</td><td>${escapeAdminHtml(item.sender)}</td><td>${escapeAdminHtml(item.received)}</td><td><span class="admin-status status-warn">${escapeAdminHtml(item.status)}</span><div class="row-actions"><button data-admin-action="progress-${page}" data-id="${item.id}">검토 시작</button>${isInquiry ? `<button data-admin-action="reply-inquiries" data-id="${item.id}">답변하기</button>` : `<button data-admin-action="reply-partnerships" data-id="${item.id}" ${item.memberId && item.status !== '완료' ? '' : 'disabled title="회원 계정 연결 또는 문의 재검토가 필요합니다"'}>답변하기</button><button data-admin-action="note-partnerships" data-id="${item.id}">내부 메모</button>`}<button data-admin-action="complete-${page}" data-id="${item.id}">완료 처리</button></div></td></tr>`).join('') || '<tr><td colspan="5" class="table-empty">조건에 맞는 접수가 없습니다.</td></tr>'}</tbody></table></div>${adminListPaginationMarkup(page, inboxView, isInquiry ? '회원 문의' : '제휴 문의')}${adminListOlderMarkup(page, isInquiry ? '회원 문의' : '제휴 문의')}`;
  } else if (page === 'announcements') {
    const edit = adminOperations.announcements.find((item) => item.id === editingAnnouncementId);
    const sortedAnnouncements = [...adminOperations.announcements].sort((a,b) => new Date(b.createdAt)-new Date(a.createdAt));
    const announcementsView = window.SISEON_ADMIN_OPERATIONS.filterAndPaginateRows(sortedAnnouncements, { query: adminListViews.announcements.query, fields: ['title', 'category', 'summary', 'body'], page: adminListViews.announcements.page, pageSize: adminListPageSize });
    adminListViews.announcements.page = announcementsView.page;
    const categories = [...new Set(['운영 원칙','이용 안내','신고와 제재','투표 안내','안전과 개인정보','서비스 소식','서비스 공지',edit?.category].filter(Boolean))];
    content.innerHTML = `${header('PUBLIC INFORMATION', '공지사항 관리', '게시할 공지를 작성하고 사용자 화면 노출과 상단 고정을 관리합니다.')}<div class="admin-announcement-layout"><form class="announcement-editor" id="announcementEditor"><h2>${edit ? '공지 수정' : '새 공지 작성'}</h2><label for="announcementTitle">제목</label><input id="announcementTitle" name="title" maxlength="100" required value="${escapeAdminHtml(edit?.title || '')}" placeholder="공지 제목"/><label for="announcementCategory">분류</label><select id="announcementCategory" name="category">${categories.map(category => `<option ${edit?.category === category ? 'selected' : ''}>${escapeAdminHtml(category)}</option>`).join('')}</select><label for="announcementSummary">목록 요약</label><input id="announcementSummary" name="summary" maxlength="180" required value="${escapeAdminHtml(edit?.summary || '')}" placeholder="목록과 상단 공지에 보일 한 줄 요약"/><label for="announcementBody">본문</label><textarea id="announcementBody" name="body" required placeholder="공지 내용을 입력하세요">${escapeAdminHtml(edit?.body || '')}</textarea><label class="announcement-check"><input type="checkbox" name="pinned" ${edit?.pinned ? 'checked' : ''}/> 상단 공지로 고정</label><div class="announcement-editor-actions"><button class="primary-button" type="submit">${edit ? '수정 저장' : '저장하고 게시'}</button>${edit ? '<button type="button" data-announcement-action="cancel-edit">취소</button>' : ''}</div><p class="admin-footnote">게시된 공지는 사용자 화면 상단 한 줄 공지와 공지 목록에 바로 반영됩니다.</p></form><section class="announcement-admin-list"><h2>등록 공지 ${adminOperations.announcements.length}건</h2>${adminListSearchMarkup('announcements', announcementsView, '공지', '제목·분류·본문 검색')}${announcementsView.rows.map((item) => `<article class="announcement-admin-item"><strong>${escapeAdminHtml(item.title)}</strong><small>${escapeAdminHtml(item.category)} · ${item.published ? '게시 중' : '내림'}${item.pinned ? ' · 상단 고정' : ''}</small><div class="announcement-row-actions"><button data-announcement-action="edit" data-id="${escapeAdminHtml(item.id)}">수정</button><button data-announcement-action="toggle-publish" data-id="${escapeAdminHtml(item.id)}">${item.published ? '게시 내리기' : '게시하기'}</button><button data-announcement-action="toggle-pin" data-id="${escapeAdminHtml(item.id)}">${item.pinned ? '고정 해제' : '상단 고정'}</button><button type="button" class="danger-action" data-announcement-action="delete" data-id="${escapeAdminHtml(item.id)}">삭제</button></div></article>`).join('') || '<p class="table-empty">검색 결과가 없습니다.</p>'}${adminListOlderMarkup('announcements', '공지')}</section></div>`;
  } else if (page === 'topic-suggestions') {
    const pending = adminOperations.topicSuggestions.filter((item) => item.status === '반응 모집 중');
    const qualified = adminOperations.topicSuggestions.filter((item) => item.status === '후보 등록됨');
    const suggestionsView = window.SISEON_ADMIN_OPERATIONS.filterAndPaginateRows(adminOperations.topicSuggestions, { query: adminListViews['topic-suggestions'].query, fields: ['title', 'category', 'rationale', 'forText', 'againstText', 'sender', 'status'], page: adminListViews['topic-suggestions'].page, pageSize: adminListPageSize });
    adminListViews['topic-suggestions'].page = suggestionsView.page;
    content.innerHTML = `${header('COMMUNITY EDITORIAL', '이용자 주제 제안', `반응 모집 ${pending.length}건 · 후보 등록 ${qualified.length}건 · 15일 마감 · 실제 회원 10명 목표`)}<div class="moderation-guidance"><strong>검토 기준</strong><span>제안 후 15일 동안 실제 회원 10명의 반응을 모으면 안건 후보로 등록됩니다. 등록된 후보는 AI 안건 검토에서 편집한 뒤 운영자가 투표 공개일을 정합니다.</span></div>${adminListSearchMarkup('topic-suggestions', suggestionsView, '주제 제안', '제목·설명·제안자 검색')}<div class="topic-admin-list">${suggestionsView.rows.map((item) => `<article class="topic-admin-card"><div class="topic-admin-top"><span class="announcement-category">${escapeAdminHtml(item.category)}</span><span class="admin-status ${item.status === '반응 모집 중' ? 'status-warn' : item.status === '후보 등록됨' || item.status === '투표 등록됨' ? 'status-good' : ''}">${escapeAdminHtml(item.status)}</span></div><h2>${escapeAdminHtml(item.title)}</h2><p>${escapeAdminHtml(item.rationale)}</p><div class="suggestion-balance"><p><b>찬성 관점</b>${escapeAdminHtml(item.forText)}</p><p><b>반대 관점</b>${escapeAdminHtml(item.againstText)}</p></div><small>제안 ${escapeAdminHtml(item.sender || '익명')} · 실제 회원 반응 ${item.interestCount == null ? '집계 확인 필요' : item.interestCount + '명 / 목표 10명'}${item.qualifiedAt ? ' · 안내 기한 ' + new Date(Date.parse(item.qualifiedAt) + 5 * 86400000).toLocaleDateString('ko-KR') : ''} · ${new Date(item.createdAt).toLocaleString('ko-KR')}</small>${item.reviewNote ? `<p>검토 메모: ${escapeAdminHtml(item.reviewNote)}</p>` : ''}${item.candidateId && item.status === '후보 등록됨' ? `<div class="row-actions"><button data-admin-page="reviews">AI 안건 검토 열기</button></div>` : ''}</article>`).join('') || '<div class="community-empty">조건에 맞는 제안이 없습니다.</div>'}</div>${adminListOlderMarkup('topic-suggestions', '주제 제안')}`;
  } else if (page === 'discussion-management') {
    const submittedPosts = adminDiscussionPosts.map(item=>({...item,issueTitle:issues[item.issueId]?.title||'이슈 토론'}));
    const discussionView = window.SISEON_ADMIN_OPERATIONS.filterAndPaginateRows(submittedPosts, { query: adminListViews['discussion-management'].query, fields: ['issueTitle', 'title', 'content', 'author', 'stance', 'kind', 'status'], page: adminListViews['discussion-management'].page, pageSize: adminListPageSize });
    adminListViews['discussion-management'].page = discussionView.page;
    content.innerHTML = `${header('DISCUSSION REVIEW', '이슈 토론 글', '이용자가 작성한 찬반 글·질문·자료·정정 요청을 확인하고 게시 상태를 관리합니다.')}<div class="moderation-guidance"><strong>검토 기준</strong><span>주장 비판은 허용하고 인격 공격·혐오·개인정보 노출은 제한합니다. 신고 여부와 별개로 조치 사유를 기록하고, 숨긴 글은 검토 후 복구할 수 있습니다.</span></div>${adminListSearchMarkup('discussion-management', discussionView, '이슈 토론 글', '안건·제목·본문·작성자 검색')}<div class="topic-admin-list">${discussionView.rows.map((item) => {
      const visibilityAction = window.SISEON_ADMIN_OPERATIONS.adminPostVisibilityAction(item.status);
      const hidden = visibilityAction === 'restore';
      const pendingReport = adminOperations.reports.some((report) => report.issueId === item.issueId && report.postId === item.id && ['미검토', '검토 중'].includes(report.status));
      const kind = ({ opinion: '입장 글', question: '질문', source: '자료', correction: '정정 요청' })[item.kind || 'opinion'];
      const action = pendingReport
        ? '<button data-admin-page="reports">신고 검토로 이동</button>'
        : visibilityAction ? `<button data-discussion-action="${visibilityAction}" data-issue-id="${escapeAdminHtml(item.issueId)}" data-id="${escapeAdminHtml(item.id)}">${hidden ? '게시글 복구' : '게시글 숨김'}</button>` : '<span>게시글 상태 확인 필요</span>';
      return `<article class="topic-admin-card"><div class="topic-admin-top"><span class="announcement-category">${escapeAdminHtml(kind)}</span><span class="admin-status ${hidden ? 'status-warn' : 'status-good'}">${hidden ? '숨김' : '공개'}</span></div><small>${escapeAdminHtml(item.issueTitle)} · ${escapeAdminHtml(item.stance)} · ${escapeAdminHtml(item.author || '참여자')} · ${new Date(item.createdAt || Date.now()).toLocaleString('ko-KR')}</small><h2>${escapeAdminHtml(item.title)}</h2><p>${escapeAdminHtml(item.content)}</p><div class="row-actions">${action}</div></article>`;
    }).join('') || '<div class="community-empty">조건에 맞는 이슈 토론 글이 없습니다.</div>'}</div>${adminListOlderMarkup('discussion-management', '이슈 토론 글')}`;
  } else if (page === 'open-talk') {
    const posts = [...adminOperations.openTalkPosts].sort((a,b) => new Date(b.createdAt)-new Date(a.createdAt));
    const openTalkView = window.SISEON_ADMIN_OPERATIONS.filterAndPaginateRows(posts, { query: adminListViews['open-talk'].query, fields: ['category', 'title', 'body', 'author', 'status'], page: adminListViews['open-talk'].page, pageSize: adminListPageSize });
    adminListViews['open-talk'].page = openTalkView.page;
    content.innerHTML = `${header('COMMUNITY MODERATION', '자유게시판 관리', '공개 상태와 신고 내역을 살펴보고 게시물 조치를 관리합니다.')}<div class="moderation-guidance"><strong>운영 기준</strong><span>이용자 투표로 제재하지 않습니다. 신고 맥락을 확인하고, 같은 기준으로 게시물 숨김·복구 여부를 결정합니다.</span></div>${adminListSearchMarkup('open-talk', openTalkView, '자유게시판', '제목·본문·작성자 검색')}<div class="topic-admin-list">${openTalkView.rows.map((item) => {
      const commentsAvailable = Array.isArray(item.comments);
      const comments = commentsAvailable
        ? item.comments.map((comment) => `<p><b>${escapeAdminHtml(comment.author)}</b> ${escapeAdminHtml(comment.text)}</p>`).join('') || '<p>등록된 댓글이 없습니다.</p>'
        : '<p role="status">댓글을 불러와 확인해 주세요.</p>';
      const commentCount = commentsAvailable ? `불러온 댓글 ${item.comments.length}개` : '댓글 수 확인 전';
      const commentMore = !commentsAvailable || item.commentsHasMore || item.commentsError
        ? `<button type="button" data-admin-talk-comments="${escapeAdminHtml(item.id)}" ${item.commentsLoading?'disabled':''}>${item.commentsLoading?'불러오는 중…':'댓글 더 불러오기'}</button>` : '';
      const reportCount = adminOperations.reports.filter((report) => report.issueId === 'open-talk' && report.postId === item.id).length;
      const pendingReport = adminOperations.reports.some((report) => report.issueId === 'open-talk' && report.postId === item.id && ['미검토', '검토 중'].includes(report.status));
      const action = pendingReport
        ? '<button data-admin-page="reports">신고 검토로 이동</button>'
        : `<button data-open-talk-action="${item.status === '공개' ? 'hide' : 'restore'}" data-id="${escapeAdminHtml(item.id)}">${item.status === '공개' ? '게시글 숨김' : '게시글 복구'}</button>`;
      return `<article class="topic-admin-card"><div class="topic-admin-top"><span class="announcement-category">${escapeAdminHtml(item.category)}</span><span class="admin-status ${item.status === '공개' ? 'status-good' : 'status-warn'}">${escapeAdminHtml(item.status)}</span></div><h2>${escapeAdminHtml(item.title)}</h2><p>${escapeAdminHtml(item.body)}</p><small>${escapeAdminHtml(item.author)} · ${new Date(item.createdAt).toLocaleString('ko-KR')} · ${commentCount} · 신고 ${reportCount}건</small><details class="report-detail" ${item.commentsExpanded ? 'open' : ''}><summary>댓글 확인</summary>${comments}${item.commentsError ? `<p role="alert">${escapeAdminHtml(item.commentsError)}</p>` : ''}${commentMore}</details><div class="row-actions">${action}<button data-admin-page="reports">신고함 보기</button></div></article>`;
    }).join('') || '<div class="community-empty">조건에 맞는 자유토론 글이 없습니다.</div>'}</div>${adminListOlderMarkup('open-talk', '자유게시판')}`;
  } else {
    const auditEntries = adminOperations.audit;
    const auditView = window.SISEON_ADMIN_OPERATIONS.filterAndPaginateRows(auditEntries, { query: adminListViews.audit.query, fields: ['action', 'target', 'reason', 'operator'], page: adminListViews.audit.page, pageSize: adminListPageSize });
    adminListViews.audit.page = auditView.page;
    const auditWarnings = [adminOperations.auditWriteError, adminOperations.auditError].filter(Boolean).join(' · ');
    content.innerHTML = `${header('AUDIT LOG', '운영 기록', '회원·커뮤니티 기록과 안건 운영 기록을 최신순으로 조회합니다. 이전 기록은 추가로 불러올 수 있습니다.')}<div class="audit-filters"><span>${auditWarnings || `불러온 기록 ${auditEntries.length}건`}</span>${adminOperations.auditWriteError ? '<button id="acknowledgeAuditWriteError" type="button">운영 기록 확인 완료</button>' : ''}<button id="exportAuditButton" ${adminOperations.auditError || adminOperations.auditWriteError ? 'disabled' : ''}>불러온 기록 내려받기</button></div>${adminListSearchMarkup('audit', auditView, '운영 기록', '작업·대상·사유 검색')}<div class="audit-list">${auditView.rows.length ? auditRows(auditView.rows) : `<p class="table-empty">${adminOperations.auditError ? '운영 기록을 불러오지 못했습니다. 새로고침 후 다시 확인해 주세요.' : auditEntries.length ? '검색 결과가 없습니다.' : '운영 기록이 없습니다.'}</p>`}</div>${adminListOlderMarkup('audit', '운영 기록')}`;
  }
  if(adminOperations.truncatedSources?.length){
    const warning=document.createElement('p');
    warning.className='admin-data-warning';
    warning.setAttribute('role','status');
    warning.textContent=`일부 목록은 안전 조회 한도에 따라 오래된 항목이 생략됐을 수 있습니다: ${adminOperations.truncatedSources.join(', ')}.`;
    content.prepend(warning);
  }
}

const adminActionDialog = document.querySelector('#adminActionDialog');
const adminActionDialogForm = document.querySelector('#adminActionDialogForm');
const adminActionDialogText = document.querySelector('#adminActionDialogText');
let finishAdminActionDialog = null;

function requestAdminActionInput({title,message,initialValue='',confirmLabel='저장',confirmOnly=false}) {
  if (!adminActionDialog || !adminActionDialogForm || !adminActionDialogText) return Promise.resolve(null);
  if (finishAdminActionDialog) { finishAdminActionDialog(null); finishAdminActionDialog = null; }
  return new Promise((resolve) => {
    finishAdminActionDialog = resolve;
    document.querySelector('#adminActionDialogTitle').textContent = title;
    document.querySelector('#adminActionDialogMessage').textContent = message;
    document.querySelector('#adminActionDialogLabel').hidden = confirmOnly;
    adminActionDialogText.hidden = confirmOnly;
    adminActionDialogText.required = !confirmOnly;
    adminActionDialogText.value = initialValue;
    document.querySelector('#adminActionDialogConfirm').textContent = confirmLabel;
    adminActionDialog.dataset.confirmOnly = String(confirmOnly);
    if (!adminActionDialog.open) adminActionDialog.showModal();
    if (!confirmOnly) adminActionDialogText.focus();
  });
}

adminActionDialogForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  if (adminActionDialog.dataset.confirmOnly !== 'true' && !adminActionDialogText.value.trim()) {
    adminActionDialogText.focus();
    return;
  }
  const result = adminActionDialog.dataset.confirmOnly === 'true' ? true : adminActionDialogText.value;
  const resolve = finishAdminActionDialog;
  finishAdminActionDialog = null;
  adminActionDialog.close('confirm');
  resolve?.(result);
});
document.querySelector('#adminActionDialogCancel')?.addEventListener('click', () => {
  const resolve = finishAdminActionDialog;
  finishAdminActionDialog = null;
  adminActionDialog.close('cancel');
  resolve?.(null);
});
adminActionDialog?.addEventListener('cancel', () => {
  const resolve = finishAdminActionDialog;
  finishAdminActionDialog = null;
  queueMicrotask(() => resolve?.(null));
});

function saveCurrentDraft() {
  if (!editorialState.pending.length) return null;
  const draft = currentDraftFromForm();
  const selectedIndex = editorialState.pending.findIndex((item) => item.id === activeDraftId);
  editorialState.pending[selectedIndex < 0 ? 0 : selectedIndex] = draft;
  saveEditorialState();
  updateAdminPreview();
  return draft;
}

function isValidAdminModerationResponse(result,{targetType,targetId,reportId,action}) {
  const nextPostStatus=({ 'hide-post':'hidden','delete-post':'removed','restore-post':'published' })[action]||null;
  const nextReportStatus=reportId?(action==='dismiss-report'?'dismissed':'resolved'):null;
  const expectedAuditAction=({'hide-post':'게시글 숨김','delete-post':'게시글 삭제(복구 가능)','restore-post':'게시글 복구','dismiss-report':'위반 아님 처리'})[action];
  const expectedAuditTarget=`${targetType}:${targetId||reportId||'unknown'}`;
  const audit=result?.audit_entry;
  return result?.report_id===(reportId||null)
    && result?.report_status===nextReportStatus
    && result?.target_type===targetType
    && result?.target_id===(targetId||null)
    && result?.post_status===nextPostStatus
    && audit?.action===expectedAuditAction
    && audit?.target===expectedAuditTarget
    && Number.isFinite(Date.parse(audit?.created_at));
}

async function persistAdminModeration({targetType,targetId,reportId=null,action,reason}) {
  let result,error;
  try {
    ({data:result,error}=await memberAuth.rpc('admin_moderate_post',{p_target_type:targetType,p_target_id:targetId,p_report_id:reportId,p_action:action,p_reason:reason}));
  } catch {
    throw new Error('연결이 끊겨 저장 결과를 확인할 수 없습니다. 새로고침 후 게시글·신고 상태와 운영 기록을 확인해 주세요.');
  }
  if(error)throw new Error(`게시글 조치를 저장하지 못했습니다: ${error.message||'권한이나 대상 상태를 확인해 주세요.'}`);
  if(!isValidAdminModerationResponse(result,{targetType,targetId,reportId,action})){
    throw new Error('저장 결과를 확인할 수 없습니다. 새로고침 후 게시글·신고 상태와 운영 기록을 확인해 주세요.');
  }
  return result;
}

function commitAdminModerationAudit(result) {
  const entry=result.audit_entry;
  adminOperations.audit.unshift({action:entry.action,target:entry.target,reason:entry.reason||'',at:entry.created_at,operator:'운영 관리자'});
  adminOperations.audit=adminOperations.audit.slice(0,2000);
}

async function persistAdminMemberModeration({memberId,action,reason,trustLevel=null}) {
  let result,error;
  try {
    ({data:result,error}=await memberAuth.rpc('admin_moderate_member',{p_member_id:memberId,p_action:action,p_reason:reason,p_trust_level:trustLevel}));
  } catch {
    throw new Error('연결이 끊겨 회원 조치와 운영 기록의 저장 결과를 확인할 수 없습니다. 새로고침 후 상태와 운영 기록을 확인해 주세요.');
  }
  const expectedStatus=({'warn-member':'warned','suspend-member':'suspended','restore-member':'active'})[action];
  const expectedTrustLevel=action==='change-role'?trustLevel:null;
  const expectedAuditAction=({'warn-member':'회원 경고','suspend-member':'회원 7일 정지','restore-member':'회원 정지 해제','change-role':'회원 권한 변경'})[action];
  const audit=result?.audit_entry;
  if(error)throw new Error(`회원 조치를 저장하지 못했습니다: ${error.message||'권한이나 대상 상태를 확인해 주세요.'}`);
  if(result?.member_id!==memberId||(expectedStatus&&result?.status!==expectedStatus)||(action==='suspend-member'&&!result?.suspended_until)||(action==='restore-member'&&result?.suspended_until)||(action==='change-role'&&result?.trust_level!==expectedTrustLevel)||audit?.action!==expectedAuditAction||audit.target!==memberId||audit.reason!==reason.trim()||!Number.isFinite(Date.parse(audit.created_at))){
    throw new Error('회원 조치와 운영 기록의 저장 결과를 확인할 수 없습니다. 새로고침 후 다시 확인해 주세요.');
  }
  return result;
}

async function commitAdminMemberModeration(result) {
  const member=findAdminMember(result.member_id);
  if(member){
    member.status=({active:'정상',warned:'주의',suspended:result.suspended_until&&Date.parse(result.suspended_until)>Date.now()?'7일 정지':'정지 기간 만료'})[result.status]||member.status;
    member.suspendedUntil=result.suspended_until;
    member.role=result.trust_level==='trusted'?'신뢰 회원':'일반 회원';
  }
  commitAdminModerationAudit(result);
  invalidateMemberPage();
  await refreshMemberStatusCounts(adminOperations.suspensionExpirySchemaReady);
}

async function handleAdminAction(action, id) {
  if (action === 'warn-member' || action === 'suspend-member') {
    if(action==='suspend-member'&&adminOperations.suspensionExpirySchemaReady===false){showUserActionToast('7일 정지 기간 설정 기능은 데이터베이스 적용 후 사용할 수 있습니다.');return;}
    const member = await resolveAdminMember(id);
    if (!member) return;
    const activeSuspension=['7일 정지','정지(기한 미설정)'].includes(member.status);
    const effectNote=action==='warn-member'&&activeSuspension
      ? ' 현재 이용 정지가 즉시 해제되고 경고 상태로 변경됩니다.'
      : action==='suspend-member'&&member.status==='7일 정지'
        ? ' 기존 종료 시각을 갱신해 지금부터 7일 뒤에 해제됩니다.'
        : '';
    const reason = await requestAdminActionInput({title:action === 'warn-member' ? '회원 경고' : '회원 이용 정지',message:`${member.nickname} 회원 ${action === 'warn-member' ? '경고' : '7일 이용 정지'} 사유를 기록해 주세요.${effectNote}`,confirmLabel:'사유 저장'});
    if (!reason?.trim()) return;
    let result;
    try {
      result=await persistAdminMemberModeration({memberId:member.id,action,reason:reason.trim()});
    } catch(error) { showUserActionToast(error.message);return; }
    await commitAdminMemberModeration(result);
  } else if (action === 'restore-member') {
    const member = await resolveAdminMember(id);
    if (!member) return;
    const reason=await requestAdminActionInput({title:'회원 이용 정지 해제',message:`${member.nickname} 회원 정지 해제 사유를 남겨 주세요.`,confirmLabel:'정지 해제'});
    if(!reason?.trim())return;
    let result;
    try {
      result=await persistAdminMemberModeration({memberId:member.id,action:'restore-member',reason:reason.trim()});
    } catch(error) { showUserActionToast(error.message);return; }
    await commitAdminMemberModeration(result);
  } else if (['hide-post', 'delete-post', 'restore-post', 'dismiss-report'].includes(action)) {
    const report = adminOperations.reports.find((item) => item.id === id);
    if (!report) return;
    if (!['open_talk_post','issue_post'].includes(report.targetType) || (action !== 'dismiss-report' && !['공개','숨김','삭제됨'].includes(report.postStatus))) {
      showUserActionToast('신고 대상 상태를 확인한 뒤 다시 시도해 주세요.');
      return;
    }
    const actionLabel = action === 'hide-post' ? '게시글 숨김' : action === 'delete-post' ? '게시글 삭제(복구 가능)' : action === 'restore-post' ? '게시글 복구' : '위반 아님 처리';
    const reason = await requestAdminActionInput({title:actionLabel,message:'처리 사유를 운영 기록에 남겨 주세요.',confirmLabel:'처리하기'});
    if (!reason?.trim()) return;
    let moderationResult;
    try { moderationResult=await persistAdminModeration({targetType:report.targetType,targetId:report.postId,reportId:report.id,action,reason:reason.trim()}); }
    catch(error) { showUserActionToast(error.message); return; }
    const postStatusLabel=action==='hide-post'?'숨김':action==='delete-post'?'삭제됨':action==='restore-post'?'공개':null;
    if(postStatusLabel)adminOperations.reports.filter(item=>item.issueId===report.issueId&&item.postId===report.postId).forEach(item=>{item.postStatus=postStatusLabel;});
    report.status=action==='dismiss-report'?'위반 아님':'조치 완료';
    commitAdminModerationAudit(moderationResult);
    if(action!=='dismiss-report'){
      if (report.issueId === 'open-talk') {
        const openTalkPost = adminOperations.openTalkPosts.find((item) => item.id === report.postId);
        if (openTalkPost && action === 'hide-post') openTalkPost.status = '숨김';
        if (openTalkPost && action === 'delete-post') openTalkPost.status = '삭제됨';
        if (openTalkPost && action === 'restore-post') openTalkPost.status = '공개';
      } else if (report.postId) {
        const discussionPost = adminDiscussionPosts.find(item => item.id === report.postId);
        if (discussionPost) discussionPost.status = postStatusLabel;
        adminOperations.hiddenDiscussionPosts = adminOperations.hiddenDiscussionPosts.filter((postId) => postId !== report.postId);
        if (action === 'hide-post' || action === 'delete-post') adminOperations.hiddenDiscussionPosts.push(report.postId);
      }
    }
    showUserActionToast('신고 조치와 운영 기록을 함께 저장했습니다.');
  } else if (action.startsWith('progress-') || action.startsWith('complete-') || action.startsWith('reply-') || action.startsWith('note-')) {
    const collection = action.endsWith('inquiries') ? adminOperations.inquiries : adminOperations.partnerships;
    const item = collection.find((entry) => entry.id === id);
    if (!item) return;
    if (action === 'reply-inquiries') {
      if (!item.memberId) { showUserActionToast('계정과 연결되지 않은 예전 문의는 마이페이지로 답변을 전달할 수 없습니다.'); return; }
      openInquiryReply(item);
      return;
    }
    if (action === 'reply-partnerships') { openPartnershipReply(item); return; }
    const table=action.endsWith('inquiries')?'user_inquiries':'partnership_inquiries';
    if (action.startsWith('note-')) {
      const reply = await requestAdminActionInput({title:'내부 검토 메모',message:'내부 검토 내용을 운영 기록에 남겨 주세요. 문의자에게 공개되지 않습니다.',initialValue:item.note||'',confirmLabel:'저장'});
      if (!reply?.trim()) return;
      const nextReply=reply.trim();
      try {
        await window.SISEON_ADMIN_OPERATIONS.persistBeforeCommit({
          persist:()=>memberAuth.from(table).update({admin_note:nextReply}).eq('id',item.id).select('id').single(),
          commit:()=>{item.note=nextReply;}
        });
      } catch(error) { showUserActionToast(`저장하지 못했습니다. 운영 기록은 변경되지 않았습니다: ${error.message||'연결 오류'}`); return; }
      await logAdminAction('제휴 검토 메모 저장', item.title, `${item.sender} · ${item.id}`);
    } else {
      const nextStatus=action.startsWith('complete-') ? '완료' : (action.endsWith('inquiries') ? (item.answeredAt ? '답변 완료' : '미답변') : (item.repliedAt ? '답변 완료' : '검토 중'));
      const status=action.startsWith('complete-')?'closed':action.endsWith('inquiries')?(item.answeredAt?'answered':'pending'):(item.repliedAt?'answered':'reviewing');
      try {
        await window.SISEON_ADMIN_OPERATIONS.persistBeforeCommit({
          persist:()=>memberAuth.from(table).update({status}).eq('id',item.id).select('id').single(),
          commit:()=>{item.status=nextStatus;}
        });
      } catch(error) { showUserActionToast(`저장하지 못했습니다. 운영 기록은 변경되지 않았습니다: ${error.message||'연결 오류'}`); return; }
      await logAdminAction(action.startsWith('complete-') ? '문의 완료 처리' : '문의 검토 시작', item.title, `${item.sender} · ${item.id}`);
    }
  }
  saveAdminOperations();
  renderAdminPage(currentAdminPage);
}

const adminMobileMenu = document.querySelector('#adminMobileMenu');
const adminSidebar = document.querySelector('#adminSidebar');
function setAdminMobileMenu(open) {
  adminSidebar.classList.toggle('is-open', open);
  adminMobileMenu.setAttribute('aria-expanded', String(open));
  adminMobileMenu.textContent = open ? '관리 메뉴 접기' : '관리 메뉴 펼치기';
}
adminMobileMenu.addEventListener('click', () => setAdminMobileMenu(!adminSidebar.classList.contains('is-open')));
adminSidebar.addEventListener('click', (event) => {
  const button = event.target.closest('[data-admin-page]');
  if (button) {
    pushAppRoute('admin', { adminPage: button.dataset.adminPage });
    renderAdminPage(button.dataset.adminPage);
    if (window.matchMedia('(max-width: 760px)').matches) {
      setAdminMobileMenu(false);
      adminMobileMenu.focus();
    }
  }
});
document.querySelector('#adminPageContent').addEventListener('click', async (event) => {
  const commentButton = event.target.closest('[data-admin-talk-comments]');
  if (commentButton) {
    void loadAdminTalkComments(commentButton.dataset.adminTalkComments);
    return;
  }
  if (event.target.closest('[data-retry-member-page]')) {
    invalidateMemberPage();
    renderMembersTable();
    return;
  }
  const olderButton = event.target.closest('[data-admin-load-older]');
  if (olderButton) {
    if (olderButton.dataset.adminLoadOlder === 'audit') void loadOlderAdminAudit();
    else if (['announcements','open-talk','topic-suggestions','discussion-management'].includes(olderButton.dataset.adminLoadOlder)) void loadOlderAdminCommunity(olderButton.dataset.adminLoadOlder);
    else void loadOlderSupportRecords(olderButton.dataset.adminLoadOlder);
    return;
  }
  const listPageButton = event.target.closest('[data-admin-list-page]');
  if (listPageButton) {
    const key = listPageButton.dataset.adminListPage;
    const state = adminListViews[key];
    if (!state || listPageButton.disabled) return;
    state.page = Number(listPageButton.dataset.pageValue) || 1;
    if (key === 'members') renderMembersTable();
    else rerenderAdminList(key);
    return;
  }
  if (event.target.closest('#retryAdminLoad')) {
    const button=event.target.closest('#retryAdminLoad');
    button.disabled=true;button.textContent='운영 데이터를 다시 불러오는 중…';
    try { await refreshAdminOperations();renderAdminDashboard();renderAdminPage(currentAdminPage); }
    catch(error) { console.error('관리자 데이터 재조회 실패:',error);adminOperations.loadError='운영 데이터를 불러오지 못했습니다. 연결과 권한을 확인한 뒤 다시 시도해 주세요.';renderAdminPage(currentAdminPage);showUserActionToast(`운영 데이터를 불러오지 못했습니다: ${error.message}`); }
    return;
  }
  if (event.target.closest('#acknowledgeAuditWriteError')) {
    try { window.SISEON_ADMIN_OPERATIONS.setAuditWarning(window.sessionStorage, false); } catch {}
    adminOperations.auditWriteError = null;
    renderAdminPage('audit');
    return;
  }
  const pin=event.target.closest('[data-home-pin]');
  if(pin && homePlacement){
    const topic=issues[pin.dataset.homePin]?.topicUuid;
    if(!topic || pin.disabled)return;
    const previous=homePlacement.pinned||null;
    const next=topic===previous?null:topic;
    if(!confirm(next?'이 안건을 메인 대표로 고정할까요? 기존 고정은 교체됩니다.':'고정을 해제하고 최신 안건을 표시할까요?'))return;
    pin.disabled=true;
    let saved=false;
    try{
      const {error}=await memberAuth.rpc('admin_pin_home',{p_topic:next,p_expected:previous});
      if(error)throw error;
      saved=true;
      const topics=await loadPublishedTopics({retry:true});
      topics.forEach(item=>{issues[item.id]=item;});
      activeIssueIds = activeHomeIds(topics);
      renderPollCards();renderPollBoard();renderEditorialArchives();syncPollCarousel();
      if(currentAdminPage==='polls')renderAdminPage('polls');
      showUserActionToast(homePlacement && (homePlacement.pinned||null)===next?'메인 대표 설정을 저장했습니다.':'저장 후 현재 대표 상태를 확인해 주세요.');
    }catch(error){
      showUserActionToast(saved?'저장됐지만 목록 갱신에 실패했습니다. 새로고침해 주세요.':error.message==='pin_changed'?'다른 관리자가 변경했습니다. 새로고침해 주세요.':'대표 설정에 실패했습니다. 안건 상태와 권한을 확인해 주세요.');
    }finally{pin.disabled=false;}
    return;
  }
  const tallyButton = event.target.closest('[data-beta-tally]');
  if (tallyButton) {
    const target = tallyButton.nextElementSibling;
    const topicId = getPersistedTopicUuid(tallyButton.dataset.betaTally);
    if (!topicId) { target.textContent = '서버에 저장된 투표가 없습니다.'; return; }
    tallyButton.disabled = true;
    target.textContent = '집계를 불러오는 중입니다.';
    try {
      const {data, error} = await memberAuth.rpc('admin_beta_poll_breakdown', { p_topic_id: topicId });
      if (error) throw error;
      target.textContent = data?.length
        ? data.map(row => row.choice + ' · 회원 ' + row.member_votes + '표, AI ' + row.ai_votes + '표').join(' / ')
        : '집계된 표가 없습니다.';
    } catch {
      target.textContent = '집계를 불러오지 못했습니다. 다시 시도해 주세요.';
    } finally {
      tallyButton.disabled = false;
    }
    return;
  }

  const pollManagementButton = event.target.closest('[data-poll-management]');
  if (pollManagementButton) {
    managePollFromAdmin(pollManagementButton.dataset.id, pollManagementButton.dataset.pollManagement, pollManagementButton);
    return;
  }
  const promoManage = event.target.closest('[data-poll-promo-manage]');
  if (promoManage) {
    pushAppRoute('admin', { adminPage:'content-automation', promoIssueId:promoManage.dataset.pollPromoManage });
    renderAdminPage('content-automation');
    return;
  }
  const pollPromoButton = event.target.closest('[data-poll-promo], [data-poll-naver-draft]');
  if (pollPromoButton) {
    const naverOnly = pollPromoButton.hasAttribute('data-poll-naver-draft');
    const issueId = naverOnly ? pollPromoButton.dataset.pollNaverDraft : pollPromoButton.dataset.pollPromo;
    const issue = issues[issueId];
    if (!issue) return;
    const automation = window.SISEON_CONTENT_AUTOMATION;
    if (!automation) { window.alert('콘텐츠 자동화 기능을 불러오지 못했습니다. 페이지를 새로고침해 주세요.'); return; }
    pollPromoButton.disabled = true;
    (naverOnly ? Promise.resolve([]) : automation.getIntegrations()).then((rows) => {
      const statuses = new Map(rows.map((row) => [row.provider, row]));
      const providers = [
        ['instagram','인스타그램'], ['facebook','Facebook']
      ];
      const options = providers.map(([key,label]) => {
        const row = statuses.get(key); const active = row?.status === 'connected';
        return `<label class="promo-platform-choice ${active ? '' : 'inactive'}"><input type="checkbox" name="platform" value="${key}" ${active ? 'checked' : 'disabled'}><span class="connection-light ${active ? 'is-on' : 'is-off'}"></span>${label}<small>${active ? escapeAdminHtml(row.accountLabel || '연결됨') : 'API 설정에서 연결 필요'}</small></label>`;
      }).join('');
      const dialog = document.createElement('dialog'); dialog.className = 'promo-compose-dialog';
      dialog.innerHTML = `<form method="dialog" class="promo-dialog-close"><button aria-label="닫기">×</button></form><h2>${naverOnly ? '네이버 블로그 초안 만들기' : '투표 홍보 콘텐츠 만들기'}</h2><p>${escapeAdminHtml(issue.title)}</p><form id="pollPromoForm">${naverOnly ? '<p class="admin-footnote">글과 사진 세 장을 생성합니다. 네이버 블로그 편집기에 본문을 붙여넣고 사진을 표시된 위치에 추가해 직접 발행하세요.</p>' : `<span class="section-kicker">게시할 채널</span><div class="promo-platform-list">${options}</div><label>카드 장수 <select name="cardCount">${[3,4,5].map(n => `<option value="${n}" ${n === Math.max(3, Math.min(5, issue.cardImages?.length || 3)) ? 'selected' : ''}>${n}장</option>`).join('')}</select></label><p class="admin-footnote">첫 장은 안건, 가운데는 쟁점, 마지막은 참여 질문으로 구성합니다.</p>`}<div class="promo-dialog-actions"><button type="button" class="table-action" data-promo-cancel>취소</button><button class="primary-button" type="submit">초안 생성 및 검토</button></div></form>`;
      const progressPanel = document.createElement('div');
      progressPanel.className = 'promo-generation-progress';
      progressPanel.hidden = true;
      progressPanel.setAttribute('role', 'status');
      progressPanel.setAttribute('aria-live', 'polite');
      dialog.querySelector('.promo-dialog-actions').before(progressPanel);
      document.body.append(dialog); dialog.showModal();
      dialog.addEventListener('close', () => dialog.remove());
      dialog.querySelector('[data-promo-cancel]')?.addEventListener('click', () => dialog.close());
      dialog.querySelector('#pollPromoForm')?.addEventListener('submit', async (submitEvent) => {
        submitEvent.preventDefault();
        const selected = naverOnly ? ['naver_blog'] : new FormData(submitEvent.currentTarget).getAll('platform');
        const cardCount = Number(new FormData(submitEvent.currentTarget).get('cardCount') || 3);
        if (!selected.length) { window.alert('게시할 채널을 하나 이상 선택해 주세요.'); return; }
        const submit = submitEvent.submitter; submit.disabled = true; submit.textContent = '초안을 만들고 있습니다…';
        progressPanel.hidden = false;
        progressPanel.replaceChildren();
        const progressRows = new Map();
        const providerLabels = {gemini:'Gemini',groq:'Groq',cloudflare:'Cloudflare',openrouter:'OpenRouter',openai:'OpenAI',exaone:'EXAONE'};
        const showProgress = (event) => {
          let row = progressRows.get(event.provider);
          if (!row) {
            row = document.createElement('p');
            progressRows.set(event.provider, row);
            progressPanel.append(row);
          }
          const label = providerLabels[event.provider] || event.provider;
          const states = {started:'생성 중…',failed:'실패',skipped:'건너뜀',succeeded:'생성 완료'};
          row.textContent = label + ' · ' + (states[event.status] || '상태 확인 중') +
            (event.reason ? ' (' + event.reason + ')' : '');
          row.dataset.state = event.status;
        };
        progressPanel.textContent = '서버 요청을 준비하고 있습니다…';
        let receivedProgress = false;
        const onProgress = event => {
          if (!receivedProgress) { progressPanel.replaceChildren(); receivedProgress = true; }
          showProgress(event);
        };
        const facts = (issue.facts || []).map((fact) => `• ${fact}`).join('\n');
        const forView = (issue.forArguments || []).map(([heading,body]) => `${heading}: ${body}`).join('\n');
        const againstView = (issue.againstArguments || []).map(([heading,body]) => `${heading}: ${body}`).join('\n');
        try {
          const result = await automation.generateForPoll({ issueId, title: issue.title, cardCount, cardImages:issue.cardImages || [], summary: `${issue.intro}\n\n확인된 사실\n${facts}`, forView, againstView, sources: issue.sourceUrl ? [issue.sourceUrl] : [] }, selected, () => { submit.textContent = '홍보 이미지를 만들고 있습니다…'; }, onProgress);
          if (result.imageErrors?.length) window.alert('글 초안은 저장했습니다. 이미지는 홍보 관리에서 다시 생성할 수 있습니다.\n' + result.imageErrors.join('\n'));
          dialog.close();
          if (history.state?.promoIssueId !== issueId) pushAppRoute('admin', {adminPage:'content-automation', promoIssueId:issueId});
          renderAdminPage('content-automation');
        } catch (error) { const message = document.createElement('p'); message.dataset.state = 'failed'; message.textContent = error.message || '콘텐츠 초안을 만들지 못했습니다.'; progressPanel.append(message); submit.disabled = false; submit.textContent = '초안 생성 및 검토'; }
      });
    }).catch((error) => window.alert(`연결 상태를 확인하지 못했습니다: ${error.message}`)).finally(() => { pollPromoButton.disabled = false; });
    return;
  }
  const discussionAction = event.target.closest('[data-discussion-action]');
  if (discussionAction) {
    const hidden = discussionAction.dataset.discussionAction === 'hide';
    const postId = discussionAction.dataset.id;
    const post = adminDiscussionPosts.find((item) => item.id === postId);
    if (!post) return;
    if(adminOperations.reports.some((report) => report.issueId === discussionAction.dataset.issueId && report.postId === postId && ['미검토', '검토 중'].includes(report.status))){showUserActionToast('먼저 신고함에서 미처리 신고를 검토해 주세요.');return;}
    const reason = await requestAdminActionInput({title:hidden?'토론 글 숨김':'토론 글 복구',message:'처리 사유를 운영 기록에 남겨 주세요.',confirmLabel:hidden?'숨김 처리':'복구 처리'});
    if (!reason?.trim()) return;
    let result;
    try { result=await persistAdminModeration({targetType:'issue_post',targetId:postId,action:hidden?'hide-post':'restore-post',reason:reason.trim()}); }
    catch(error){showUserActionToast(error.message);return;}
    adminOperations.hiddenDiscussionPosts = adminOperations.hiddenDiscussionPosts.filter((id) => id !== postId);
    if (hidden) adminOperations.hiddenDiscussionPosts.push(postId);
    adminOperations.reports.filter((report) => report.issueId === discussionAction.dataset.issueId && report.postId === postId).forEach((report) => { report.postStatus = hidden ? '숨김' : '공개'; });
    post.status=hidden?'숨김':'공개';
    commitAdminModerationAudit(result);
    saveAdminOperations(); renderAdminPage('discussion-management'); return;
  }
  const topicAction = event.target.closest('[data-topic-action]');
  if (topicAction) {
    const suggestion = adminOperations.topicSuggestions.find((item) => item.id === topicAction.dataset.id);
    if (!suggestion || suggestion.status !== '검토 대기') return;
    if (topicAction.dataset.topicAction === 'send-to-editorial') {
      const draft = { id: `community-${suggestion.id}`, category: suggestion.category, title: suggestion.title, intro: suggestion.rationale, facts: ['이용자 제안 내용입니다. 공개 전 공식 자료와 최신 현황을 확인해 주세요.', '찬반 관점과 출처의 신뢰성을 편집자가 별도로 검토해야 합니다.'], source: suggestion.sourceUrl ? '제안자가 제출한 출처 · 편집자 확인 필요' : '출처 추가 필요', sourceUrl: suggestion.sourceUrl || '', forText: suggestion.forText, againstText: suggestion.againstText };
      const {error}=await memberAuth.from('topic_suggestions').update({status:'approved'}).eq('id',suggestion.id).select('id').single();
      if(error){showUserActionToast(`제안을 편집 검토로 전달하지 못했습니다: ${error.message}`);return;}
      if (!editorialState.pending.some((item) => item.id === draft.id)) editorialState.pending.unshift(draft);
      suggestion.status = '편집 검토 중'; activeDraftId = draft.id; saveEditorialState();
      await logAdminAction('이용자 제안을 편집 검토로 전달', suggestion.title, `관심 ${suggestion.interestCount}명 · 수동 사실 확인 필요`);
      saveAdminOperations(); renderHomeCommunityBoard(); renderAdminPage('reviews'); return;
    }
    const reason = await requestAdminActionInput({title:'제안 반려',message:'반려 사유를 운영 기록에 남겨 주세요.',confirmLabel:'반려 처리'});
    if (!reason?.trim()) return;
    const {error}=await memberAuth.from('topic_suggestions').update({status:'rejected',review_note:reason.trim()}).eq('id',suggestion.id).select('id').single();
    if(error){showUserActionToast(`제안을 반려 처리하지 못했습니다: ${error.message}`);return;}
    suggestion.status = '반려'; suggestion.reviewNote = reason.trim();
    await logAdminAction('이용자 주제 제안 반려', suggestion.title, reason.trim()); saveAdminOperations(); renderHomeCommunityBoard(); renderAdminPage('topic-suggestions'); return;
  }
  const talkAction = event.target.closest('[data-open-talk-action]');
  if (talkAction) {
    const post = adminOperations.openTalkPosts.find((item) => item.id === talkAction.dataset.id);
    if (!post) return;
    const hidden = talkAction.dataset.openTalkAction === 'hide';
    if(adminOperations.reports.some((report) => report.issueId === 'open-talk' && report.postId === post.id && ['미검토', '검토 중'].includes(report.status))){showUserActionToast('먼저 신고함에서 미처리 신고를 검토해 주세요.');return;}
    const reason = await requestAdminActionInput({title:hidden?'자유게시판 게시글 숨김':'자유게시판 게시글 복구',message:'처리 사유를 운영 기록에 남겨 주세요.',confirmLabel:hidden?'숨김 처리':'복구 처리'});
    if (!reason?.trim()) return;
    let result;
    try { result=await persistAdminModeration({targetType:'open_talk_post',targetId:post.id,action:hidden?'hide-post':'restore-post',reason:reason.trim()}); }
    catch(error){showUserActionToast(error.message);return;}
    post.status = hidden ? '숨김' : '공개';
    adminOperations.reports.filter((report) => report.issueId === 'open-talk' && report.postId === post.id).forEach((report) => { report.postStatus = hidden ? '숨김' : '공개'; });
    commitAdminModerationAudit(result);
    saveAdminOperations(); renderAdminPage('open-talk'); renderOpenTalkList(); renderHomeCommunityBoard(); return;
  }
  const announcementAction = event.target.closest('[data-announcement-action]');
  if (announcementAction) {
    if (!isVerifiedAdmin || !memberAuth) return;
    const item = adminOperations.announcements.find(entry => entry.id === announcementAction.dataset.id);
    const action = announcementAction.dataset.announcementAction;
    if (action === 'cancel-edit' || (item && action === 'edit')) {
      editingAnnouncementId = action === 'edit' ? item.id : null;
      renderAdminPage('announcements');
      if (editingAnnouncementId) document.querySelector('#announcementTitle')?.focus();
      return;
    }
    if (!item) return;
    if (action === 'delete' && !await requestAdminActionInput({title:'공지 삭제',message:'삭제한 공지는 복구할 수 없습니다. 삭제할까요?',confirmOnly:true,confirmLabel:'공지 삭제'})) return;
    announcementAction.disabled = true;
    try {
      const rpcAction = action === 'delete' ? 'delete' : action === 'toggle-publish' ? 'toggle-publish' : 'toggle-pin';
      const {data,error} = await memberAuth.rpc('admin_manage_announcement', {
        p_action: rpcAction,
        p_announcement_id: item.id,
        p_expected_updated_at: item.updatedAt,
        p_category: null,
        p_title: null,
        p_summary: null,
        p_body: null,
        p_pinned: null
      });
      if (error) throw error;
      if (!data?.id || !data?.updated_at) throw new Error('저장 결과를 확인할 수 없습니다. 새로고침 후 다시 확인해 주세요.');
      if (action === 'delete') {
        adminOperations.announcements = adminOperations.announcements.filter(entry => entry.id !== item.id);
        if (editingAnnouncementId === item.id) editingAnnouncementId = null;
      } else {
        Object.assign(item,{published:data.published,pinned:data.pinned,updatedAt:data.updated_at});
      }
      renderAnnouncementTicker();
      renderAnnouncementList();
      if (currentAdminPage === 'announcements') renderAdminPage('announcements');
      if (action === 'delete') showUserActionToast('공지를 삭제했습니다.');
    } catch (error) {
      const message=error?.code==='40001'?'다른 관리자가 먼저 변경했습니다. 새로고침 후 다시 시도해 주세요.':error.message;
      showUserActionToast('공지를 변경하지 못했습니다: ' + message);
    } finally {
      announcementAction.disabled = false;
    }
    return;
  }
  const pageButton = event.target.closest('[data-admin-page]');
  if (pageButton) { pushAppRoute('admin', { adminPage: pageButton.dataset.adminPage }); renderAdminPage(pageButton.dataset.adminPage); return; }
  const draftButton = event.target.closest('[data-review-draft]');
  if (draftButton) { activeDraftId = draftButton.dataset.reviewDraft; renderAdminPage('reviews'); return; }
  const actionButton = event.target.closest('[data-admin-action]');
  if (actionButton) { handleAdminAction(actionButton.dataset.adminAction, actionButton.dataset.id); return; }
  const issueButton = event.target.closest('[data-open-issue]');
  if (issueButton) { openIssue(issueButton.dataset.openIssue); return; }
  if (event.target.closest('#exportAuditButton')) {
    const rows = [...editorialState.history.map((entry) => ({ action: `안건 ${entry.status}`, target: entry.title, operator: '운영 관리자', reason: entry.replacedTitle || '', at: entry.at })), ...adminOperations.audit];
    const csv = ['처리,대상,운영자,사유,시각', ...rows.map((row) => [row.action, row.target, row.operator, row.reason, row.at].map(window.SISEON_ADMIN_OPERATIONS.formatAuditCsvCell).join(','))].join('\n');
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' })); link.download = 'siseon-admin-audit.csv'; link.click(); URL.revokeObjectURL(link.href);
  }
});

document.querySelector('#adminPageContent').addEventListener('submit', async (event) => {
  if (event.target.id !== 'announcementEditor') return;
  event.preventDefault();
  if (!isVerifiedAdmin || !memberAuth) return;
  const editor = event.target;
  const submit = editor.querySelector('[type="submit"]');
  if (submit.disabled) return;
  const values = Object.fromEntries(new FormData(event.target).entries());
  const existing = adminOperations.announcements.find((item) => item.id === editingAnnouncementId);
  const payload={category:values.category,title:values.title.trim(),summary:values.summary.trim(),body:values.body.trim(),published:existing?.published??true,pinned:values.pinned==='on'};
  if (!payload.title || !payload.summary || !payload.body) { showUserActionToast('제목, 요약, 본문을 입력해 주세요.'); return; }
  submit.disabled = true;
  let result;
  try {
    result = await memberAuth.rpc('admin_manage_announcement', {
      p_action: existing ? 'update' : 'create',
      p_announcement_id: existing?.id || null,
      p_expected_updated_at: existing?.updatedAt || null,
      p_category: payload.category,
      p_title: payload.title,
      p_summary: payload.summary,
      p_body: payload.body,
      p_pinned: payload.pinned
    });
    if (result.error) throw result.error;
    if (!result.data?.id || !result.data?.created_at || !result.data?.updated_at) throw new Error('저장 결과를 확인할 수 없습니다. 새로고침 후 다시 확인해 주세요.');
  } catch (error) {
    const message=error?.code==='40001'?'다른 관리자가 먼저 수정했습니다. 새로고침 후 다시 시도해 주세요.':error.message;
    showUserActionToast('공지를 저장하지 못했습니다: ' + message);
    return;
  } finally {
    submit.disabled = false;
  }
  const item={id:result.data.id,category:result.data.category,title:result.data.title,summary:result.data.summary,body:result.data.body,published:result.data.published,pinned:result.data.pinned,createdAt:result.data.created_at,updatedAt:result.data.updated_at};
  if (existing) Object.assign(existing,item); else adminOperations.announcements.unshift(item);
  editingAnnouncementId = null; renderAnnouncementTicker(); renderAnnouncementList();
  if (currentAdminPage === 'announcements') renderAdminPage('announcements');
});
document.querySelector('#reviewQueueList').addEventListener('click', (event) => {
  const draftButton = event.target.closest('[data-review-draft]');
  if (!draftButton) return;
  activeDraftId = draftButton.dataset.reviewDraft;
  renderAdminPage('reviews');
});
document.querySelector('#reviewQueueSearch').addEventListener('input', () => {
  reviewQueuePage = 1;
  if (currentAdminPage === 'reviews') rerenderReviewQueuePreservingEditor();
});
document.querySelector('#reviewQueuePagination').addEventListener('click', (event) => {
  const button = event.target.closest('[data-review-queue-page]');
  if (!button || button.disabled) return;
  reviewQueuePage = Number(button.dataset.reviewQueuePage) || 1;
  if (currentAdminPage === 'reviews') rerenderReviewQueuePreservingEditor();
});
document.querySelector('#reviewCategoryFilter').addEventListener('change', (event) => {
  activeReviewCategory = event.target.value || '전체 분야';
  reviewQueuePage = 1;
  const matchingDraft = editorialState.pending.find((draft) => activeReviewCategory === '전체 분야' || draft.category === activeReviewCategory);
  activeDraftId = matchingDraft?.id || null;
  renderAdminPage('reviews');
});
document.querySelector('#adminPageContent').addEventListener('input', (event) => {
  const search = event.target.closest('[data-admin-list-search]');
  if (!search) return;
  const key = search.dataset.adminListSearch;
  const state = adminListViews[key];
  if (!state) return;
  state.query = search.value;
  state.page = 1;
  if (key === 'members') {
    renderMembersTable();
    return;
  }
  const start = search.selectionStart;
  const end = search.selectionEnd;
  rerenderAdminList(key);
  const replacement = document.querySelector(`[data-admin-list-search="${key}"]`);
  if (replacement) {
    replacement.focus({ preventScroll: true });
    if (start !== null && end !== null) replacement.setSelectionRange(start, end);
  }
});
document.querySelector('#adminPageContent').addEventListener('change', async (event) => {
  if (event.target.id === 'memberStatusFilter') { adminListViews.members.status = event.target.value; adminListViews.members.page = 1; renderMembersTable(); }
  if (event.target.matches('[data-member-role]')) {
    const member = findAdminMember(event.target.dataset.memberRole);
    if (!member) return;
    const previousRole = member.role || '일반 회원';
    const nextRole=event.target.value;
    const reason=await requestAdminActionInput({title:'회원 권한 변경',message:`${member.nickname} 회원의 권한을 ${nextRole}으로 변경하는 사유를 남겨 주세요.`,confirmLabel:'권한 저장'});
    if(!reason?.trim()){renderAdminPage('members');return;}
    let result;
    try {
      result=await persistAdminMemberModeration({memberId:member.id,action:'change-role',reason:reason.trim(),trustLevel:nextRole==='신뢰 회원'?'trusted':'member'});
    } catch(error) { showUserActionToast(error.message);renderAdminPage('members');return; }
    await commitAdminMemberModeration(result);
    renderAdminPage('members');
  }
  if (event.target.id === 'inboxStatusFilter') {
    const state = adminListViews[currentAdminPage];
    if (state) { state.status = event.target.value; state.page = 1; renderAdminPage(currentAdminPage); }
  }
});

adminEntryButton.addEventListener('click', showAdminView);
document.addEventListener('click', (event) => {
  if (event.target.closest('[data-open-admin-login]')) {
    event.preventDefault();
    closeSiteMap();
    const dialog = document.querySelector('#adminLoginDialog');
    if (dialog && !dialog.open) dialog.showModal();
  }
  if (event.target.closest('[data-close-admin-login]')) document.querySelector('#adminLoginDialog')?.close();
});
window.addEventListener('siseon-admin-authenticated', () => {
  const wasVerified = isVerifiedAdmin;
  isVerifiedAdmin = true;
  adminEntryButton.classList.remove('hidden');
  const dialog = document.querySelector('#adminLoginDialog');
  const isLoggingIn = Boolean(dialog?.open);
  if (isLoggingIn) dialog.close();
  const requestedAdminRoute = new URLSearchParams(window.location.search).get('view') === 'admin';
  if (isLoggingIn) showAdminView();
  else if (requestedAdminRoute) showAdminView(false);
});
window.addEventListener('siseon-admin-signed-out', () => {
  adminDataRevision++;
  memberCountRefreshVersion++;
  adminQueueCountVersion++;
  isVerifiedAdmin = false;
  invalidateMemberPage();
  adminEntryButton.classList.add('hidden');
  adminView.classList.add('hidden');
  restoreHomeView();
});
document.querySelector('#adminBackButton').addEventListener('click', () => {
  goBackWithinApp();
});
editorialForm.addEventListener('input', updateAdminPreview);
document.querySelector('#rewriteDraftButton').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const status = document.querySelector('#draftStatus');
  const api = window.SISEON_TOPIC_ADMIN;
  if (!activeDraftId || !api?.rewrite) {
    status.textContent = '검토 대기 안건과 관리자 연결을 확인해 주세요.';
    return;
  }
  const draft = currentDraftFromForm();
  const snapshot = JSON.stringify(draft);
  button.disabled = true;
  status.textContent = 'OpenRouter로 같은 안건의 내용을 다시 쓰는 중입니다.';
  try {
    const { revision } = await api.rewrite(draft);
    if (activeDraftId !== draft.id || JSON.stringify(currentDraftFromForm()) !== snapshot) {
      status.textContent = '요청 중 안건이나 입력 내용이 바뀌어 새 문안을 적용하지 않았습니다.';
      return;
    }
    for (const [name, value] of Object.entries(revision)) editorialForm.elements.namedItem(name).value = value;
    updateAdminPreview();
    status.textContent = 'OpenRouter 새 문안을 불러왔습니다. 확인 후 수정 저장을 눌러 주세요.';
  } catch (error) {
    status.textContent = `AI 새로고침 실패: ${error.message}`;
  } finally {
    button.disabled = false;
  }
});

function validateAdminSourceUrl() {
  const sourceUrl = String(editorialForm.elements.namedItem('sourceUrl')?.value || '').trim();
  if (!sourceUrl) return true;
  const field = editorialForm.elements.namedItem('sourceUrl');
  const status = document.querySelector('#draftStatus');
  if (sourceUrl) {
    let valid = false;
    try {
      const url = new URL(sourceUrl);
      const host = url.hostname.toLowerCase().replace(/\.$/, '');
      valid = url.protocol === 'https:' && !url.username && !url.password && host.includes('.') && !host.includes(':') && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) && !/^(?:localhost|.*\.localhost|.*\.local|.*\.internal|.*\.test|(?:.*\.)?bing\.com)$/.test(host);
    } catch { /* Invalid URL. */ }
    if (!valid) {
      status.textContent = '공개 출처의 HTTPS 링크를 확인해 주세요.';
      field?.focus();
      return false;
    }
  }
  return true;
}

document.querySelector('#saveDraftButton').addEventListener('click', async () => {
  if (!validateAdminSourceUrl()) return;
  const draft = saveCurrentDraft();
  if (!draft) return;
  if (!window.SISEON_TOPIC_ADMIN) { document.querySelector('#draftStatus').textContent = 'Supabase 안건 검토 연결을 확인해 주세요.'; return; }
  const saveButton = document.querySelector('#saveDraftButton');
  saveButton.disabled = true;
  document.querySelector('#draftStatus').textContent = '수정 내용을 Supabase에 저장하고 있습니다…';
  try {
    await window.SISEON_TOPIC_ADMIN.save(draft);
    document.querySelector('#draftStatus').textContent = '수정 내용이 Supabase에 저장됐습니다.';
  } catch (error) {
    document.querySelector('#draftStatus').textContent = `저장 실패: ${error.message}`;
    window.alert(`안건 수정 내용을 저장하지 못했습니다.\n\n${error.message}`);
  } finally { saveButton.disabled = false; }
});
document.querySelector('#rejectDraftButton').addEventListener('click', async () => {
  const draft = saveCurrentDraft();
  if (!draft) return;
  if (!window.SISEON_TOPIC_ADMIN) { document.querySelector('#draftStatus').textContent = 'Supabase 안건 검토 연결을 확인해 주세요.'; return; }
  try {
    await window.SISEON_TOPIC_ADMIN.save(draft);
    await window.SISEON_TOPIC_ADMIN.review(draft.id, 'reject', '운영자 반려');
  } catch (error) { document.querySelector('#draftStatus').textContent = `반려 처리 실패: ${error.message}`; return; }
  editorialState.pending = editorialState.pending.filter((item) => item.id !== draft.id);
  editorialState.history.push({ status: '반려', draftId: draft.id, title: draft.title, category: draft.category, at: new Date().toISOString() });
  activeDraftId = editorialState.pending[0]?.id || null;
  saveEditorialState();
  renderAdminDashboard();
});
document.querySelector('#approveDraftButton').addEventListener('click', async (event) => {
  event.preventDefault();
  if (!validateAdminSourceUrl()) return;
  document.querySelector('#draftStatus').textContent = '승인할 내용을 확인하고 있습니다…';
  const draft = currentDraftFromForm();
  const requiredFields = [
    ['카테고리', draft.category], ['투표 제목', draft.title], ['주제 설명', draft.intro],
    ['찬성 관점', draft.forText], ['반대 관점', draft.againstText]
  ];
  const missing = requiredFields.find(([, value]) => !String(value || '').trim());
  const factsValid = draft.facts.length >= 2 && draft.facts.length <= 3;
  if (missing || !factsValid) {
    const reason = missing ? `${missing[0]}을 입력해 주세요.` : '배경을 2~3개 입력해 주세요.';
    document.querySelector('#draftStatus').textContent = `승인 전 확인: ${reason}`;
    window.alert(`안건을 승인하기 전에 확인해 주세요.\n\n${reason}`);
    const focusName = missing ? ({ '카테고리': 'category', '투표 제목': 'title', '주제 설명': 'intro', '찬성 관점': 'forText', '반대 관점': 'againstText' })[missing[0]] : 'facts';
    editorialForm.elements.namedItem(focusName)?.focus();
    return;
  }
  const batchAlternatives = draft.batchId ? editorialState.pending.filter((item) => item.batchId === draft.batchId && item.id !== draft.id) : [];
  if (!window.confirm(`이 안건을 승인해 Supabase 안건 기록에 등록할까요? 같은 생성 묶음에서 선택되지 않은 후보는 별도 이력 없이 삭제됩니다.`)) {
    document.querySelector('#draftStatus').textContent = '승인이 취소됐습니다.';
    return;
  }
  if (!window.SISEON_TOPIC_ADMIN) { document.querySelector('#draftStatus').textContent = 'Supabase 안건 검토 연결을 확인해 주세요.'; return; }
  const approveButton = document.querySelector('#approveDraftButton');
  approveButton.disabled = true;
  document.querySelector('#draftStatus').textContent = 'Supabase에 저장하고 승인하는 중입니다…';
  let scheduledFor = null;
  try {
    await window.SISEON_TOPIC_ADMIN.save(draft);
    const reviewResult = await window.SISEON_TOPIC_ADMIN.review(draft.id, 'approve', '운영자 승인');
    scheduledFor = reviewResult.scheduledFor;
  } catch (error) {
    document.querySelector('#draftStatus').textContent = `승인 실패: ${error.message}`;
    window.alert(`안건 승인이 완료되지 않았습니다.\n\n${error.message}`);
    approveButton.disabled = false;
    return;
  }
  editorialState.history.push({ status: '승인 · 공개 예약', draftId: draft.id, title: draft.title, category: draft.category, at: new Date().toISOString(), scheduledFor });
  editorialState.pending = editorialState.pending.filter((item) => item.id !== draft.id && (!draft.batchId || item.batchId !== draft.batchId));

  activeDraftId = editorialState.pending[0]?.id || null;
  saveEditorialState();
  document.querySelector('#draftStatus').textContent = scheduledFor
    ? `승인 완료 · ${new Date(scheduledFor).toLocaleString('ko-KR')}에 공개됩니다.`
    : '승인 완료 · 공개 예약 시각을 표시하지 못했습니다. Supabase 예약 상태를 확인해 주세요.';
  document.querySelector('#draftStatus').classList.remove('hidden');
  if (scheduledFor) window.alert(`안건 승인과 공개 예약이 완료됐습니다.\n\n공개 예정: ${new Date(scheduledFor).toLocaleString('ko-KR')}`);
  renderEditorialArchives();
  renderAdminDashboard();
});
document.querySelector('#publishDraftNowButton').addEventListener('click', async () => {
  if (!validateAdminSourceUrl()) return;
  const draft = currentDraftFromForm();
  const requiredFields = [
    ['카테고리', draft.category], ['투표 제목', draft.title], ['주제 설명', draft.intro],
    ['찬성 관점', draft.forText], ['반대 관점', draft.againstText]
  ];
  const missing = requiredFields.find(([, value]) => !String(value || '').trim());
  const factsValid = draft.facts.length >= 2 && draft.facts.length <= 3;
  if (missing || !factsValid) {
    const reason = missing ? `${missing[0]}을 입력해 주세요.` : '배경을 2~3개 입력해 주세요.';
    document.querySelector('#draftStatus').textContent = `즉시 등록 전 확인: ${reason}`;
    window.alert(`안건을 즉시 등록하기 전에 확인해 주세요.\n\n${reason}`);
    const focusName = missing ? ({ '카테고리': 'category', '투표 제목': 'title', '주제 설명': 'intro', '찬성 관점': 'forText', '반대 관점': 'againstText' })[missing[0]] : 'facts';
    editorialForm.elements.namedItem(focusName)?.focus();
    return;
  }
  if (!window.SISEON_TOPIC_ADMIN?.publishNow) {
    document.querySelector('#draftStatus').textContent = '즉시 등록 기능을 사용하려면 GitHub와 content-admin 함수를 최신 버전으로 배포해 주세요.';
    return;
  }
  if (!window.confirm(`“${draft.title}” 안건을 지금 공개할까요?\n\n이 후보만 즉시 등록되며, 같은 생성 묶음의 다른 후보는 삭제하거나 미선택 처리하지 않고 검토 대기 상태로 남습니다. 즉시 공개 후 30일이 지나면 보관함으로 이동합니다.`)) {
    document.querySelector('#draftStatus').textContent = '즉시 등록이 취소됐습니다.';
    return;
  }
  const button = document.querySelector('#publishDraftNowButton');
  button.disabled = true;
  document.querySelector('#draftStatus').textContent = '안건을 즉시 공개하는 중입니다…';
  try {
    await window.SISEON_TOPIC_ADMIN.save(draft);
    await window.SISEON_TOPIC_ADMIN.publishNow(draft.id);
    editorialState.history.push({ status: '즉시 등록', draftId: draft.id, title: draft.title, category: draft.category, at: new Date().toISOString() });
    saveEditorialState();
    publishedTopicsPromise = null;
    const topics = await loadPublishedTopics();
    topics.forEach((issue) => { issues[issue.id] = issue; });
    activeIssueIds = activeHomeIds(topics);
    renderPollCards(); renderPollBoard(); renderEditorialArchives(); syncPollCarousel();
    document.querySelector('#draftStatus').textContent = `즉시 등록 완료 · “${draft.title}”이 지금 공개되었습니다. 같은 묶음의 다른 후보는 검토 대기에 남아 있습니다.`;
    document.querySelector('#draftStatus').classList.remove('hidden');
    window.alert(`안건이 즉시 등록되었습니다.\n\n${draft.title}\n\n같은 묶음의 다른 후보는 삭제되지 않았으며, 검토 대기 상태로 남아 있습니다.`);
    renderAdminDashboard();
  } catch (error) {
    document.querySelector('#draftStatus').textContent = `즉시 등록 실패: ${error.message}`;
    window.alert(`안건을 즉시 등록하지 못했습니다.\n\n${error.message}`);
  } finally { button.disabled = false; }
});
document.querySelector('#backButton').addEventListener('click', () => {
  goBackWithinApp();
});
loginButton.addEventListener('click', () => showMemberPage());
document.querySelector('#menuButton').addEventListener('click', () => {
  const panel = document.querySelector('#siteMapPanel');
  const button = document.querySelector('#menuButton');
  const opening = panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !opening);
  button.setAttribute('aria-expanded', String(opening));
  button.setAttribute('aria-label', opening ? '사이트맵 닫기' : '사이트맵 열기');
});
document.querySelector('#siteMapClose').addEventListener('click', closeSiteMap);
document.addEventListener('click', (event) => {
  const inSiteMap = event.target.closest('#siteMapPanel');
  const inMenuButton = event.target.closest('#menuButton');
  const inDesktopDropdown = event.target.closest('.desktop-nav .nav-dropdown');
  if (!inSiteMap && !inMenuButton && !inDesktopDropdown) closeSiteMap();
  if (!inDesktopDropdown) document.querySelectorAll('.desktop-nav .nav-dropdown[open]').forEach((menu) => menu.removeAttribute('open'));
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeSiteMap(); });
document.querySelector('.issue-nav .icon-button').addEventListener('click', openLogin);
document.querySelector('.dialog-close').addEventListener('click', () => { pendingVote = null; pendingMemberAction = null; loginDialog.close(); });
loginDialog.addEventListener('click', (event) => {
  if (event.target === loginDialog) { pendingVote = null; pendingMemberAction = null; loginDialog.close(); }
});
loginDialog.addEventListener('cancel', () => { pendingVote = null; pendingMemberAction = null; });
document.querySelector('#kakaoLoginButton').addEventListener('click', async (event) => {
  if (!memberAuth) {
    document.querySelector('#authDialogMessage').textContent = 'Supabase 설정을 확인할 수 없습니다. 페이지를 새로고침하거나 관리자에게 문의해 주세요.';
    return;
  }
  const button = event.currentTarget;
  const message = document.querySelector('#authDialogMessage');
  button.disabled = true;
  button.textContent = '카카오로 이동 중…';
  message.textContent = '카카오 인증 화면으로 이동합니다.';
  if (pendingVote) sessionStorage.setItem('siseon:pending-auth-vote', pendingVote);
  sessionStorage.setItem('siseon:auth-return-path', stableMemberReturnUrl(window.location.href).href);
  const { error } = await memberAuth.auth.signInWithOAuth({
    provider: 'kakao',
    options: { redirectTo: memberAppRootUrl }
  });
  if (error) {
    button.disabled = false;
    button.textContent = '카카오로 계속하기';
    message.textContent = `로그인을 시작하지 못했습니다: ${error.message}`;
    sessionStorage.removeItem('siseon:pending-auth-vote');
    sessionStorage.removeItem('siseon:auth-return-path');
  }
});
document.querySelector('#nicknameDialogClose').addEventListener('click', () => nicknameDialog.close());
document.querySelector('#nicknameForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = document.querySelector('#memberNickname');
  const message = document.querySelector('#nicknameMessage');
  const button = event.currentTarget.querySelector('[type="submit"]');
  const nickname = input.value.normalize('NFC').trim();
  if ([...nickname].length < 2 || [...nickname].length > 16 || /[\u0000-\u001f\u007f]/.test(nickname)) {
    message.textContent = '닉네임은 공백을 제외하고 2~16자로 입력해 주세요.';
    return;
  }
  if (!memberAuth || !memberSession?.user) {
    message.textContent = '로그인 상태를 확인할 수 없습니다. 카카오 로그인을 다시 해주세요.';
    return;
  }
  button.disabled = true;
  message.textContent = '저장하고 있습니다.';
  const { data, error } = await memberAuth.auth.updateUser({ data: { nickname } });
  button.disabled = false;
  if (error) {
    message.textContent = `닉네임을 저장하지 못했습니다: ${error.message}`;
    return;
  }
  const profileResult=await memberAuth.from('member_profiles').upsert({user_id:data.user.id,nickname},{onConflict:'user_id'});
  if(profileResult.error){message.textContent=`닉네임 프로필 저장 실패: ${profileResult.error.message}`;return;}
  memberSession = { ...memberSession, user: data.user };
  syncMemberAuth(memberSession);
  nicknameDialog.close();
  refreshMemberControls();
  renderCommunityAccess();
  if (activeIssueId) renderVoteState();
  if (isMemberSignedIn() && activeIssueId) resumePendingAuthVote();
  const resumeAction = pendingMemberAction;
  pendingMemberAction = null;
  if (resumeAction) resumeAction();
});
document.querySelector('#postDialogClose').addEventListener('click', () => postDialog.close());
document.querySelector('#postCancel').addEventListener('click', () => postDialog.close());

issueView.addEventListener('click', (event) => {
  const filterButton = event.target.closest('[data-discussion-filter]');
  if (filterButton) { applyDiscussionFilter(filterButton.dataset.discussionFilter); return; }
  const reportButton = event.target.closest('[data-report-post]');
  if (reportButton) {
    if (!isMemberSignedIn()) return openLogin();
    const article = reportButton.closest('.discussion-post');
    pendingReportContext = { issueId: activeIssueId, postId: article.dataset.postId, postTitle: article.dataset.postTitle, author: article.dataset.postAuthor };
    document.querySelector('#reportTargetTitle').textContent = `“${pendingReportContext.postTitle}” · ${pendingReportContext.author}`;
    document.querySelector('#userReportForm').reset();
    document.querySelector('#userReportDialog').showModal();
    return;
  }
  const titleToggle = event.target.closest('.post-title-toggle');
  if (titleToggle) {
    const expanded = titleToggle.closest('.discussion-post').querySelector('.post-expanded');
    const isExpanded = titleToggle.getAttribute('aria-expanded') === 'true';
    titleToggle.setAttribute('aria-expanded', String(!isExpanded));
    expanded.classList.toggle('hidden', isExpanded);
    titleToggle.querySelector('.post-toggle-icon').textContent = isExpanded ? '⌄' : '⌃';
    return;
  }
  const voteButton = event.target.closest('[data-vote]');
  if (voteButton) {
    const priorVote = memberVoteChoices.get(activeIssueId);
    if (activeIssueIsArchived || priorVote === voteButton.dataset.vote || memberVoteChangesUsed.has(activeIssueId)) return;
    pendingVote = voteButton.dataset.vote;
    if (isMemberSignedIn()) castDemoVote(pendingVote);
    else openLogin();
    return;
  }
  if (event.target.closest('#writeButton')) {
    if (!isMemberSignedIn()) return openLogin();
    const choice = memberVoteChoices.get(activeIssueId) || (activeIssueIsArchived ? '판단 보류' : null);
    if (!choice) return;
    const stance = stanceInfo(choice);
    const preview = document.querySelector('#postStancePreview');
    preview.replaceChildren(createOpinionTag(stance));
    postDialog.showModal();
    document.querySelector('#postTitle').focus();
  }
});

issueView.addEventListener('submit', async (event) => {
  const form = event.target.closest('.comment-form');
  if (!form) return;
  event.preventDefault();
  const textarea = form.querySelector('textarea');
  const text = textarea.value.trim();
  if (!text || !activeIssueId || (!activeIssueIsArchived && !memberVoteChoices.get(activeIssueId)) || activeIssueIsReadOnly) return;
  const article = form.closest('.discussion-post');
  const commentList = article.querySelector('.comment-list');
  const comment = { author: getMemberNickname(), text };
  const { data, error } = await memberAuth.from('issue_comments').insert({ post_id: article.dataset.postId, author_id: memberSession.user.id, author_nickname: getMemberNickname(), body: text }).select('id,created_at').single();
  if (error) { showUserActionToast(`댓글을 저장하지 못했습니다: ${error.message}`); return; }
  comment.id = data.id; comment.createdAt = data.created_at;
  const cached = issueCommentsCache.get(activeIssueId) || {};
  (cached[article.dataset.postId] ||= []).push(comment); issueCommentsCache.set(activeIssueId,cached);
  appendCommentElement(commentList, comment);
  const meta = article.querySelector('.discussion-post-meta');
  const commentCount = Number(meta.dataset.commentCount || '0') + 1;
  meta.dataset.commentCount = String(commentCount);
  meta.textContent = `${meta.textContent.split(' · 댓글 ')[0]} · 댓글 ${commentCount}`;
  form.reset();
});

function createOpinionTag(stance) {
  const tag = document.createElement('span');
  tag.className = `tag ${stance.className}`;
  const icon = document.createElement('i');
  icon.className = 'opinion-icon';
  icon.textContent = stance.icon;
  tag.append(icon, document.createTextNode(stance.label));
  return tag;
}

document.querySelector('#postForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const choice = activeIssueId && (memberVoteChoices.get(activeIssueId) || (activeIssueIsArchived ? '판단 보류' : null));
  if (!choice) return postDialog.close();
  const title = document.querySelector('#postTitle').value.trim();
  const content = document.querySelector('#postContent').value.trim();
  if (!title || !content) return;
  const topicId = getPersistedTopicUuid(activeIssueId);
  if (!topicId || !memberSession?.user) { showUserActionToast('안건 데이터 연결을 확인할 수 없습니다.'); return; }
  const payload = { topic_id: topicId, author_id: memberSession.user.id, author_nickname: getMemberNickname(), stance: choice, kind: document.querySelector('#postKind').value, title, body: content };
  const { data, error } = await memberAuth.from('issue_posts').insert(payload).select('id,created_at').single();
  if (error) { showUserActionToast(`게시글을 저장하지 못했습니다: ${error.message}`); return; }
  const post = { id: data.id, stance: choice, kind: payload.kind, title, content, author: getMemberNickname(), createdAt: data.created_at };
  issuePostsCache.set(activeIssueId,[post,...(issuePostsCache.get(activeIssueId)||[])]);
  document.querySelector('#discussionPosts').prepend(createDiscussionPost(post));
  document.querySelector('#postForm').reset();
  postDialog.close();
});

function showUserActionToast(message) {
  const toast = document.querySelector('#userActionToast');
  toast.textContent = message;
  toast.classList.add('visible');
  window.clearTimeout(showUserActionToast.timer);
  showUserActionToast.timer = window.setTimeout(() => toast.classList.remove('visible'), 3200);
}

document.querySelector('#userReportForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pendingReportContext) return;
  const form = event.currentTarget;
  const reason = form.elements.reason.value;
  const details = form.elements.details.value.trim();
  const issue = getIssueData(pendingReportContext.issueId);
  const targetType=pendingReportContext.issueId==='open-talk'?'open_talk_post':'issue_post';
  const {error}=await memberAuth.from('user_reports').insert({reporter_id:memberSession?.user?.id||null,target_type:targetType,target_id:pendingReportContext.postId,reason,details:details||`“${pendingReportContext.postTitle}” 게시글 신고 · ${issue?.title||'자유게시판'}`});
  if(error){showUserActionToast(`신고를 접수하지 못했습니다: ${error.message}`);return;}
  document.querySelector('#userReportDialog').close();
  pendingReportContext = null;
  showUserActionToast('신고가 접수됐습니다. 운영자가 내용을 검토하겠습니다.');
});

let activeContactMode = 'inquiries';
document.querySelector('footer').addEventListener('click', (event) => {
  const contactButton = event.target.closest('[data-user-contact]');
  if (!contactButton) return;
  event.preventDefault();
  activeContactMode = contactButton.dataset.userContact;
  const isPartnership = activeContactMode === 'partnerships';
  if (!isMemberSignedIn()) { openLogin(() => contactButton.click()); return; }
  document.querySelector('#contactDialogTitle').textContent = isPartnership ? '제휴 문의 접수' : '회원 문의 접수';
  document.querySelector('#contactDialogHint').textContent = isPartnership
    ? '로그인 회원 전용 접수입니다. 답변은 마이페이지의 내 제휴 문의에서 확인할 수 있으며 이메일은 발송되지 않습니다.'
    : '로그인 회원 전용 접수입니다. 답변은 마이페이지의 내 문의에서 확인할 수 있으며 이메일은 발송되지 않습니다.';
  document.querySelector('#contactSenderLabel').textContent = isPartnership ? '기관·회사명' : '닉네임';
  document.querySelector('#contactSender').placeholder = isPartnership ? '기관 또는 회사 이름' : '닉네임 또는 담당자명';
  const typeSelect = document.querySelector('#contactType');
  [...typeSelect.options].forEach((option) => { option.hidden = isPartnership ? !['콘텐츠 제휴', '자료 협력', '학술 협력', '기타'].includes(option.value) : ['콘텐츠 제휴', '자료 협력', '학술 협력'].includes(option.value); });
  typeSelect.value = isPartnership ? '콘텐츠 제휴' : '서비스 이용';
  document.querySelector('#contactForm').reset();
  if (!isPartnership) document.querySelector('#contactSender').value = getMemberNickname();
  typeSelect.value = isPartnership ? '콘텐츠 제휴' : '서비스 이용';
  document.querySelector('#contactDialog').showModal();
});

document.querySelector('#contactForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form).entries());
  const isPartnership = activeContactMode === 'partnerships';
  if (!isMemberSignedIn()) { showUserActionToast('로그인 후 문의를 접수해 주세요.'); return; }
  const table=isPartnership?'partnership_inquiries':'user_inquiries';
  const payload=isPartnership?{user_id:memberSession?.user?.id||null,category:values.type,title:values.title.trim(),organization:values.sender.trim(),message:values.message.trim()}:{user_id:memberSession?.user?.id||null,category:values.type,title:values.title.trim(),sender:values.sender.trim(),message:values.message.trim()};
  const {error}=await memberAuth.from(table).insert(payload);
  if(error){showUserActionToast(`접수하지 못했습니다: ${error.message}`);return;}
  document.querySelector('#contactDialog').close();
  form.reset();
  showUserActionToast(isPartnership ? '제휴 문의가 접수됐습니다. 답변은 마이페이지의 내 제휴 문의에서 확인할 수 있습니다.' : '문의가 접수됐습니다. 답변은 마이페이지의 내 문의에서 확인할 수 있습니다.');
  if (!document.querySelector('#memberView').classList.contains('hidden')) renderMemberPage();
});

document.querySelectorAll('[data-close-dialog]').forEach((button) => {
  button.addEventListener('click', () => document.querySelector(`#${button.dataset.closeDialog}`).close());
});

const pollTrack = document.querySelector('#activePollList');
const pollPrevious = document.querySelector('#pollPrevious');
const pollNext = document.querySelector('#pollNext');
const pollPosition = document.querySelector('#pollPosition');

function syncPollCarousel() {
  if (!pollTrack) return;
  const cards = [...pollTrack.querySelectorAll('.poll-card')];
  const gap = Number.parseFloat(getComputedStyle(pollTrack).columnGap) || 0;
  const stride = (cards[0]?.getBoundingClientRect().width || pollTrack.clientWidth) + gap;
  const first = Math.min(cards.length - 1, Math.max(0, Math.round(pollTrack.scrollLeft / stride)));
  const visible = Math.max(1, Math.round((pollTrack.clientWidth + gap) / (stride || 1)));
  pollPrevious.disabled = pollTrack.scrollLeft <= 2;
  pollNext.disabled = pollTrack.scrollLeft + pollTrack.clientWidth >= pollTrack.scrollWidth - 2;
  pollPosition.textContent = cards.length ? `${visible === 1 ? first + 1 : `${first + 1}–${Math.min(first + visible, cards.length)}`} / ${cards.length}` : '';
}

pollPrevious.addEventListener('click', () => pollTrack.scrollBy({ left: -pollTrack.clientWidth, behavior: 'smooth' }));
pollNext.addEventListener('click', () => pollTrack.scrollBy({ left: pollTrack.clientWidth, behavior: 'smooth' }));
pollTrack.addEventListener('scroll', syncPollCarousel, { passive: true });
window.addEventListener('resize', syncPollCarousel);
renderPollCards();
renderEditorialArchives();
renderAnnouncementTicker();
renderHomeCommunityBoard();
renderCommunityAccess();
refreshAnnouncementsFromSupabase(false);
refreshCommunityFromSupabase();
refreshMemberControls();
syncPollCarousel();
const sharedTopicId = new URLSearchParams(window.location.search).get('share');
const initialIssueId = new URLSearchParams(window.location.search).get('issue');
const initialView = new URLSearchParams(window.location.search).get('view');
const rootUrl = new URL(window.location.href);
rootUrl.searchParams.delete('issue'); rootUrl.searchParams.delete('view'); rootUrl.searchParams.delete('notice'); rootUrl.searchParams.delete('share');
const rootLocation = `${rootUrl.pathname}${rootUrl.search}${rootUrl.hash}`;
window.history.replaceState({ siseonRoute: 'home', siseonRoot: true }, '', rootLocation);
window.history.pushState({ siseonRoute: 'home', siseonExitGuard: true }, '', rootLocation);
syncSeoMetadata(null, 'none');
if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(sharedTopicId || '')) showPublicSharedPoll(sharedTopicId);
else if (initialIssueId && getIssueData(initialIssueId)) openIssue(initialIssueId, 'replace');
else if (initialIssueId?.startsWith('topic-')) openIssue(initialIssueId, 'replace').catch(() => restoreHomeView());
else if (initialView === 'poll-board') showPollBoard(false);
else if (initialView === 'archive') showArchiveBoard(false);
else if (initialView === 'open-talk' || initialView === 'suggestions') showCommunitySubpage(initialView, false);
else if (initialView === 'announcements') { pushAppRoute('announcements', {}, true); openAnnouncements(null, false); }
else if (initialView === 'member' || initialView === 'profile') showMemberPage(initialView, false);
else if (['about','principles','privacy'].includes(initialView)) { pushAppRoute(initialView, {}, true); openSiteInfo(initialView, false); }
else if (initialView === 'admin') showAdminView(false);
else restoreHomeView();

loadPublishedTopics().then((topics) => {
  topics.forEach((issue) => { issues[issue.id] = issue; });
  const serverActive = topics.filter((issue) => issue.status === 'approved');
  const serverTitles = new Set(serverActive.map((issue) => issue.title.trim().toLocaleLowerCase('ko-KR')));
  const legacyDuplicateIds = editorialState.approved
    .filter((entry) => serverTitles.has(String(entry.issue?.title || '').trim().toLocaleLowerCase('ko-KR')))
    .map((entry) => entry.id);
  if (legacyDuplicateIds.length) {
    activeIssueIds = activeIssueIds.filter((id) => !legacyDuplicateIds.includes(id));
    editorialState.approved = editorialState.approved.filter((entry) => !legacyDuplicateIds.includes(entry.id));
    saveEditorialState();
  }
  activeIssueIds = serverActive.map((issue) => issue.id).slice(0, 30);
  renderPollCards(); renderPollBoard(); renderEditorialArchives(); syncPollCarousel();
  if (isVerifiedAdmin) renderAdminPage(currentAdminPage);
}).catch((error) => {
  console.warn('공개 안건 동기화 실패:', error.message);
  renderPollCards(); renderPollBoard(); renderEditorialArchives(); syncPollCarousel();
});

const exitConfirmDialog = document.querySelector('#exitConfirmDialog');
document.querySelector('#stayOnSiteButton').addEventListener('click', () => exitConfirmDialog.close());
document.querySelector('#leaveSiteButton').addEventListener('click', () => {
  exitConfirmDialog.close();
  let destination = 'about:blank';
  if (document.referrer) {
    try {
      const previousPage = new URL(document.referrer);
      if (['http:', 'https:'].includes(previousPage.protocol) && previousPage.href !== window.location.href) destination = previousPage.href;
    } catch { /* Use the blank page when the referrer is unavailable or invalid. */ }
  }
  window.location.replace(destination);
});

window.addEventListener('popstate', (event) => {
  const state = event.state || {};
  if (state.siseonRoot && !state.siseonExitGuard) {
    restoreRouteFromHistory(state);
    return;
  }
  restoreRouteFromHistory(state);
});


function showMemberPage(page = 'member', pushHistory = true) {
  closeSiteMap();
  setTopNavActive('member');
  [homeView, issueView, pollBoardView, announcementsView, archiveView, openTalkView, topicSuggestionsView, adminView].forEach(view => view.classList.add('hidden'));
  if (pushHistory) pushAppRoute(page);
  else window.history.replaceState({siseonRoute:page}, '', routeUrl(page));
  document.querySelector('#memberView').classList.remove('hidden');
  renderMemberPage();
  window.scrollTo({top:0,behavior:'instant'});
}
function renderMemberPage() {
  const view = document.querySelector('#memberView');
  const request = ++memberPageLoad;
  const back = '<button type="button" class="member-back" data-member="back">← 뒤로</button>';
  if (!memberSession?.user) {
    view.innerHTML = `${back}<h1>마이페이지</h1><div class="member-card"><h2>나의 시선을 모아보세요</h2><p>로그인하면 내 정보와 참여 기록을 확인할 수 있어요.</p><button class="primary-button" data-member="login">카카오로 로그인 · 가입</button></div>`;
    return;
  }
  const user = memberSession.user;
  const profile = window.history.state?.siseonRoute === 'profile';
  const nickname = escapeSiteText(getMemberNickname() || '닉네임을 설정해 주세요');
  const kakao = user.identities?.some(identity => identity.provider === 'kakao');
  view.innerHTML = `${back}<h1>${profile ? '내 정보 수정' : '마이페이지'}</h1><p class="member-caption">${profile ? '시선에서 사용할 정보를 관리하세요.' : '내가 참여한 이야기와 나의 기록'}</p>
    <section class="member-card"><div class="member-avatar" aria-hidden="true">${escapeSiteText([...getMemberNickname()][0] || '시')}</div><h2>${nickname}</h2><p>${kakao ? '카카오 계정으로 연결됨' : '회원 계정으로 연결됨'}</p>
    ${profile ? `<dl class="member-details"><div><dt>닉네임</dt><dd>${nickname} <button data-member="nickname">변경</button></dd></div><div><dt>가입일</dt><dd>${new Date(user.created_at).toLocaleDateString('ko-KR')}</dd></div><div><dt>로그인 방식</dt><dd>${kakao ? '카카오 로그인' : '이메일 로그인'}</dd></div></dl>` : '<button class="member-row" data-member="profile">내 정보 수정 <span>→</span></button>'}</section>
    ${profile ? '' : '<section class="member-card"><h2>내 문의</h2><button class="member-row" data-member="contact">회원 문의 접수 <span>→</span></button><div id="memberInquiries" aria-live="polite">문의 내역을 불러오고 있습니다.</div></section><section class="member-card"><h2>내 제휴 문의</h2><button class="member-row" data-member="partnership-contact">제휴 문의 접수 <span>→</span></button><div id="memberPartnershipInquiries" aria-live="polite">제휴 문의 내역을 불러오고 있습니다.</div></section><section class="member-card"><h2>내 활동</h2><p class="member-caption">최근 참여 기록을 확인하세요.</p><div id="memberActivity" role="status">기록을 불러오고 있습니다.</div></section><section class="member-card"><h2>알림 설정</h2><p class="member-caption">알림 수신 선호를 저장합니다. 기기 푸시 알림은 앱 연결 후 제공됩니다.</p><div id="memberPreferences" role="status">설정을 불러오고 있습니다.</div></section>'}
    <section class="member-card"><h2>도움 및 계정</h2><button class="member-row" data-member="contact">회원 문의 <span>→</span></button><button class="member-row" data-member="logout">로그아웃 <span>→</span></button><button class="member-row" data-member="withdraw">탈퇴 요청 <span>→</span></button></section>`;
  if (!profile) {
    loadMemberPageData(user.id, request);
    loadMyInquiries(user.id, request);
  }
}
async function loadMemberPageData(userId, request) {
  const queries = [
    memberAuth.from('topic_votes').select('topic_id,choice,created_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(20),
    memberAuth.from('open_talk_posts').select('title,created_at').eq('author_id',userId).order('created_at',{ascending:false}).limit(20),
    memberAuth.from('issue_posts').select('title,created_at').eq('author_id',userId).order('created_at',{ascending:false}).limit(20),
    memberAuth.from('topic_suggestions').select('title,created_at').eq('author_id',userId).order('created_at',{ascending:false}).limit(20),
    memberAuth.from('notification_preferences').select('new_topics,comments_on_my_posts,replies_to_my_comments').eq('user_id',userId).maybeSingle()
  ];
  try {
    const results = await Promise.all(queries);
    if(request !== memberPageLoad || memberSession?.user?.id !== userId) return;
    // 투표 기록은 보존하되, 공개 또는 보관 상태가 아닌 안건은 마이페이지에 노출하지 않습니다.
    // 특히 삭제된 후보의 투표 기록이 제목 없는 링크로 남는 일을 막습니다.
    const publicTopics = await loadPublishedTopics().catch(() => null);
    if(request !== memberPageLoad || memberSession?.user?.id !== userId) return;
    const visibleIssueIds = publicTopics
      ? new Set(publicTopics.map((topic) => topic.id))
      : new Set(Object.keys(issues));
    const activityResults = results.slice();
    if (!results[0].error) {
      activityResults[0] = {
        ...results[0],
        data: (results[0].data || []).filter((row) => visibleIssueIds.has(`topic-${row.topic_id}`) || Boolean(getIssueData(`topic-${row.topic_id}`)))
      };
    }
    const labels=['참여한 투표','자유토론 글','토론 의견','제안한 안건'];
    const renderRecord = (row) => {
      const issueId = row.topic_id ? 'topic-' + row.topic_id : '';
      const title = escapeSiteText(row.title || getIssueData(issueId)?.title || '참여한 투표');
      const entry = issueId ? `<a data-member-issue="${escapeSiteText(issueId)}" href="${escapeSiteText(routeUrl('issue', { issueId }))}">${title} ↗</a>` : title;
      const choice = row.choice ? ` <strong>${escapeSiteText(row.choice)}</strong>` : '';
      return `<div class="member-record">${entry}${choice}<small>${new Date(row.created_at).toLocaleDateString('ko-KR')}</small></div>`;
    };
    document.querySelector('#memberActivity').innerHTML = activityResults.slice(0, 4).map((result, index) => {
      const records = result.error ? '<p>기록을 불러오지 못했습니다. 잠시 후 다시 열어주세요.</p>'
        : (result.data || []).map(renderRecord).join('') || '<p>아직 활동 기록이 없습니다.</p>';
      return `<details class="member-activity"><summary>${labels[index]}${result.error ? '' : ` · 최근 ${result.data?.length || 0}건`}</summary>${records}</details>`;
    }).join('');
    const pref = results[4];
    document.querySelector('#memberPreferences').innerHTML=pref.error ? '<p>설정을 불러오지 못했습니다. 잠시 후 다시 열어주세요.</p>' : [['new_topics','새 투표 등록'],['comments_on_my_posts','내 글에 새 댓글'],['replies_to_my_comments','내 댓글에 답글']].map(([key,label])=>`<label class="member-toggle"><span>${label}</span><input type="checkbox" data-member-pref="${key}" ${pref.data?.[key] !== false ? 'checked' : ''}></label>`).join('');
  } catch { if(request===memberPageLoad) document.querySelector('#memberActivity').textContent='기록을 불러오지 못했습니다. 다시 시도해 주세요.'; }
}
document.querySelector('#memberPageLink').addEventListener('click',event=>{event.preventDefault();showMemberPage();});
document.querySelector('#memberView').addEventListener('click',async event=>{
  const issueLink = event.target.closest('[data-member-issue]');
  if (issueLink && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    await openIssue(issueLink.dataset.memberIssue);
    if (activeIssueId !== issueLink.dataset.memberIssue) showUserActionToast('이 안건을 열 수 없습니다.');
    return;
  }
  const button=event.target.closest('[data-member]'); if(!button)return;
  switch(button.dataset.member){
    case 'back': goBackWithinApp();break;
    case 'login': openLogin();break;
    case 'profile': showMemberPage('profile');break;
    case 'nickname': openNicknameSetup();break;
    case 'contact': document.querySelector('footer [data-user-contact="inquiries"]')?.click();break;
    case 'partnership-contact': document.querySelector('footer [data-user-contact="partnerships"]')?.click();break;
    case 'logout': await signOutMember(button); break;
    case 'withdraw': document.querySelector('#withdrawForm').reset(); document.querySelector('#withdrawMessage').textContent=''; document.querySelector('#withdrawDialog').showModal(); break;
  }
});
document.querySelector('#memberView').addEventListener('change',async event=>{
  const input=event.target.closest('[data-member-pref]');if(!input || !memberSession?.user)return;
  const key=input.dataset.memberPref;
  if(!['new_topics','comments_on_my_posts','replies_to_my_comments'].includes(key))return;
  input.disabled=true;
  try{
    const {error}=await memberAuth.from('notification_preferences').upsert({user_id:memberSession.user.id,...Object.fromEntries([...document.querySelectorAll('[data-member-pref]')].map(control=>[control.dataset.memberPref,control.checked])),updated_at:new Date().toISOString()},{onConflict:'user_id'});
    if(error)throw error;
    showUserActionToast('알림 설정을 저장했습니다.');
  }catch(error){input.checked=!input.checked;showUserActionToast('저장하지 못했습니다: '+error.message);}
  finally{input.disabled=false;}
});

function renderDraftVoteOptions(options = ['찬성','반대','판단 보류']) {
  const target=document.querySelector('#draftVoteOptions');
  target.replaceChildren();
  for(const option of options){
    const row=document.createElement('div');row.className='topic-option-row';
    const input=document.createElement('input');input.name='voteOption';input.required=true;input.maxLength=60;input.value=option;input.setAttribute('aria-label','투표 선택지');
    const remove=document.createElement('button');remove.type='button';remove.textContent='삭제';remove.addEventListener('click',()=>{if(target.children.length<=2){showUserActionToast('선택지는 최소 2개가 필요합니다.');return;}row.remove();});
    row.append(input,remove);target.append(row);
  }
}
document.querySelector('#addVoteOptionButton').addEventListener('click',()=>{
  const inputs=[...document.querySelectorAll('#draftVoteOptions input')];
  if(inputs.length>=10){showUserActionToast('선택지는 최대 10개까지 가능합니다.');return;}
  renderDraftVoteOptions([...inputs.map(input=>input.value),'']);
  document.querySelector('#draftVoteOptions .topic-option-row:last-child input').focus();
});
document.querySelector('#topicGenerationMode').addEventListener('change',event=>{
  for(const el of document.querySelectorAll('.topic-ai-progress')) el.textContent='';
  const material = event.target.value === 'material';
  const manual = event.target.value === 'manual';
  const news = ['news','community'].includes(event.target.value);
  discoveredNews = [];
  selectedTopicNews.clear();
  finishTopicSelection.disabled = true;
  rssDirections.replaceChildren();
  rssResults.textContent = '1단계에서 수집하면 여기에 선택 목록이 표시됩니다.';
  showTopicSelection(true);
  document.querySelector('#discoverTopicNews').textContent = event.target.value === 'community' ? '커뮤니티 소재 수집' : '최근 보도 주제 수집';
  document.querySelector('#topicRssSteps').classList.toggle('hidden', !news);
  document.querySelector('#discoverTopicNews').classList.toggle('hidden', !news);
  document.querySelector('#topicSourceInputs').classList.toggle('hidden',!material);
  document.querySelector('#topicManualInputs').classList.toggle('hidden',!manual);
  document.querySelector('#topicAiGenerationInputs').classList.toggle('hidden',manual);
  document.querySelector('#topicGenerationKeywordLabel').classList.toggle('hidden',manual);
  document.querySelector('#topicGenerationStatus').textContent = manual ? '주제 카드 내용을 직접 입력하고 검토 대기 목록에 등록하세요.' : event.target.value === 'fun' ? '가상의 상황 조건을 입력하면 검토 대기 후보 1건을 생성합니다.' : material ? '참고 자료를 입력하세요.' : event.target.value === 'community' ? '디시인사이드 실시간 베스트에서 토론 소재를 수집하고 선택하세요.' : '공개 RSS에서 최근 보도를 찾고 주제를 선택하세요. 정치·재판·증시 주제는 관리자 검토 대상입니다.';
});


async function loadMyInquiries(userId, request) {
  const target = document.querySelector('#memberInquiries');
  const partnershipTarget = document.querySelector('#memberPartnershipInquiries');
  const [inquiries, partnerships] = await Promise.allSettled([
    memberAuth.rpc('get_my_siseon_inquiries'),
    memberAuth.rpc('get_my_siseon_partnership_inquiries')
  ]);
  if (request !== memberPageLoad || memberSession?.user?.id !== userId) return;
  const renderRows = (settled, target, emptyText) => {
    if (!target?.isConnected) return;
    if (settled.status === 'rejected' || settled.value.error) { target.textContent = '내역을 불러오지 못했습니다. 마이페이지를 다시 열어 주세요.'; return; }
    const result = settled.value;
    target.innerHTML = (result.data || []).map(item => {
      const repliedAt = item.replied_at || item.answered_at;
      return `<details class="member-activity"><summary>${escapeSiteText(item.title)} · ${repliedAt ? '답변 완료' : '답변 대기'}</summary><p class="member-caption">${new Date(item.created_at).toLocaleString('ko-KR')}</p><p style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeSiteText(item.message)}</p>${repliedAt ? `<div class="member-record"><strong>[운영자]</strong><small>${new Date(repliedAt).toLocaleString('ko-KR')}</small><p style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeSiteText(item.reply || '')}</p></div>` : ''}</details>`;
    }).join('') || `<p class="member-caption">${emptyText}</p>`;
  };
  renderRows(inquiries, target, '접수한 문의가 없습니다.');
  renderRows(partnerships, partnershipTarget, '접수한 제휴 문의가 없습니다.');
}

function openInquiryReply(item) {
  const dialog = document.querySelector('#inquiryReplyDialog');
  const form = dialog.querySelector('form');
  const message = dialog.querySelector('[role=status]');
  dialog.querySelector('#inquiryReplyTitle').textContent = '회원 문의 답변 저장';
  dialog.querySelector('.action-dialog-hint').textContent = '회원의 마이페이지 문의 내역에 저장됩니다. 이메일은 발송되지 않습니다.';
  dialog.querySelector('label[for="inquiryReplyText"]').textContent = '[운영자] 답변';
  form.querySelector('[type=submit]').textContent = '답변 저장';
  form.elements.reply.value = item.answeredAt ? item.reply : '';
  message.textContent = '';
  form.onsubmit = async event => {
    event.preventDefault();
    const reply = form.elements.reply.value.trim();
    if (!reply) { message.textContent = '답변 내용을 입력해 주세요.'; return; }
    const saveButton = form.querySelector('[type=submit]');
    saveButton.disabled = true;
    try {
      const answeredAt = new Date().toISOString();
      const { error } = await memberAuth.from('user_inquiries')
        .update({status:'answered', admin_note:reply, answered_at:answeredAt})
        .eq('id', item.id).select('id').single();
      if (error) throw error;
      Object.assign(item, {reply, answeredAt, status:'답변 완료'});
      dialog.close();
      renderAdminPage(currentAdminPage);
      showUserActionToast('회원의 마이페이지 문의 내역에 답변을 저장했습니다. 이메일은 발송되지 않았습니다.');
    } catch (error) {
      message.textContent = '답변 저장 실패: ' + error.message;
    } finally { saveButton.disabled = false; }
  };
  dialog.showModal();
}

function openPartnershipReply(item) {
  if (!item.memberId) { showUserActionToast('회원 계정과 연결되지 않은 기존 제휴 문의에는 마이페이지 답변을 보낼 수 없습니다.'); return; }
  const dialog = document.querySelector('#inquiryReplyDialog');
  const title = dialog.querySelector('#inquiryReplyTitle');
  const hint = dialog.querySelector('.action-dialog-hint');
  const label = dialog.querySelector('label[for="inquiryReplyText"]');
  const submit = dialog.querySelector('[type=submit]');
  const form = dialog.querySelector('form');
  const message = dialog.querySelector('[role=status]');
  title.textContent = '제휴 문의 답변 저장';
  hint.textContent = '회원 마이페이지의 내 제휴 문의에 저장됩니다. 이메일은 발송되지 않습니다.';
  label.textContent = '[운영자] 제휴 문의 답변';
  submit.textContent = '답변 저장';
  form.elements.reply.value = item.reply || '';
  message.textContent = '';
  form.onsubmit = async event => {
    event.preventDefault();
    const reply = form.elements.reply.value.trim();
    if (!reply) { message.textContent = '답변 내용을 입력해 주세요.'; return; }
    const saveButton = form.querySelector('[type=submit]');
    saveButton.disabled = true;
    try {
      const { data, error } = await memberAuth.rpc('admin_reply_partnership_inquiry', {p_inquiry_id:item.id,p_reply:reply});
      if (error) throw error;
      if (!data || data.id !== item.id || data.status !== 'answered' || !data.replied_at) throw new Error('저장 결과를 확인할 수 없습니다. 새로고침 후 상태를 확인해 주세요.');
      Object.assign(item, {reply, repliedAt:data.replied_at, status:'답변 완료'});
      dialog.close();
      renderAdminPage(currentAdminPage);
      showUserActionToast('회원의 마이페이지에 제휴 답변을 저장했습니다. 이메일은 발송되지 않았습니다.');
    } catch (error) {
      message.textContent = '제휴 답변 저장 실패: ' + error.message;
    } finally { saveButton.disabled = false; }
  };
  dialog.showModal();
}

function openSiteInfo(page, pushHistory = true) {
  setTopNavActive('info');
  [homeView, issueView, pollBoardView, announcementsView, archiveView, openTalkView, topicSuggestionsView, adminView].forEach(view => view.classList.add('hidden'));
  closeSiteMap();
  if (pushHistory) pushAppRoute(page);
  const view = document.querySelector('#siteInfoView');
  view.classList.remove('hidden');
  view.querySelectorAll('.site-info-article').forEach(article => article.classList.toggle('hidden', article.id !== 'site-info-' + page));
  window.scrollTo(0, 0);
}
document.addEventListener('click', event => {
  const link = event.target.closest('[data-info-page]');
  if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openSiteInfo(link.dataset.infoPage);
});

function createReactionBar(board, id) {
  const bar = document.createElement('div');
  bar.className = 'post-reactions';
  bar.dataset.reactionPost = id;
  const options = board === 'issue' ? [['like','공감해요'],['differ','다르게 생각해요']] : [['like','공감해요']];
  for (const [reaction,label] of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.reaction = reaction;
    button.dataset.label = label;
    button.disabled = true;
    button.setAttribute('aria-pressed','false');
    button.addEventListener('click', async () => {
      for (const control of bar.children) control.disabled = true;
      const container = board === 'issue' ? document.querySelector('#discussionPosts') : document.querySelector('#openTalkDetail');
      const {error} = await memberAuth.rpc('set_post_reaction',{p_board:board,p_post:id,p_reaction:button.getAttribute('aria-pressed') === 'true' ? null : reaction});
      if (error) showUserActionToast('반응을 저장하지 못했습니다. 다시 시도해 주세요.');
      else await refreshPostReactions(container, board);
      if (bar.isConnected) for (const control of bar.children) control.disabled = false;
    });
    bar.append(button);
  }
  return bar;
}

async function refreshPostReactions(container, board) {
  const userId = memberSession?.user?.id;
  const bars = [...container.querySelectorAll('[data-reaction-post]')];
  if (!bars.length || (!userId && board !== 'issue')) return;
  const ids = bars.map(bar => bar.dataset.reactionPost);
  const requests = [];
  for (let i = 0; userId && i < ids.length; i += 500) requests.push(memberAuth.rpc('get_post_reactions',{p_board:board,p_posts:ids.slice(i,i+500)}));
  const results = await Promise.all(requests);
  if (!container.isConnected || memberSession?.user?.id !== userId || !bars.some(bar=>bar.isConnected)) return;
  const byId = new Map(results.flatMap(result=>result.data || []).map(row=>[row.post_id,row]));
  for (const bar of bars) {
    const row = byId.get(bar.dataset.reactionPost);
    if (!row || !bar.isConnected) continue;
    for (const button of bar.children) {
      button.textContent = button.dataset.label + ' ' + (button.dataset.reaction === 'like' ? row.likes : row.differs);
      button.setAttribute('aria-pressed',String(row.mine === button.dataset.reaction));
      button.disabled = board === 'issue' && activeIssueIsReadOnly;
    }
  }
  const popular = container.querySelector('.popular-opinions');
  if (!popular) return;
  const posts = issuePostsCache.get(activeIssueId) || [];
  const existing = new Map(bars.map(bar => [bar.dataset.reactionPost, bar.closest('.discussion-post')]));
  const likes = post => Number(byId.get(post.id)?.likes ?? post.likes ?? 0);
  const candidates = posts.filter(post => existing.has(post.id) && post.kind === 'opinion' && likes(post) > 0);
  const choices = getIssueData(activeIssueId)?.voteOptions || ['찬성','반대','판단 보류'];
  const ranked = choices.flatMap(choice => candidates.filter(post => post.stance === choice)
    .sort((a,b) => likes(b)-likes(a) || Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,2));
  popular.replaceChildren();
  popular.classList.toggle('hidden', !ranked.length);
  if (ranked.length) {
    const title = document.createElement('h3');
    title.textContent = '선택별 공감 상위 의견';
    popular.append(title);
  }
  for (const post of posts) if (existing.get(post.id)) container.append(existing.get(post.id));
  for (const post of ranked) popular.append(existing.get(post.id));

}

async function signOutMember(button) {
  if (!memberSession?.user || !window.confirm('로그아웃하시겠습니까?')) return;
  button.disabled = true;
  try {
    const { error } = await memberAuth.auth.signOut();
    if (error) throw error;
    pendingVote = null;
    pendingMemberAction = null;
    sessionStorage.removeItem('siseon:pending-auth-vote');
    showUserActionToast('로그아웃했습니다.');
  } catch (error) {
    showUserActionToast('로그아웃하지 못했습니다: ' + error.message);
  } finally {
    button.disabled = false;
  }
}
document.querySelector('#headerLogoutButton').addEventListener('click', event => signOutMember(event.currentTarget));

document.querySelector('#withdrawForm').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const reason = form.elements.reason.value.trim();
  const status = document.querySelector('#withdrawMessage');
  const button = form.querySelector('[type=submit]');
  if (reason.length < 2) { status.textContent='탈퇴 사유를 두 글자 이상 입력해 주세요.'; return; }
  if (!window.confirm('계정을 삭제하고 탈퇴할까요? 삭제한 계정은 복구할 수 없습니다.')) return;
  button.disabled = true;
  const {error} = await memberAuth.rpc('withdraw_siseon_member',{p_reason:reason});
  if (error) { status.textContent='탈퇴를 완료하지 못했습니다. 계정은 유지됩니다.'; button.disabled=false; return; }
  try { await memberAuth.auth.signOut({scope:'local'}); }
  finally { window.location.replace(memberAppRootUrl); }
});
async function renderWithdrawals(content, today=false, offset=0) {
  content.innerHTML='<h1>탈퇴 회원 관리</h1><p>불러오는 중입니다.</p>';
  const {data,error}=await memberAuth.rpc('get_siseon_withdrawals',{p_today:today,p_offset:offset});
  if(currentAdminPage!=='withdrawals')return;
  if(error){content.innerHTML='<h1>탈퇴 회원 관리</h1><p>기록을 불러오지 못했습니다.</p>';return;}
  content.innerHTML='<h1>탈퇴 회원 관리</h1><p>최근 90일 · 한국 시간 기준</p><div class="row-actions"><button data-wd-all>전체 '+data.total+'건</button><button data-wd-day>당일 '+data.today+'건</button></div>'+
    (data.rows.length ? '<ul>'+data.rows.map(row=>'<li><time>'+new Date(row.created_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+'</time><p>'+escapeSiteText(row.reason)+'</p></li>').join('')+'</ul>' : '<p>탈퇴 기록이 없습니다.</p>')+
    '<div class="row-actions">'+(offset>0?'<button data-wd-prev>이전</button>':'')+(offset+30<(today?data.today:data.total)?'<button data-wd-next>다음</button>':'')+'</div>';
  content.querySelector('[data-wd-all]').onclick=()=>renderWithdrawals(content);
  content.querySelector('[data-wd-day]').onclick=()=>renderWithdrawals(content,true);
  content.querySelector('[data-wd-prev]')?.addEventListener('click',()=>renderWithdrawals(content,today,offset-30));
  content.querySelector('[data-wd-next]')?.addEventListener('click',()=>renderWithdrawals(content,today,offset+30));
}

async function showPublicSharedPoll(uuid) {
  const view = document.querySelector('#publicSharedPoll');
  homeView.style.setProperty('display', 'none', 'important');
  homeView.classList.add('hidden');
  view.style.setProperty('display', 'block', 'important');
  view.classList.remove('hidden');
  pushAppRoute('public-share', { uuid }, true);
  if (!new URLSearchParams(window.location.search).has('share')) document.documentElement.classList.remove('opening-public-share');
  const content = view.querySelector('article');
  try {
    const id = 'topic-' + uuid.toLowerCase();
    const topic = (await loadPublishedTopics()).find(item => item.id === id);
    if (!topic) { content.textContent = '공개 중인 안건을 찾을 수 없습니다.'; return; }
    const archived = topic.status === 'archived';
    const options = topic.voteOptions || ['찬성','반대','판단 보류'];
    const escape = escapeSiteText;
    const url = new URL(memberAppRootUrl);
    url.searchParams.set('issue',id);
    const perspective = (label, text, side) => `<section class="shared-perspective ${side}"><h3>${label}</h3>${renderReadablePoints(text)}</section>`;
    content.innerHTML = `
      <section class="shared-poll-heading">
        <div class="shared-poll-meta"><span>${escape(topic.category)}</span><span>${escape(archived ? '투표 종료' : '마감 ' + formatPollDeadline(topic))}</span></div>
        <h1>${escape(topic.title)}</h1>
        ${renderReadableParagraphs(topic.intro, 'shared-poll-intro')}
      </section>
      <section class="shared-poll-panel">
        <h2>${topic.isHypothetical ? '가상 상황의 조건' : '배경과 확인할 내용'}</h2>
        <ul>${(topic.facts || []).map(fact => `<li>${escape(fact)}</li>`).join('')}</ul>
      </section>
      <section class="shared-poll-views">
        <h2>선택 전에 생각해 볼 관점</h2>
        <div class="shared-perspective-grid">${perspective('고려할 관점 1', topic.cardFor, 'side-one')}${perspective('고려할 관점 2', topic.cardAgainst, 'side-two')}</div>
      </section>
      ${archived ? '<section class="shared-poll-panel" data-final-results><h2>최종 투표 결과</h2><p>집계를 불러오는 중입니다.</p></section>' : ''}
      <section class="shared-poll-panel shared-poll-choices">
        <h2>투표 선택지</h2>
        <ol>${options.map(option => `<li>${escape(option)}</li>`).join('')}</ol>
        <a class="primary-button shared-poll-cta" href="${escape(url.href)}">${archived ? '보관된 토론 보기' : '투표 참여하기'} <span aria-hidden="true">→</span></a>
      </section>`;
    document.title=topic.title+' | 시선';
    if (!archived) return;
    const target = content.querySelector('[data-final-results]');
    const {data,error} = await memberAuth.rpc('get_beta_poll_results',{p_topic_id:uuid});
    if(error){target.querySelector('p').textContent='최종 집계를 불러오지 못했습니다.';return;}
    const counts=new Map((data || []).map(row=>[row.choice,Number(row.vote_count)]));
    const total=[...counts.values()].reduce((sum,n)=>sum+n,0);
    target.innerHTML='<h2>최종 투표 결과</h2><p>총 '+total+'표 · 베타테스트 동안 AI 표가 포함될 수 있습니다.</p><ul>'+options.map(option=>{
      const count=counts.get(option)||0;
      return '<li>'+escape(option)+' · '+count+'표 ('+(total?100*count/total:0).toFixed(1)+'%)</li>';
    }).join('')+'</ul>';
  } catch { content.textContent='안건을 불러오지 못했습니다. 새로고침해 주세요.'; }
}

