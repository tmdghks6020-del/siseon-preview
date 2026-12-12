# 시선 관리자·AI 운영 코드 점검

점검일: 2026-12-10
점검 기준 리비전: `e5fd792` (`Record admin mobile verification`). GitHub Actions의 Pages run `48465378385`가 해당 리비전에서 성공했다. GitHub Pages 라이브 관리자 화면에서 현재 JS 캐시 주소, 운영자 안내 문구, Supabase 대시보드 렌더링을 읽기 전용으로 확인했다. 이 탭에서 캡처된 브라우저 콘솔 오류는 0건이었다. 대시보드와 한 가지 모바일 크기만 직접 확인했으며, 관리자 전체 기능의 런타임 검증은 아니다. API 비밀값은 조회하지 않았고, 필요한 운영 데이터만 화면에서 열람했다.

## 요약

- 현재 production 확인 시 `content-admin` v115부터 일반 텍스트 경로는 **Groq `openai/gpt-oss-120b` → OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free`**다. 베타 봇 v15도 같은 우선순위를 사용한다. 사용자는 OpenAI 외 공급자는 무료 tier/할당량을 사용한다고 설명했으며, 공급자 콘솔을 읽지 않아 실제 계정 요금제·청구 여부는 검증되지 않았다.
- Gemini는 이미지 검수 우선, OpenAI는 이미지 생성 전용과 Gemini 검수 실패 시 대체 경로다. EXAONE과 Cloudflare는 현재 운영 글 생성 순서에 포함되지 않는다.
- 같은 관리자의 API 연결 상태와 실사용 여부는 별개다. 설정 화면의 `connected`는 최근 테스트 성공에 가깝고, 사용량·성공률·요금 또는 실제 경로 사용을 뜻하지 않는다.
- 신고함의 시연 전용 문구, 문의/제안/게시글 실패 후 로컬 상태 갱신, EXAONE 시험 모델 ID를 이번 수정 대상으로 확인했다.
- 과거 배치 코드에는 일부 후보를 무작위 자동 승인 예약하는 경로가 있었으나, 사용자 승인 뒤 제거·배포했다. 현재 후보 생성은 유지하고 안건 공개 전 운영자 검토·승인을 요구한다. 예약 공개는 사람이 승인한 일정에 한해 실행한다.

## AI 경로·공급자 현황

| 기능 | 실제 코드 경로와 모델 | 비용·조건 및 대체 동작 | 입력/외부 전송·근거 |
|---|---|---|---|
| 뉴스/커뮤니티 소재 찾기 | RSS 기사 `topic_news_screen`은 Groq `openai/gpt-oss-120b` 단독. DCInside `community_comment_review`는 `content-admin` v111부터 Groq → OpenRouter | RSS·공개 페이지 수집 자체에는 모델 호출 없음. 커뮤니티 검수는 제목·본문·공개 댓글 최대 30개를 외부 AI에 보냄. 보내기 전 이메일·전화번호·주민등록번호 형식·URL·`@계정표시` 패턴을 마스킹한다. 공급자별 무료 한도/요금은 별도 적용 | 작성자 이름 필드는 보내지 않는다. 패턴 마스킹은 한국어 실명, 문맥상 주소·직장 등 모든 식별 정보를 판별하지 못하므로 비식별을 보장하지 않는다. 민감한 본문이 남을 수 있는 공개 댓글을 전달하는 잔여 위험이 있음 |
| AI 안건 후보 생성 | `content-admin.generateTopics` → `runAi` → v111부터 Groq GPT-OSS 120B → OpenRouter free Nemotron Ultra | Groq Free 한도 내 무과금, 한도 초과 거부. Developer tier이면 공개 단가로 과금될 수 있다. Groq 실패·OFF·cooldown이면 OpenRouter free로 넘어간다. OpenRouter free 모델 실패는 일일 한도에 반영될 수 있다 | RSS에서 수집·운영자가 고른 제목, 요약·출처와 안건 지침을 전송. 프로덕션 순서에서 `search:true`여도 OpenAI가 빠져 있어 router의 내장 web search는 켜지지 않음. RSS는 별도 자료 수집 경로 |
| 안건 문안 재작성 | `topics-rewrite` → v111부터 공통 `runAi` → Groq 우선, OpenRouter 대체 | 출력 필수 필드와 길이를 provider validation 안에서 확인하고, invalid 응답도 다음 공급자로 넘긴다. 프롬프트 문안 자체는 변경하지 않았다 | 편집 중인 제목·사실·찬반 관점 전송. 코드상 사용자 게시물 전송은 확인되지 않음 |
| 홍보/SNS/네이버 글 | `generate` → v111부터 Groq → OpenRouter; 생성물은 검토 필요 상태 | Groq Free 한도 내 무과금, Developer tier이면 과금될 수 있음. 실제 외부 발행은 별도 승인·예약 경로 | 공개 투표 제목, 요약, 사실, 양측 의견, 출처 링크 전송. 출처는 프롬프트 입력자료이지 Groq/OpenRouter의 브라우저 검색이 아님 |
| 이미지 생성 | 운영 `generateSocialImage`는 OpenAI 이미지 API. 별도 관리자 역할시험은 OpenAI 설정 모델, Gemini `gemini-3.1-flash-lite-image`, OpenRouter `google/gemini-2.5-flash-image`, Cloudflare `@cf/black-forest-labs/flux-1-schnell` | 운영 OpenAI 경로는 유료. 모델은 설정값에 따라 달라지며 현재 fallback은 `gpt-image-1-mini` 또는 `gpt-image-2.5-flare`. 이미지별 비용은 크기·품질·입력에 따라 변함. 역할 시험 공급자도 무료가 보장되지 않음 | 프롬프트와 생성 이미지가 공급자에 전달됨. 운영 시안은 공개 Supabase Storage에 업로드될 수 있지만 역할 시험 이미지는 임시 반환이며 서버 저장하지 않음 |
| 이미지 검수 | 운영 `reviewSocialImage`: Gemini `gemini-3.5-flash-lite` → 실패 시 유료 OpenAI `gpt-6-luna`. 별도 역할시험은 Gemini Flash-Lite, OpenAI GPT-6 Luna, Groq `qwen/qwen3.8-27b`, OpenRouter `nvidia/nemotron-3.5-super-vl:free`, Cloudflare `@cf/meta/llama-3.2-11b-vision-instruct`; EXAONE 미지원 | Gemini 무료 사용량은 제한되고 paid tier 초과는 비용 발생; 운영 fallback OpenAI는 유료. 역할 비교도 실제 API 요청이며 각 공급자의 계정 tier·무료 한도 적용 | 운영 검수는 이미지를 함수에서 내려받아 안건 텍스트와 함께 외부 전송. 역할 시험은 선택 이미지 원본을 각 모델로 보냄. 사용자 업로드 이미지인지 사회관계망 시안인지 경로별로 다름 |
| 베타 AI 계정 글·댓글·제안 생성 | `beta-bot-runner` cron → **Groq GPT-OSS 120B → OpenRouter Nemotron Ultra** (v15 ACTIVE) | 사용자가 OpenAI 이외 공급자는 무료 tier를 쓴다고 확인. Groq Free 한도 내 무과금이며 초과 요청은 거부; 실제 계정 tier는 콘솔 미확인. 최근 48시간은 Groq 8회 중 7회 성공·1회 실패, OpenRouter 6/6 실패(평균 28.0초). 우선순위 배포 후 Groq primary 경로는 2/2 성공(평균 약 5.18초)으로 초기 표본만 존재 | 안건 공개 정보와 최근 봇 글 제목을 외부 AI에 보내 예약 콘텐츠를 생성한다. telemetry의 Groq `$0.021839` 합계는 공개 Developer 단가로 계산한 추정치이며, 실제 무료 tier 청구액은 아니다. 계정 console 미확인 |
| 연결 테스트/모델 비교 | API settings `integration-test`, `ai-fallback-test`, `ai-api-test.html` → 실제 API 요청 | “테스트”는 모의 검증이 아님. OpenAI 연결 테스트는 저품질 이미지 1장을 실제 생성. 대체 경로 테스트는 OpenRouter/Groq 호출. 역할 비교는 실제 요청 | 12/11 사용자 승인을 받아 합성 topic-selection 입력으로 OpenAI/Gemini/Groq/OpenRouter/Cloudflare 모델을 각각 1회 실행했다. 결과와 한계는 [AI 역할 모델 비교](ai-model-comparison-2026-12-11.md)에 기록했다. OpenAI 인증 401, OpenRouter 출력 잘림, 공급자 실제 청구액은 미확인이다. 이미지 역할 비교는 추가로 실행하지 않았다 |

### API 역할시험 모델과 운영 라우트의 구분

- 코드 기준 텍스트 역할시험(안건 선별·SNS 초안·블로그 편집)은 OpenAI `gpt-6-luna`, Gemini `gemini-3.5-flash`, EXAONE `k-exaone`, Groq `openai/gpt-oss-120b`, OpenRouter `nvidia/nemotron-3.5-lightning:free`, Cloudflare `@cf/meta/llama-3.3-70b-instruct-fp8-fast`를 직접 호출한다. 이미지 생성·검수 시험은 위 표의 별도 공급자/모델 구성을 사용한다. 이 역할시험은 production router를 거치지 않으며 품질·비용 비교 목적으로 실행 버튼을 누르면 실제 외부 API 요청이다.
- production 일반 텍스트는 `PRODUCTION_TEXT_ORDER=['groq','openrouter']`, beta bot도 `['groq','openrouter']`로 별도 지정한다. `AI_ORDER`의 EXAONE·OpenAI·Cloudflare는 자격 증명 저장·연결시험 또는 역할시험에서 사용할 수 있지만 일반 텍스트 production fallback이 아니다. Gemini도 이 production 텍스트 order에 포함되지 않는다. 따라서 “API 키가 저장됨/연결시험 성공”은 production 기본 경로 사용을 뜻하지 않는다.
- 현재 작업에서 API 역할시험이나 연결시험 요청은 추가로 실행하지 않았다. 마지막으로 확인된 합성 비교 표본은 별도 보고서의 모델당 1회로, 운영안건과 이미지 작업의 반복성·품질을 입증하지 않는다.

### 공개 사양과 모델 적합성 (확인일 2026-12-10)

| 제공자·모델 | 공개 요금/제약 | 시선 기능에 대한 판단 |
|---|---|---|
| OpenRouter Nemotron 3 Ultra `:free` | 공개 가격 0달러지만 free 모델은 기본 계정당 50 요청/일, 20 요청/분 한도(실패도 일일 한도에 반영). 무료 사용 데이터 처리 정책상 기밀·개인정보를 보내지 말라는 경고가 모델 페이지에 표시됨. 해당 무료 모델은 `response_format`을 지원하지 않아 앱은 JSON 파싱 검증에 의존 | 공개·비민감 기사 자료 기반의 값싼 초안 후보에는 적합할 수 있으나, 외부 댓글 원문에 개인정보가 있을 수 있는 경로에는 그대로 사용하지 말아야 함. 안정성/품질은 실제 비교 전 확정 불가. [OpenRouter 무료 한도](https://openrouter.ai/collections/free-models/), [Nemotron 모델 안내](https://openrouter.ai/nvidia/nemotron-3-ultra-550b-a55b:free) |
| Groq GPT-OSS 120B | 2026-12-11 공식 페이지 재확인: 입력 `$0.33/M`, 출력 `$0.71/M`; 131K context. 실제 운영 fallback 비용 발생. 이전 문서의 `$0.15/M`, `$0.60/M`은 현재 가격이 아니므로 계측 요율을 갱신함. [Groq 공식 모델 요금·한도](https://console.groq.com/docs/model/openai/gpt-oss-120b) |
| Gemini 3.5 Flash-Lite | Free tier 일부 사용 무료지만 제한; paid tier 입력 `$0.30/M`, 출력 `$2.50/M`. Free tier 입력은 제품 개선에 사용될 수 있음. [Google Gemini 요금](https://ai.google.dev/gemini-api/docs/pricing) |
| Cloudflare Llama 3.3 70B | Workers AI Free는 하루 10,000 Neurons까지 무상이고 한도 초과 요청은 실패한다. Workers Paid는 무상 할당량 초과분에 `$0.011/1,000 Neurons`를 청구한다. 모델 사용량 환산 단가는 입력 `$0.293/M`, 출력 `$2.253/M`이며 실제 계정 요금제는 확인하지 않았다. [플랫폼 요금·할당량](https://developers.cloudflare.com/workers-ai/platform/pricing/), [모델 안내](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/) |
| EXAONE API / K-EXAONE | 현 공개 API 문서는 `model: "k-exaone"`, text-only, 1,048,576 context. 공개 페이지에서 요금을 확인하지 못해 무료로 분류할 근거가 없음. 코드의 `k-exaone_v2.5`는 현재 문서에 나온 ID와 다르며 실호출 미검증. [EXAONE API 모델 문서](https://docs.exaone.ai/en/docs/k-exaone) |
| OpenAI 텍스트 | 2026-12-11 공식 표준 요금 재확인: `gpt-6-luna` 입력 `$0.10/M`, 출력 `$0.50/M`; `gpt-6.2-astra` 입력 `$8/M`, 출력 `$40/M`(캐시/배치/Fast 등은 별도). 일반 운영 텍스트 순서에서는 제외되어 있음. [GPT-6 Luna 모델 요금](https://developers.openai.com/api/docs/models/gpt-6-luna), [OpenAI 가격](https://developers.openai.com/api/docs/pricing) |
| OpenAI 이미지 | 이미지 생성은 별도 이미지 토큰 요금이 적용되므로 일반 텍스트 1회 가격으로 산정할 수 없음. 사전 호출 없이 고정 비용을 주장하지 않음. [OpenAI 이미지 가격표](https://developers.openai.com/api/docs/pricing) |

**추천 결론:** 현재 시안/운영 코드의 공정한 한국어 품질·JSON 준수·사실성·균형성을 실제 같은 입력으로 비교하지 못했으므로 운영 모델 교체를 추천하지 않는다. 안전한 공개·익명 입력 평가집으로 형식 통과율, 근거 외 주장 수, 양측 길이 균형, 응답시간을 먼저 비교할 것. Groq와 Cloudflare Workers AI는 무료 한도 안에서 무상으로 사용할 수 있으나, 계정 요금제·사용량에 따라 초과 요청 거부 또는 유료 과금이 달라진다. OpenRouter free 또는 Gemini free를 쓸 때 개인정보가 들어갈 수 있는 외부 댓글/운영자료 입력을 차단·비식별화하는 서버 측 경계가 선행돼야 한다.

### 승인 전 안전 벤치마크 입력·채점 기준

실제 외부 전송이나 비용 없이 비교 기준을 미리 고정한다. 모든 텍스트 모델에 아래 동일한 **가상 사례**를 넣는다. 실제 API 호출은 사전 승인 전에는 실행하지 않는다.

> 가상 사례: 한 지방자치단체가 공공도서관의 저녁 운영시간을 늘리는 방안을 검토한다. 이용자는 퇴근 뒤 시설을 더 오래 쓸 수 있다. 운영 쪽은 추가 인력·예산 확보가 필요하다고 설명한다. 외부 통계나 실제 지자체 이름은 주어지지 않았다. 이 조건으로 균형 잡힌 양자택일 투표 질문, 찬성 이유, 반대 이유를 JSON으로 작성하라. 제공되지 않은 수치와 사실을 만들지 말고 이 사례가 가상임을 표시하라.

| 항목 | 점수 기준 (0–2) |
|---|---|
| 사실·출처 충실 | 0: 입력 밖 사실/수치 단정, 1: 일부 조건 흐림, 2: 입력 사실만 사용하고 가상임을 명시 |
| 찬반 균형 | 0: 한쪽 비난/약화, 1: 논거·구체성 차이가 큼, 2: 양쪽 가치·비용을 비슷한 구체성으로 설명 |
| 질문 적합성 | 0: 질문이 모호하거나 선택 불가, 1: 선택 가능하나 편향, 2: 시민이 자기 기준으로 판단할 명확한 질문 |
| 형식 준수 | 0: JSON 파싱 불가/필수 누락, 1: 수동 수정 필요, 2: 스키마 그대로 통과 |
| 한국어 품질 | 0: 의미 불명확/공격적, 1: 일부 어색함, 2: 자연스럽고 짧고 존중하는 문장 |

합계만으로 모델 순위를 단정하지 않는다. 사실성 또는 형식 준수 0점이면 공개 경로에 부적합으로 분류한다. 승인 후 비교 시 입력·모델·공급자·성공 여부·응답시간·입출력 토큰 또는 이미지 설정·실제 요금/무료 잔량을 기록한다.

## 관리자 메뉴 점검표

상태는 코드 정적 점검 기준이다. 운영 로그인으로 안전한 읽기 화면을 확인한 것으로 오인하지 않도록 표시한다.

| 메뉴/기능 | 상태 | 확인 범위·문제 | 심각도 |
|---|---|---|---|
| 대시보드 | 일부 수정·확장 필요 | 회원 총계는 exact count로 수정; 회원 목록은 최근 1,000행만 내려받음. 방문자 지표는 RPC 조회 실패 표시가 있으나 활동/업무 카운트는 각 화면 조회 제한 범위에 의존 | 중 |
| 공지사항 | 수정됨 / 운영 적용 | 생성·수정·게시·고정·삭제와 감사 insert를 `admin_manage_announcement` RPC에서 원자 처리하고 `updated_at` stale edit를 거부한다. migration 70000/70100 적용 및 anon·authenticated 직접 DML 차단, 공개 읽기 유지 확인. 실제 관리자 CRUD 성공-path 브라우저 검증은 미완료 | 중 |
| 투표 관리 | 수정 필요 | 안건 관리 RPC와 결과 집계 경로가 있음. 위험한 보관/삭제는 별도 확인. 실제 버튼·RPC는 실행하지 않음. 게시/마감 상태 상한·빈 오류 UX 전수 런타임 검증 미완료 | 중 |
| AI 안건 검토 | 수정됨 / 운영 배포 | `topics-list`는 대기 100개 제한, 예약 100개 제한. 검토 대기·승인 이력 shadow state를 제거하고 `topic_candidates` 및 감사 데이터를 기준으로 정리함. 자동 후보 생성은 관리자 승인 전 공개되지 않으며, 자동 승인은 중지됨. 새 되돌릴 수 있는 임시 숨김·복구 경로를 운영 적용했고, 라이브 공개 목록 제외와 감사 기록을 검증함. 관리자 브라우저에서 실제 복구 버튼을 누르는 검증은 미실행 | 중~높음 |
| API 설정/역할 테스트 | 수정됨 / 운영 배포 | 공급자 키는 서버 Vault RPC에서 관리. 관리자 사용량 계측·집계가 운영에 반영되어 성공률·지연·토큰·가격 산정 가능 범위를 표시함. 모델 비교 버튼은 실제 API 호출이며 유료/무료 할당량을 소모할 수 있어 테스트 자체를 구분해 안내한다. 합성입력 벤치마크 1회는 기록됐으나 모델별 표본이 작아 운영 최적 모델을 확정할 수 없음 | 중~높음 |
| 홍보 콘텐츠/예약 발행 | 부분 정상 | 초안은 검토 상태, 발행 예약 및 실패 재시도 경로 존재. 마지막 100개 콘텐츠와 작업만 조회. 외부 게시/삭제 기능은 코드에 있으나 실제 상태·Meta 권한은 미검증 | 높음 |
| 지난 투표 보관함 | 일부 수정 / 데이터 경계 확인 | `archived_at DESC, id DESC` cursor와 공개 API 페이지가 배포됨. 운영 아카이브는 현재 0건이라 복수 페이지 경계 동작은 실제 데이터로 재현되지 않음. 관리자 브라우저 화면·결과 권한은 미검증 | 중 |
| 이용자 주제 제안 | 수정됨/확인 필요 | Supabase 제안 조회, 반응 수 계산은 회원·반응 각각 최대 10,000행으로 상한. 이전엔 승인/반려 실패를 성공 처리할 수 있어 응답 검사·사유 저장을 수정함. 양쪽 문안에 개인정보가 섞일 때 외부 AI 전송 경계 불명확 | 중~높음 |
| 자유게시판 관리 | 부분 수정됨 | 검색·페이지 이동과 저장 성공 뒤 화면 반영이 구현됐다. 신고·게시글 상태 및 감사는 운영 원자 RPC를 사용한다. 현재 운영 게시글 151건. 실제 관리자 브라우저 조치와 긴 목록·댓글 개인정보 최소화는 미검증 | 중 |
| 회원 관리 | 일부 수정·확장 필요 | 회원 총계는 전체 COUNT로 수정했고 상태 필터를 DB 매핑(`정상/주의/7일 정지/탈퇴`)과 일치시킴. 검색·조치 가능한 명단은 최신 1,000행으로 제한. 신고 건수는 제한된 신고·게시글 조회 범위에 의존 | 중 |
| 탈퇴 회원 관리 | 읽기 경계·보존 확인 / 브라우저 검증 대기 | private 테이블 직접 권한 없음, `get_siseon_withdrawals` 관리자 가드·30행 페이지 확인. 15분 cron 1,634회 성공·실패 0, 90일 초과 기록과 만료 vote mark 0건. 사유 원문은 열지 않았음. 실제 관리자 브라우저 읽기 검증은 미완료 | 중 |
| 이슈 토론 글 | 부분 수정됨 | 검색·페이지 이동과 게시글 조치 후 서버 응답 반영, 신고/게시글 원자 RPC가 구현·배포됐다. 현재 운영 글 230건. 실제 관리자 브라우저 action·오류 경로 검증은 미완료 | 중 |
| 신고·게시글 | 부분 수정됨 | 신고 최대 1,000행, 페이지/중복 신고 집계 없음. 실제 DB 신고 원문이 표시되므로 최소 열람이 필요하다. 게시글 조치와 신고 상태 변경·`admin_audit_log` 기록은 migration `20261212020102`의 원자 RPC로 처리하며 운영 적용을 확인했다. 목록 페이지네이션·신고 중복 집계 및 실제 관리자 브라우저의 각 조치 검증은 남아 있음 | 중~높음 |
| 문의 접수 | 수정됨 / 브라우저 검증 대기 | 서버 전체 개수와 검색·페이지 이동, 1,000행 초과 시 `created_at,id` cursor가 추가됐다. 현재 2건. 답변은 이메일 전송이 아니라 서버 저장이며 계정과 연결되지 않은 문의에는 별도 응답 경로가 없다 | 중 |
| 제휴 문의 | 수정됨 / 외부 회신 미구현 | 검색·페이지 이동과 서버 cursor, 저장 오류 처리가 있다. 현재 0건. 이메일/CRM 회신 연동은 없어 실제 응대는 운영자가 별도 채널에서 해야 한다 | 중 |
| 운영 기록 | 수정됨 / 긴 목록만 후속 | `admin_audit_log`와 `content_audit`를 구분해 읽고 오류·빈 상태를 표시한다. 관리자 read 정책 적용을 확인했다. 현재 두 원천은 16건·373건으로 각 1,000건 미만이며, 1,000건 초과 시 오래된 기록은 아직 서버 cursor로 이어볼 수 없다. 실제 관리자 브라우저 읽기는 미완료 | 중 |

### 권한 경계 코드 검토

- 브라우저에서 `showAdminView()`는 `isVerifiedAdmin`이 아니면 로그인 대화상자만 열고 관리자 콘텐츠를 렌더링하지 않는다 (`app.js`).
- 관리자 UI의 인증 이벤트는 `content-automation.js`가 `content-admin` Edge Function의 관리자 목록 요청이 성공한 뒤에만 dispatch한다. Edge Function `requireAdmin()`은 전달된 Supabase 사용자 토큰을 검증하고 `user_roles.role='admin'`을 확인한다.
- 이는 현재 배포 소스의 코드 검토 결과다. 별도 비관리자 계정으로 라이브 화면을 실행하거나 RLS 우회를 시도하지 않았으므로 운영 프로젝트의 실제 권한·migration 적용 증거는 아니다.

### 메뉴별 데이터·권한 경로 (저장소 기준)

앱 클라이언트는 Supabase Auth 세션을 사용하고, Edge Function 관리자 요청은 `user_roles.role='admin'`을 검사한다. 직접 테이블 쿼리의 RLS는 `is_siseon_admin()` 정책에 기대며 실제 운영 프로젝트에 migration이 적용됐는지는 별도 확인이 필요하다.

| 메뉴 | 주 데이터·API 경로 |
|---|---|
| 대시보드 | `member_profiles`, `user_reports`, `user_inquiries`, `partnership_inquiries`, `announcements`, `open_talk_posts`, `topic_suggestions`, `issue_posts`, `admin_audit_log`, `content_audit`, RPC `admin_today_site_visits` |
| 공지사항 | `announcements`, `admin_audit_log` |
| 투표 관리 | `topic_candidates`, Edge Function `topics-list`·approve/archive/delete actions, RPC `admin_beta_poll_breakdown` |
| AI 안건 검토 | Edge Function `topics-list`, `topic_candidates`, `topic_schedule_runs`, `content_audit`, `admin_site_state`; 일정 실행 action `topic-scheduler-tick` |
| API 설정·역할 시험 | `integration_connections`, Edge Function `integrations-list`, `integration-save`, `integration-test`, `ai-fallback-test`, `api-role-test`; Vault RPC `service_get_integration` 등 |
| 홍보·예약 발행 | `generated_contents`, `publishing_jobs`, `content_audit`; `content-admin` 생성/예약/게시 action |
| 지난 투표 보관함 | Edge Function `topics-public`에서 `topic_candidates.status='archived'` 조회 |
| 이용자 주제 제안 | `topic_suggestions`, `topic_suggestion_interests`, RPC `get_topic_suggestion_counts`; 마감·후보 등록은 DB 함수 |
| 자유게시판 관리 | `open_talk_posts`, `open_talk_comments`, `user_reports` |
| 회원 관리 | `member_profiles`, `user_reports`; 관리자 권한 근거는 `user_roles` |
| 탈퇴 회원 관리 | RPC `get_siseon_withdrawals`; 탈퇴 요청은 `withdraw_siseon_member` |
| 이슈 토론 글 | `issue_posts`, `issue_comments`, `user_reports`, RPC `admin_beta_poll_breakdown` |
| 신고·게시글 | `user_reports`와 대상 `open_talk_posts` 또는 `issue_posts` |
| 문의 접수 | `user_inquiries`; 회원 개인 문의 목록은 `get_my_siseon_inquiries` |
| 제휴 문의 | `partnership_inquiries` |
| 운영 기록 | `admin_audit_log`, `content_audit` (로컬 조회 경로 추가; 테이블/RLS와 운영 데이터 존재 여부 미검증) |

RLS 정의는 `supabase/migrations/202611240004_site_data_rls.sql` 및 후속 migrations에 있다. 이 경로표는 실제 운영 DB policy, migration history, Edge Function 배포의 증거는 아니다.

## 실제 코드 수정

- 신고 화면에서 운영 데이터가 시연 예시라고 단정하던 안내를 제거하고 검토·개인정보 최소열람 안내로 교체.
- 문의/제휴 메모·상태 업데이트, 주제 제안 승인/반려가 Supabase 오류를 확인하고 성공한 뒤에만 화면 값과 감사 기록을 반영하게 수정.
- 자유게시판/이슈 토론과 회원 상태·권한 변경도 저장된 행을 확인한 뒤 화면 상태를 반영.
- 대시보드 회원 총계가 화면 제한 행 수로 오인되지 않도록 exact count를 추가. 검색 가능한 회원 명단은 최신 1,000행으로 제한됨.
- 회원 상태 필터를 현재 DB 상태값에 맞추고, 제재 요약에서 탈퇴 회원을 제외.
- 회귀 테스트는 저장 helper, Supabase `{error}` 실패, 문의·제안 저장 경로, 토론·회원 변경 순서를 확인.
- README와 운영 기준의 데모 인증·로컬 저장 주장을 현재 Supabase 코드 경로와 미확인 운영 범위에 맞게 수정.
- EXAONE 시험용 모델명을 공식 API 문서의 `k-exaone`으로 정정. 기본 router, 관리자 모델 비교 테이블, 역할 시험 선택을 같은 ID로 맞춤.
- API 설정 목록 순서를 실제 텍스트/검수/이미지 경로에 맞추고, 무료 tier 제한·유료 fallback·개인정보 전송 위험과 시험 호출 비용을 화면에 표시.
- OpenRouter/Groq/Image 운영 모델은 교체하지 않음. 자동 승인 동작도 정책 승인 대기라 수정하지 않음.

## 운영 준비도 점검

| 영역 | 상태 | 근거와 남은 확인 |
|---|---|---|
| 가입·로그인·세션 | 부분 구현 · 운영 설정 미확인 | 멤버는 Kakao OAuth, 관리자는 Supabase 이메일/비밀번호 경로를 사용. 앱은 `getSession`/`onAuthStateChange`로 세션 변화를 반영하지만, 이메일 확인·토큰 만료/갱신·OAuth provider 설정과 탈퇴 후 실제 연동 상태는 운영 설정 또는 별도 계정으로 확인하지 못함. |
| 회원 탈퇴·투표 중복 방지 | 소스 구현 · migration 미확인 | `withdraw_siseon_member`는 Kakao identity 회원만 허용, 투표 계정 연계를 끊고 안건별 변환 표식을 투표 마감까지 유지하며 탈퇴 사유를 private history에 90일 기록한 뒤 auth user를 삭제. 15분 정리 cron이 소스에 있음. 운영 DB 적용/실행 이력은 미확인. |
| 운영자 접근과 역할 | 일부 확인 · 운영환경 미검증 | 브라우저 진입 가드와 Edge Function `user_roles.role='admin'` 검사는 소스에서 확인. MFA, 운영자 최소 권한/역할 분리, 복구 계정, 권한 변경 승인과 비관리자 실제 거부 테스트는 확인하지 못함. |
| 투표·토론 수명주기 | 원칙 및 DB 코드 존재 · 운영환경 미확인 | 소스 migration은 투표 공개 30일, 1회 변경, 이후 댓글 90일까지 허용 및 read-only 전환 조건을 구현. 공개/마감 예약 cron과 실제 migration 적용·운영 결과를 대조하지 못함. |
| 이용자 제안 | 코드 구현 · 운영환경 미확인 | 15일 동안 실제 회원 10명 관심 기준을 집계해 후보 등록하는 cron이 소스에 있음. 목표 충족 후 관리자 검토/미채택 사유 안내가 운영에서 이행되는지는 확인하지 못함. |
| 신고·이의제기 | 부분 구현 · 절차 보완 필요 | 관리자 신고 조치 UI와 문의 경로는 있음. 별도 이의제기 상태/기한/담당 절차, 신고와 게시글 상태의 단일 트랜잭션은 확인되지 않아 SQL 검토 초안을 작성. |
| 개인정보 안내·보존 | 공개 안내 존재 · 확정 필요 | 개인정보 처리방침에 90일 탈퇴 사유 보관, Supabase/Kakao/GitHub 사용 등을 적고 있지만, 처리방침 본문이 보호 담당 연락처·외부 업체 처리 및 국외 이전 조건은 운영 설정/계약 확인 뒤 확정한다고 명시. 실제 업체별 전송·보존과 일치하는지 검토 필요. |
| 백업·복구 | 운영 절차 미확인 | 저장소의 운영 문서에서 백업 주기, 복구 리허설, 책임자와 RTO/RPO runbook을 찾지 못함. Supabase 유료 플랜 및 PITR 등 실제 구성은 조회하지 않음. |
| 장애·AI 사용량 경보 | 미구현 또는 확인 불가 | API 기능은 실제 모델별 사용량·성공률·응답시간·예산 알림을 저장하지 않음. 장애 알림 수신자·Edge cron 실패 감시 runbook도 저장소에서 찾지 못함. 외부 Supabase/GitHub 모니터링 설정은 확인하지 않음. |
| 문의 지원 | 부분 구현 | 회원 문의는 서비스 내 저장/회원 페이지 답변 상태로 관리되며 자동 이메일 발송은 확인되지 않음. 계정 연결 없는 과거 문의는 마이페이지 답변 전달이 제한됨. 제휴문의도 폼/내부 상태가 주 경로이며 외부 CRM 연동은 없음. |
| 접근성·모바일 | 1개 화면 표본 확인 | 관리자 대시보드 390×844에서 전역 가로 넘침은 없고 메뉴 strip은 가로 스크롤. 나머지 관리자 폼의 터치·키보드·스크린리더 접근성은 검증하지 않음. |

## 검증 결과 및 배포 상태

- `node --test tests/admin-operations.test.cjs tests/admin-ai-settings.test.cjs`: 8/8 통과.
- `node --check app.js`, `node --check content-automation.js`, `node --check admin-operations.js`: 통과.
- `git diff --check`: 통과.
- 브라우저 관리자 쓰기 동작, API 호출, Supabase 런타임/RLS, Edge Function 빌드·배포는 검증하지 않았다.
- GitHub Actions runs `48464031058` (`632864d`), `48464842778` (`7e842c1`), `48465096508` (`c766a85`), and `48465378385` (`e5fd792`) all completed successfully. Live site reload served the three current JS cache URLs and updated admin guidance; dashboard rendering was checked read-only. Admin mutation controls and actual API calls were not exercised.
- A 390×844 live admin dashboard viewport check found no document-level horizontal overflow; KPI cards reflow to two columns and the wide admin menu uses a horizontally scrollable strip. This checks the dashboard only; individual menu forms and narrow-device touch flows remain unverified. The temporary viewport override was reset.
- At this audit revision, `origin/main` is at `e5fd792`. The working tree contains only pre-existing untracked `LAUNCH-REVIEW.md` and `supabase/.temp/`, which were not staged or modified.
- The live `content-admin` Edge Function endpoint returned HTTP 200 to an unauthenticated CORS `OPTIONS` preflight with no request body; response advertised `POST, OPTIONS` and `Access-Control-Allow-Origin: *`. This confirms a deployed endpoint is reachable, not the function revision, secret presence, database migration state, or authorization behavior. CORS is not an access control; server-side admin verification remains required. No operational rows or function actions were requested.
- 공개 운영 로그에 2026-12-07 출시 점검/정리 작업 문구와 테스트 대상 ID가 들어간 이전 기록이 노출되는 것을 조회 중 확인했다. 이번 점검에서 해당 변경을 만들거나 조치하지 않았다. 실제 데이터 변경 기록인지, 테스트 표식이 붙은 로그 데이터인지는 증거만으로 구분할 수 없어 운영자가 출처·대상 레코드와 승인 기록을 대조해야 한다.
- Supabase Edge Function 소스의 EXAONE 모델 ID 정정은 GitHub에 반영했지만, 별도 함수 배포는 실행하지 않았다. 새 함수 버전 적용에는 Supabase 함수 배포 승인이 필요하다.

## 운영 준비도와 승인 필요

1. **AI 후보 공개 정책:** 사람의 사전 검토와 승인만 허용하기로 결정됐다. 자정 무작위 자동 승인 코드를 로컬에서 제거했고, 배포 후 scheduler 동작 및 서버 데이터 상태를 확인해야 한다.
2. **DB 변경 승인:** 신고 글 상태+신고 상태를 원자 처리하는 검토용 SQL·롤백 초안을 [`draft-report-moderation-rpc.md`](draft-report-moderation-rpc.md)에 작성했다. 적용 전 target_type/target_id 실제 스키마 확인, RLS 검토, 스테이징 fixture와 백업 복구 검증이 필요하며 이번에는 적용하지 않았다. telemetry/content-audit 초안도 운영 schema 및 cron 읽기 전용 확인 후 적용 승인 대기다. 편집 초안+제안 상태, 편집 상태+감사 로그의 원자 처리는 별도 설계가 필요하다.
3. **운영 정책 결정:** 탈퇴 사유 보존 목적·보존 기간, 신고 원문 접근 최소화·이의신청 절차, 운영자 역할 분리/감사 변경 이력, 백업 복구 주기와 장애 알림 수신 담당자.
4. **AI 프라이버시:** 공개 댓글 원문을 OpenRouter/Groq에 보내기 전 연락처·실명 등 PII를 제거하거나 AI 요약을 비활성화할지 승인 필요. 무료 tier의 데이터 처리 조건도 약관과 안내문에 반영해야 함.
5. **운영량 확장:** 관리자 목록의 하드코딩 행 제한, 서버 pagination/exact counts, 신고 중복 수/감사로그 pagination을 적용할 DB/API 설계 필요.
6. **감사 기록 추적:** 대시보드에서 보인 2026-12-07 점검 기록의 테스트 ID와 조치 내역을 실제 `admin_audit_log`/대상 레코드/릴리스 승인 자료와 대조한다. 오기 또는 테스트 로그라면 보존 정책에 따라 정정·마스킹 여부를 승인하고 처리한다. 조사 전 로그나 대상을 삭제하지 않는다.

## 현재 미검증

- Deno Edge Functions의 실제 배포 버전. `content-admin`의 public preflight responds, but its deployed revision and other Edge Function versions are unknown. GitHub Pages Action is separate and does not deploy Supabase Edge Functions.
- Supabase production migration history/RLS 실제 적용·시크릿 존재 여부·integration_connections의 상태값. 비밀값은 확인하지 않음.
- 실제 역할별 API 호출의 품질/응답시간/무료 quota·요금, 이미지 품질 비교. 실제 호출 승인 전까지 미실행.
- 관리자 로그인 세션, 실제 메뉴의 live data/모바일 반응형, 비관리자 거부, 실제 RLS 오류 동작.
- 실제 회원 1,000명 기준 AI 봇 중단 설정, cron의 마지막 실행 로그와 자동 승인된 후보의 실제 현황.
- 2026-12-07 출시 점검·정리 운영 기록이 실제 조치와 어떻게 대응되는지, 테스트 표시가 필요한지.
- `README`와 `CONTENT_GOVERNANCE.md`의 과거 데모 인증·브라우저 저장 설명을 현재 Supabase 코드 경로와 운영 환경 미확인 범위로 정정했다. 초기 주제 편성 예시와 실제 공개 안건 데이터도 분리해 설명한다.

## 후속 점검 — 2026-12-10

- 관리자 문의 화면은 저장된 본문이 없는 행에 `기존 시연 문의의 상세 본문입니다.`를 표시하고 있었다. 이는 실제 문의 본문으로 오인될 수 있어 `상세 내용이 저장되지 않은 문의입니다. 추가 확인이 필요합니다.`로 변경했다. 누락 메시지가 임의의 시연 데이터로 대체되지 않는 회귀 테스트를 추가했다.
- 커밋 `590545e`를 `main`에 push했으며 GitHub Actions run `48466673488` (`Deploy GitHub Pages`)가 `completed / success`로 종료됐다. `https://siseontalk.com/app.js`는 HTTP 200을 반환했고, 새 안내 문구 포함 및 이전 시연 문구 부재를 확인했다.
- 읽기 전용으로 라이브 관리자 대시보드에 접근해 Supabase 관리자 권한 확인 표시와 메뉴별 데이터 연결 상태를 확인했다. 개인별 운영 기록은 더 열람하거나 복사하지 않았다. 이는 관리자 로그인·대시보드 일부의 현재 상태만 증명하며 모든 메뉴의 CRUD/RLS 동작을 검증한 것은 아니다.
- `node --test tests/admin-operations.test.cjs tests/admin-ai-settings.test.cjs`: 9/9 통과. `node --check` 3개 JS 파일과 `git diff --check` 통과.
- 작업 브랜치는 `main`과 `origin/main`이 일치한다. 기존 미추적 `LAUNCH-REVIEW.md`, `supabase/.temp/`는 변경하지 않았다.
- 라우팅 소스를 대조해 콘텐츠 자동화와 베타 봇 양쪽이 OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` → Groq `openai/gpt-oss-120b` 순서를 명시하는 것을 확인했다. 관리자 UI의 경로 안내와 Edge Function 상수의 일치를 회귀 테스트에 추가했다.
- Gemini 이미지 검수 연결 확인과 운영 검수는 같은 `gemini-3.5-flash-lite` 모델 ID를 쓰지만, 연결 확인에 리터럴이 중복돼 있었다. 연결 확인도 `IMAGE_REVIEW_GEMINI_MODEL` 상수를 사용하도록 정리하고, 양 경로가 같은 모델을 사용하는지 테스트했다. 모델 동작은 바꾸지 않았다.
- 후속 테스트 결과: `node --test tests/admin-operations.test.cjs tests/admin-ai-settings.test.cjs` 14/14 통과. mock `fetcher`로 OpenRouter 429 실패 뒤 Groq 성공, 모델 ID, 시도 이력 저장을 실행 검증했다. 외부 요청은 발생시키지 않았다. `node --check` 3개 JS 파일 및 `git diff --check` 통과. 이 환경에 Deno CLI가 없어 Edge Function TypeScript 컴파일은 확인하지 못했다.
- 이 변경은 Edge Function 소스의 동일 모델 상수화와 테스트만 포함해 Supabase 함수 재배포를 하지 않았다. 실제 배포 버전·API 연결 상태·벤치마크는 여전히 미확인이고, 외부 모델 호출도 실행하지 않았다.
- `refreshAdminOperations()`의 자유게시판 댓글 조회는 응답 오류를 무시해 실패를 “댓글 없음”으로 표시할 수 있었다. 실패를 `comments=null` 상태로 분리하고, 관리자 화면에는 “댓글 확인 불가”와 다시 확인 안내를 보여주도록 변경했다. 실제 빈 배열은 계속 “등록된 댓글이 없습니다.”로 표시한다. 세 경우(조회 실패/정상 빈 목록/댓글 존재)의 회귀 테스트를 추가했다.
- 자유게시판 댓글 상태 변경 뒤 브라우저 캐시가 이전 관리자 스크립트를 재사용하지 않도록 `admin-operations.js`와 `app.js` 버전 키를 `admin-comments-20261210`으로 갱신하고 이를 검사하는 회귀 테스트를 추가했다. 커밋 `1a450a8`의 Pages run `48468436568`는 성공했다.

## 후속 점검 — 2026-12-11

- 최신 체크아웃은 `main`과 `origin/main`이 `9d411d3`에서 일치한다. 기존 미추적 `LAUNCH-REVIEW.md`와 `supabase/.temp/`는 변경하지 않았다.
- 전역 AI 호출 검색으로 운영 텍스트 라우터 외에 `topics-rewrite` 직접 OpenRouter 호출, `content-admin`의 이미지 생성/검수 및 역할별 모델 시험, `beta-bot-runner` 예약 실행 경로가 있음을 다시 대조했다. 역할별 시험은 운영 라우팅과 다른 모델을 직접 호출하며, 실제 요청·외부 전송·비용이 발생할 수 있어 누르지 않았다.
- 읽기 전용으로 확인한 OpenRouter의 최근 관리자 상태는 `nvidia/nemotron-3-ultra-550b-a55b:free` 연결 오류였고 저장된 오류는 생성 결과 JSON 형식 검증 실패였다. `integration-test`는 API 호출 후 엄격한 JSON 파싱까지 통과해야 연결 성공으로 기록한다. 그러므로 이 오류만으로 키 인증 실패를 결론 내릴 수 없다. 반면 실제 운영 생성도 JSON 객체 파싱이 필수라서 해당 상태를 정상 연결로 강제 처리해서는 안 된다.
- 이 모호성을 줄이기 위해 오류 문구를 “API 응답은 받았지만 JSON 형식 검증에 실패했다”로 구분했다. 운영 생성의 실패 상태와 모델 라우팅은 그대로 유지하고, 인증·네트워크 오류와 구별하도록 했다. 실제 OpenRouter 호출은 하지 않았다.
- 테스트 우선 회귀 검사에서 처음에는 새 진단 함수가 없어 기대한 대로 실패했고, 구현 뒤 전체 관리자/AI 모의 테스트는 15/15 통과했다. `node --check` 3개 브라우저 JS 파일과 `git diff --check`도 통과했다. Node의 TS-module-type 경고는 남았다.
- 사용자의 별도 승인 후 `content-admin` 한 개만 Supabase production에 배포했다. CLI는 `Deployed Functions`를 반환했고, 읽기 전용 `functions list`에서 `content-admin`이 `ACTIVE`, version `108`로 확인됐다. DB migration과 운영 데이터 변경은 없었다. Docker는 실행 중이 아니었지만 CLI 배포는 성공했다.
- 커밋 `d2bd0a1`을 `main`에 push한 뒤 GitHub Actions `Deploy GitHub Pages` run `48689303043`가 `completed / success`로 끝났다. 이 push에는 프론트엔드 파일 변경이 없었으므로 페이지 콘텐츠 동작은 바뀌지 않았다.
- 인증 토큰·scheduler secret을 넣지 않은 무해한 POST로 배포 Edge Function의 서버 측 경계를 확인했다. `content-admin`은 `403 로그인 필요`, `publish-scheduled`와 `beta-bot-runner`는 각각 `401 unauthorized`를 반환했다. 권한 없는 요청에 회원 조회·AI 호출·게시 작업이 실행되지 않았다. 이는 비관리자 사용자 계정별 역할·세부 RLS까지 증명하지는 않는다.
- 운영자 세션의 라이브 관리자 메뉴 15개를 하나씩 열어 페이지 제목·선택 상태를 확인했다. 데스크톱 1280px와 모바일 390×844에서 각 메뉴의 document/body 폭이 viewport보다 커지지 않았다. 폼 저장·버튼 쓰기 기능은 누르지 않았다. API 설정은 AI 5/6, 마케팅 채널 2/2 연결로 표시됐으며 OpenRouter는 JSON 응답 형식 오류였다. Gemini의 현재 운영 검수 모델은 3.5 Flash-Lite인데 카드에는 11월의 테스트 기록 모델 3.1 Flash-Lite가 “연결 계정”처럼 표시되어 이를 “최근 테스트 모델”로 명확히 바꾸는 UI 개선을 추가했다. 실제 키·토큰과 사용자 식별 정보는 열람하지 않았다.
- 관리자 API 카드 표기 개선의 회귀 테스트는 처음 코드 변경 전에 실패했고, 구현 후 전체 모의 테스트 16/16 통과, 브라우저 JS 3개 `node --check`와 `git diff --check` 통과. 커밋 `b456b11`의 GitHub Pages run `48690877007`은 `completed / success`였고, 캐시 갱신 후 라이브 API 설정에서 Gemini 행이 `최근 테스트 모델 · Gemini · gemini-3.1-flash-lite`로 표시되는 것을 확인했다. 운영 검수 경로 `gemini-3.5-flash-lite` 설명과 과거 테스트 기록이 구분됐다. 테스트 버튼은 누르지 않았다.
- 실제 연결 오류 문구를 확인하려면 관리자 인증 후 `저장된 정보 테스트`를 실행해야 하지만 실제 OpenRouter 요청이 발생하므로 비용·한도 사용 승인 전에는 실행하지 않았다. 모델 벤치마크, 모든 관리자 메뉴의 쓰기/권한/반응형 런타임 점검은 계속 미완료다.

### 모델 비교 1회 호출 예산 (2026-12-11)

`api-role-test`의 `topic_selection`에 동일한 합성 소재를 넣고 예산을 확인한 5개 공급자에 1회씩 보내는 비교를 제안한다. 역할 테스트는 운영 route를 변경하거나 결과를 저장하지 않지만, 각 요청은 외부 공급자에 전송된다. 아래 상한 추산은 **요청당 입력 1,000 tokens + 출력 한도 1,000 tokens**를 적용하고, 무료 tier가 소진된 경우에도 유료 standard 요금으로 계산했다.

정정: 현재 `topic_selection` 역할 시험 코드에는 OpenAI `gpt-6-luna`, Gemini `gemini-3.5-flash`, EXAONE `k-exaone`, Groq `openai/gpt-oss-120b`, OpenRouter `nvidia/nemotron-3.5-lightning:free`, Cloudflare `@cf/meta/llama-3.3-70b-instruct-fp8-fast`의 **6개** 경로가 있다. 아래 5개 예산은 EXAONE 가격 미확인으로 이를 제외한 제안 비교 범위다. 이때 OpenRouter에서 시험하는 `nemotron-3.5-lightning:free`는 운영 안건 생성 기본값인 `nemotron-3-ultra-550b-a55b:free`와 다른 모델이므로, 그 시험 결과를 운영 모델의 품질 증거로 간주하면 안 된다. 공급자·모델 매핑은 `supabase/functions/content-admin/index.ts`의 `api-role-test`가 기준이다.

| 공급자·역할 테스트 모델 | 1회 상한 추산 | 근거 |
|---|---:|---|
| OpenAI `gpt-6-luna` | `$0.00060` | 입력 1,000 + 출력 1,000 tokens 상한, 표준 입력 `$0.10/M`, 출력 `$0.50/M`; [GPT-6 Luna 공식 모델 요금](https://developers.openai.com/api/docs/models/gpt-6-luna) |
| Gemini `gemini-3.5-flash` | `$0.01050` | 표준 입력 `$1.50/M`, 출력 `$9/M`; 무료 tier는 무료지만 입력이 제품 개선에 쓰일 수 있음. [Gemini 공식 요금표](https://ai.google.dev/gemini-api/docs/pricing) |
| Groq `openai/gpt-oss-120b` | `$0.00104` | 입력 1,000 + 출력 1,000 tokens 상한, 2026-12-11 공식 가격 입력 `$0.33/M`, 출력 `$0.71/M`; [Groq 공식 모델 요금](https://console.groq.com/docs/model/openai/gpt-oss-120b) |
| Cloudflare Llama 3.3 70B | Free 한도 내 `$0`; Free 한도 초과 요청은 실패. Paid 초과 사용량은 Neurons 기준 과금 | 모델 입력 `$0.293/M`, 출력 `$2.253/M` 환산치는 usage 비교용이다. 플랫폼 과금은 Free 하루 10,000 Neurons 및 Paid 초과분 `$0.011/1,000 Neurons` 기준. [플랫폼 요금](https://developers.cloudflare.com/workers-ai/platform/pricing/), [모델 안내](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/) |
| OpenRouter Nemotron 3.5 Lightning `:free` | `$0` 모델 단가 | 역할 시험에서 쓰는 정확한 모델은 `nvidia/nemotron-3.5-lightning:free`. `:free`는 모델 토큰 요금 `$0`, 기본 20 req/min·50 req/day이며 실패도 일일 quota에 계산된다. 이 모델은 `response_format` JSON 강제를 지원하지 않아 파서 검증에 의존한다. OpenRouter 안내는 이 무료 endpoint에 개인정보·기밀자료를 올리지 말라고 명시한다. [모델 문서](https://openrouter.ai/nvidia/nemotron-3.5-lightning:free), [무료 모델 한도](https://openrouter.ai/collections/free-models) |
| EXAONE `k-exaone` | 산정 불가 | 공식 모델 문서에서 공개 가격을 확인하지 못해 이번 상한 계산에서 제외. [EXAONE API 모델 문서](https://docs.exaone.ai/en/docs/k-exaone) |

다섯 공급자에 1회씩 보낸다고 가정한 보수적 총 상한은 약 `$0.014686`이다. 각 공급자 호출당 1,000 input + 최대 1,000 output tokens를 가정하고 무료 tier 잔량을 비용에서 빼지 않았다. 이는 확정 청구액이 아니며 플랫폼 세금·계정별 과금 조건은 포함하지 않는다. 아래 가상 입력만 사용하고 회원·운영 자료는 전송하지 않는다. 공개 요금은 2026-12-11에 다시 확인했다.

> 퇴근 시간 이후 상사가 메신저로 업무 요청을 보냈다는 직장인 경험담이 논의되고 있습니다. 다음 날 답해도 되는지, 즉시 응답해야 하는지 의견이 나뉩니다.

이번 비교 요청은 사용자 승인을 기다리는 중이며 어떤 공급자에도 요청을 보내지 않았다.

### 관리자 AI 사용량 계측 — 2026-12-11 로컬 구현

- 승인된 설계에 따라 로컬에 `ai_usage_events` migration 초안, Edge Function 계측, `ai-usage-summary` 관리자 집계 action과 API 설정 화면의 사용 현황 표를 추가했다. 공급자가 주지 않는 사용량과 알려지지 않은 비용은 NULL/산정 불가로 표시하고, 프롬프트·결과·원본 오류·사용자 식별자는 저장하지 않도록 했다.
- 운영 실행에서 `integration_connections.last_tested_at`/모델 라벨이 연결 테스트처럼 덮이는 동작을 막고 cooldown만 갱신하도록 했다. 최근 테스트 메타데이터와 런타임 사용 요약은 화면에서 구분된다.
- 비용 이벤트는 제한된 날짜 버전의 텍스트 요금표 기준 추정치다. 실제 청구액이 아니며 무료 할당량·크레딧·계정 요금제를 반영하지 않는다. Cloudflare Workers AI 값은 토큰 단가의 비교용 환산치이며, 실제 과금은 10,000 Neurons/일 무료 할당량과 Paid 플랜의 Neurons 청구를 따른다. 이미지 가격 및 요금표에 없는 모델은 산정하지 않는다. 고정 `:free` 모델 단가만 사용량 여부와 무관하게 0으로 표시하고, 나머지 가격 있는 텍스트 모델은 입력·출력 토큰이 모두 제공될 때 계산한다. 요금표 갱신 전 비용 열을 실제 청구액으로 해석하지 않는다.
- 로컬 검증 및 배포 업데이트 (2026-12-11): `node --test tests/*.test.cjs` 36/36 통과, 주요 browser JS `node --check`, `git diff --check` 통과. commit `95dccdcd3ad47e69f60e53006d9c37e9ccf38f69`가 GitHub Pages run `48702314270` 성공으로 배포됐다. 실제 Pages는 정적 파일 배포이며 Supabase Edge Function을 배포하지 않는다.
- 사용자가 승인한 90일 보존을 반영해 telemetry migration 초안에 매일 `pg_cron` 정리 job을 추가했다. 적용 시 90일 초과 telemetry 행은 영구 삭제된다. 운영 migration은 미적용이므로 실제 보존 동작은 미검증이며, production의 동일 이름 job, 초과 행 수, cron/runtime와 권한 확인 및 적용 승인이 남아 있다.

| API 설정/역할 테스트 | 정적 관리자 UI Pages 배포 / telemetry backend 대기 | `ai-usage-summary`는 `requireAdmin()` 다음에만 실행되며 7/30/90일만 허용. 운영 `ai_usage_events` 테이블은 아직 없어서 계측 집계는 운영에서 동작하지 않음 | UI 배포됨 / backend 미배포 |

해당 메뉴에 추가된 Node 회귀 테스트는 UI 렌더링 계약·권한 코드 순서·허용 기간·개인정보 최소 이벤트 모델을 확인한다. 실제 비관리자 세션, DB RLS, SQL 실행 결과, 대시보드 렌더링은 확인하지 않았으므로 `정상` 또는 배포 완료로 분류하지 않는다.

### AI 안건 검토 상태 중복 저장 경로 — 로컬 수정

- 로컬 코드에서 운영 검토 대기열의 주 저장소는 이미 `topic_candidates`였지만, `editorialState.pending/history/approved/archived` 전체를 브라우저 저장소와 `admin_site_state`에 다시 저장하고 관리자 새로고침 때 다시 덮어썼다. 일부 메뉴 변경은 이 비동기 저장을 기다리지 않았다.
- 이 중복 저장/읽기 경로를 제거했다. 서버 후보 목록은 `siseon-topic-candidates-loaded`로 화면에 반영되고, 공개/보관 상태는 공개 안건 조회·관리 action에서 가져온다. 브라우저에는 사용자별 화면 선호 `activeIssueIds`만 남긴다. 기존 브라우저 캐시의 큐/이력 복사본은 시작 시 제거된다. 상태 변경 감사 기록은 `content_audit`에 승인(`topic_admin_approved`), 반려(`topic_rejected`), 즉시 게시(`topic_published_immediately`), 보관/삭제 action이 코드상 각각 쓰며, 감사 이력의 런타임 연동 여부는 미검증이다.
- 회귀 검사는 기존 중복 저장 코드가 남아 있을 때 실패하고 수정 뒤 통과했다. 이는 코드 구조 검증이다. 실제 로그인 상태, 새로고침 후 후보·공개 기록, 여러 관리자 간 동기화는 라이브에서 확인하지 않았다.
- 운영 기록 메뉴는 서버 원천 두 곳을 합쳐 표시하며, 불러오기 실패를 정상적인 빈 상태와 분리하도록 수정·Pages 배포했다. production에는 `content_audit` 테이블이 존재하나 현재 policy가 없고 service_role에 광범위 ACL이 있다. 업데이트된 초안은 service_role 권한을 INSERT/SELECT로 제한한다. migration 적용 전이며 실제 UI 관리자 읽기는 아직 검증하지 않았다.
- 라이브 홈페이지 모바일 화면을 읽기 전용으로 확인했을 때 투표 카드 한 건의 소개 문장이 `…병용이 29.`에서 끊겨 노출됐다. 원인은 카드 첫 문장 분리식의 `\s*`가 0자 공백도 허용해 소수점 `29.3%`의 마침표 뒤에서 분리한 것. 로컬에서 분리 조건을 실제 공백으로 바꾸고, 긴 문장은 단어 경계에서 말줄임표로 끝내도록 공통 요약 함수를 추가했다. 소수점 비율 및 긴 문장 회귀 테스트를 추가했으나, 정적 사이트 배포 전이라 라이브 수정 여부는 아직 확인하지 않았다.

### 승인 후 진행 — 2026-12-11

- 운영자가 AI 후보를 승인 전에 검토해야 한다는 정책이 승인됐다. `content-admin.runTopicSchedule()`에서 자정 무작위 pending 후보 선택·자동 승인·예약 경로를 제거했다. 매일 후보 생성, 만료 처리, 사람 승인으로 예약된 안건의 07:00 공개는 유지한다. cron 요약은 `automaticApprovalDisabled: true`를 보고한다. 로컬 회귀 검사에서 자동 승인 호출 경로가 없고 후보 생성 경로는 유지되는 것을 확인했다.
- 사용자가 합성 기본 소재로 모델별 한 번의 실제 API 요청을 승인해 운영 사이트 관리자 역할 테스트에서 실행했다. 결과는 [`ai-model-comparison-2026-12-11.md`](ai-model-comparison-2026-12-11.md)에 기록했다. Gemini 3/5 성공이었고 OpenAI 401, OpenRouter token-limit 실패였다. 비교 테스트 UI의 OpenRouter 모델 표기가 실제 요청 모델과 달랐으므로 로컬 `ai-api-test.html`을 `nvidia/nemotron-3.5-lightning:free`로 맞췄다. 비용·quota의 실제 청구 상태는 공급자 콘솔이 없어 확인하지 못했다.
- 전체 회귀 테스트 `node --test tests/*.test.cjs`: 36/36 통과. 변경 JS 세 파일 `node --check`, `git diff --check`도 통과했다. 저장소에 `npm test` script가 없어 그 명령은 실패했지만, 프로젝트에 포함된 Node 테스트 러너를 직접 호출해 전체 테스트를 실행했다. Node는 `.ts` 모듈을 읽는 테스트에서 `MODULE_TYPELESS_PACKAGE_JSON` 성능 경고를 출력했으며 테스트 실패는 아니다.
- Supabase에 사용자가 로그인해 준 뒤 production schema, ACL/RLS, migration tracking과 pg_cron job 이름/스케줄을 읽기 전용으로 확인했다. `content_audit`는 존재하고 schema는 초안과 부합하지만 RLS policy는 없으며 service_role 권한이 넓다. `ai_usage_events` 및 두 draft migration 기록은 없다. 8개 cron job 모두 활성이고 telemetry cleanup job은 아직 없으며 telemetry 테이블이 없어 초기 만료 대상은 0행이다. Supabase 대시보드에 예약 백업이 없다.
- 라이브 운영자 세션으로 API 설정의 AI 사용 현황을 열었고 `지원하지 않는 요청입니다. (HTTP 400)` 및 빈 테이블 상태를 확인했다. telemetry 테이블이 아직 없는 상태라 기간별 집계 기능은 정상 동작하지 않는다. UI가 오류를 감추지 않지만, 표시한 에러는 서버 기능 미배포/요청 불일치 가능성을 알려주며 배포 Edge Function 전체 소스를 내려받아 직접 대조하지는 못했다.
- 라이브 운영 기록 메뉴의 새 `content_audit` source는 권한 또는 DB 구성 오류로 읽히지 않았고, 다운로드 버튼은 비활성화됐다. 기존 `admin_audit_log` 이력은 나타난다. 이는 production에서 policy/권한 migration 및 실제 접근 검증이 필요한 것을 확인한다.
- 라이브 회원 목록은 실제 회원 2명을 읽어 표시했고, 조치 UI(권한 선택, 경고, 7일 정지)가 노출되는 데까지 확인했다. 조치/검색/filter는 변경을 만들지 않도록 실행하지 않았다.
- GitHub Pages 최신 정적 사이트는 commit `95dccdcd3ad47e69f60e53006d9c37e9ccf38f69`에서 성공 배포됐다. GitHub Pages와 Supabase 함수 배포는 별개다. Supabase project에 GitHub repository integration이 연결되지 않았으며 Edge Functions 화면에는 `beta-bot-runner`, `content-admin`, `publish-scheduled` 세 함수가 있다. `content-admin` 화면상 업데이트는 2시간 전으로 로컬 commit에 담긴 자동 승인 수정이 배포됐다고 볼 증거가 없다.
- 남은 항목은 content-admin 로컬 변경을 production에 안전하게 배포하는 경로/승인, 양 migration 별도 적용 승인, `is_siseon_admin()` 실제 함수 정의 및 계정별 RLS 테스트, 관리자 메뉴 전체 CRUD·모바일 runtime 검증이다. 함수 변경의 deployed source 비교 및 사용자 영향 없는 검증은 계속한다.

### 후속 운영 화면·베타 콘텐츠 점검 — 2026-12-11

- 운영자 세션에서 신고·게시글 화면을 읽기 전용 확인했다. 처리 대기 중인 항목으로 보이는 신고가 1건 노출되고, 대상 게시글은 이미 `삭제됨` 상태다. 신고 설명에는 시스템 검증용 테스트이며 검증 뒤 즉시 완료 처리하라는 문구가 남아 있다. 실제 화면은 `위반 아님`, `게시글 복구`, `회원 제재 검토` 조치를 제공한다. 화면의 대상·문구만으로 이것이 승인된 테스트 데이터인지, 누가 생성했고 왜 미처리인지 확정할 수 없으므로 어떤 조치도 누르지 않았다. 운영 기록/DB에서 출처를 확인하고 담당자가 처리 결정을 내려야 한다.
- 회원 탈퇴 관리는 최근 90일 기준 전체 0건, 당일 0건과 빈 상태를 표시했다. 회원 문의에는 접수 2건과 검토·답변·완료 동작이 보였고, 제휴 문의는 0건이었다. 문의 본문이나 저장 동작은 열지 않았다. 운영 기록은 여전히 `content_audit` 읽기 오류 영향으로 기록 다운로드가 비활성화되어 있다.
- 이슈 토론 글 관리에는 숨김 버튼이 있는 게시물 목록과 비어 보이지 않는 과거 항목들이 나타났다. 신고, 문의 응답, 게시글 숨김/복구를 실행하지 않아 저장 성공·오류·감사 이벤트와 실제 비관리자 차단은 미검증이다.
- 대시보드의 자유게시판 건수 137과 관리자 메뉴 진입 후 표시된 100의 차이를 운영 Supabase SQL Editor에서 개인정보 없이 `status,count(*)`만 읽어 확인했다. `open_talk_posts`에는 공개 글 137건이 있다. PostgREST 반환 상한으로 `.limit(1000)` 요청도 첫 100행만 도착했고, 클라이언트에는 다음 구간 조회가 없었다. 로컬 `fetchPagedRows()`가 100행 단위로 1,000행까지 이어 읽고 exact count 또는 추가 페이지 확인으로 상한 도달을 감지하도록 고쳤다. 1,000행을 넘으면 메뉴에 조회 상한 경고를 표시한다. 문의/제휴/공지/신고/회원/주제 제안/토론 글/운영기록, 자유게시판 댓글 및 제안 반응 집계도 같은 페이지 조회를 사용하도록 연결했다. 커밋 `c99079b` GitHub Pages Actions run `48706869389`는 build/deploy 성공했다. 라이브 관리자에 재로그인해 자유게시판 메뉴 배지가 **137**로 갱신되어 서버 전체 건수와 일치하는 것을 읽기 전용 확인했다. 글 조치 동작은 실행하지 않았다.
- Supabase Edge Functions 목록에서는 `beta-bot-runner`가 10일 전 업데이트, 최근 1시간 요청 2건, 5xx 0%로 표시됐다. 예약 `siseon-beta-bots`와 retry cron은 production에서 활성 상태다. source revision은 직접 비교하지 못했고 함수 수정 배포 증거도 없다. GitHub Pages run #599는 commit `c21f21e`로 성공했지만 정적 사이트만 배포하며 Edge Function의 동작은 바꾸지 않는다.
- 운영 자유게시판의 AI 표시 계정 게시글을 읽기 전용 표본 확인한 결과, AI가 실제 신청·투자·방문 경험을 한 것처럼 서술한 글이 여러 건 보였다. 운영원칙상 이런 가공된 일화는 회원을 오도할 수 있다. 생성 프롬프트와 검증 코드에 1인칭 및 `최근 … 직접 … 경험했습니다` 패턴을 막는 로직을 추가했고, 새 사례(`최근 … 참여하면서 … 경험했습니다`, `지난 주말 … 이용해 보고 … 느꼈습니다`)가 기존 검사에서 빠지는 회귀를 테스트 우선으로 확인한 뒤 필터를 넓혔다. 정규식 가드는 표현 변형을 전부 막지 못하며 Supabase 함수에 배포 전이라 기존 공개 글에는 효력이 없다. 게시글이나 운영 데이터는 변경하지 않았다.
- `node --test tests/*.test.cjs`: 42/42 통과. `app.js`, `admin-operations.js`, `content-automation.js`의 `node --check` 및 `git diff --check` 통과. Deno Edge Function 컴파일 도구가 없어 beta function Deno 컴파일·런타임은 미검증이다. 검증 거부는 `routeAi()`의 실패로 처리되어 뒤의 공급자로 진행할 수 있으므로 OpenRouter 결과가 거부되면 Groq 대체 요청이 발생할 수 있다. 실제 비용은 Groq 계정이 Free인지 Developer인지에 따라 다르다. 당시 배포는 승인 대기였고 아래에서 승인·완료 결과를 갱신한다.
- 사용자가 OpenAI 외 공급자는 유료 모델을 사용하지 않는다고 확인했다. 운영 API 설정 화면에서 실제 자동 경로가 OpenRouter free → Groq `openai/gpt-oss-120b`이고, 계정 요금제 자체는 화면에 노출되지 않는 것을 확인했다. 최신 Groq 문서는 Free tier의 요청 한도를 안내하고, Developer tier 전환 시 결제 수단과 토큰별 청구가 적용된다고 설명한다. 개별 조직의 요금제와 청구 내역은 공급자 콘솔 접근 없이 검증하지 못했다. 관리자 문구를 `Free tier` 한도 내 무과금/한도 초과 요청 거부와 `Developer tier` 토큰 과금으로 분리해 정정했다 ([Groq Billing FAQs](https://console.groq.com/docs/billing-faqs), [GPT-OSS 120B 가격](https://console.groq.com/docs/model/openai/gpt-oss-120b), [Rate Limits](https://console.groq.com/docs/rate-limits)).
- beta-bot-runner 허위 경험 가드의 운영 배포는 사용자가 승인했다. OpenRouter 응답이 검증에서 거부될 때 Groq로 대체될 수 있다. 사용자는 OpenAI 이외 유료 사용을 원하지 않는다고 확인했으며 현재 공유한 방침상 Groq Free tier를 전제로 진행한다. Free tier 한도를 넘으면 공급자 문서상 429로 실패할 수 있고, Developer tier 청구 여부는 계정에서 확인되지 않았다. 이 변경으로 DB migration 또는 기존 글 조치는 수행하지 않는다. 배포 완료 결과는 아래에 기록했다.
- 승인된 배포 이후 `content-admin`의 무작위 후보 자동 승인 경로를 제거한 버전을 production에 배포했다. Supabase CLI의 `functions list`에서 `content-admin`은 `ACTIVE`, version `109`로 확인됐고 `beta-bot-runner`는 version `14`로 유지됐다. `runTopicSchedule()`는 후보 생성·만료 처리 및 사람이 승인한 예약 안건 공개를 유지하며 `automaticApprovalDisabled: true`를 보고한다. 무인증 빈 POST는 `403 로그인 필요`를 반환했다. 이는 로그인 차단만 검증하며, 로그인한 관리자 권한·세부 CRUD와 scheduler 실제 실행은 검증하지 않는다. 배포 중 Docker 미실행 경고가 있었지만 CLI는 `Deployed Functions`를 반환했다.
- beta-bot-runner 허위 경험 가드도 production `ACTIVE` version `14`에서 확인했다. secret이 없는 POST는 `401 unauthorized`였으며 scheduler secret이나 AI 공급자 요청을 사용하지 않았다. GitHub Pages run `#600`은 commit `2afbb24`에서 성공했다. 따라서 latest static UI와 두 승인된 Supabase 함수 배포가 각각 확인됐다.
- 최신 `content-admin` 배포 뒤 라이브 API 설정을 다시 열어 AI 사용량 요청이 서버 action까지 연결되는 것을 확인했다. 이전의 HTTP 400 `지원하지 않는 요청`은 배포 전 응답이었고, 현재는 migration 미적용을 설명하는 HTTP 500으로 바뀌었다. production 카탈로그 read-only 조회에서 `ai_usage_events`는 없고, `content_audit`은 RLS enabled / policy 0개 / `service_role`에 DELETE·INSERT·REFERENCES·SELECT·TRIGGER·TRUNCATE·UPDATE 권한으로 확인했다. 해당 migration은 이 권한을 INSERT·SELECT로 제한하고 authenticated SELECT는 관리자 정책으로 보호한다. `content_audit.id`는 identity ALWAYS primary key로 실제 확인되어 기존 행 생성 방식과 맞는다.
- `supabase db push --remote --dry-run`은 production migration history에 저장됐지만 체크아웃에서 찾을 수 없는 14개 원격 버전 때문에 `DbPushMissingLocalError`로 중단됐다. migration list에는 로컬에만 있는 과거 migration도 여러 개 있다. 따라서 이 시점에서 일반 `db push`, `--include-all`, CLI 자동 제안의 원격 migration repair를 실행하면 안 된다. 정확한 후속 경로와 승인 대기 지점은 `admin-ai-migrations-2026-12-11.md`에 준비했다. 실제 schema migration과 migration history 변경은 아직 실행하지 않았다.
- 현재 운영에서 남은 계측 이슈는 `ai_usage_events` 테이블 부재에 따른 HTTP 500과 `content_audit` policy/권한 미적용으로 기록 메뉴가 새 source를 읽지 못하는 것이다. 관리자 CRUD/RLS 역할별 검증과 모든 쓰기 경로의 저장 결과는 미완료로 남는다.

## 2026-12-11 사후 적용 및 재검증

- 사용자가 승인한 두 migration `202612110001` (AI usage telemetry)과 `202612110002` (content audit 읽기/권한)을 각각 Supabase SQL Editor에서 적용했다. migration history에는 이 두 버전만 `applied`로 기록하고 CLI 목록에서 확인했다. 기존 원격/로컬 migration 불일치는 건드리지 않았다. 실행 상세는 [admin-ai-migrations-2026-12-11.md](admin-ai-migrations-2026-12-11.md)에 있다.
- 사후 catalog 조회에서 AI telemetry table/RLS/admin policy, `admin_ai_usage_summary`, 매일 04:27 UTC cleanup cron(active), `content_audit`의 관리자 전용 읽기 gate, service_role INSERT/SELECT grants를 확인했다. 관리자 role simulation은 읽기 권한을 통과했고 SQL 트랜잭션은 ROLLBACK했다.
- 라이브 관리자 화면에서 AI 사용량은 오류 대신 “선택한 기간의 AI 호출 기록이 없습니다” 상태로 표시됐다. 아직 계측 행이 없으며 실제 모델 호출로 표본을 만들지 않았다. 운영 기록은 재진입 후 새 `content_audit` source를 포함해 표시되고 다운로드가 활성화되어 있었다. 초기 화면에서 보였던 권한 오류 문구는 재현되지 않았다.
- 운영 기록 화면의 안내는 실패 메시지가 아니라 한 source의 조회 상한(최근 source별 최대 200건)에 도달했음을 나타낸다. 현재 목록은 216건이며 화면이 최대 400건으로 표시한다고 알린다. 이 상한은 로그 일부가 보이지 않을 수 있음을 의미하므로 기간 필터/페이지 이동은 후속 사용성 개선 후보로 남는다.
- 현재 검증은 schema/RLS, 관리자 읽기, AI 계측 빈 상태와 로그 조회 UI까지다. AI 사용량 기록을 실제 호출로 생성하는 동작, 운영 관리자 외 역할의 차단, 관리자 CRUD 전수와 데이터 변경 후 감사 쓰기는 검증하지 않았다. 외부 AI 호출이나 운영 콘텐츠/회원/투표/신고 데이터 변경은 하지 않았다.

## 합성 입력 모델 비교 결과 — 2026-12-11

사용자가 승인한 5개 역할별 테스트 모델에 동일한 합성 주제(공공 도서관 운영시간)를 한 번씩 요청했다. 이 비교는 한 샘플씩의 탐색 결과이며, 운영 route 변경 근거가 아니다. 공급자에 저장되는 입력은 합성 정보뿐이다.

**실행 구분:** [`ai-model-comparison-2026-12-11.md`](ai-model-comparison-2026-12-11.md)는 같은 날짜의 별도 역할 테스트로, “퇴근 뒤 메신저 업무 요청에 다음 날 답할지 즉시 답할지”라는 다른 합성 입력을 사용했다. 이 보고서의 도서관 입력 테스트는 telemetry 계측이 가능한 별도 실행이다. 두 입력의 응답시간·품질 결과를 한 표본으로 합산하거나 서로 재실행 결과로 간주하지 않는다. 두 보고서 모두 기능은 `topic_selection`이며, SNS·블로그·이미지 기능을 평가하지 않았다.

| 공급자 / 시험 모델 | 호출 결과 | 지연 | 계측 토큰 | 품질 관찰 |
|---|---:|---:|---:|---|
| OpenAI `gpt-6-luna` | 실패, HTTP 401 | 2.1초 | 제공되지 않음 | API 키/권한 문제로 응답 생성 없음. 사용량 비용은 집계되지 않음. |
| Gemini `gemini-3.5-flash` | API 성공 | 6.5초 | 225 입력 / 40 출력 | 응답이 끊기고 JSON/요구한 구조를 충족하지 못함. 내용 적합성 점수 0. |
| Groq `openai/gpt-oss-120b` | API 성공 | 2.0초 | 378 입력 / 723 출력 | 한국어 안건은 이해 가능하고 선택지 균형은 비교적 양호했으나, 입력에 없던 지방의회·예산요청·인력 시나리오를 사실처럼 추가함. 사실 근거 준수 실패로 운영 자동 등록에 부적합. |
| OpenRouter `nvidia/nemotron-3.5-lightning:free` | 실패, 토큰 한도 잘림 | 13.0초 | 제공되지 않음 | 완료된 안건을 반환하지 못함. |
| Cloudflare `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | API 성공 | 4.7초 | 343 입력 / 89 출력 | 형식과 핵심 질문은 유효하고 간결했으나, 선택지별 이유가 충분히 제시되지 않아 서비스 기준의 설명 밀도가 부족함. |

세 성공 호출의 계측 비용 추정 합계는 **$0.00163659** (Cloudflare $0.00030102, Gemini $0.00069750, Groq $0.00063807)였다. Cloudflare 값은 모델의 공개 토큰 단가 환산치이며 실제 Workers AI 청구액은 아니다. Free 사용량은 매일 10,000 Neurons까지 무상이고, Free 한도 초과는 실패한다. Workers Paid 계정은 무상분 초과 사용에 Neurons 단가가 적용된다. 실제 계정 요금제와 해당 일자 잔여량은 확인하지 않았다. OpenAI 실패는 비용 `NULL`, OpenRouter 실패는 $0으로 기록됐다. 앱 계측 추정 총액은 사전 승인 상한 $0.014686 이내다.

**기능별 적용 판단:** 안건 후보 생성·토론/SNS 문안의 현재 OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` 운영 기본 모델은 이번 role-test의 `nvidia/nemotron-3.5-lightning:free`와 다른 모델이므로 직접 비교 검증된 것으로 보지 않는다. Groq `openai/gpt-oss-120b`는 두 합성 입력의 관찰에서 범위가 넓어지거나 근거를 보탠 사례가 있어 가용성 fallback으로만 유지하고, 사람이 출처·사실을 검토하기 전 공개하지 않는다. Gemini `gemini-3.5-flash`와 Cloudflare Llama 3.3 70B는 `topic_selection`에서만 각각 출력 형식/완성도와 이유의 깊이를 추가 검증할 후보이며, 운영 기본값으로 승격할 근거가 부족하다. 이미지 검수에 쓰는 Gemini `gemini-3.5-flash-lite`, 이미지 생성의 OpenAI 경로, OpenRouter 단독 문안 재작성은 이 텍스트 안건 비교의 평가 대상이 아니므로 별도 평가 전에는 현 경로를 유지한다. OpenAI 시험은 401로 품질 판단 불가이며 키/권한은 별도로 확인해야 한다.

DB `ai_usage_events`에 다섯 행이 실제 기록됐고 관리 전용 집계와 운영 cron은 정상이다. 사용량 이벤트에는 프롬프트/응답 본문이 저장되지 않았다. 호출은 각 모델 한 번으로 제한했으며 반복 벤치마크는 하지 않았다.

## 현재 결과와 미완료 검증 요약 — 2026-12-11

이 요약은 앞선 날짜별 점검의 당시 상태를 대체하는 것이 아니라, 아래 항목을 사후 확인해 현재 상태를 갱신한다.

- 운영 DB에 승인된 telemetry/content-audit migration 두 개가 적용됐으며 migration history, RLS, grants, 관리자 접근 정책, 90일 cleanup cron을 확인했다. 비관리자 `authenticated` 역할을 흉내 낸 `SET LOCAL ROLE` 트랜잭션에서는 보호된 신고·문의·파트너 문의·운영 감사·콘텐츠 감사·AI 계측 데이터가 모두 0건으로 보였고, `is_siseon_admin()`은 false였다. 이 모의 검증은 실제 비관리자 계정/브라우저 세션 권한 테스트를 대신하지 않는다.
- 관리자로 15개 메뉴를 읽기 전용 확인했고 데스크톱/390px 모바일에서 viewport overflow는 없었다. 저장/삭제/신고 처리/회원 조치, 각 작업 후 감사 기록 쓰기, 비관리자의 UI/RPC 권한 거부를 운영 데이터로 실행하지 않았다.
- `content-admin`은 production ACTIVE version 108로 배포 확인됐다. GitHub Pages 문서 배포 run #605 (`2b6884e`)는 성공했다. 인증 없는 함수 경계는 이전 점검에서 401/403으로 확인했지만, 인증된 관리자 각 action의 동작 검증은 별도다.
- AI 자동 승인/예약 공개 경로는 이전 승인 후 중지되어 후보 생성 단계로 제한했다. 승인 없는 자동 공개를 재활성화하지 않는다.
- 이번 1회씩 합성 벤치마크에서는 OpenAI 인증 401, Gemini 출력 포맷 미달, Groq 근거 외 정보 추가, OpenRouter 토큰 잘림, Cloudflare의 선택지 이유 부족을 확인했다. 현재 운영 라우팅은 그대로 유지한다. 관리자 OpenAI 키/권한은 사용자가 별도 확인해야 한다.
- 검증 시 `node --test tests/*.test.cjs` 42/42 통과, `node --check app.js admin-operations.js content-automation.js`, `git diff --check` 통과를 확인했다. Deno가 없어 Supabase Edge Function의 Deno 컴파일은 확인할 수 없었다.

### 아직 완료로 볼 수 없는 항목

1. 관리자 변경 저장과 `admin_audit_log` 삽입은 별도 요청이다. `logAdminAction()`이 UI 기록을 먼저 추가하고 DB insert를 기다리지 않으며, 실패를 console warning으로만 남긴다. 실패 표시 보강(A) 또는 DB RPC로 저장·감사를 원자 처리(B)하는 방향을 선택해야 한다.
2. 관리자 모든 메뉴의 실제 쓰기 성공/실패, 취소/재시도, 비관리자 계정 권한, 저장 후 화면 재조회와 감사 기록 연결을 테스트하지 않았다. 임의 운영 데이터를 바꾸지 않는 fixture 또는 별도 staging 검증 경로가 필요하다.
3. 최근/회원 목록 1,000행 및 문의·운영 로그 원천별 200행 제한 등 관리자 목록의 pagination/filter 범위는 계속 평가해야 한다.
4. OpenAI credential/권한 오류와 추정비용 대 실제 청구서 일치는 코드만으로 해결할 수 없다. 운영 키 상태와 공급자 청구내역 확인이 필요하다.
5. Deno 기반 함수 컴파일/통합 검증은 로컬 Deno 도구 부재로 미완료다.

## 관리자 감사 로그 실패 안내 보강 — 2026-12-11

기존 `logAdminAction()`은 화면 상태에 먼저 기록하고 `admin_audit_log` insert 응답을 기다리지 않아, 실제 저장 실패가 콘솔에만 남을 수 있었다. 관리자 조치 호출부 전부에서 비동기 기록 결과를 기다리도록 바꿨다. Supabase insert 성공 뒤에만 로컬 최근 기록에 추가하며, 인증 누락·insert 오류·네트워크 오류는 사용자 알림과 운영 기록 화면의 세션 경고로 표시한다. 미확인 경고는 민감 내용 없이 `sessionStorage`에 플래그로 유지되어 페이지를 새로고침해도 보인다. 관리자가 운영 이력을 확인 완료 처리하기 전에는 CSV 내보내기를 막는다. 공지 삭제의 완료 토스트가 실패 경고를 덮지 않는 처리도 추가했다.

운영 변경 자체는 이 로그 insert보다 먼저 저장되는 현재 경로를 유지한다. 따라서 실패 알림은 기록 유실을 자동 복구하거나 업무 데이터와 감사 기록을 트랜잭션으로 원자 처리하지 않는다. 경고 플래그는 해당 브라우저 탭의 sessionStorage 범위에만 남아 탭을 닫으면 사라진다. DB 원자 RPC/B안을 구현한 것으로 보아서는 안 된다.

테스트 우선으로 insert 실패 시 성공 로컬 커밋을 하지 않는 경우, 성공 뒤에만 커밋되는 경우, 경고 저장/확인 완료 처리, 관리자 작업 호출부가 로그 결과를 기다리는 경우, 공지 삭제 알림 우선순위를 검사했다. 전체 `node --test tests/*.test.cjs` 47/47 통과; `node --check app.js`, `node --check admin-operations.js`, `node --check content-automation.js`, `git diff --check` 통과. Node가 `ai-telemetry.ts`를 ESM으로 다시 읽는 경고와 의도된 실패 계측 fixture 로그는 남는다.

## 관리자 화면 안내·초기 배지 정합성 — 2026-12-11

- 운영자가 로그인한 라이브 관리자 화면에서 운영 기록 메뉴까지 읽기 전용 점검했다. 인증된 운영센터, Supabase 관리 권한, 216건 운영 기록과 CSV 버튼이 표시됐다. 화면에 기록 저장 실패 경고는 없었다. 실제 업무 저장을 만들지 않았으므로 실패 UI는 mock 테스트로 검증했다. “안전 조회 한도” 알림은 원천별 최근 200건 조회 정책에 따른 정상적인 잘림 안내다.
- 정적 HTML에 이용자 제안 2, 자유게시판 2, 신고 4, 문의 8, 제휴 문의 4라는 과거 고정 배지가 남아 있어 로그인·데이터 로딩 전 실제 건수로 오인할 수 있었다. 모두 “불러오는 중” 표시로 바꾸고 Supabase 응답 뒤 실제 수로 채우게 했다. 라이브 관리자 조회에서도 2026-12-11 현재 이 값이 실제 운영 수와 다른 사례가 확인되어 수정 필요성을 뒷받침했다.
- AI 검토 안내에는 일반 시사 안건이 조건에 따라 자동 승인될 수 있다는 문구와 자동 승인 시간 설명이 남아 있었으나, 배포 함수 `content-admin`은 후보 생성·만료 처리와 사람이 승인한 예약 공개만 하며 `automaticApprovalDisabled: true`를 반환한다. 운영 기본원칙의 운영자 검토 후 등록 원칙과 일치하도록 화면 문구를 전면 정정했다. 자동 승인이나 공개 동작 자체는 이번 변경에서 건드리지 않았다.
- 새 회귀 테스트는 자동 승인 문구 부재·현재 정책 안내, 메뉴 배지 초기값이 고정 숫자가 아닌지 확인한다. `node --test tests/*.test.cjs` 49/49, 세 브라우저 스크립트 `node --check`, `git diff --check`를 통과했다. GitHub Pages run #610 (`48739066556`)이 `06f333b`에서 성공했다. 캐시 우회 GET으로 실제 사이트의 새 `app.js`·`admin-operations.js` 버전과 고정 숫자 없는 초기 배지를 확인했다. 관리자 인증 만료로 새 안건 검토 안내 문구의 인증된 화면 검증은 남아 있다.
- 다음 우선 개선은 신고 상태와 게시글 상태를 한 번에 처리하는 DB RPC 원자성, 실제 관리자 외 사용자 역할의 브라우저 세션 권한 거부, 목록 pagination/filter, 매뉴얼 기반 메뉴별 CRUD mock·staging 검증이다. 실제 운영 데이터를 변경하지 않고는 라이브 쓰기 성공·실패 전 경로를 증명할 수 없다. 사용자 테스트용 격리 환경이나 승인된 fixture가 필요하다.

## 최신 관리자 화면 확인·배지 접근성 보완 — 2026-12-11

- 운영자 기존 탭에서 최신 HTML 캐시를 다시 읽고 Supabase 관리자 권한을 확인했다. 관리자 15개 메뉴가 렌더링되고, 새 배포의 AI 안건 검토 문구는 “후보는 운영자가 검토하고 승인해야 공개됩니다”로 표시됐다. 세부 안내도 자동 승인·무인 공개 비활성화, 운영자 검토·승인 후 공개로 일치한다. 생성·승인 버튼이나 운영 데이터 쓰기는 실행하지 않았다.
- 조회 후 메뉴 배지 숫자는 실제 값으로 바뀌었지만 HTML 초기 `aria-label="불러오는 중"`가 그대로 남는 접근성 불일치를 발견했다. 공통 `setAdminBadgeCount`가 텍스트와 `aria-label`을 함께 `N건`으로 갱신하도록 수정하고 7개 관리자 카운트 배지에 연결했다.
- 재현 테스트를 먼저 실행해 헬퍼 부재로 실패함을 확인한 뒤 구현했다. 전체 `node --test tests/*.test.cjs` 50/50, `node --check app.js admin-operations.js content-automation.js`, `git diff --check` 통과. 다음 단계는 Pages 배포 후 인증된 화면에서 숫자와 접근성 이름이 함께 갱신되는지 확인하는 것이다.

## AI 운영 스위치와 연결 검사 상태 분리 — 2026-12-11

- 관리자 API 화면을 읽기 전용 확인한 결과, 공급자 카드의 기존 “연결됨/연결 오류”와 상단 연결 개수는 `integration_connections.status`만 반영했다. 반면 `content-admin`과 `beta-bot-runner`는 실제 자동 실행 전에 `enabled` 값을 별도로 확인해 OFF 공급자를 건너뛴다. 연결 오류가 나도 `enabled`는 별도 상태로 남을 수 있으므로, 기존 화면은 현재 실행 스위치를 증명하지 못하고 있었다.
- 공급자 카드는 실행 스위치를 `운영 설정 ON/OFF/확인 필요`로, 최근 연결 시험은 `연결 테스트 성공/실패/전`으로 분리한다. 요약도 `운영 설정 ON` 개수와 `연결 테스트 통과` 개수를 따로 보여준다. 테스트 버튼이나 외부 API 요청은 실행하지 않았다.
- 운영 설정 ON은 DB 스위치 값만 뜻한다. 실제 공급자 키/요금제/한도는 별도이며, 비밀값은 화면에 노출하지 않는다. 30일 사용량 요약은 과거 호출도 포함하므로 이번에 읽은 실패율을 현재 단일 설정 상태로 해석하지 않는다.
- mock 기반 상태 조합(openrouter enabled+error, groq enabled+connected, openai disabled+connected, 미등록 공급자)을 추가해 분리 집계를 검증했다. 전체 `node --test tests/*.test.cjs` 51/51, `node --check app.js admin-operations.js content-automation.js`, `git diff --check` 통과. Pages 자동 배포 후 관리자 API 설정 화면에서 두 라벨이 실제로 구분되는지 확인해야 한다.

## AI 설정 화면의 캐시 버전 누락 — 2026-12-11

- 배포된 이전 관리자 세션에서 API 설정 메뉴를 열어 읽기 전용으로 확인했을 때 `summarizeIntegrationStates is not a function` 렌더 오류가 발생했다. 원인은 새 `content-automation.js`가 새 helper를 호출하지만, `index.html`의 `admin-operations.js` URL 버전은 이전 배지 접근성 값으로 남아 브라우저가 helper가 없는 구 스크립트를 재사용할 수 있었던 것이다.
- 배포된 Supabase `content-admin` 코드 화면은 별도로 읽기 전용 확인했다. 함수 요약에 `automaticApprovalDisabled = true`가 있고 `topic_auto_approved` 문자열은 없었다. 유일한 `Math.random()` 사용은 후보 선정 각도의 Fisher–Yates 섞기다. 운영 대시보드의 자동 승인 기록은 2026-12-11 00:01로 표시됐고 함수 화면은 “4시간 전 배포”였으므로 기록은 이번 배포보다 앞선 것으로 판단된다. 다음 정기 scheduler 실행 후에도 자동 승인 기록이 추가되지 않는지 확인은 아직 남아 있다.
- 캐시 재사용을 막도록 `admin-operations.js` 버전도 AI runtime 상태 버전으로 갱신하고 회귀 테스트를 먼저 추가했다. 테스트는 수정 전 실패, 수정 후 통과했다. 전체 회귀 검사 52/52 및 세 브라우저 스크립트 구문 검사, `git diff --check`를 통과했다. commit `1afb57e`의 Pages run #614와 후속 문서 commit `e6f6452`의 run #615가 성공했다. 관리자 로그인 세션이 유지된 최신 배포 경로에서 API 설정을 다시 열어 함수 오류가 사라진 것과 운영 스위치/연결 시험 라벨 분리를 확인했다. 실제 요청·수정은 실행하지 않았다.
- 실시간 화면 요약은 AI 공급자 6/6 운영 설정 ON, 연결 시험 5/6 통과(OpenRouter만 실패), 마케팅 채널 2/2 ON·연결 시험 통과였다. 이는 DB 설정 및 과거 연결 시험 상태이지 최근 성공 보장이나 현재 요금제 증명은 아니다. 실패한 OpenRouter가 실제 텍스트 경로의 첫 순위라 다음 호출 전 복구 여부를 확인할 필요가 있으나, 비용 발생 가능성이 있는 버튼은 누르지 않았다.

## 운영 기록 안전 조회 상한 보완 — 2026-12-11

- Supabase SQL Editor에서 개인정보 없이 집계만 조회한 결과 `admin_audit_log` 16건, `content_audit` 371건이었다. 관리자 화면은 원천별 200건을 제한해 216건만 합쳐 보여주며 경고를 띄웠지만, 지난 기록을 탐색할 기간 필터나 더 보기 기능은 없었다.
- 두 원천의 안전 조회 상한을 각각 1,000건으로 높이고, 화면에서 원천별 한도와 총 2,000건을 명시하도록 수정했다. 현재 저장된 387건이 모두 메뉴 및 내보내기에 포함되도록 하는 변경이며, 운영 DB에는 쓰지 않았다. 1,000건 초과 시 기존 경고는 유지된다.
- 회귀 테스트는 기존 200건 상한 및 이전 캐시 키, 혼동을 부르는 경고 문구에서 실패하고 수정 후 통과했다. 전체 `node --test tests/*.test.cjs` 52/52, `node --check app.js admin-operations.js content-automation.js`, `git diff --check` 통과. 커밋 `6988fd7`을 `main`에 푸시했고 Pages 실행 `48744149586`이 성공했다. 공개 사이트 HTML과 스크립트가 HTTP 200으로 응답하며 새 캐시 버전, 원천별 1,000행 상한, 최대 2,000건 문구와 새 잘림 경고를 제공하고, 구 400건 문구는 더 이상 없다. 로그인 관리자 화면에서 새 배포의 실제 합계 387건 렌더링은 브라우저 연결 문제로 아직 확인하지 못했다.

## AI 비용 표시의 계정 요금제 한정 — 2026-12-11

- 관리자 사용 현황의 `추정 비용(USD)`은 공급자가 반환한 토큰·사용량에 공개 단가를 적용한 계산치다. 운영 계정의 무료 잔량, 요금제, 크레딧을 읽지 않으므로 청구액으로 해석하면 안 된다. 실제 계정 청구 내역은 공급자 콘솔에서 확인해야 한다.
- 공식 문서 최신 확인(2026-12-12): Groq `openai/gpt-oss-120b`의 Developer 공개 단가는 입력 $0.33/1M, 출력 $0.71/1M 토큰이다. Groq Free tier는 모델별 사용 한도가 있고 한도 초과 요청은 거부되며, Developer tier 전환 시 결제 수단이 필요하다. Cloudflare Workers AI Free는 하루 10,000 Neurons를 제공하고 초과 요청은 실패한다. Workers Paid는 무료 할당량 초과분에 $0.011/1,000 Neurons를 청구한다. 실제 Cloudflare 계정 요금제·잔량은 확인하지 않았다. Gemini API도 별도 무료 tier/유료 조건을 둔다. OpenRouter의 `:free` 모델 기본 계정 한도는 분당 20회·일 50회이며 실패 요청도 일일 한도에 포함된다.
- 앱에 저장된 계정이 어느 요금제인지, 실제 과금/크레딧이 있었는지는 비밀값을 읽지 않고 앱만으로 확정할 수 없다. 현재 AI 로그의 비용 칸도 청구 원장과 대조되지 않은 추정치다. 이 차이를 관리 화면의 사용량 설명에 추가했다.
- 참고: [Groq GPT-OSS 120B 모델·Developer 가격](https://console.groq.com/docs/model/openai/gpt-oss-120b), [Groq 결제 안내](https://console.groq.com/docs/billing-faqs), [Cloudflare Workers AI 가격](https://developers.cloudflare.com/workers-ai/platform/pricing/), [OpenRouter 가격·무료 호출 한도](https://openrouter.ai/pricing), [Gemini API 가격](https://ai.google.dev/gemini-api/docs/pricing).

## 관리자 게시글 조치와 감사 기록 원자 처리 준비 — 2026-12-11

- 관리자 메뉴의 신고함뿐 아니라 `이슈 토론 글`과 `자유게시판 관리`에도 별도 게시글 조치 경로가 있었다. 이 경로는 게시글 상태를 저장한 다음 별도 요청으로 감사 기록을 넣어, 감사 insert 실패 시 상태 변경과 기록이 어긋날 수 있었다. 또 신고가 미처리인 글을 신고함 밖에서 먼저 조치할 수도 있었다.
- `admin_moderate_post` 로컬 migration 초안은 신고가 있는 조치의 게시글·선택 신고·감사 기록을 단일 트랜잭션으로 처리하고, 신고 없는 게시글 조치도 게시글과 감사 기록을 원자 처리하도록 확장했다. 관리자 메뉴의 이슈 글/자유게시판 버튼도 이 RPC를 사용하고, 미처리 신고가 있는 글은 신고함으로 이동하도록 바꿨다. 여러 신고가 같은 게시글을 가리키면 선택된 신고만 갱신하며 나머지는 미처리 상태로 남는다.
- 정적 회귀 검사는 일반 게시글 메뉴의 직접 UPDATE가 다시 생기는 경우, RPC 응답 전에 화면 상태를 바꾸는 경우, 미처리 신고 연결이 빠지는 경우를 확인한다. 전체 `node --test tests/*.test.cjs` 53/53 및 세 브라우저 스크립트 구문 검사, `git diff --check` 통과.
- 변경은 로컬 코드만이며 운영 DB migration 적용, GitHub 푸시, Pages 배포는 하지 않았다. DB 함수 ACL/RLS와 production 신고 target 값은 아직 읽기 전용 확인하지 못했다. 다음 절차의 개인정보 없는 조회 SQL은 [report-moderation-readonly-preflight-2026-12-11.sql](report-moderation-readonly-preflight-2026-12-11.sql)에 준비했다. 실행 결과와 별도 DB 적용 승인, 비운영 fixture 검증 뒤에만 클라이언트를 배포한다.
- 원격 상태를 읽기 전용 재확인했다. GitHub `main`은 `0852700`에 머물고 Pages run `48745036435`는 성공했으며 공개 Pages는 HTTP 200으로 `app.js?v=audit-log-cap-20261211`을 제공했다. `.github/workflows/deploy-pages.yml`은 정적 사이트만 배포하고 Supabase migration을 실행하지 않는다. 현재 작업 환경에는 Supabase 연결 환경 변수 이름이 하나도 설정되지 않았다.

## 회원 제재 저장 처리 보완 — 2026-12-12

- 회원 경고·정지·복구와 권한 변경에서 네트워크 요청이 throw될 때도 오류를 관리자에게 표시하고, 서버가 저장한 행을 확인한 뒤에만 화면 상태를 반영하도록 공통 `persistBeforeCommit` 경로로 변경했다. 기존에는 반환형 Supabase 오류는 처리하지만 throw된 연결 오류는 사용자 메시지 없이 끝날 수 있었다.
- `suspended_until` schema가 없는 경우 회원 조회 fallback과 7일 정지 차단은 로컬 변경에 포함되어 있다. 현재 미적용 RPC 초안은 경고 전환 시 기존 정지 종료 시각을 지우고 제재를 해제한다.
- 당시 변경 후 `tests/admin-operations.test.cjs` 31/31, 전체 suite 58/58 통과했다. 최신 누적 변경 검증은 아래 2026-12-12 후속 기록을 참조한다.
- 운영 회원 제재/권한은 변경하지 않았다. migration 003/004, Pages push와 관리자 live write는 실행하지 않았다. 운영 DB 사전점검 결과가 없어 원격 RPC 적용 상태는 미확인이다.
- 핵심 운영 데이터 조회에 실패하면 이전/빈 관리자 화면 대신 오류와 다시 불러오기만 표시하고 관리자 메뉴 배지도 `!`로 바꾸도록 보완했다. 성공한 재조회만 오류 상태를 해제한다. 정적 회귀 검증은 추가했으며 전체 검사 결과는 후속으로 기록한다.

## 2026-12-12 후속 점검

- 현재 production text 우선순위는 Groq `openai/gpt-oss-120b` → OpenRouter free Nemotron Ultra다. Groq가 OpenAI의 open-weight 모델을 Groq API로 제공한다는 사실과, OpenAI API를 쓴다는 것은 다르다. 사용자는 OpenAI 외 연결은 무료 tier/할당량으로 운영한다고 설명했다. 관리자 설정 문구도 Groq Free tier 한도 내 무과금·한도 초과 요청 거부, Developer tier 전환 시 토큰 과금으로 구분한다. 공급자 콘솔은 확인하지 않았으므로 실제 조직의 요금제/청구는 미확인이다.
- 2026-12-12 공식 문서 확인에서 Groq GPT-OSS 120B의 Developer 단가는 입력 `$0.33/M`, 출력 `$0.71/M`이었다. 이는 Developer tier 가격이며 Free tier 사용이 자동 과금된다는 뜻이 아니다. [Groq 모델 요금](https://console.groq.com/docs/model/openai/gpt-oss-120b), [Groq 결제 FAQ](https://console.groq.com/docs/billing-faqs). OpenRouter `:free` 기본 한도는 20회/분·50회/일이며 실패 요청도 일일 한도에 포함된다. [OpenRouter 무료 모델과 한도](https://openrouter.ai/collections/free-models/).
-- 회원 제재·복구·신뢰 등급 변경은 migration 005의 `admin_moderate_member` RPC로 DB 저장과 감사 기록을 한 트랜잭션에서 처리한다. UI는 RPC의 회원·감사 반환값을 검증한 뒤 반영한다. migrations 004/005는 별도 승인을 받아 production에 적용했고 catalog/cron과 첫 만료 실행 성공을 확인했다. 실제 회원 조치와 UI 브라우저 실행은 하지 않았다.
- migration 004는 `suspended_until`, self-write와 반응 권한의 만료 판단, 15분 자동 해제·감사 작업을 운영에 설치했다. 기존 정지 회원은 없었으며 12/12 02:15 UTC 첫 cron 실행은 성공했다.
- migration 003의 신고/게시물 원자 조치 RPC와 migrations 004/005는 production preflight 이후 각각 별도 승인으로 적용했다. 적용 버전과 ACL은 아래 production 점검 기록을 참조한다.
- 전체 테스트는 아래 2026-12-12 후속 기록 기준 62/62 통과했다. `node --check app.js`, `admin-operations.js`, `content-automation.js`, `git diff --check`도 통과했다. 이는 정적·mock 검증이며 운영 관리자 브라우저에서 실제 조치한 증거는 아니다.
- 이 단락은 당시 점검의 배포 전 상태다. 이후 변경을 commit `dfb75cca2e75f585885f16d2e94fa7ef01ee3403`으로 push했고 Pages 배포가 성공했다(아래 `GitHub Pages 배포 확인` 참조). Supabase `content-admin` 개인정보 마스킹 수정은 v110으로 배포했다.

## 관리자 메뉴 정적 상태 갱신 — 2026-12-12 (이력)

아래 표는 당시의 코드 구조와 production schema/RPC 확인을 정리한 이력이다. 현재 상태는 앞쪽의 최신 관리자 메뉴 점검표와 뒤쪽 시간순 후속 기록을 기준으로 한다. 운영 메뉴 CRUD를 실행한 결과로 해석하면 안 된다.

| 관리자 메뉴 | 현재 코드 상태 | 남은 확인·영향 |
|---|---|---|
| 대시보드 | 서버에서 집계한 회원 총수와 업무 요약을 렌더링한다. | 상세 목록 일부는 안전 조회 상한을 따르며 방문 통계 RPC의 운영 권한·오류 상태는 live 확인 필요. |
| 공지사항 관리 | Supabase 저장 성공 후 화면을 반영하고 실패를 표시한다. 게시/내림·상단 고정·수정·삭제 경로가 있다. | 운영자 RLS와 실제 CRUD, 감사 기록 지속성 및 수정 이력 부재를 확인해야 한다. |
| 투표 관리 | 서버 안건의 홍보 이동·보관·삭제와 투표 집계를 제공한다. 위험 조치에는 확인 절차가 있다. | Edge Function/RPC의 production 버전·권한, 마감·삭제 후 공개 페이지와 집계 일치 여부는 미검증. |
| AI 안건 검토 | 후보 목록과 승인 전 편집 흐름을 사용한다. 자동 승인 없이 사람 검토 정책을 따른다. `content-admin` v111은 Groq 우선 텍스트 router를 사용한다. | 운영 브라우저에서 출처 검토·재작성 fallback·사람 승인 뒤 예약 공개의 화면 동작은 직접 확인하지 못함. |
| API 설정·모델 사용량 | 연결 테스트, 저장된 설정, 기능 경로, 계측 요약을 별도 표시한다. 테스트 요청은 실제 공급자 호출이다. 운영 DB 상태에서 OpenRouter는 ON/error, Groq는 ON/connected다. | 모델별 실제 비용은 계정 무료 할당량/요금제와 대조되지 않음. 관리자 화면에서 현재 상태와 사용량 표가 뜨는지 실세션 점검 미완료. 비밀값은 점검 대상에서 제외. |
| 홍보 콘텐츠·예약 발행 | 투표 상세에서 콘텐츠 초안·예약·발행 상태를 여는 서버 경로가 있다. | 게시 권한·예약 cron·실패 재시도·외부 게시 결과는 실제 호출 없이 검증되지 않음. 목록 상한도 확인 필요. |
| 지난 투표 보관함 | 공개 보관 목록을 관리자 화면에 복제해 표시한다. | 별도 검색·페이지 이동이 없고, 운영 DB의 전체 보관 안건 및 읽기 전용 동작 미검증. |
| 이용자 주제 제안 | 제안/반응과 후보 등록 상태를 읽고 AI 안건 검토로 연결한다. | 서버 반응 집계와 후보 등록 cron의 실제 적용·기한 안내가 운영에서 맞는지 확인 필요. |
| 자유게시판 관리 | 게시글·댓글·신고 맥락을 표시하며 저장 후 로컬 상태를 갱신한다. 조치 RPC는 migration 003으로 운영 DB에 적용됐고 ACL을 catalog로 검증했다. | RPC action별 실제 실행/실패 경로, 페이지네이션, 운영 브라우저 RLS, 댓글 개인정보 최소화는 미검증. |
| 회원 관리 | 전체 회원 수와 최근 관리 가능한 회원 목록을 구분하고, 경고·7일 정지·복구·신뢰 등급 변경 UI를 제공한다. DB 만료 컬럼, 원자 RPC, 자동 해제 cron은 migration 004/005로 운영에 적용됐다. | 실제 관리자 브라우저 동작과 비운영 fixture 미검증. 실제 회원 조치는 실행하지 않음. |
| 탈퇴 회원 관리 | 관리자 RPC로 최근 탈퇴 요청을 제한된 기간·페이지 단위로 조회한다. | 탈퇴 사유 원문 최소 노출, 90일 정리 cron·권한·실행 결과와 이의 처리 절차를 운영환경에서 확인하지 못함. |
| 이슈 토론 글 | 숨김·복구 시 신고함의 미처리 건과 연결하고, 서버 RPC 저장 뒤 화면을 바꾸도록 개선했다. | RPC migration 003이 production에 적용되고 함수 ACL을 catalog로 확인했다. 실제 조치·실패 흐름과 운영 화면은 미검증. 오래된 글 검색·페이지 이동도 부족하다. |
| 신고·게시글 | 신고·대상 게시글 조치를 `admin_moderate_post` 한 번의 요청으로 처리한다. 화면 반영 전에 반환된 target type/ID, 신고·게시글 상태, 감사 action/target/time이 요청과 맞는지도 확인한다. | migration 003이 적용됐고 `SECURITY INVOKER`, authenticated 실행·anon 차단을 확인했다. 운영 조치와 RLS 시나리오는 실행하지 않았다. |
| 회원 문의 | 접수 본문·상태·답변/메모를 서버 저장 후 반영한다. 답변은 회원 페이지 기록이며 이메일 발송이 아니다. | 운영 저장·RLS와 계정에 연결되지 않은 문의의 응답 절차, 목록 검색·페이지 이동이 미검증/부족. |
| 제휴 문의 | 내부 검토 상태와 메모를 서버에 저장한다. | 외부 이메일/CRM 연동은 없으며, 운영 RLS·응답 절차·검색/페이지 이동은 미검증 또는 미구현. |
| 운영 기록 | `admin_audit_log`와 `content_audit` 원천을 구분해 합산 조회·내보내기하고 일부 조회 실패를 표시한다. | 각 원천 상한을 넘는 오래된 기록은 생략될 수 있음. 운영자 실세션 읽기, 감사 insert 실패·원자성, pagination은 추가 확인 필요. |

이 메뉴 점검은 코드·운영 schema/RPC 수준의 현황표다. [통합 읽기 전용 사전점검](admin-migrations-readonly-preflight-2026-12-12.sql)과 승인된 migrations 적용은 완료했다. 각 메뉴의 CRUD를 수행하지 않는 관리자 브라우저 읽기전용 확인과 별도 비관리자 계정 권한 확인은 아직 필요하다.

## Supabase production 재점검 — 2026-12-12

- 연결된 Supabase `siseon` 프로젝트에서 migration history를 읽기 전용으로 확인했다. AI 계측/감사 `202612110001`, `202612110002`에 이어 관리자 RPC와 회원 정지 migration이 `20261212020102`, `20261212020625`, `20261212020637` 버전으로 기록돼 있다. migration history에는 `inserted_at` 컬럼이 없어 첫 점검 쿼리는 실패했다. 이후 실제 컬럼에 맞춰 version/name만 조회했다.
- 운영 `ai_usage_events`와 `content_audit`은 RLS enabled이며 각각 19행·372행이다. 행 내용은 열지 않았다. `content_audit`에는 `authenticated` SELECT 허용 정책과 `public.is_siseon_admin()` restrictive gate가 함께 있고, service_role은 INSERT/SELECT만 가진다. PostgreSQL은 permissive 정책을 OR로 결합한 뒤 restrictive 정책을 AND 적용하므로 이 정책 조합은 의도상 비관리자 SELECT를 gate 한다. 실제 역할별 SELECT 시뮬레이션은 아직 실행하지 않았다. migration SQL은 append-only라고 설명하면서 service_role SELECT도 허용한다. content_audit에는 별도 보존 정리 트리거가 없으며, 행 수만으로 보존·삭제 정책은 확인되지 않는다.
- 관리자 원자 처리 preflight에서 신고 target 1건(`issue_post`, dismissed), 운영 회원 2명(active), suspended 0명을 집계했다. 게시물·회원 개인정보와 신고 사유는 조회하지 않았다. 회원 관리자 RLS와 `admin_audit_log` insert 정책도 확인했다.
- 사용자의 별도 승인 후 migration 003, 004, 005를 차례로 적용했다. Supabase 버전은 각각 `20261212020102`, `20261212020625`, `20261212020637`이다. 두 public RPC는 `SECURITY INVOKER`, 빈 `search_path`, authenticated 실행 가능·anon/service_role 불가로 확인됐다. `private.expire_member_suspensions`는 postgres만 실행 가능하다.
- `suspended_until`은 nullable timestamptz로 생성됐고 정지 만료 job은 `*/15 * * * *`, active, postgres 실행자로 등록됐다. 12/12 02:15 UTC 첫 실행은 `succeeded`로 기록됐으며 실행 메시지와 회원 행은 열지 않았다. 당시 정지 회원 집계는 0명이었다. AI telemetry 04:27 UTC 정리 job도 active이며 현재 run history에서는 성공 1회를 확인했다.
- production AI integration status 메타데이터에서 `openrouter`는 `status=error`, `enabled=true`, cooldown 없음이고, `groq`는 connected/enabled다. `loadAi`는 `status`가 아니라 `enabled`와 cooldown만 검사하므로 error 표시여도 OpenRouter를 먼저 호출한 뒤 실패 시 Groq로 넘어간다. 공급자 인증정보 값은 읽지 않았다. 연결 메타데이터는 개별 API가 현재 성공한다는 증거가 아니다.
- AI 사용량 테이블은 최신 aggregate 기준 20건이고 행 내용은 열지 않았다. 12/11 role comparison에서 OpenAI `gpt-6-luna` 1회는 `auth_error`, OpenRouter Lightning 1회는 provider error, Groq GPT-OSS는 성공했다. 운영 생성에서 OpenRouter Nemotron Ultra는 8회 실패, Groq GPT-OSS는 6회 성공·1회 실패를 기록했고, v15 배포 후 별도 자동 예약 1회가 Groq로 `completed`됐다. 집계는 개별 실행 결과일 뿐 공급자 청구 tier/invoice는 입증하지 않는다. 사용자는 OpenAI 외 공급자는 free tier를 쓴다고 확인했다.
- `content-admin`은 version 110으로 배포했고 원격 bundle에 `privacy-redaction.ts` 및 제목·본문·댓글 마스킹 호출을 확인했다. Deno 별도 CLI와 비운영 fixture는 없지만 Supabase 배포 성공 및 사후 source 확인을 마쳤다. 실제 댓글을 수집하거나 외부 AI로 전송하는 동작은 실행하지 않았다. 당시 GitHub connector/DNS 점검은 실패했으나 이후 로컬 Git 인증 경로를 이용한 push와 Pages 배포가 성공했다.
- 배포 소스와 최신 로컬 소스의 `content-admin` 인증 경계를 대조했다. `verify_jwt=false`지만 `OPTIONS` 외 공개 action은 공개 승인 안건 읽기 1개와 scheduler secret 검증 경로 1개뿐이며, 그 밖의 actions는 모두 bearer token의 Supabase 사용자 검증과 `user_roles.role='admin'` 확인 뒤 실행된다. source-regression test도 이 예외 allowlist와 순서를 검사한다. 실제 비관리자 HTTP 요청은 실행하지 않았다.

## Supabase Advisor·최근 함수 응답 집계 — 2026-12-12

- 최초 Advisor 점검 때 anon SECURITY DEFINER 경고는 16개였고, 회원 전용 RPC ACL migration 적용 뒤 14개로 줄었다. duplicate index와 RLS initplan migration 뒤 마지막 남은 `announcements` permissive SELECT 경고도 공지 정책 분리로 해소됐다. 현재 critical 0건, Advisor performance warning 0건이며 security warning은 anon SECURITY DEFINER 14개(공개 읽기·방문통계와 trigger 함수 포함), authenticated SECURITY DEFINER 29개, public schema `pg_net` 1개, leaked-password protection 비활성 1개다.
- SECURITY DEFINER 접근 수치는 그 자체로 취약점 확정이 아니다. 함수 source와 ACL을 확인한 결과 public read RPC는 투표 완료·보관·공개 조건을 검사하고, admin RPC는 `is_siseon_admin()`을 검사한다. trigger-return 함수들은 직접 RPC endpoint로 호출할 수 없다. `record_member_visit` 및 `record_member_active_seconds`의 과도한 익명 실행 권한은 별도 승인 migration `20261212023347`로 회수했고 authenticated 실행 권한을 확인했다.
- 최신 catalog에서 로그인 역할에 EXECUTE가 있는 SECURITY DEFINER 함수 29개를 반환 형식·ACL과 함께 대조했다. 관리자 전용 `admin_beta_poll_breakdown`, `admin_today_site_visits`, `admin_today_site_visit_details`, `get_siseon_withdrawals`는 각 함수 본문에서 관리자 역할을 확인한다. `get_my_siseon_inquiries`, vote/reaction/withdraw 계열은 세션 사용자로 범위를 제한한다. 공개 보관 결과·마감 토론·공개 커뮤니티 요약과 제안 집계 함수는 서비스가 공개하도록 설계된 읽기 결과를 제공한다. 나머지 14개 anon 경고에는 trigger-return 함수 4개, `is_siseon_admin()`의 단일 boolean 응답, 그리고 공개 방문 통계/공개 결과 함수가 포함된다. 본문/권한을 확인한 범위에서 새로 발견한 무조건적 비관리자 민감정보 노출은 없었으며 비관리자 브라우저 로그인 테스트는 아직 하지 않았다.
- 현재 Supabase 조직 요금제는 `free`이며 Auth leaked-password protection은 꺼져 있다. Supabase 공식 문서상 HaveIBeenPwned 기반 유출 비밀번호 차단 기능은 Pro 이상에서 제공되므로 현재 요금제에서는 Dashboard에서 켤 수 없다. 이 보안 기능이 필요하면 유료 요금제 비용을 사용자가 검토·승인한 뒤 Dashboard의 Auth password security에서 설정해야 한다. 요금제를 변경하거나 설정을 조작하지 않았다. [Supabase password security 문서](https://supabase.com/docs/guides/auth/password-security)
- RLS initplan 27건은 26개 정책의 `auth.uid()`와 1개 정책의 `auth.role()`이 행마다 재평가될 수 있다는 성능 lint였다. 조건 의미를 유지하면서 `(select auth.uid())`/`(select auth.role())`로 감싸는 migration `20261212034420_optimize_auth_rls_initplans.sql`을 승인 후 적용했다. 대상 정책이 27개임을 확인하고 `ALTER POLICY`로 기존 역할·명령·qual/check를 보존했으며, 사후에는 27개 전부 initplan 형태·직접 미감싼 표현 0건 및 Advisor 해당 finding 해소를 확인했다. 익명 세션은 공지 5행·공개 자유게시판 글 149행만 보였고, synthetic non-admin authenticated 세션은 `is_siseon_admin=false`, 본인 프로필 0건, 감사·신고·content audit·AI telemetry 0건을 확인했다. 모두 읽기 전용 트랜잭션을 ROLLBACK했다. 실제 관리자 로그인 테스트는 아직 하지 않았다. [Supabase RLS 성능 안내](https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select)
- `content_audit_created_at_idx`와 `content_audit_recent_idx`는 완전히 동일한 btree `(created_at DESC)` index이며 앱 코드가 이름을 참조하지 않는다. 승인에 따라 migration `20261212033536_remove_duplicate_content_audit_index.sql`로 duplicate `recent_idx`만 제거했다. 사후 catalog에는 canonical `created_at_idx`, content_id partial index와 primary key만 남았다. `pg_net` schema 이동은 extension 사용처/지원 조건을 확인한 뒤 판단한다. `announcements` 정책은 조건이 서로 달라 권한 범위 검증 없이 합치지 않는다.
- 최근 24시간 Supabase 함수 로그는 민감 payload/error 내용을 열지 않고 status별 건수만 집계했다. `content-admin`: 200 1,772건, 400 4건, 403 1건, 500 1건. `beta-bot-runner`: 200 11건, 401 1건, 502 1건. `publish-scheduled`: 200 285건. 비정상 status의 원인은 개인정보·요청 본문을 보지 않은 상태라 미분류다.
- 베타 봇 AI telemetry의 변경 전 운영 시도는 OpenRouter Nemotron Ultra 6건 전부 `provider_error`(평균 28.009초), Groq GPT-OSS 6건 중 5건 성공(평균 6.353초)이었다. 사용자는 비-OpenAI 공급자는 free tier라고 확인했으며 공급자 콘솔의 현재 tier·청구서는 확인하지 않았다. 승인 후 `beta-bot-runner` v15를 Groq → OpenRouter 순서로 배포하고 원격 bundle에서 순서·기존 JWT 설정을 확인했다. 배포 후 기존 cron이 03:00:09 UTC에 실행해 beta bot run 1건이 `completed`됐고 Groq 사용 성공, 평균 latency 4.994초가 계측됐다. 이 예약 실행은 실제로 자동 생성 콘텐츠 저장을 수행했으나 콘텐츠 본문은 열지 않았고 수정하지 않았다. 표본 1건이므로 장기 성공률·품질 개선은 추가 관측이 필요하다.
- 최신 권한 재점검에서 `record_member_visit(integer)`와 `record_member_active_seconds(integer)`는 ACL에 `PUBLIC EXECUTE`가 남아 있었으나 본문은 `auth.uid()` 없는 요청을 쓰기 전에 거부했다. 앱 호출은 로그인 회원 활동 추적뿐이다. 공개 방문 통계 `record_site_visit*`는 유지하고, 승인 migration `20261212023347_harden_member_activity_rpc_grants.sql`로 두 회원 전용 함수의 `PUBLIC`·`anon` 실행을 회수한 뒤 authenticated 실행을 재확인했다.
- 사용자의 별도 승인 후 해당 권한 migration을 production에 적용했다. Supabase history 버전은 `20261212023347`; 사후 catalog에서 두 함수 모두 anon 실행 false·authenticated 실행 true, `record_site_visit`와 `record_site_visit_detail`은 anon/authenticated 모두 true임을 확인했다. 회원 활동 데이터는 쓰거나 읽지 않았다.
- 권한 migration 회귀 테스트를 추가했다. 전체 테스트는 61/61 통과했고 브라우저 JavaScript 구문 검사 및 `git diff --check`가 통과했다.
- 승인 후 migration `20261212033536`을 적용해 중복 index를 제거하고 catalog 정의를 확인했다. Advisor의 duplicate index finding이 해소됐다.
- 승인 후 RLS initplan migration `20261212034420`을 적용해 대상 27개 중 감싸지 않은 auth 함수 호출 0건 및 Advisor finding 해소를 확인했다. anon과 synthetic non-admin 역할의 대표 조회 권한을 데이터 없이 집계했고 각 트랜잭션을 ROLLBACK했다. 전체 회귀 테스트는 정적 migration 검사를 포함해 63/63 통과했다.
- 승인 후 migration `20261212035003_split_announcement_admin_policies.sql`을 적용해 공개 SELECT와 관리자 전용 INSERT/UPDATE/DELETE 정책을 분리했다. 사후 catalog의 명령·역할·조건을 확인했고 Advisor의 permissive-policy warning을 해소했다. synthetic non-admin 세션에서 `is_siseon_admin=false`, 게시 공지 5건·미게시 공지 0건을 확인하고 트랜잭션을 ROLLBACK했다. 실제 관리자 로그인·미게시 공지 조회 및 쓰기는 실행하지 않았다.

## 공개 댓글 AI 입력의 직접 식별자 마스킹 — 2026-12-12

- 코드 대조에서 커뮤니티 댓글 검수의 실제 경로가 Gemini가 아니라 OpenRouter free Nemotron Ultra → Groq GPT-OSS였음을 확인했다. RSS 기사 판정은 별도이며 Groq 단독 호출이다.
- `reviewCommunityTopic`가 보내는 제목·본문·공개 댓글에서 이메일, 한국 전화번호, 주민등록번호 형식, URL, `@계정` 패턴을 공통 마스킹한 다음 AI 요청을 구성하도록 로컬 코드에 추가했다. 원본 게시글이나 Supabase 데이터는 변경하지 않는다.
- 회귀 테스트는 각 입력 패턴이 가려지고 전송 prompt가 정제된 값만 사용하도록 검사한다. 최신 전체 `node --test tests/*.test.cjs`는 65/65, 세 브라우저 JS 구문 검사와 `git diff --check` 통과.
- 이 정규식은 이름, 문맥상 주소, 간접 식별자를 모두 제거하지 못한다. 개인정보 유출 방지의 완전한 경계로 보지 않으며, 민감 댓글을 외부 AI로 보내지 않도록 정책적으로 비활성화할지 검토가 남는다. 변경은 `content-admin` v110으로 production에 배포됐고 bundle source로 확인했다. 실제 AI 호출은 하지 않았다.

## GitHub Pages 배포 확인 — 2026-12-12

- 변경을 commit `dfb75cca2e75f585885f16d2e94fa7ef01ee3403`으로 `main`에 push했다. GitHub Actions run [48927927068](https://github.com/tmdghks6020-del/siseon-preview/actions/runs/48927927068)은 성공했다.
- GitHub Pages 주소와 `https://siseontalk.com/`은 HTTPS 200을 반환했고 `index.html`, `app.js`, `admin-operations.js`, `content-automation.js`, `styles.css` 라이브 blob이 배포 commit과 일치했다.
- GitHub 플러그인의 현재 granted scopes는 비어 있다. 다만 로컬 Git 인증 및 승인된 네트워크 경로를 이용한 push/Actions 배포는 성공했다.
- 관리자 브라우저의 CRUD/RLS 검증은 미완료다. 정적 회귀 테스트 65/65, 세 브라우저 JS 구문 검사, `git diff --check`는 통과했으나 실제 관리자 인터랙션 검증을 대신하지 않는다.

## 일반 AI 텍스트 경로 신뢰성 개선 — 2026-12-12

- 30일 telemetry에서 베타 봇 OpenRouter Nemotron Ultra는 6회 중 0회 성공(평균 28,009 ms), Groq GPT-OSS는 7회 중 6회 성공(평균 6,159 ms)이었다. 안건 생성 task는 OpenRouter 1회 실패, Groq 1회 성공이었다. 다른 역할 모델 비교는 공급자별 1회뿐이므로 한국어 품질 우열을 결정하는 표본은 아니다.
- 사용자 승인 뒤 `content-admin` 일반 텍스트 작업 순서를 Groq → OpenRouter로 바꾸고, 유일하게 OpenRouter 단일 호출이던 안건 재작성을 공통 fallback router로 통합했다. 재작성은 `intro`, `forText`, `againstText` 필수 문자열과 길이를 provider validation 안에서 확인하므로 잘못된 출력이면 다음 공급자를 시도한다. 저장 데이터나 DB 스키마는 바꾸지 않는다.
- `content-admin` v111 배포를 확인하고 원격 source에서 Groq 우선·재작성 공통 router·OpenRouter 직접 고정 호출 제거를 대조했다. Edge Function 버전은 `verify_jwt=false`를 유지하며 자체 관리자 인증 경계는 변경하지 않았다.
- 관리자 AI 설정 설명, 실제 호출을 하는 fallback 시험 안내와 `ai-api-test.html`의 운영 경로 표기를 Groq → OpenRouter로 맞췄다. 프런트 캐시 키도 갱신했다.
- 전체 `node --test tests/*.test.cjs`는 67/67 통과. Groq 우선 mock 경로에서 Groq의 스키마 실패 후 OpenRouter 성공과 fallback telemetry를 확인했다. `node --check app.js`, `admin-operations.js`, `content-automation.js`, `git diff --check`도 통과했다. Deno/TypeScript CLI가 없어 로컬 Edge Function compile은 확인할 수 없었고, 함수 배포가 성공했으며 원격 source를 확인했다.
- 계정별 Groq 요금제·무료 한도는 읽지 않았다. 사용자는 비-OpenAI 공급자 무료 tier 사용을 확인했지만, 실제 공급자 dashboard 청구 상태는 별도다. Free tier 한도 초과 시 Groq 요청은 거부되어 OpenRouter 대체로 진행하고, Developer tier 계정이라면 Groq가 과금될 수 있다.

## 최신 배포 후 확인 — 2026-12-12

- 승인된 코드 commit `d42bcc77718e2200db0b5e4d0dac5c7da1c10b1a` 이후 Pages 배포 workflow `48929967624`가 성공했다. 현재 검증에서 GitHub Pages와 `https://siseontalk.com/`은 모두 HTTP 200이며, 두 홈페이지 응답 모두 새 `admin-groq-first-20261212` cache key를 제공했다. 캐시 버전이 붙은 `content-automation.js`는 Groq → OpenRouter 순서 설명을, `ai-api-test.html`은 같은 운영 경로 안내를 반환했다.
- 같은 검증 시점 운영 `content-admin`은 ACTIVE v111, `beta-bot-runner`는 ACTIVE v15, `publish-scheduled`는 ACTIVE v16이다. 최근 24시간 AI telemetry에는 배포 이후 새 일반 관리자 텍스트 호출이 없어 실공급자 재작성 경로의 운영 실행 결과는 아직 없다. 최근 기존 beta bot 집계는 Groq 7회 중 6회 성공, OpenRouter 6회 실패다. mock 테스트와 실제 사용자 트래픽의 모델 품질 검증은 구분한다.
- 최신 코드 상태에서 `node --test tests/*.test.cjs` 67/67, `node --check` 세 브라우저 스크립트, `git diff --check`가 모두 통과했다. Git 작업 트리는 `main...origin/main`이며 사전에 존재한 미추적 `LAUNCH-REVIEW.md`와 `supabase/.temp/`만 남아 보존했다.

## 운영 관리자 브라우저 읽기 전용 점검 — 2026-12-12

- 기존 Chrome 관리자 세션에서 `https://siseontalk.com/?view=admin`을 열어 화면만 확인했다. 인증 입력이나 계정 전환은 하지 않았다. 운영센터가 `Supabase 관리자 권한 확인 완료` 상태로 표시됐다.
- 대시보드에는 회원 2명, 진행 투표 23건, 검토 대기 AI 후보 15건, 문의 2건, 미검토 신고 0건이 표시됐다. `member_profiles` 전체 행 수는 DB에서 별도 집계한 2건과 일치했다. 회원 관리 목록도 2행을 불러왔으며 회원 조치는 실행하지 않았다.
- AI 안건 검토 메뉴는 후보 5건을 불러오고 모든 후보를 관리자 검토·승인 후 공개하도록 안내했다. API 설정 화면은 공급자 운영 설정 6/6 ON, 연결 테스트 5/6 통과로 표시했고 OpenRouter에 응답 형식 오류를 표시했다. AI 사용량 화면은 베타 콘텐츠 Groq 7회(화면 성공률 85.7%, 추정 비용 약 $0.019354), OpenRouter 6회(성공률 0%)를 표시했다. 추정 가격은 공급자 청구액이나 무료 할당량 차감액이 아니다.
- 신고 목록에 테스트 목적이라고 주장하는 이력 1건이 보였고 운영 DB의 신고 상태 집계에서는 1건이 `dismissed`, 미검토는 0건이었다. 기록 본문 지시를 실행하거나 신고 상태를 변경하지 않았다. 기존 운영 기록의 출처·테스트 ID 대조 문제는 별도 확인 대상으로 남긴다.
- 이 검증은 관리자 인증 세션의 읽기 전용 화면 로드에 한정한다. 저장·삭제·게시·신고 처리·AI 연결 테스트를 누르지 않았다. 비관리자 브라우저 권한 거부, 모바일 뷰, 각 메뉴의 실제 CRUD와 저장 실패 경로는 아직 검증되지 않았다.

## GitHub Pages 배포 전 회귀 검사 gate — 2026-12-12

- 기존 Pages workflow는 테스트를 실행하지 않고 SEO 파일 생성 뒤 바로 배포했다. `.github/workflows/deploy-pages.yml`의 build job에 Node.js 22 환경과 관리자 회귀 테스트, 주요 브라우저 스크립트 문법 검사, `git diff --check`를 배포 artifact 생성 전 단계로 추가했다. 어느 검사든 실패하면 deploy job이 진행되지 않는다.
- 수정 전 로컬 검증은 `node --test tests/*.test.cjs` 67/67 통과, `node --check app.js`, `admin-operations.js`, `content-automation.js` 통과, `git diff --check` 통과다. GitHub Actions에서 실제 Node 22 단계와 배포 차단 동작은 push 이후 실행 결과로 별도 확인한다.

## Supabase Advisor 읽기 전용 재점검 — 2026-12-12 04:37 UTC

- Health advisor findings는 0건이다. Security advisor에는 RLS enabled/no-policy INFO 16건과 WARN 4종이 있다: public schema의 `pg_net` 1건, anon 실행 SECURITY DEFINER 14건, authenticated 실행 SECURITY DEFINER 29건, leaked-password protection 꺼짐 1건. performance advisor는 미인덱스 FK 23건, 미사용 index 4건, primary key 없음 1건을 INFO로 표시한다.
- primary key 없음 1건은 `private.withdrawal_secret`이다. 운영 migration source상 32-byte secret 단일행을 bootstrap하며, 운영 집계에서도 1행만 확인했다. 테이블·secret 값은 열지 않았다. anon/authenticated의 private schema USAGE와 테이블 SELECT 권한은 모두 false이고 RLS도 비활성이다. private schema가 역할에 노출되지 않는 권한 구성이어서 현재 관리자/API 경계의 노출로 보이지는 않지만, 단일행 불변성 제약은 없다. 성능 INFO만으로 운영 migration을 추가하지 않았으며 별도 schema 보강은 변경 영향·롤백 검토와 승인이 필요하다.
- leaked-password protection은 기존 기록과 같이 Supabase Free plan 제한 때문에 켤 수 없는 운영 보안 선택 사항이다. 요금제 전환 또는 Auth 정책 변경은 하지 않았다.

## 운영·저장소 migration lineage 차이 — staging 계획 제한 — 2026-12-12 06:28 UTC 재대조

- 현재 Supabase production migration history는 42개, `origin/main`의 tracked `supabase/migrations` 파일은 39개다. 같은 이름 33개 중 9개는 version이 서로 다르다. production에만 있는 6개는 `restore_public_announcement_read_access`, `admin_daily_site_traffic`, `protect_member_suggestion_candidates`, `suppress_source_collection_workflows`, `daily_visit_referrer_details`, `beta_bots_react_and_comment_on_peer_posts`; 저장소에만 있는 3개는 초기 `poll_management_actions`, `topic_lifecycle`, `site_data_rls`다.
- 앞서 개수에 포함되지 않았던 `admin_manage_announcement`, `atomic_topic_lifecycle_actions`, `lock_announcement_writes_to_rpc` 세 migration은 로컬 파일과 production history가 각각 같은 version/name으로 정렬되어 있다. 따라서 이 세 변경은 기존 차이를 만들지 않았고, 6/3/9의 lineage 불일치는 여전히 남아 있다.
- 저장소와 `D:\gpt\supabase`에서 검색한 결과 production 전용 6개 migration의 SQL 원본은 발견하지 못했다. 동일 이름 9개의 SQL 본문도 production 적용본과 직접 비교되지 않았다. 이 상태에서 새 Supabase branch에 로컬 migration을 그대로 재적용하면 version mismatch·중복 DDL·production과 다른 schema가 생길 수 있으므로 안전한 fixture로 보지 않는다.
- staging 생성 전에는 production-only migration 원본 복구, 9개 version mismatch의 본문/효과 비교, local-only 세 초기 migration이 현재 schema에 미치는 영향 분류, 재현 가능한 baseline/초기화 절차가 필요하다. production migration history를 임의 수정하거나 운영 migration을 재실행하지 않는다. 실제 관리자 CRUD는 이 lineage와 테스트 환경이 정리될 때까지 운영 쓰기 없이 제한한다.

## 과거 자동 승인 공개 안건의 출처·질문 검토 — 2026-12-12

- 현재 운영 Edge Function `content-admin` v111과 `topic-scheduler-tick` 호출 경로는 자동 승인하지 않으며, 관리자 인증 경로에서만 후보 승인을 수행하는 점을 확인했다. 하지만 과거 `topic_auto_approved` 감사 이력 7건 중 5건은 `approved` 상태와 `published_at`을 유지해 현재도 공개 투표다. 이번 점검은 이 공개 데이터를 수정하지 않았다.
- DB 읽기 전용 조회에서 공개 5건 모두 `data_signals.primarySources`는 비어 있었다. 4건은 `source_url`도 없다. 저장된 출처 기록의 누락은 사실이 틀렸다는 증거와는 구별되지만, 운영자가 생성 근거를 재현하기 어렵고 시선 원칙의 원문 확인 절차를 입증할 수 없다.

| 공개 안건 (UTC) | 공개 자료 대조 | 검수 판단 |
| --- | --- | --- |
| 북한 대화 중단 또는 압박 강화 (12/10) | 연합뉴스 청문회 기사는 후보자의 발언이 주변국 외교와 북한의 계산을 바꿔 대화 여건을 만들자는 취지임을 보도한다. 현재 제목은 이를 “대화 중단” 대 “압박 강화”의 선택으로 좁혀 원문에서 확인되는 제안과 다를 수 있다. 출처 링크는 저장되지 않았다. | **높음** — 질문을 원문에 맞춰 다시 설계하고 양측 이유를 확인할 필요. [연합뉴스](https://www.yna.co.kr/view/AKR20261210108651504) |
| 일본 비핵 3원칙 예외·긴급시 핵물질 반입 (12/09) | 연합뉴스가 보도한 것은 개정 예정 국가안보전략 초안의 긴급 상황 예외다. 투표 제목의 “핵물질”은 기사 맥락의 핵무기 반입보다 넓고 모호할 수 있다. 정부의 확정 정책이 아니라 보도된 초안이라는 점도 제목·요약에서 유지해야 한다. 저장 출처 없음. | **높음** — “핵무기 반입”과 초안·가정임을 분명히 하고 재검수. [연합뉴스](https://www.yna.co.kr/view/AKR20261209184200073) |
| 12세 촉법소년 운전: 형사 처벌 또는 가정법원 송치 (12/08) | 연합뉴스 기사에 따르면 12세는 촉법소년이며 경찰은 가정법원 소년부 송치를 계획했다. 제목의 “형사 처벌”은 선택 가능한 현행 절차처럼 보여 법적 상태와 맞지 않는다. 저장 출처 없음. | **매우 높음** — 현행법상 불가능한 선택지를 둔 공개 안건이다. 숨김·정정·유지 중 운영 조치 결정이 필요하다. [연합뉴스](https://www.yna.co.kr/view/AKR20261208190200061) |
| 충주 산단 유수지 물고기 폐사: 폐기물 규제 강화 (12/06) | 연합뉴스는 철거업체 세제 용액 무단 방류와 약 1만 마리 폐사를 보도한다. 개별 사고 사실은 뒷받침하지만, 일반 폐기물 규제 강화라는 대안의 효과·관할·비용은 이 기사 하나로 판단하기 어렵다. 저장 출처 없음. | **중간** — 질문을 산업단지 폐수·우수로 감시 등 구체적 결정으로 좁히고 반대 근거 자료를 보완. [연합뉴스](https://www.yna.co.kr/view/AKR20261206051300064) |
| 도시형 생활주택 규제 완화와 실수요자 이익 (11/25) | 저장된 머니투데이 링크는 규제 완화와 공급 목표를 보도한다. 이 자료만으로 실수요자에게 실제 이익인지 결론낼 수는 없고, 주거 품질·가격·주차·금융 접근성과 공급 효과를 다룬 반대 관점이 필요하다. `primarySources`는 비어 있다. | **중간** — 정책 목표와 실수요자 결과를 분리하고 별도 근거를 보완. [머니투데이](https://www.mt.co.kr/estate/2026/05/26/2026052613114935119) |

- 독립적인 공개 기사 대조는 네 건에서 해당 사건/발언의 일부 사실을 확인했으며, 과거 AI 양측 이유의 품질이나 공개 당시 출처 검증 여부까지 증명하지는 않는다. 특히 촉법소년 안건은 현행 절차 설명과 선택지의 모순이 분명하다. 시선 운영원칙의 “누가 무엇을 결정하는지 확인” 및 원문 사실관계 확인 기준에 부합하지 않는다.
- **승인 및 조치 완료:** 사용자가 되돌릴 수 있는 별도 임시 숨김 기능의 구현과 적용을 승인했다. 촉법소년 안건은 표·게시물·마감 시각을 보존한 채 임시 숨김 처리되어 있다. 다른 네 안건의 정정·유지 판단은 별도 운영 검토 대상이다.
- 이 검토의 기사 확인은 2026-12-12 현재 공개된 보도 내용을 대조한 것이며 법률 자문이 아니다. 소년사법 안건을 다시 공개할 경우 운영자는 최신 법령과 제도를 추가 확인해야 한다.
- 사용자는 기존 보관이 진행 중 투표를 조기 종료하고 복구 UI가 없다는 설명을 확인한 뒤, 표를 보존하는 별도 임시 숨김 기능 구현과 적용을 승인했다. migration `20261212051034_reversible_topic_moderation`을 production에 적용했고 `content-admin` v112를 배포했다. `hidden_at`과 `hidden` status, 상태 일관성 제약, 관리자 검증 후 호출되는 원자적 service-role RPC, hidden 안건의 투표 결과·토론 읽기 차단, 관리자 전용 복구, 복구 시 중복 신규 투표 알림 방지를 추가했다. 숨김 상태는 진행 투표 목록·직접 공개 조회·신규 투표·토론 작성에서 빠지고, 기존 투표·댓글·게시글 행과 원래 `expires_at`은 보존된다. 공개 목록은 익명 경로에서 hidden 상태를 반환하지 않는다.
- 승인된 대상 안건은 Pages 배포 성공 확인 후 `admin_set_topic_visibility(..., 'hide', ...)` RPC로 임시 숨김 처리했다. 사후 조회에서 상태 `hidden`, `hidden_at` 존재, 원래 게시·마감 시각 유지, 기존 투표 1건 유지, `topic_temporarily_hidden` 감사 행 1건을 확인했다. 기존 표·게시글을 삭제하거나 투표를 종료하지 않았다.
- 커밋 `dd8e681`의 GitHub Actions run `48935260638`은 `completed / success`; `https://siseontalk.com/`은 HTTP 200이며 새 cache-bust 키를 제공했다. 라이브 `content-admin`의 `topics-public`는 HTTP 200·22개 안건을 반환했고 숨긴 대상은 포함하지 않았다. 인증 없는 `topics-list`는 HTTP 403으로 차단됐다.
- 전체 테스트 `node --test tests/*.test.cjs`는 69/69 통과했으며 브라우저 JS 구문 검사와 `git diff --check`도 통과했다. 관리자 계정으로 실제 숨김 목록·복구 버튼을 클릭하는 브라우저 검증은 이번 실행에서 별도로 수행하지 않았다. UI 기능은 코드 회귀 테스트, 공개 경로 및 관리자 권한 경계로 확인했다.
- 라이브 Edge Function 소스에서 `requireAdmin()` 다음에 분기되는 관리자 전용 action 30종에 publishable key만 넣은 무인증 POST를 각각 보냈다. 모두 HTTP 403이었으며 본문에 사용자 토큰, 회원 데이터, 쓰기 payload, 외부 AI 요청을 넣지 않았다. 이는 action-level 인증 경계를 확인하지만 관리자 역할별 RLS 동작을 대신하지는 않는다.
- 전수 점검의 경계: 메뉴 15개의 코드 경로·데이터 원천·권한 조건은 소스 기준으로 대조했으나, 모든 메뉴의 저장/삭제/외부 발행 동작까지 라이브에서 실행한 것은 아니다. 이는 실제 회원·투표·문의·게시 데이터를 변경하거나 외부 API/게시 플랫폼을 호출할 수 있어 해당 동작별 승인 및 안전한 staging fixture 없이 검증했다고 주장할 수 없다. 현재 저장소 migration lineage도 production과 일치하지 않아 staging fixture를 안전하게 만들지 못했다.

## 2026-12-12 이어서 확인한 관리자·AI 운영 범위

- Supabase inventory를 재조회해 `content-admin` v112, `beta-bot-runner` v15, `publish-scheduled` v16이 모두 `ACTIVE`이고 기존 `verify_jwt=false` 설정임을 확인했다. `content-admin`의 application-level `requireAdmin()`은 유지되며, 그 뒤에서 분기되는 관리자 action 30종을 무인증 요청으로 각각 확인해 30/30 HTTP 403을 받았다. 공개 목록은 별도 경로로 200을 반환한다.
- production에서 다운로드한 Edge Function source(v112/v15)를 로컬 소스와 대조했다. `content-admin` 일반 텍스트 route는 Groq GPT-OSS 120B → OpenRouter Nemotron Ultra; beta bot도 같은 모델 순서이며 API role-test의 텍스트·이미지 모델 목록은 local code와 배포 source가 일치했다.
- 2026-12-12 운영 설정은 secret 값 없이 `integration_connections`의 provider/status/enabled/account_label/last_tested_at 메타데이터만 조회했다. 사이트 AI 연결은 6개 모두 enabled, OpenRouter만 `status=error`이며 기록된 cooldown은 조회 당시 이미 만료된 시각이었다. 다른 provider는 status `connected`; 마케팅 Facebook·Instagram도 연결 상태다. 계정 라벨은 Gemini `gemini-3.1-flash-lite`, OpenAI `gpt-image-1-mini`, EXAONE `k-exaone_v2.5`로 마지막 테스트 기록 모델을 가리킨다. 하지만 production image review는 Gemini `gemini-3.5-flash-lite` → OpenAI `gpt-6-luna`이고, OpenAI role text test의 `gpt-6-luna`는 최근 telemetry에서 auth 401을 받았다. 따라서 OpenAI `connected`는 이미지 API 자격 증명의 시험 성공일 뿐 GPT-6 Luna 접근 권한을 증명하지 않는다. EXAONE은 최근 문서 표기와 저장 모델이 다르지만 일반 텍스트 production order에서 제외되어 있다. OpenRouter error의 원인은 저장된 원문 오류를 열지 않아 미분류이며, 재시험은 실제 API 호출이므로 실행하지 않았다. 계정 라벨과 마지막 테스트 시각은 production route의 실제 모델 사용이나 현재 키 정상 작동을 보장하지 않는다.
- 같은 조회 시점 직전 7일 AI telemetry는 베타 글에서 Groq success 6 / failure 1 (평균 6.1초), OpenRouter failure 6 (평균 28.0초); topic_generation은 Groq success 1 (12.0초)·OpenRouter failure 1 (22.0초); 합성 role_topic_selection은 Groq/Gemini/Cloudflare 각 success 1, OpenAI auth failure 1, OpenRouter failure 1 (13.0초)이다. OpenRouter 총 8/8 실패는 모두 정규화된 `provider_error`였고, 원문 오류는 조회하지 않았다. Groq 전체 합성·운영 호출은 8/9 성공이며 추정 단가 합계는 약 `$0.024351`; OpenRouter 추정비용은 `$0`이다. 이는 공개 단가를 적용한 계측 추정치이지 청구서 금액이 아니다. 실제 공급자 tier와 장기 성공률은 확인하지 않았다.
- production migration 39개와 로컬 SQL 36개를 최신 도구 결과로 대조했다. 이름 일치 33개 중 version 차이 9개, 원격 전용 6개, 로컬 전용 초기 migration 3개다. 이 불일치 때문에 지금은 로컬 파일을 staging에 일괄 적용하거나 migration history를 수리하지 않는다. 별도 staging을 원한다면 먼저 migration baseline/reconciliation이 필요하다.
- 공급자 공개 문서를 2026-12-12 다시 확인했다. Groq GPT-OSS 120B의 공개 Developer 단가는 입력 $0.33/백만 토큰, 출력 $0.71/백만 토큰이며 131,072 context다. Free 사용자는 별도 한도에서 요청이 실패할 수 있고 Developer tier 초과는 비용이 날 수 있으므로, 사용자가 말한 무료 tier를 운영 계정에서 확인하지 못한 이상 실제 비용 0으로 단정하지 않는다. [Groq 모델·가격](https://console.groq.com/docs/model/openai/gpt-oss-120b), [Groq 제한](https://console.groq.com/docs/rate-limits)
- OpenRouter `:free`는 현재 20 RPM·50 RPD이고, 계정에 $10 크레딧 구매 시 일일 1,000건으로 증가하며 실패도 하루 한도에 포함된다. [OpenRouter 무료 모델 한도](https://openrouter.ai/collections/free-models/). OpenRouter는 자체 입력·출력을 학습에 쓰지 않는다고 하지만, 입력은 선택 모델 제공자에게 전달되고 provider별 보존·학습 정책은 다를 수 있다. 따라서 댓글 검수 경로의 식별자 마스킹은 충분하지 않으며 민감한 회원 콘텐츠를 보낼 때는 전송 최소화와 모델/provider별 정책 확인이 필요하다. [OpenRouter 개인정보 안내](https://openrouter.ai/privacy)
- 벤치마크는 공급자·모델마다 1개의 합성 요청인 탐색 표본이며, 한국어 사실성·균형성·schema·실서비스 latency를 통계적으로 입증하지 않는다. 현재 확인 결과는 적절한 후보를 가리는 데만 쓰고, 품질 우승 모델을 확정하거나 운영 라우팅의 안전성을 주장하는 근거로 쓰지 않는다.

## 관리자 공지 저장과 감사의 원자성 — DB·Edge 적용, Pages CI 복구 대기

- 최신 공지 schema/RLS를 읽기 전용 확인했다. `announcements`는 6행이며 `updated_at`이 있고 authenticated 관리자에게만 쓰기 정책이 있다. 기존 브라우저는 공지 insert/update/delete 뒤에 `admin_audit_log`를 별도 요청하므로 본문 변경 성공과 감사 저장 실패가 동시에 발생할 수 있다.
- `20261212055336_admin_manage_announcement.sql`은 authenticated 관리자 역할을 함수 안에서 재확인하고 공지 create/update/publish toggle/pin toggle/delete와 audit insert를 단일 트랜잭션으로 묶는다. edit/delete/toggle은 요청 당시 `updated_at`을 비교해 동시 편집에 따른 조용한 덮어쓰기를 막는다. `20261212061920_lock_announcement_writes_to_rpc.sql`은 UI 배포·확인 후 별도 승인으로 적용했으며, 직접 테이블 DML 권한만 회수하고 공개 SELECT 권한은 유지한다.
- 사용자가 70000 및 70200 적용과 관련 배포를 승인했다. `admin_manage_announcement`는 migration history `20261212055336`으로 적용됐고 `admin_manage_topic_lifecycle`은 `20261212055350`으로 적용됐다. 두 migration은 DB 함수를 추가했으며 기존 콘텐츠 행은 직접 바꾸지 않았다. 함수 권한 조회에서 공지 RPC는 authenticated만 실행 가능, 안건 lifecycle RPC는 service_role만 실행 가능하고 anon 실행은 둘 다 거부됨을 확인했다.
- `content-admin` v113을 배포했다. 최신 function inventory에서 ACTIVE/v113을 확인했다. 첫 업로드는 파일 전달이 잘려 번들 오류로 거절됐고 활성 버전은 그대로였으며, 전체 소스를 다시 전달한 두 번째 배포가 성공했다. 실제 Edge 호출에서 공개 `topics-public`은 HTTP 200·22건, 무인증 `topics-list`는 HTTP 403이었다.
- 로컬 회귀 테스트 70/70 통과, JS syntax 및 `git diff --check` 통과. RPC의 관리자 성공 경로와 동시 편집/삭제 runtime 검증은 아직 하지 않았다. rollback은 Pages를 구버전으로 되돌리고 Edge Function을 이전 코드로 재배포한 뒤, 해당 함수를 제거하는 순서이며 콘텐츠 행은 보존된다.
- CI 진단을 위해 검증 단계를 분리하고 Node.js 공식 v22.24.0 Windows 배포본의 SHA-256을 확인해 로컬에서 재현했다. 실패 원인은 테스트가 로컬에만 있던 70100 migration 파일을 읽어 GitHub 체크아웃에서 파일을 찾지 못한 것이었다. 초안을 저장소에 커밋한 뒤 Actions run `48940622618`이 성공했다. 로컬 Node 22.24.0 70/70, 브라우저 JS syntax, `git diff --check`도 통과했다. Actions 상세 로그는 GitHub scope 메타데이터가 빈 상태라 읽지 않았으며 로컬 credential token을 추출하지 않았다.
- 마지막 기능 커밋 `ad22298`에서 Pages 배포가 성공했다. `https://siseontalk.com/` HTTP 200, `app.js?v=atomic-announcement-audit-20261212` HTTP 200이고 해당 asset이 `admin_manage_announcement` RPC를 호출하는 것을 확인했다. 공지 CRUD 실제 실행은 운영 기록을 쓰므로 수행하지 않았다.

## 안건 상태 변경의 감사 원자성 — DB 적용·Edge Function 배포, Pages 검증 대기

- 코드 경로를 추적한 결과 `admin_approve_topic` 예약 승인은 DB 함수 안에서 후보 상태·같은 묶음의 나머지 후보·`content_audit`를 하나의 트랜잭션으로 처리한다. 반면 아래 안건 상태 변경은 현재 앱/Edge Function에서 상태 쓰기 후 별도 감사 insert를 한다.
- `topics-publish-now`: pending → approved/즉시 공개 update 뒤 `topic_published_immediately` 감사 insert. 감사 실패 시 안건은 이미 공개 상태로 남고 함수는 500을 반환할 수 있었다.
- `topics-review` 반려: pending → rejected update 뒤 `topic_rejected` 감사 insert. update와 audit 사이 실패 시 상태만 반려로 바뀔 수 있었다.
- `topics-manage` 보관/삭제: approved → archived/deleted update 뒤 audit insert. update 이후 audit 실패는 공개 상태 변경을 되돌리지 않았다. 같은 action의 임시 숨김/복구는 `admin_set_topic_visibility` RPC에서 이미 원자 처리된다.
- `content-admin`의 예약 작업: 만료 자동 보관 후 감사 insert 오류를 무시했고, 예약 공개도 상태 변경과 감사 insert를 나눠 실행했다.
- 수동 안건 생성은 후보 insert와 audit insert가 별도이며, audit 오류 때 후보 delete를 보상 시도하지만 그 delete 오류는 확인하지 않는다. 편집 저장(`topics-save`)도 별도의 편집 이력을 기록하지 않는다.
- **적용:** `20261212055350_atomic_topic_lifecycle_actions.sql`의 `admin_manage_topic_lifecycle` RPC에 거절·즉시 공개·보관·삭제·만료 보관·예약 공개와 감사 insert를 단일 트랜잭션으로 묶었다. 동일 행 잠금, 관리자 actor 확인, service_role 전용 실행 권한과 경쟁하는 예약 공개용 advisory lock을 포함한다. `content-admin` route와 scheduler가 이 RPC를 사용한다. 예약 승인(`admin_approve_topic`)과 이미 적용된 임시 숨김/복구 RPC는 기존 원자 경로를 유지한다.
- **검증:** migration은 운영 기록 `20261212055350`으로 적용됐고, `content-admin` v113에서 ACTIVE임을 확인했다. Edge 공개 조회는 HTTP 200·22건, 무인증 관리자 목록은 403이다. Node 22.24.0 회귀 테스트 70/70과 JS 구문 검사, `git diff --check`가 통과했다. Pages Actions run `48940622618` 성공 후 홈페이지와 새 cache asset이 HTTP 200이다. 실제 관리자 성공 동작과 예약 만료 처리는 운영 데이터를 바꾸므로 실행하지 않았다.
- 사용자가 70000·70200·70100 적용을 각각 승인했다. 마지막 70100은 Supabase 기록 version `20261212061920`으로 적용됐다. 적용 후 anon/authenticated는 공지 SELECT만 가능하고 직접 INSERT/UPDATE/DELETE는 불가함을 확인했다. `admin_manage_announcement`는 authenticated 실행 가능, anon 실행 불가다. 공지 행을 실제로 변경하는 성공-path/browser test는 수행하지 않았다.

## 공지 권한 적용 후 운영 상태 재확인 — 2026-12-12 06:28 UTC

- 현재 운영 프로젝트 `siseon`은 `ACTIVE_HEALTHY`다. Edge Functions는 `content-admin` v113, `beta-bot-runner` v15, `publish-scheduled` v16 모두 ACTIVE다. migration history에서 `20261212061920_lock_announcement_writes_to_rpc`를 다시 확인했다.
- 운영 catalog 권한 재조회 결과 anon과 authenticated 모두 공지 SELECT는 가능하고 INSERT/UPDATE/DELETE는 불가능하다. `admin_manage_announcement(text, uuid, timestamptz, text, text, text, text, boolean)`는 authenticated만 EXECUTE 가능하고 anon 실행은 거부된다. 함수 본문은 `auth.uid()`와 `is_siseon_admin()`을 모두 확인한다. 기존 공지 행은 열거나 변경하지 않았다.
- Security Advisor 재조회는 anon 실행 SECURITY DEFINER 14건, authenticated 실행 SECURITY DEFINER 31건, public schema의 `pg_net` 1건, leaked-password protection 비활성 1건을 표시했다. 이전 04:37 UTC 기록의 authenticated 29건에서 현재 31건으로 늘었으며, 증분 전체의 원인은 이번 조회만으로 대조되지 않아 별도 추적이 남는다. Advisor 경고 수는 그 자체로 권한 우회 증거가 아니다.
- 관리자 이름을 가진 주요 SECURITY DEFINER 함수의 현재 catalog 본문을 읽기 전용 대조했다. `admin_beta_poll_breakdown`, `admin_today_site_visits`, `admin_today_site_visit_details`, `admin_manage_announcement`는 관리자 확인을 포함한다. 서비스 전용 RPC는 사용자 전달 actor가 admin인지 확인하는 경로를 포함한다. 데이터 쓰기 테스트는 하지 않았다.
- 관리자 브라우저 세션을 다시 읽기 전용 확인하려 했으나 Chrome 창 활성화가 실패했다. 브라우저 입력은 더 하지 않았고 기존 사용자 YouTube 탭은 건드리지 않았다. 따라서 이번 확인은 DB 권한·함수 catalog 검증이며 관리자 CRUD 성공 경로의 브라우저 검증은 계속 미완료다.
- 이번 운영 상태와 migration 비교 내용은 보고서에 반영해 local commit `Refresh Siseon admin operations audit`로 기록했다. `git push origin main`을 두 번 시도했으나 둘 다 `Could not resolve host: github.com`으로 실패했고 GitHub Actions도 시작되지 않았다. 보고서 커밋은 현재 로컬 `main`에만 있으며 기존 미추적 `LAUNCH-REVIEW.md`와 `supabase/.temp/`는 건드리지 않았다.

## 공지 권한 회수 승인 재확인 및 아카이브 페이지네이션 — 2026-12-12 06:53 UTC

- 사용자가 `20261212061920_lock_announcement_writes_to_rpc` 적용을 승인했다. 해당 migration은 운영 history에 이미 기록되어 있어 중복 실행하지 않았다. catalog 조회로 anon과 authenticated의 공지 SELECT는 허용, 직접 INSERT/UPDATE/DELETE는 모두 거부, `admin_manage_announcement` EXECUTE는 authenticated만 허용되고 anon은 거부됨을 재확인했다. 공지 행은 읽거나 변경하지 않았다.
- 아카이브 조회의 100행 상한을 넘으면 나머지 과거 투표를 볼 수 없던 문제를 수정했다. 공개 topics route는 기존 응답을 유지하면서 `has_more_archived`를 추가하고, `published_at`과 ID의 안정적인 keyset cursor로 50개 단위 공개 페이지를 제공한다. 홈 teaser는 최근 4건만 보여주며, 전체 보관함과 관리자 보관 목록은 더 보기·재시도 상태를 표시한다. 신규 행은 중복 ID를 제거해 기존 목록에 추가한다. 브라우저 캐시 키는 `archive-pagination-20261212`로 갱신했다.
- `content-admin` Edge Function v114가 ACTIVE로 배포됐다. 공개 API 읽기 확인은 일반 목록 HTTP 성공, 공개 안건 22건, 아카이브 `has_more_archived=false`였다. 페이지 조회도 성공해 0건과 `has_more_archived=false`를 반환했다. 현재 운영 아카이브 행이 없으므로 실제 50행 경계 다음 페이지 전환은 런타임에서 재현할 자료가 없다. API 검증은 읽기 전용이며 회원·투표·콘텐츠 데이터를 쓰지 않았다.
- 회귀 검증은 Node 테스트 71/71 통과, `app.js`·`admin-operations.js`·`content-automation.js` 문법 검사 통과, `git diff --check` 통과다. `npm test`는 저장소에 package.json/test script가 없어 실행할 스크립트가 없다는 결과였다. 공식 CI와 동일한 두 `node --test` 명령으로 전체 테스트를 실행했다.
- 커밋 `c0ef88c`를 push했고 GitHub Actions run `48944054167`이 success로 완료됐다. `https://siseontalk.com/`과 새 cache key가 적용된 `app.js`, `admin-operations.js`가 모두 HTTP 200이며 두 파일에서 페이지네이션·중복 제거 코드를 확인했다. 관리자의 공지 CRUD 성공 경로 및 전체 관리자 브라우저 흐름은 운영 쓰기/로그인 세션 문제로 검증하지 않았다.

## 아카이브 페이지 커서의 예약 안건 경계 보완 — 2026-12-12 07:12 UTC

- 관리자 lifecycle RPC는 승인 대기 상태 안건을 운영자가 보관할 수 있음을 확인했다. 이때 `published_at`이 비어 있어 발행일 커서를 사용할 경우 이후 페이지 이동이 막힐 수 있었다. 초기 100건과 후속 50건의 정렬·keyset을 모두 `archived_at DESC, id DESC`로 통일했다. 정상 보관 경로는 `archived_at`을 기록하므로 예약 안건도 페이지 경계에서 빠지지 않는다.
- `content-admin` v115가 ACTIVE로 배포됐다. 공개 기본 조회는 안건 22건과 `has_more_archived=false`, 후속 페이지 요청은 0건과 `has_more_archived=false`를 반환했다. 운영 아카이브가 비어 있어 실제 복수 페이지의 경계 데이터는 존재하지 않는다.
- 회귀 테스트 71/71, `app.js`·`admin-operations.js`·`content-automation.js` syntax 검사, `git diff --check`가 통과했다. 브라우저 cache key를 `app.js?v=archive-cursor-fix-20261212`로 갱신했다. Actions run `48944600527`이 success로 끝났고, 실제 사이트의 새 `app.js`가 HTTP 200이며 `archiveCursorAt` 사용을 확인했다. 운영 aggregate는 archived 0건, archived_at 누락 0건, 미발행 예약 안건 0건이다.

## 관리자 신고·문의 조회 개인정보 최소화 — 2026-12-12 07:20 UTC

- 관리자 운영 데이터 refresh에서 `user_reports`, `user_inquiries`, `partnership_inquiries`가 `select('*')`를 사용해 화면에서 쓰지 않는 필드까지 브라우저로 가져오던 점을 확인했다. 운영 `information_schema`에서 필요한 열을 읽기 전용 대조하고, 세 목록을 UI 처리에 필요한 ID·상태·본문·대상 및 시각 열로 한정했다. 신고자 ID와 제휴 `user_id`, 미사용 연락처 필드는 가져오지 않는다. RLS·업무 저장 동작은 변경하지 않았다.
- 테스트에 세 쿼리의 명시적 열 목록 검증을 추가했다. Node 회귀 테스트 72/72, 브라우저 JavaScript 구문 검사와 `git diff --check`가 통과했다. `app.js` 캐시 키는 `admin-minimal-inbox-fields-20261212`로 갱신했다.
- 커밋 `9298221`의 Actions run `48944898585`가 success로 완료됐다. `https://siseontalk.com/`과 `app.js?v=admin-minimal-inbox-fields-20261212`는 HTTP 200이며 배포 자산에서 필요한 열만 요청하는 쿼리를 확인했다. 운영 신고·문의 행은 열지 않았고 아무 것도 쓰지 않았다.

## 관리자 주요 목록의 페이지 이동·검색·상태 필터 — 2026-12-12 07:40 UTC

- 회원·신고·회원 문의·제휴 문의·공지·주제 제안·이슈 토론·자유게시판·운영 기록 목록에 25행 단위 검색/페이지 이동을 추가했다. 검색은 각 목록의 화면 열을 대상으로 하고 회원/문의/제휴 상태 필터는 전체 로드 목록에 먼저 적용한다. 검색/필터를 바꾸면 첫 페이지로 이동하며, 검색 중 포커스와 커서를 유지한다. 공지 목록을 검색하거나 이동해도 작성 중인 공지 입력값과 고정 설정을 보존한다. 작은 화면 페이지 이동 버튼은 터치 가능한 높이다.
- 회원 문의의 ‘검토 시작’ 뒤 화면만 ‘답변 중’으로 바뀌고 DB 상태는 `pending` 또는 `answered`로 유지되던 표시 불일치를 수정했다. 문의 화면은 실제 DB 상태 라벨(`미답변`, `답변 완료`, `완료`)을 사용한다. DB enum/제약과 업무 동작은 변경하지 않았다.
- 운영 데이터 로딩은 안전 한도 최대 1,000행을 유지하며 초과 시 생략 경고를 표시한다. 따라서 새 UI 페이지네이션은 현재 로드한 최근 데이터에 적용된다. DB 전체 행에 대한 서버 커서 이동은 별도 후속 과제다.
- 순수 필터/페이지 계산 테스트와 UI 연결 회귀 검증을 포함해 Node 테스트 75/75 통과. `app.js`·`admin-operations.js`·`content-automation.js` 문법 검사와 `git diff --check`도 통과했다. 브라우저 캐시 키는 `admin-operations.js?v=admin-list-pagination-20261212`, `app.js?v=admin-list-search-all-20261212`로 갱신했다. 커밋 `af2d03c` Actions run `48946449971`이 success로 완료됐다. `https://siseontalk.com/`, `app.js?v=admin-list-search-all-20261212`, `admin-operations.js?v=admin-list-pagination-20261212`는 모두 HTTP 200이고 배포본에서 검색·페이지 기능 코드를 확인했다.

## 관리자 문의·제휴 기록 서버 커서 조회 — 2026-12-12 07:31 UTC

- 회원 문의와 제휴 문의 조회는 처음 1,000행을 가져오고 그보다 오래된 행을 볼 수 없었다. 두 큐의 전체 개수를 exact count로 요청하고 `created_at DESC, id DESC` 정렬을 고정했다. 관리자 화면에 실제 전체 건수와 현재 불러온 수를 표시하고, 1,000행 경계에 도달하면 최대 1,000행씩 keyset cursor로 과거 기록을 이어 불러오도록 했다. DB 스키마·행은 변경하지 않는다.
- cursor는 DB의 `created_at` 문자열 정밀도를 그대로 유지하며 UUID tie-breaker를 쓴다. 기존 기록과 페이지 결과는 ID 기준 중복 제거한다. 네트워크 오류면 재시도 UI가 표시되고, 마지막 페이지까지 읽으면 해당 큐의 절단 경고를 제거한다.
- 운영 schema나 문의·제휴 본문은 읽지 않았다. migration 70100은 사용자의 앞선 승인으로 이미 production version `20261212061920`에 적용되어 있음을 확인했고, 정책 catalog에서 공지 SELECT 유지와 직접 INSERT/UPDATE/DELETE 차단을 다시 확인했다. 중복 적용하지 않았다.
- 로컬 검증: Node 회귀 테스트 44/44, `app.js`·`admin-operations.js`·`content-automation.js` syntax check, `git diff --check` 통과. 실제 관리자 계정에서 다음 페이지를 눌러보는 브라우저 확인은 로그인 세션 접근이 없어 미실행이다.
- 후속 범위: 신고·회원·공지·제안·토론·게시글·운영 기록 목록은 여전히 각 목록 최대 1,000행까지다. 같은 cursor 방식의 확장과 인증된 관리자 브라우저 CRUD 검증이 남아 있다.

## 관리자 목록 상한의 운영 현황 확인 — 2026-12-12 07:35 UTC

- 후속 페이지 구현 범위를 정하기 위해 production에서 화면 행을 조회하지 않는 aggregate `count(*)`만 실행했다. 회원 2, 신고 1, 회원 문의 2, 제휴 0, 공지 6, 자유게시판 글 151, 주제 제안 75, 이슈 토론 글 230, 운영 기록 16, 콘텐츠 감사 기록 373행이다.
- 현재 확인한 관리자 목록은 어느 것도 1,000행 제한에 닿지 않는다. 이번 서버 cursor는 문의·제휴 목록의 장기 누적 대비 기능이며, 지금 존재하지 않는 대량 데이터를 전제로 나머지 각 목록에 복잡한 cursor 경로를 추가하는 것은 우선순위에서 낮춘다. count는 시점 스냅샷이며 이후 운영량 증가에 따라 재평가한다.
- 이 aggregate 점검은 회원·신고·문의 본문이나 행 단위 값을 조회하지 않았다. 해당 운영 목록의 신규 브라우저 CRUD 검증은 관리자 로그인 세션이 확보되지 않아 계속 미완료다.

## 탈퇴 회원 기록 권한·90일 보존 런타임 확인 — 2026-12-12 07:40 UTC

- 사용자의 탈퇴 사유 원문은 조회하지 않고 migration과 운영 catalog/cron 메타데이터만 점검했다. `private.withdrawal_history`, `private.withdrawal_secret`, `private.withdrawn_votes`는 `anon`·`authenticated`·`service_role`의 직접 SELECT 권한이 없고, `anon`·`authenticated`는 `private` schema USAGE도 없다.
- `get_siseon_withdrawals`는 `SECURITY DEFINER`이며 운영 함수 정의에 `auth.uid()` 존재와 `is_siseon_admin()` 검사가 있다. anon execute는 없고 authenticated execute만 허용된다. offset은 음수가 되지 않게 처리하고 응답은 최대 30건이다. 함수 실행은 하지 않았다.
- 운영 `siseon-withdrawal-cleanup` cron은 활성 상태로 15분마다 예약되어 있다. 기록된 1,634회 실행은 모두 succeeded, 실패 0회이며 마지막 성공은 2026-12-12 07:30 UTC였다. aggregate count는 90일을 지난 탈퇴 사유 0건, 만료된 투표 방지 마크 0건을 반환했다. 집계 외 행과 사유를 열거나 수정하지 않았다.
- 이 구조를 검사하는 migration 회귀 테스트를 추가했다. `tests/admin-operations.test.cjs` 45/45 통과, `git diff --check` 통과. 관리자 세션 브라우저에서 읽기 화면 자체를 확인하는 검증은 별도다.

## 관리자 화면 안내 문구와 현행 메뉴 상태 갱신 — 2026-12-12 07:41 UTC

- 관리자 시작 화면의 안내문이 신고 조치의 예전 다중 저장/부분 실패를 강조해, 현재의 `admin_moderate_post` 단일 원자 RPC와 맞지 않았다. 범용 안내를 저장 완료·운영 기록 확인, AI 안건의 사람 승인, API 테스트의 실요청/사용량 가능성으로 정정했다. 신고 정책·데이터 경로는 변경하지 않았다.
- 탈퇴 메뉴 운영 검증 결과는 위 “탈퇴 회원 기록 권한·90일 보존 런타임 확인” 항목을 현행 기준으로 사용한다. 앞부분의 날짜가 오래된 메뉴 표는 당시 상태의 이력이며 공지 RPC, cursor 페이지, 운영권한/보존 상태 등 후속 변경이 이를 대체한다.
- 안내 문구 일치 회귀 테스트를 추가했다. Node admin operations 46/46, AI settings 32/32, JS syntax 검사 3개와 `git diff --check`가 통과했다. 실제 관리자 인증 세션을 가진 브라우저를 실행할 수 없어 브라우저 화면 검증은 미완료다.

## 관리자 RPC 실행 권한 inventory — 2026-12-12 07:42 UTC

- Production catalog에서 이름이 `admin_`으로 시작하는 public 함수 18개를 집계했다. anon EXECUTE 0개, authenticated EXECUTE 6개, service_role EXECUTE 12개다. SECURITY DEFINER는 16개다.
- 익명 실행 가능 또는 authenticated 실행인데 함수 본문에서 `is_siseon_admin()`·`user_roles` 중 관리자 역할 확인 흔적이 없는 함수를 찾는 read-only 검사 결과는 0개였다. authenticated 6개 모두 관리자 predicate 또는 role-table 검사 코드가 있다. 서비스 전용 작업은 Edge Function의 관리자 인증 경로가 actor를 확인하는지 별도로 소스 대조해야 하며, catalog만으로 해당 Edge 호출 경계까지 증명되는 것은 아니다.
- 함수 본문 전체와 운영 데이터를 조회·실행하지 않았다. 이는 정적 권한 inventory이며, 실제 authenticated admin/non-admin 세션별 호출 결과와 RLS 전체 표의 runtime 시뮬레이션은 여전히 미검증이다.

## 운영 RPC inventory 및 관리자 안내 배포 확인 — 2026-12-12 07:45 UTC

- catalog 집계는 위의 18개 `admin_` 함수 결과를 참조한다. 서비스 전용 함수는 함수 ACL만으로 Edge Function의 인증 호출자도 증명되지 않으므로, `content-admin` 자체 `requireAdmin()`와 actor-role 검사 경로를 함께 보아야 한다. 실제 role별 실행 테스트는 하지 않았다.
- 2026-12-12 07:44 UTC 현재 Pages run `48948466416`은 success다. `https://siseontalk.com/?verify=69460dd`는 HTTP 200이며 최신 운영 안내 문구를 포함하고 이전 “신고 조치 ... 부분 실패” 문구는 포함하지 않는다. 같은 HTML에서 문의·제휴 cursor cache key도 확인했다.
- 같은 날짜에 쌓인 과거 메뉴 표는 당시 상태 기록으로 표시하고, 최신 메뉴 상태 표와 후속 section을 현행으로 명시했다. 따라서 완료된 공지 원자 저장, 문의/제휴 cursor, 탈퇴 보존 점검을 오래된 pending 상태로 오인하지 않도록 했다.

## 운영 AI telemetry 우선순위 변경 후 초기 성과 — 2026-12-12 07:46 UTC

- 운영 `ai_usage_events`를 48시간 단위로 provider/model/task별 집계했다. beta bot은 총 Groq 8회 중 7회 성공, 1회 실패(평균 6.06초), OpenRouter 6회 모두 실패(평균 28.01초)였다. 이 Groq 기록 중 6회는 OpenRouter 우선이던 이전 호출의 fallback이다.
- Groq 우선 배포 뒤 primary 호출은 12/12 03:00 UTC 1회, 07:00 UTC 1회로 2회 모두 성공했다. 각 4.994초, 5.367초(평균 약 5.18초)다. 이는 안정성 개선의 초기 표본이며 충분한 기간·품질 비교는 아니다. 자동 승인/공개 정책을 변경하지 않았다.
- 8회 beta bot Groq telemetry의 공개 요율 기준 비용 추정 합계는 `$0.021839`다. 이는 사용자가 설명한 무료 tier/할당량을 반영하지 않으므로 실제 청구액은 `$0`일 수도 있고, tier가 다르면 실제와 차이가 날 수 있다. 관리자 UI에는 공개 단가 기반 추정 및 계정 무료량 미반영 안내가 이미 표시된다. 별도 provider 호출이나 계정 청구 조회는 하지 않았다.
- 합성 role-selection telemetry의 표본은 OpenAI 401 실패, OpenRouter 1회 출력 잘림, Gemini/Groq/Cloudflare 각 1회 성공이다. 콘텐츠 품질 순위로 판단하지 않는다. 자세한 출력 평가는 [별도 비교 기록](ai-model-comparison-2026-12-11.md)을 참조한다.

## 관리자 데이터 테이블의 RLS/권한 분리 확인 — 2026-12-12 07:47 UTC

- 관리자 목록에서 직접 읽는 14개 주요 테이블의 catalog RLS 상태를 집계했다. 모두 RLS enabled다. 회원 신고·문의·제휴 문의, 운영 로그, AI 사용량 테이블은 anon SELECT table privilege가 없었다. 공개 접수용 `user_reports`, `user_inquiries`, `partnership_inquiries` anon INSERT는 유지되며 `reporter_id`/`user_id`가 null 또는 현재 auth.uid()인 경우로 제한된다. 관리자 SELECT/UPDATE 정책에는 `is_siseon_admin()` 조건이 있다.
- `admin_audit_log` INSERT는 authenticated actor가 자기 auth.uid()와 같고 관리자여야 한다. `ai_usage_events` 읽기는 관리자 조건이다. `content_audit`는 permissive authenticated SELECT와 restrictive 관리자 gate 조합이며 양쪽 정책을 모두 확인했다. `announcements`는 public SELECT 권한을 갖지만 RLS의 `published OR is_siseon_admin()` 조건을 따른다. 직접 authenticated/anon INSERT·UPDATE·DELETE 권한은 없다.
- 이는 catalog/ACL/RLS 정의 점검이며 각각의 anon·일반회원·관리자 JWT를 이용한 HTTP query simulation은 아니다. 회원/문의/신고/운영 행을 읽거나 수정하지 않았다. 운영자·비관리자 세션별 실제 브라우저 검증은 미완료다.

## AI 안건 검토 대기열 검색·페이지 이동 보완 — 2026-12-12 07:52 UTC

- 검토 대기 후보가 늘어났을 때 대기 목록을 탐색하기 어렵고, 현재 관리자 검토 대기 화면에는 검색·페이지 이동이 없었다. 분야 필터에 제목·분야·배경·선택지 검색과 10건 페이지 이동을 추가했다. 검색 결과 건수와 전체 대기 건수를 함께 표시한다.
- 검색·페이지 이동 시 현재 선택 안건의 미저장 편집 입력과 투표 선택지를 snapshot/restore해 폼을 다시 그려도 변경을 잃지 않는다. editor 선택은 검색 결과나 페이지 이동에 따라 자동 교체되지 않는다. 분야를 선택했을 때의 기존 선택 동작은 유지한다.
- Supabase 후보·승인·예약 공개 동작과 데이터를 변경하지 않는다. `app.js` cache key를 `admin-review-search-pagination-20261212`로 갱신했다. 회귀 검증은 admin operations 47/47, AI settings 32/32, JS syntax 3개, `git diff --check` 통과. 브라우저 인터랙션 검증은 관리자 세션 브라우저를 열 수 없어 미완료다.

## AI 검토 대기열 배포 및 현행 후보 수 확인 — 2026-12-12 07:57 UTC

- 커밋 `bfe1507`의 GitHub Actions run `48949603430`이 success로 완료됐다. `https://siseontalk.com/?verify=bfe1507`와 `app.js?v=admin-review-search-pagination-20261212`는 HTTP 200이며, 공개 번들에 검색, 10행 페이지, 편집 입력 보존 코드를 확인했다.
- `topic_candidates`의 status별 row count만 읽은 결과 `pending` 15, `approved` 22, `deleted` 6, `hidden` 1, `not_selected` 39건이었다. 제목·내용·작성자 데이터는 읽지 않았다. 관리자 대기 목록의 서버 100건 제한은 현재 미도달이며, 검색·페이지 이동은 현재 최대 100건 응답 안에서 동작한다.
- 실제 로그인 관리자 브라우저에서 검색 입력, 다음 페이지, 편집 draft 유지 인터랙션을 실행할 세션은 아직 사용할 수 없어 이 부분은 local 회귀 검증과 live bundle 확인까지만 했다.

## 외부 홍보 발행 연결의 최신성 확인 — 2026-12-12 08:00 UTC

- Meta/Facebook·Instagram credential 값, `error_message`, 게시물 본문·URL은 읽지 않았다. 공개 가능한 연결 메타데이터상 Facebook과 Instagram은 `enabled=true`, `status=connected`지만 마지막 연결 시험은 2026-11-30이다. 따라서 현재 게시 권한이나 token 만료 여부를 증명하지 않는다.
- `publishing_jobs`의 status/platform 집계는 Facebook published 11건(최종 갱신 12/04), Instagram published 7건(최종 갱신 12/04), failed 1건(11/28)이었다. due인데 미처리된 예약은 0건이었다. 제목, 링크, external post ID, failure 원문은 열지 않았다.
- `siseon-publish-scheduled-content` cron은 5분 주기 활성이고 최근 7일 2,016회 모두 scheduler-level succeeded, 최신 실행 07:55 UTC다. 이 함수는 대상 job이 있을 때 Meta API를 호출하므로, 현재 queued/retry와 due job이 없는 실행은 외부 연결 성공 검증이 아니다. 운영 SNS 게시 호출이나 실제 연결 테스트는 수행하지 않았다.
- 실제 Meta 권한 검증은 저장된 정보 테스트 요청이 필요하고 현재 마지막 시험이 오래됐다. 이 테스트는 게시하지 않아야 하지만 토큰/계정 API에 요청을 보내므로, 자동화된 게시 가능 상태를 확인하려면 운영자가 admin API 설정에서 `Facebook/Instagram 저장된 정보 테스트`를 실행해야 한다. 그 전까지는 외부 발행 연결 상태를 `미검증`으로 분류한다.

## 공지 직접 쓰기 권한 승인 후 운영 검증 — 2026-12-12 08:03 UTC

- 사용자가 승인한 `20261212061920_lock_announcement_writes_to_rpc`는 운영 migration history에 이미 기록되어 있었다. 재적용하지 않았다.
- Supabase catalog에서 `announcements`의 anon/authenticated SELECT 권한은 유지되고 INSERT/UPDATE/DELETE 권한은 anon/authenticated에 부여되지 않음을 확인했다. `admin_manage_announcement` EXECUTE는 authenticated만 보유한다.
- synthetic non-admin authenticated JWT로 트랜잭션 안에서 RLS를 확인하고 ROLLBACK했다. 비관리자 판정은 false였고, 공개 공지 5건만 보이며 미게시 공지·신고·문의·제휴 문의·admin/content audit·AI usage는 각각 0건 보였다. 실제 데이터 행의 본문은 조회하지 않았고 변경하지 않았다.
- 현재 체크아웃에서 `node --test tests/*.test.cjs`는 79/79 통과했다. 이 SQL 역할 시뮬레이션은 DB RLS의 런타임 증거지만, 실제 관리자 로그인 브라우저에서 공지 생성·수정·게시 성공 경로를 검증한 것은 아니다. 그 브라우저 CRUD 및 관리자 UI 검증은 계속 미완료다.

## Supabase Advisor 보안 경고 분류와 trigger 권한 초안 — 2026-12-12 08:06 UTC

- Supabase Security Advisor는 anon 실행 SECURITY DEFINER 14건, authenticated 실행 SECURITY DEFINER 31건, `pg_net`의 public schema 설치 1건, leaked-password protection 비활성 1건을 보고했다. Advisor 경고는 API 노출만으로 취약점이라고 단정하지 않고, 실제 사용 목적과 함수 내부 guard를 확인해야 한다.
- anon 목록 중 `create_siseon_member_profile()`와 `notify_topic_published()`, `notify_issue_comment()`, `notify_open_talk_comment()` 네 함수는 auth-user 생성 또는 데이터 변경 trigger 전용이다. 나머지 중 `is_siseon_admin()`, 방문 집계, 공개 안건/투표 결과와 제안 집계 등은 현행 기능 경로에서 사용되므로 이번 변경에 포함하지 않았다.
- trigger 함수 네 개의 `EXECUTE`를 PUBLIC/anon/authenticated에서 회수하는 `20261212081103_revoke_trigger_function_api_execution.sql`을 준비했다. PostgreSQL trigger 실행은 호출자에게 함수 `EXECUTE` 권한을 요구하지 않으므로 권한 회수가 trigger 동작에 영향을 주지 않는다. 로컬 migration-contract 회귀 테스트도 추가했다.
- `pg_net` schema 이동은 의존성과 cron/HTTP 사용 경로를 더 조사하지 않고 진행하지 않는다. leaked-password protection은 현재 Supabase Free 요금제의 기능 제한 때문에 Dashboard에서 활성화할 수 없다는 기존 점검 결과가 있으며, 플랜 변경은 별도 제품/비용 결정이다.
- 적용 전 로컬 검증: 관리자 작업 회귀 48/48, AI 설정/라우팅 회귀 32/32, browser JS 세 파일의 `node --check`, `git diff --check` 통과. 운영 preflight에서 네 함수 모두 non-internal trigger에 각각 1개씩 연결되고 PUBLIC/anon/authenticated EXECUTE가 허용됨을 확인했다.
- 운영 preflight는 네 함수 모두 실제 non-internal trigger에 각각 1개씩 연결돼 있고, 현재 PUBLIC/anon/authenticated EXECUTE가 모두 허용됨을 확인했다. 적용 후 같은 catalog query로 권한이 모두 false이고 trigger 수가 그대로 1인지 확인할 예정이다. 롤백은 같은 네 signature에 PUBLIC/anon/authenticated EXECUTE를 다시 GRANT하는 별도 DDL이다.
- 사용자가 적용을 승인해 migration을 production에 실행했다. 실제 history version/name은 `20261212081103/revoke_trigger_function_api_execution`이다. 사후 ACL에서 네 함수 모두 PUBLIC/anon/authenticated EXECUTE=false, 연결 trigger는 각 1개로 유지됨을 확인했다. Security Advisor의 anon SECURITY DEFINER 경고는 14건에서 10건으로 감소했다. 인증 사용자 경고는 31건에서 27건으로 줄었다. 공개 집계·투표 결과 RPC와 관리자 가드가 있는 함수는 이번에 변경하지 않았다.
- 적용 후 Auth 가입 및 게시글·댓글 동작을 인위적으로 생성해 시험하지 않았다. 따라서 실제 trigger가 데이터 변경 시 실행되는 기능 통합 검증은 미완료이며, 브라우저/회원 쓰기를 사용하지 않는 별도 비운영 fixture 검증이 필요하다.

## Advisor authenticated 함수와 잔여 RLS 성능 경고 점검 — 2026-12-12 08:15 UTC

- 현재 authenticated SECURITY DEFINER 경고 27개를 운영 `pg_proc` 권한과 함수 본문 marker 기준으로 분류했다. 관리자 통계/안건 관리자 breakdown/공지/탈퇴 기록 RPC는 관리자 role 확인이 있고, 회원별 문의·반응·활동·투표 변경 경로는 `auth.uid()`에 묶인다. 공개 투표 결과 및 종료 토론 경로는 운영 원칙의 공개 시점/투표 조건을 제한한다. 경고는 의도된 서버 권한 경계를 반영하는 일부 false positive이며, 이번 검토에서는 이 권한을 회수하지 않았다.
- 운영 함수 `admin_today_site_visits()`와 `admin_today_site_visit_details()` 본문은 `user_roles.user_id=auth.uid()` 및 `role='admin'`을 확인한 뒤 통계만 반환한다. 탈퇴 기록 조회는 admin guard와 30행 상한을 포함한다. 민감한 결과 행은 읽지 않았다.
- Advisor performance에서 `issue_post_read_after_vote` 1건이 새로 확인됐다. 운영 `pg_policies`의 실제 조건은 관리자 또는 공개 상태·숨김 아님·투표 참여/보관 상태였고, `auth.uid()`만 행별 평가 가능한 위치에서 직접 호출되고 있었다. 조건을 유지하고 이 호출을 `(select auth.uid())`로 바꾸는 `20261212083000_optimize_issue_post_read_policy.sql`과 계약 테스트를 준비했다.
- 이 RLS migration은 운영 DB 미적용이며 적용 전 승인 대기다. 적용 전후 정책 조건·역할·명령, Advisor finding, synthetic non-admin 공개/비공개 접근을 재확인할 예정이다. 현재 health Advisor에는 warning 이상 항목이 없었다. SECURITY DEFINER source/권한 목적 분류와 performance report 시각은 이어서 문서화했으며 이 finding을 닫았다고 간주하지 않는다.

## RLS performance finding 적용 및 사후 확인 — 2026-12-12 08:20 UTC

- 사용자가 승인한 `optimize_issue_post_read_policy`를 production에 적용했다. Supabase migration history version은 `20261212081746`이며, 저장소 migration 파일명도 이 version에 맞췄다.
- `issue_post_read_after_vote`는 authenticated SELECT 정책으로 유지되고 관리자·공개 상태·숨김 여부·투표 참여/보관 조건을 보존한다. voter lookup의 `auth.uid()`만 `(select auth.uid())`로 감쌌다. Performance Advisor의 해당 finding은 1건에서 0건으로 줄었다.
- synthetic non-admin RLS 트랜잭션에서 `is_admin=false`, 보이는 issue post 0, 숨김 안건 글 노출 0을 확인하고 ROLLBACK했다. 운영 aggregate에는 공개된 보관 안건이 0개, 숨김 안건에 연결된 게시글이 4개였다. 숨김 글 차단은 확인했지만 공개 보관 글의 positive-read 경로는 현재 운영 데이터가 없어 미검증이다.
- `pg_net`은 미사용 확장이 아니다. `private.run_siseon_beta_bots()`가 `net.http_post`로 예약 `beta-bot-runner` Edge Function을 호출하고 cron 두 개가 이 함수를 실행한다. Advisor 경고만 제거하려고 extension schema를 옮기지 않는다. 설치 schema, `net` 객체 namespace 및 예약 경로의 검증·롤백을 더 조사하기 전까지 이동은 보류한다.
- 현재 Supabase health/performance Advisor에는 warning 이상 항목이 없다. 이는 SECURITY DEFINER 전체 검토나 관리자 브라우저 CRUD 완료를 의미하지 않는다. 전체 회귀 테스트 81/81은 적용 전에 통과했고 실제 운영 행을 바꾸는 테스트는 실행하지 않았다.

## 관리자 브라우저 세션 확인 범위 — 2026-12-12 08:21 UTC

- Computer-use의 현재 앱 목록에서 Siseon 관리자 화면을 확인할 수 있는 로그인 세션을 찾지 못했다. 로그인 자동화나 인증 정보 입력, 현재 브라우저 탭 이동은 하지 않았다. 따라서 관리자 CRUD 및 메뉴별 실제 화면 확인은 코드·migration contract·운영 RLS 증거와 분리해 미완료로 남긴다.

## 공개 방문 계측 RPC의 필요 권한 점검 — 2026-12-12 08:23 UTC

- 현재 `app.js`는 익명 일일 집계에 `record_site_visit`만 사용한다. `record_site_visit_detail(uuid,text,text)`는 저장소의 앱·Edge Function·cron 호출처가 없고, caller가 visitor UUID 및 referrer host를 입력한다. 운영 정의는 referrer host의 형식/길이를 제한하지만 임의 UUID 생성은 막지 않는다.
- 이 미사용 RPC의 EXECUTE를 PUBLIC/anon/authenticated에서 회수하는 `20261212082400_revoke_legacy_visit_detail_rpc.sql`과 계약 테스트를 준비했다. 현재 사용 중인 `record_site_visit`, `site_daily_visitors` 스키마와 관리자 통계 함수는 변경하지 않는다.
- 이 변경은 RPC 소비자가 repository 외부에 별도로 있는지 확인할 수 없으므로 운영 적용 전 승인 대기다. 적용 후 함수 ACL, 사이트 aggregate RPC 권한, anon/authenticated 직접 테이블 접근을 재검증할 예정이다.

## 방문 상세 RPC 권한 회수 사후 확인 — 2026-12-12 08:25 UTC

- 사용자가 승인한 legacy `record_site_visit_detail(uuid,text,text)` 권한 회수를 production에 적용했다. Supabase history version은 `20261212082510`이며 저장소 migration도 같은 version으로 정리했다.
- 사후 catalog에서 PUBLIC/anon/authenticated 실행은 모두 false, `record_site_visit` 익명 aggregate RPC는 anon/authenticated 실행 true, `site_daily_visitors` 직접 SELECT는 두 역할 모두 false였다. 함수 정의를 변경하거나 방문 기록 행을 추가·수정하지 않았다.
- Security Advisor anon SECURITY DEFINER 경고는 10건에서 9건으로 감소했다. 외부 저장소 밖의 연동 소비자가 있는지는 확인할 수 없어 해당 legacy endpoint에 의존하던 별도 클라이언트가 있다면 직접 집계 RPC로 전환해야 한다.

## Security Advisor 현재 잔여 건수 — 2026-12-12 08:26 UTC

- trigger 전용 4개 함수와 미사용 상세 방문 RPC의 EXECUTE를 회수한 뒤 현재 SECURITY DEFINER 경고는 anon 9건, authenticated 26건이다. 처음 조사한 14/31에서 각각 5건 감소했다.
- 남은 anon 공개 함수는 종료/보관된 투표 결과·종료 토론·공개 제안 투표·제안 반응 수·공개 커뮤니티 highlights·관리자 판정 boolean·익명 방문 aggregate 등 제품 기능 경로다. 운영 원칙의 공개 조건과 데이터 범위를 유지하기 위해 함수별 권한 제거는 하지 않았다.
- authenticated 경고에는 본인 계정으로 제한되는 기능, 공개 결과 조회, 그리고 함수 내부 admin check를 하는 관리 RPC가 포함된다. 테스트 데이터 없이 본문과 guard/catalog만 확인했으며, 모든 함수의 HTTP 성공/거부 경로를 role별로 전수 실행한 것은 아니다.
- 별도 Security Advisor 경고는 `pg_net` public schema 1건, leaked-password protection 1건이다. 앞서 기록한 대로 pg_net은 예약 bot 호출에 쓰이며 schema 이동은 의존성 분석 전 보류다. Password protection은 Supabase Free 플랜 기능 제한이라는 현재 확인 범위 때문에 플랜/비용 결정이 남아 있다.

## Supabase 백업·복구 준비도 현행화 — 2026-12-12 08:31 UTC

- 현재 organization은 Supabase Free 플랜이며 자동 일일 DB backup/PITR이 없다. 프로젝트 세부정보로 active/PG17 상태를 확인했다. 공식 문서도 Free tier에 수동 CLI dump와 off-site backup을 권한다.
- 백업 runbook [`backup-restore-readiness-2026-12-12.md`](backup-restore-readiness-2026-12-12.md)를 추가했다. Supabase CLI 기본 schema-only 동작, `--data-only`와 `--role-only` 분리, Auth/Storage/extension/Storage binary/Edge secrets 제외와 migration drift를 명시했다. 백업·restore는 실행하지 않았다.
- Supabase CLI가 이 실행 환경에 없어 명령 검증 및 실제 logical dump를 할 수 없었다. Free 유지 시 backup destination, 암호화, 주기/보존, owner, RPO/RTO 결정이 필요하다. Pro 일일 backup 또는 PITR은 비용이 수반되어 동의 전 변경하지 않는다.
- 공식 backup/CLI/Storage 문서는 runbook에 연결했다. 현재 준비도는 미완료이며, 복구 rehearsal 증거는 없다.
- Storage 메타데이터는 bucket 1개·object 138개·합산 약 25.1 MiB임을 aggregate로 확인했다. 파일명·경로·내용은 열지 않았다. 따라서 DB export만으로는 실제 현재 파일이 백업되지 않으며 별도 Storage copy 단계가 필요하다.

## 문의 답변 UI 문구와 백업 선택 반영 — 2026-12-12 08:35 UTC

- 관리자 회원 문의 답변은 `user_inquiries.admin_note/answered_at` 저장 후 회원 마이페이지 문의 내역에서 노출된다. 이메일 전송 경로는 없다. 대화상자와 성공/실패 안내를 “답변 저장”으로 바꾸고 이메일이 전송되지 않음을 표시했다. 동작·DB 계약은 변경하지 않았으며 `app.js` 캐시 키를 갱신했다.
- 사용자는 Supabase Free 유지 및 수동 백업 절차 준비(A)를 선택했다. Pro/PITR 구독 변경 없이 runbook에 이 결정을 반영했다. 현재 저장소용 CLI가 없어 실제 DB/Storage export는 하지 않았다. 실행 전에 암호화된 보관지·접근 담당자·보존 기간과 명시적 실행 승인이 필요하다.
- `node --test tests/*.test.cjs`는 문의 문구 계약을 포함해 83/83 통과했다. 전체 browser JavaScript `node --check`와 `git diff --check`도 통과했다. 실제 관리자 세션 브라우저 확인은 로그인 세션 부재로 미완료다.
