"""기존 엑셀(행복이_식분증_배변기록표.xlsx)의 '배변기록' 시트를 앱 백업 JSON 형식으로 변환한다.

사용법:
    python tools/excel-to-seed.py "<엑셀 경로>" seed/haengbok-from-excel.json

표준 라이브러리만 사용한다. 같은 엑셀을 여러 번 변환해도 id가 같게 나오므로(uuid5),
앱에서 여러 번 가져와도 중복되지 않는다.
"""
import html
import json
import re
import sys
import uuid
import zipfile
from datetime import date, datetime, timedelta

NS = uuid.UUID('6f1c2b1e-8d0a-4b8e-9a51-7c3d2f6e9a10')
EPOCH = date(1899, 12, 30)
UPDATED_AT = '2026-11-29T00:00:00.000Z'


def uid(*parts):
    return str(uuid.uuid5(NS, '|'.join(str(p) for p in parts)))


def read_sheet(path):
    z = zipfile.ZipFile(path)
    ss = [html.unescape(re.sub(r'<[^>]+>', '', m))
          for m in re.findall(r'<si>(.*?)</si>', z.read('xl/sharedStrings.xml').decode('utf8'), re.S)]
    x = z.read('xl/worksheets/sheet1.xml').decode('utf8')
    rows = []
    for row in re.findall(r'<row [^>]*>(.*?)</row>', x, re.S)[1:]:
        cells = {}
        for c in re.finditer(r'<c r="([A-Z]+)\d+"([^>]*?)(?:/>|>(.*?)</c>)', row, re.S):
            col, attrs, inner = c.groups()
            if not inner or col in ('E', 'V'):  # 계산 열은 앱에서 다시 계산한다
                continue
            v = re.search(r'<v>(.*?)</v>', inner)
            if not v:
                continue
            val = v.group(1)
            cells[col] = ss[int(val)] if 't="s"' in attrs else float(val)
        if 'B' in cells and 'A' in cells:
            rows.append(cells)
    return rows


def to_dt(day_serial, frac):
    d = EPOCH + timedelta(days=int(day_serial))
    secs = round(frac * 86400)
    return datetime(d.year, d.month, d.day) + timedelta(seconds=secs)


def iso(dt):
    return dt.strftime('%Y-%m-%dT%H:%M:%S')


def ox(v):
    if v == 'O':
        return True
    if v == 'X':
        return False
    return None


GUARDIAN = {'남편': '아빠', '아내': '엄마', '없음': '없음', '엄마': '엄마', '아빠': '아빠', '둘 다': '둘 다'}
SIGNALS = {'배변패드 냄새 맡기': '패드 냄새 맡기', '배변패드 위에서 안절부절 못하기': '패드 위 안절부절'}


def pre_state(text):
    tail = text.split('/')[-1] if '/' in text else ''
    if '수면 중 기상' in tail:
        return '수면 중 기상'
    if '산책' in tail:
        return '산책 직후'
    if '식사' in tail and '직후' in tail:
        return '식사 직후'
    if '깬 상태로 혼자' in tail or '깨어난' in tail:
        return '깬 채 혼자'
    return None


def main(src, dst):
    rows = read_sheet(src)
    meals, walks, poops = {}, {}, []
    for r in rows:
        at = to_dt(r['A'], r['B'])
        meal_id = None
        if isinstance(r.get('C'), float):
            mdate = r['A'] - (1 if r['C'] > r['B'] else 0)
            mat = to_dt(mdate, r['C'])
            meal_id = uid('meal', iso(mat))
            meals[meal_id] = {'id': meal_id, 'at': iso(mat), 'grams': int(r['D']) if 'D' in r else None,
                              'updatedAt': UPDATED_AT}
        walk_id = None
        f = r.get('F', '')
        m = re.search(r'(전날 )?(\d{1,2}):(\d{2})부터 (\d+)분', f) if isinstance(f, str) else None
        if m:
            wday = EPOCH + timedelta(days=int(r['A']) - (1 if m.group(1) else 0))
            wat = datetime(wday.year, wday.month, wday.day, int(m.group(2)), int(m.group(3)))
            walk_id = uid('walk', iso(wat))
            walks[walk_id] = {'id': walk_id, 'at': iso(wat), 'minutes': int(m.group(4)), 'kind': '산책',
                              'updatedAt': UPDATED_AT}
        note = r.get('U', '')
        signals = [SIGNALS.get(s.strip(), s.strip()) for s in r.get('T', '').split(',') if s.strip()]
        called = ox(r.get('O'))
        complete = 'M' in r
        poops.append({
            'id': uid('poop', iso(at)),
            'at': iso(at),
            'mealId': meal_id,
            'walkId': walk_id,
            'preState': pre_state(note) if note else None,
            'stool': r.get('G'),
            'amount': r.get('H'),
            'guardian': GUARDIAN.get(r.get('I')),
            'eyeContact': ox(r.get('J')),
            'firstAction': r.get('K', ''),
            'approachSec': int(r['L']) if 'L' in r else None,
            'eaten': ox(r.get('M')),
            'eatenAmount': r.get('N') if r.get('N') not in (None, '해당없음') else None,
            'called': called,
            'callSec': int(r['P']) if 'P' in r else None,
            'callResult': r.get('Q'),
            'rewarded': ox(r.get('R')),
            'recovered': ox(r.get('S')),
            'signals': signals,
            'note': note,
            'recordedBy': None,
            'status': '완료' if complete else '임시',
            'updatedAt': UPDATED_AT,
        })
    out = {'version': 1, 'exportedAt': UPDATED_AT, 'source': 'excel',
           'poops': poops, 'meals': sorted(meals.values(), key=lambda x: x['at']),
           'walks': sorted(walks.values(), key=lambda x: x['at'])}
    with open(dst, 'w', encoding='utf8') as fp:
        json.dump(out, fp, ensure_ascii=False, indent=1)
    print(f'poops {len(poops)}, meals {len(meals)}, walks {len(walks)} -> {dst}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
