# 행복이 응가일기 — 작업 안내

강아지 행복이의 배변·식분(변을 먹는 행동) 기록 PWA. 엄마·아빠가 폰 두 대에서 같이 쓴다.
사용자 안내·설정 절차는 README.md에 있고, 이 파일은 코드를 고칠 때 지킬 규칙을 적는다.

## 절대 조건
- **비용 0원.** Firebase는 무료 Spark 플랜만 쓴다. Blaze 업그레이드나 Cloud Functions·Storage처럼 유료 플랜이 필요한 기능은 쓰지 않는다. 사진도 Firestore 문서에 넣는다(`photos/{id}`).
- **예외: 급여 푸시 알림만** Cloudflare Workers 무료 플랜(`push-worker/`)을 쓴다. 정해진 시각에 푸시를 보내려면 서버가 필요하기 때문이다. 유료 기능(Workers Paid 등)은 쓰지 않는다. VAPID 비밀키·허용 이메일은 Worker secret에만 두고, 저장소에는 공개키와 주소(`js/push-config.js`)만 올린다. npm(wrangler)은 Worker 배포에만 쓰고 앱에는 쓰지 않는다.
- **빌드 없음.** 번들러·npm·TypeScript 없이 브라우저가 바로 읽는 ES 모듈만 쓴다. 외부 라이브러리는 `vendor/`에 파일로 두거나(Dexie) CDN에서 버전을 고정해 받는다(Firebase SDK 10.14.1, Pretendard).
- **개인 정보는 저장소에 올리지 않는다.** `firestore.rules`(실제 이메일)는 .gitignore로 빼고 `firestore.rules.example`만 올린다. 기록 데이터(`seed/`, `*.json`)도 올리지 않는다. `js/firebase-config.js`의 값은 공개해도 되는 값이라 올린다.

## 구조와 데이터 흐름
- `index.html` → `js/app.js` 해시 라우터(`#/`, `#/log`, `#/stats`, `#/ai`, `#/settings`, `#/poop/:id`).
- 화면 모듈(`js/screens/*.js`)은 `render(view, params)`를 내보내고 `{ onData, cleanup }`을 돌려준다. 화면은 HTML 문자열로 그리고, 사용자 값은 반드시 `esc()`로 감싼다.
- 입력 UI는 `js/ui/controls.js`의 `chips`·`seg`·`sw`·스테퍼를 쓰고 `data-k`/`data-v`로 상태 객체에 연결한다.
- 선택지·문구 상수는 `js/model.js`(예: `GUARDIANS`, `DISTANCES`)에 모은다. 계산은 DB를 모르는 순수 함수로 `js/metrics.js`에 둔다.
- 저장은 `js/db.js`(Dexie)만 거친다. 화면은 이 폰의 IndexedDB만 읽고 쓰며, 저장 함수가 `updatedAt`을 찍고 `outbox`에 넣는다. 삭제는 `softDelete`(tombstone)로 한다.
- `js/sync.js`가 뒤에서 outbox를 올리고 `serverAt` 이후 바뀐 문서만 받는다. 충돌은 `updatedAt`이 늦은 쪽이 남는다. 기록은 필드 단위로 거르지 않고 통째로 오가므로, 기록에 새 필드를 넣어도 동기화 코드는 고칠 필요가 없다.
- 급여 알림: `js/push.js`가 `data-changed` 때 오늘 식사로 `nextFeeding()`(`model.js`)을 계산해 Worker `/schedule`에 보낸다. Worker는 그 시각에 Durable Object alarm으로 푸시를 보낸다. 다시 알림(`SNOOZE_MIN`)을 바꾸면 `sw.js`의 같은 상수도 바꾼다. `push-worker/worker.js`를 고치면 `npx wrangler deploy`로 따로 배포한다.
- 산책 알림: 산책 시작은 `ongoing: true`인 산책 기록을 바로 저장하고(두 폰이 같이 봄), 끝낼 때 `endAt`·`minutes`를 채운다. `js/push.js`의 `syncWalkPush()`가 Worker `/walk`에 시작·끝을 알리고, Worker는 급여 알림과 같은 Durable Object 알람 하나를 더 이른 쪽으로 맞춘다(`arm`). 알림 상한(`WALK_ALARM_CAP_MIN`)을 바꾸면 Worker의 `WALK_CAP_MAX_MIN`도 확인한다.
- AI 탭(`screens/ai.js`): 앱은 AI를 부르지 않는다(비용 0원). `askText.js`(순수 함수)가 마지막 AI 일기의 `dataTo` 뒤로 생긴 기록(과 그 일기의 `madeAt` 뒤에 고친 예전 기록)만 글로 뽑으면 사용자가 복사해 AI 앱에 묻고, 받은 답을 붙여넣어 `aiNotes`(AI 일기)에 저장한다. 기록에 필드를 추가하면 `askText.js`의 `poopLine`에도 넣는다. 답 끝의 '진행 노트'는 떼어 두었다가 다음 글에 넣는다. 화면 문구에는 특정 AI 이름을 쓰지 않고 'AI'로 쓴다. `aiNotes`는 `SYNC_STORES`로만 동기화하고 중복 찾기·백업·엑셀(`STORES`)에는 넣지 않는다. Firestore 규칙에도 `aiNotes`가 있어야 한다.
- 두 폰이 공유할 설정은 `SHARED_SETTINGS`에 넣는다(`shared/settings` 문서). 역할·마지막 백업처럼 폰마다 다른 값은 넣지 않는다.

## 기능을 바꿀 때 체크리스트
- 기록에 필드를 추가하면: `newPoop()` 기본값 → 상세 기록(`detail.js`) → 빠른 기록(`quickSheet.js`) → 중복 비교(`dupeSheet.js`, 합치기는 `dupes.js`) → 필요하면 통계(`metrics.js`, `stats.js`)까지 함께 본다. 그 필드가 없는 예전 기록도 계산에서 자연스럽게 처리한다(예: `distanceOf`).
- 앱 파일을 하나라도 고치면 **`sw.js`의 `VERSION`을 올린다.** 그래야 설치된 폰에 반영된다. 새 파일을 만들면 `APP_FILES`에도 추가한다.
- 무료 한도(저장 1GB, 하루 읽기·쓰기 횟수)를 늘 의식한다. 사진은 720px·품질 0.6으로 줄이고, 받기는 바뀐 문서만 구독한다.
- 화면 문구는 쉬운 존댓말(해요체)로 쓴다. 전문 용어 대신 엄마·아빠가 바로 알아들을 말을 쓴다.

## 확인 방법
- 문법 검사: `for f in js/*.js js/ui/*.js js/screens/*.js sw.js; do node --check "$f"; done`
- 로컬 실행: `python -m http.server 8765` → `http://localhost:8765/`. Firebase 승인된 도메인 때문에 `127.0.0.1`이 아니라 `localhost`로 연다.
- 로컬에서는 서비스 워커가 꺼져 있다. 오프라인·캐시를 시험하려면 `?sw`를 붙인다.
- 계산 로직은 순수 함수라 node로 따로 불러 테스트할 수 있다. 화면을 바꾼 경우에는 브라우저 확인까지 했는지 커밋 전에 분명히 말한다.

## 배포와 git
- `main`에 푸시하면 GitHub Pages(https://kyumin3.github.io/haengbok-diary/)에 배포된다. 저장소: Kyumin3/haengbok-diary(Public).
- 커밋 메시지는 **한국어**로 쓴다. 첫 줄에 바뀐 기능을 요약하고, 본문은 `- ` 목록으로 무엇을 왜 바꿨는지 쓴다. `VERSION`을 올렸으면 본문에 적는다.
- 커밋 메시지에 Claude가 작성했다는 내용(Co-Authored-By 등)은 넣지 않는다.
- 커밋에는 바뀐 앱 파일만 골라 넣는다(`.idea/`, `*.iml`, `firestore.rules` 제외).
- Windows 환경이다. 명령에서 경로는 따옴표로 감싼다.
