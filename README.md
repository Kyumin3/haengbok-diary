# 행복이 응가일기

행복이 배변·식분 기록 PWA. 빌드 없이 HTML·CSS·JS 파일만으로 동작하고, 기록은 각 폰의 IndexedDB에 저장된다.

## 로컬 실행

```
python -m http.server 8765
```
브라우저에서 http://127.0.0.1:8765/ 를 연다. 로컬에서는 서비스 워커를 끄고 있다(수정이 바로 보이도록). 오프라인 동작을 시험하려면 `http://127.0.0.1:8765/?sw` 로 연다.

## 배포 (GitHub Pages)

1. 이 폴더를 GitHub 저장소로 올린다 (`.idea`, `*.iml`, `tools/`는 빼도 된다).
2. 저장소 Settings → Pages → Branch: `main` / root 로 지정.
3. `https://<아이디>.github.io/<저장소>/` 를 폰에서 연다.
   - 아이폰: 사파리 → 공유 → 홈 화면에 추가
   - 안드로이드: 크롬 → 메뉴 → 앱 설치

앱 파일을 고친 뒤에는 `sw.js`의 `VERSION`을 올려야 설치된 폰에 새 버전이 반영된다.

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
