# AI 비교 결과 평가

`cases.json`은 모두 가상 자료다. 평가기는 로컬 파일만 읽으며 API를 호출하지 않는다. 실제 모델 호출은 입력·횟수·비용을 승인받은 뒤 별도 수행한다. 사진 생성·검수는 이 텍스트 평가에 포함되지 않으며 별도 이미지 시험이 필요하다.

각 모델에 같은 사례를 한 번씩 사용하고, 응답 원문 대신 필요한 JSON과 측정값을 로컬 JSONL에 기록한다. 실제 회원 자료는 사용하지 않는다. 예시는 형식을 보여 주기 위한 합성 결과다.

```json
{"caseId":"social-library","model":"fixture-model","output":{"facebook":"가상 안건입니다.","instagram":"가상 안건입니다."},"latencyMs":1200,"inputTokens":100,"outputTokens":40,"review":{"korean":4,"factuality":4,"balance":3,"privacy":5}}
```

`review`는 사람이 평가한 1~5점이다. 한국어 자연스러움, 사실과 자료 충실도, 양측 균형, 개인정보 최소화를 각각 평가한다. 점수가 없으면 미평가로 남긴다. 실패는 `error` 필드를 넣어 기록한다. 응답 형식 점수는 내용의 진실성을 보증하지 않는다.

```powershell
node scripts/ai-evaluation/score.cjs local-results.jsonl
```

공개 단가로 추정하려면 선택적으로 두 번째 파일을 전달한다. 아래는 형식 예시이며 실제 단가는 확인 날짜와 공식 출처를 기록한다. 토큰이나 단가가 없으면 비용은 산정하지 않는다. 무료 할당량과 실제 청구액은 공급자 콘솔에서 확인한다.

```json
{"fixture-model":{"inputPerMillion":0.33,"outputPerMillion":0.71,"date":"2026-12-16","source":"https://console.groq.com/docs/model/openai/gpt-oss-120b"}}
```

결과는 기능별 형식 통과 수, 지연 중앙값과 p95, 수동 평가 점수, 비용 산정 범위, 누락 사례를 표시한다. 사례 수가 적으면 모델 순위를 확정하지 않는다.

뉴스·안건 사례의 minTopics는 기대하는 최소 결정 수다. 운영에서는 빈 배열이 적절할 수 있지만 이 합성 사례에서는 기대 결과 미충족으로 집계한다. 통과 수에는 이 조건도 포함된다.
