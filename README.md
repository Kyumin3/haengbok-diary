# 행복이 응가일기

행복이 배변·식분 기록 PWA. 빌드 없이 HTML·CSS·JS 파일만으로 동작하고, 기록은 각 폰의 IndexedDB에 저장된다.

## 로컬 실행

```
python -m http.server 8765
```
브라우저에서 http://localhost:8765/ 를 연다 (Firebase 승인된 도메인 때문에 127.0.0.1이 아니라 localhost로 연다). 로컬에서는 서비스 워커를 끄고 있다(수정이 바로 보이도록). 오프라인 동작을 시험하려면 `http://localhost:8765/?sw` 로 연다.

## 배포 (GitHub Pages)

1. 이 폴더를 GitHub 저장소로 올린다 (`.idea`, `*.iml`, `tools/`는 빼도 된다).
2. 저장소 Settings → Pages → Branch: `main` / root 로 지정.
3. `https://<아이디>.github.io/<저장소>/` 를 폰에서 연다.
   - 아이폰: 사파리 → 공유 → 홈 화면에 추가
   - 안드로이드: 크롬 → 메뉴 → 앱 설치

앱 파일을 고친 뒤에는 `sw.js`의 `VERSION`을 올려야 설치된 폰에 새 버전이 반영된다.

## 두 폰 동기화 (Firebase Firestore, 무료 Spark 플랜)

1. https://console.firebase.google.com 에서 프로젝트를 만든다 (Google Analytics는 꺼도 된다).
2. **Authentication** → 시작하기 → 로그인 방법에서 **이메일/비밀번호**를 켜고, 사용자 탭에서 엄마·아빠 계정 2개를 추가한다.
   - Authentication → 설정 → 승인된 도메인에 `<아이디>.github.io`를 추가한다.
3. **Firestore Database** → 데이터베이스 만들기 → 위치 `asia-northeast3 (서울)` → 프로덕션 모드.
4. `firestore.rules.example`을 `firestore.rules`로 복사하고 이메일 두 개를 2번에서 만든 이메일로 바꾼 뒤, Firestore → **규칙** 탭에 붙여 넣고 게시한다. (`firestore.rules`는 실제 이메일이 들어가므로 저장소에 올리지 않는다.)
5. 프로젝트 설정 → 내 앱 → 웹 앱 추가(`</>`) → 나오는 `firebaseConfig` 값을 `js/firebase-config.js`에 붙여 넣는다.
6. `sw.js`의 `VERSION`을 올리고 배포한 뒤, 두 폰에서 설정 → 두 폰 동기화 → 로그인한다.

동작 방식
- 화면은 이 폰의 IndexedDB만 읽고 쓴다. 바뀐 내용은 `outbox`에 쌓였다가 인터넷이 될 때 서버로 올라간다 (오프라인 기록 가능).
- 받을 때는 마지막으로 받은 서버 시각 이후에 바뀐 문서만 받는다 → 읽기 횟수가 적다.
- 같은 기록을 두 폰에서 고치면 더 나중에 고친 쪽이 남는다.
- 처음 로그인한 폰은 서버에 없는 기존 기록을 자동으로 올린다.

### 응가 사진
- 상세 기록 화면 → 사진 추가. 긴 변 720px·품질 0.6(WebP, 안 되면 JPEG)으로 줄여 한 장에 약 40~80KB.
- 기록에는 `photoId`와 160px 썸네일만 들어가고, 원본은 `photos/{id}` 문서에 따로 저장한다. 원본은 볼 때만 받고 폰에 캐시한다.
- 설정 → 사진 저장 공간: 서버 사용량(사진 합계는 집계 쿼리, 기록은 어림값)을 1GB 기준으로 보여 준다. **90% 이상이면 홈에 경고**가 뜨고, 100%면 새 사진 추가를 막는다.
- 설정 → '이 날짜 전에 기록한 사진 지우기': 고른 날짜 전날까지의 사진(원본·썸네일)을 두 폰과 서버에서 모두 지운다. 기록은 남는다.

## 백업·병합

설정 → 백업 파일 내보내기 → `haengbok-backup-YYYYMMDD.json`. 다른 폰에서 '가져오기·합치기'로 넣으면 같은 기록은 더 나중에 고친 쪽이 남고, 삭제도 반영된다.

## 기존 엑셀 이관

기록 데이터는 저장소에 올리지 않는다. 기존 엑셀을 백업 JSON으로 변환한 뒤, 앱의 설정 → '백업 파일 가져오기·합치기'로 넣는다.

```
python tools/excel-to-seed.py "<엑셀 경로>" haengbok-backup-from-excel.json
```

## 구조

- `js/db.js` Dexie 스키마(poops, meals, walks, settings), 저장·삭제(tombstone)
- `js/model.js` 선택지, 날짜, 식사→배변 간격 계산
- `js/metrics.js` 엑셀 요약대시보드·시간대분석 지표
- `js/backup.js` JSON 내보내기·가져오기·병합
- `js/screens/` S01 홈, S02 빠른 기록, S03 상세, S04 기록, S05 통계, S06 설정, S07 식사·산책
