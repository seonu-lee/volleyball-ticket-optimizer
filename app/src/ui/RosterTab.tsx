// 관계자 명단: 엑셀/CSV 업로드 또는 표 붙여넣기, 요청 수정
import { useState } from 'react';
import type { Ctx } from './ctx';
import { fmtGroups, nameOf, parseGroups } from './ctx';
import { parsePastedTable, parseQuickLines, parseRosterFile, type RosterParse } from '../data/roster';
import { STATUS } from './Distribute';

export function RosterTab(c: Ctx) {
  const { data } = c;
  const [paste, setPaste] = useState('');
  const [quick, setQuick] = useState('');
  const [parsed, setParsed] = useState<RosterParse | null>(null);
  const [edit, setEdit] = useState<string | null>(null);

  const onFile = async (f?: File) => {
    if (!f) return;
    try {
      setParsed(await parseRosterFile(f));
    } catch {
      c.toast('파일을 읽지 못했습니다. 엑셀 또는 CSV 파일인지 확인하세요.');
    }
  };
  const total = data.requests.filter((r) => r.source === 'ROSTER').reduce((a, r) => a + r.cheer_requested, 0);

  return (
    <div>
      <div className="card list">
        <h2>명단 등록</h2>
        <p className="small mute" style={{ margin: 0 }}>
          비고에 <code>9+8+7</code>처럼 적힌 값은 일행 구성으로 인식합니다. 파일과 표 붙여넣기는 머리글에 이름(성명), 직책, 응원석, 가족석, 비고 열이 필요합니다.
        </p>
        <h3 style={{ marginTop: 4 }}>빠른 입력</h3>
        <p className="small mute" style={{ margin: 0 }}>
          한 줄에 한 명씩 <code>이름 직책 응원석 가족석 비고</code> 순서로 띄어 씁니다. 직책, 가족석, 비고는 생략할 수 있습니다.
        </p>
        <textarea value={quick} onChange={(e) => setQuick(e.target.value)} placeholder={'선수A 선수 6 4 4+2\n코치B 코치 4\n선수C 3 2'} />
        <button onClick={() => setParsed(parseQuickLines(quick))} disabled={!quick.trim()}>미리보기</button>
        <details>
          <summary className="small">엑셀/CSV 파일 업로드</summary>
          <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => onFile(e.target.files?.[0])} aria-label="명단 파일" />
        </details>
        <details>
          <summary className="small">엑셀 표 붙여넣기</summary>
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'이름\t직책\t응원석\t가족석\t비고\n선수A\t선수\t6\t4\t4+2'} />
          <button onClick={() => setParsed(parsePastedTable(paste))}>읽기</button>
        </details>
        {parsed && (
          <div>
            {parsed.errors.map((e, i) => <div key={i} className="err small">{e}</div>)}
            <p className="small">
              <b>{parsed.rows.length}명</b>, 응원석 합계 <b>{parsed.rows.reduce((a, r) => a + r.cheer, 0)}</b>, 가족석 합계 <b>{parsed.rows.reduce((a, r) => a + r.family, 0)}</b>
            </p>
            <div style={{ maxHeight: 240, overflow: 'auto' }}>
              <table>
                <thead><tr><th>이름</th><th>직책</th><th>응원</th><th>가족</th><th>비고</th></tr></thead>
                <tbody>
                  {parsed.rows.map((r, i) => (
                    <tr key={i}><td>{r.name}</td><td>{r.role}</td><td>{r.cheer}</td><td>{r.family}</td><td>{r.note}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <button onClick={() => setParsed(null)}>취소</button>
              <button
                className="primary"
                disabled={!parsed.rows.length}
                onClick={() => c.run(async () => { await c.repo.addRequests(data.match.id, parsed.rows); setParsed(null); setPaste(''); setQuick(''); }, `${parsed.rows.length}명을 등록했습니다`)}
              >
                {parsed.rows.length}명 등록
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <h2>등록된 명단</h2>
        <p className="small mute">명단 응원석 합계 {total}석 / 보유 티켓 {data.tickets.length}장</p>
        <div className="list">
          {data.requests.map((r) => {
            const p = nameOf(data, r.personnel_id);
            const fam = data.familyEntries.filter((f) => f.request_id === r.id).reduce((a, f) => a + f.entered_count, 0);
            return (
              <div key={r.id} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ flex: '1 1 60%' }}>
                    <b>{p?.name}</b> <span className="small mute">{p?.role}{r.source === 'ONSITE' ? ' / 현장' : ''}</span>
                    <br />
                    <span className="small mute">
                      응원 {r.cheer_requested} ({fmtGroups(r.expected_groups)}) / 가족 {r.family_requested}{fam ? ` (입장 ${fam})` : ''}
                    </span>
                  </span>
                  <span className={`chip ${r.status}`} style={{ flex: 'none' }}>{STATUS[r.status]}</span>
                  <button style={{ flex: 'none' }} onClick={() => setEdit(edit === r.id ? null : r.id)}>수정</button>
                </div>
                {edit === r.id && <EditRow c={c} id={r.id} done={() => setEdit(null)} />}
              </div>
            );
          })}
          {!data.requests.length && <p className="mute">등록된 명단이 없습니다.</p>}
        </div>
      </div>
    </div>
  );
}

function EditRow({ c, id, done }: { c: Ctx; id: string; done: () => void }) {
  const r = c.data.requests.find((x) => x.id === id)!;
  const [g, setG] = useState(r.expected_groups.join('+'));
  const [fam, setFam] = useState(String(r.family_requested));
  const groups = parseGroups(g);
  return (
    <div className="list" style={{ marginTop: 8 }}>
      <label className="small mute">명단 기준 일행 구성 (예: 4+2)</label>
      <input inputMode="numeric" value={g} onChange={(e) => setG(e.target.value)} />
      <label className="small mute">가족석</label>
      <input inputMode="numeric" value={fam} onChange={(e) => setFam(e.target.value)} />
      <div className="row">
        {r.status !== 'CANCELLED' ? (
          <button className="danger" onClick={() => c.run(async () => { await c.repo.updateRequest(id, { status: 'CANCELLED' }); done(); }, '요청을 취소했습니다')} disabled={r.status === 'ALLOCATED'}>
            요청 취소
          </button>
        ) : (
          <button onClick={() => c.run(async () => { await c.repo.updateRequest(id, { status: 'EXPECTED' }); done(); }, '요청을 복구했습니다')}>요청 복구</button>
        )}
        <button
          className="primary"
          disabled={!groups.length}
          onClick={() =>
            c.run(async () => {
              await c.repo.updateRequest(id, { expected_groups: groups, cheer_requested: groups.reduce((a, b) => a + b, 0), family_requested: Number(fam) || 0 });
              done();
            }, '저장했습니다')
          }
        >
          저장
        </button>
      </div>
    </div>
  );
}
