// 명단: 고정 선수단 명단에 경기별 응원석/가족석/비고 숫자만 입력
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import type { Ctx } from './ctx';
import { parsePastedTable, parseQuickLines, parseRosterFile, type RosterParse } from '../data/roster';
import type { Personnel, RequestNumbers } from '../data/types';
import type { OcrApply } from '../ocr/OcrModal';

// 사진 인식 화면은 누를 때만 받는다 (모델 가중치 포함)
const OcrModal = lazy(() => import('../ocr/OcrModal').then((m) => ({ default: m.OcrModal })));

interface Cell {
  cheer: string;
  family: string;
  note: string;
}

const num = (v: string) => Number(v.replace(/[^\d]/g, '')) || 0;

export function RosterTab(c: Ctx) {
  const { data } = c;
  const people = useMemo(
    () =>
      [...data.personnel].sort(
        (a, b) => Number(a.active === false) - Number(b.active === false) || (a.seq ?? 999) - (b.seq ?? 999) || a.name.localeCompare(b.name),
      ),
    [data.personnel],
  );
  const reqOf = useMemo(() => {
    const m = new Map<string, (typeof data.requests)[number]>();
    for (const r of data.requests) if (r.source === 'ROSTER' && !m.has(r.personnel_id)) m.set(r.personnel_id, r);
    return m;
  }, [data.requests]);
  const rosterPeople = people.filter((p) => p.active !== false || reqOf.has(p.id));
  const onsite = data.requests.filter((r) => r.source === 'ONSITE');

  const initial = () => {
    const m: Record<string, Cell> = {};
    for (const p of rosterPeople) {
      const r = reqOf.get(p.id);
      m[p.id] = { cheer: r?.cheer_requested ? String(r.cheer_requested) : '', family: r?.family_requested ? String(r.family_requested) : '', note: r?.note ?? '' };
    }
    return m;
  };
  const [cells, setCells] = useState<Record<string, Cell>>(initial);
  const [ocr, setOcr] = useState(false);
  const squad = rosterPeople.filter((p) => p.active !== false);
  const applyOcr = (rows: OcrApply[]) => {
    setCells((prev) => {
      const n = { ...prev };
      for (const r of rows) {
        const p = squad[r.row - 1];
        if (!p) continue;
        const cur = n[p.id] ?? { cheer: '', family: '', note: '' };
        n[p.id] = {
          ...cur,
          cheer: r.cheer === null ? cur.cheer : r.cheer ? String(r.cheer) : '',
          family: r.family === null ? cur.family : r.family ? String(r.family) : '',
        };
      }
      return n;
    });
    setOcr(false);
    c.toast('사진에서 읽은 숫자를 채웠습니다. 확인 후 저장하세요');
  };
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  const dirty = rosterPeople.filter((p) => {
    const r = reqOf.get(p.id);
    const x = cells[p.id] ?? { cheer: '', family: '', note: '' };
    if (!r) return true; // 이번 경기 요청이 아직 없음 → 저장 시 생성
    return num(x.cheer) !== r.cheer_requested || num(x.family) !== r.family_requested || x.note.trim() !== r.note;
  });
  const sumCheer = rosterPeople.reduce((a, p) => a + num(cells[p.id]?.cheer ?? ''), 0);
  const sumFam = rosterPeople.reduce((a, p) => a + num(cells[p.id]?.family ?? ''), 0);

  const set = (id: string, k: keyof Cell, v: string) => setCells((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { cheer: '', family: '', note: '' }), [k]: v } }));
  const next = (i: number) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      inputs.current[i + 1]?.focus();
    }
  };

  const save = () =>
    c.run(async () => {
      const rows: RequestNumbers[] = dirty.map((p) => {
        const x = cells[p.id] ?? { cheer: '', family: '', note: '' };
        return { personnel_id: p.id, request_id: reqOf.get(p.id)?.id ?? null, cheer: num(x.cheer), family: num(x.family), note: x.note.trim() };
      });
      await c.repo.saveRequestNumbers(data.match.id, rows);
    }, '명단을 저장했습니다');

  let idx = 0;
  return (
    <div>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ flex: 'none', margin: 0 }}>이번 경기 요청</h2>
          <button style={{ flex: 'none' }} onClick={() => setOcr(true)} disabled={!squad.length}>사진으로 채우기</button>
        </div>
        <p className="small mute" style={{ margin: '0 0 8px' }}>
          종이 명단을 위에서부터 보며 응원석, 가족석, 비고만 입력합니다. 0은 비워두면 됩니다. Enter를 누르면 다음 칸으로 이동합니다.
        </p>
        {rosterPeople.length === 0 && <p className="mute">선수단 명단이 없습니다. 아래 선수단 명단 관리에서 먼저 등록하세요.</p>}
        <div className="grid-head">
          <span>순번 / 이름</span>
          <span>응원</span>
          <span>가족</span>
          <span>비고</span>
        </div>
        {rosterPeople.map((p, i) => {
          const x = cells[p.id] ?? { cheer: '', family: '', note: '' };
          const r = reqOf.get(p.id);
          const a = idx++;
          const b = idx++;
          const n = idx++;
          return (
            <div className={`grid-row ${p.active === false ? 'inactive' : ''}`} key={p.id}>
              <span className="who">
                <b>{i + 1}. {p.name}</b>
                <small className="mute">{p.role}{r && r.status !== 'EXPECTED' ? ' / 배부 진행됨' : ''}</small>
              </span>
              <input ref={(el) => { inputs.current[a] = el; }} inputMode="numeric" enterKeyHint="next" aria-label={`${p.name} 응원석`} value={x.cheer} onChange={(e) => set(p.id, 'cheer', e.target.value)} onKeyDown={next(a)} />
              <input ref={(el) => { inputs.current[b] = el; }} inputMode="numeric" enterKeyHint="next" aria-label={`${p.name} 가족석`} value={x.family} onChange={(e) => set(p.id, 'family', e.target.value)} onKeyDown={next(b)} />
              <input ref={(el) => { inputs.current[n] = el; }} enterKeyHint="next" aria-label={`${p.name} 비고`} value={x.note} onChange={(e) => set(p.id, 'note', e.target.value)} onKeyDown={next(n)} />
            </div>
          );
        })}
        {onsite.length > 0 && (
          <p className="small mute">
            현장 추가 {onsite.length}명 (응원 {onsite.reduce((s, r) => s + r.cheer_requested, 0)} / 가족 {onsite.reduce((s, r) => s + r.family_requested, 0)})은 합계에 포함되지 않습니다.
          </p>
        )}
      </div>

      <div className="savebar">
        <span>
          응원 <b>{sumCheer}</b> / 가족 <b>{sumFam}</b> / 합계 <b>{sumCheer + sumFam}</b>
        </span>
        <button className="primary" disabled={!dirty.length} onClick={save}>
          {dirty.length ? `저장 (${dirty.length}명)` : '저장됨'}
        </button>
      </div>

      {ocr && (
        <Suspense fallback={<div className="ocr-overlay"><p style={{ padding: 24 }}>불러오는 중…</p></div>}>
          <OcrModal names={squad.map((p) => p.name)} onApply={applyOcr} onClose={() => setOcr(false)} />
        </Suspense>
      )}

      <details className="card">
        <summary><b>선수단 명단 관리</b></summary>
        <Squad c={c} people={people} />
      </details>

      <details className="card">
        <summary><b>다른 방법으로 입력</b></summary>
        <OtherInputs c={c} />
      </details>
    </div>
  );
}

function Squad({ c, people }: { c: Ctx; people: Personnel[] }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('선수');
  const active = people.filter((p) => p.active !== false);
  const inactive = people.filter((p) => p.active === false);
  const move = (i: number, d: number) => {
    const a = active[i];
    const b = active[i + d];
    if (!a || !b) return;
    c.run(async () => {
      // 순번을 위치 기준으로 다시 매겨 맞바꾼다
      await c.repo.updatePersonnel(a.id, { seq: i + d + 1 });
      await c.repo.updatePersonnel(b.id, { seq: i + 1 });
    });
  };
  const renumber = () =>
    c.run(async () => {
      for (let i = 0; i < active.length; i++) if (active[i].seq !== i + 1) await c.repo.updatePersonnel(active[i].id, { seq: i + 1 });
    }, '순번을 정리했습니다');
  return (
    <div className="list" style={{ marginTop: 8 }}>
      <p className="small mute" style={{ margin: 0 }}>순번과 이름, 직책은 경기마다 그대로 유지됩니다. 영입/이적이 있을 때만 수정하세요.</p>
      {active.map((p, i) => (
        <div className="row" key={p.id} style={{ flexWrap: 'nowrap', gap: 6 }}>
          <span className="small" style={{ flex: '1 1 auto' }}>
            {i + 1}. <b>{p.name}</b> <span className="mute">{p.role}</span>
          </span>
          <button className="mini" disabled={i === 0} onClick={() => move(i, -1)} aria-label="위로">↑</button>
          <button className="mini" disabled={i === active.length - 1} onClick={() => move(i, 1)} aria-label="아래로">↓</button>
          <button className="mini" onClick={() => c.run(() => c.repo.updatePersonnel(p.id, { active: false }), `${p.name} 명단에서 제외`)}>제외</button>
        </div>
      ))}
      <div className="row">
        <input placeholder="이름" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: '2 1 120px' }} />
        <input placeholder="직책" value={role} onChange={(e) => setRole(e.target.value)} style={{ flex: '1 1 80px' }} />
        <button
          disabled={!name.trim()}
          onClick={() => c.run(async () => { await c.repo.addPersonnel(name.trim(), role.trim()); setName(''); }, `${name.trim()} 추가`)}
        >
          추가
        </button>
      </div>
      <button onClick={renumber}>순번 1부터 다시 매기기</button>
      <OrderPaste c={c} />
      {inactive.length > 0 && <PurgeButton c={c} people={inactive} />}
      {inactive.length > 0 && (
        <div className="small mute">
          제외된 인원:{' '}
          {inactive.map((p) => (
            <button key={p.id} className="mini" style={{ margin: 2 }} onClick={() => c.run(() => c.repo.updatePersonnel(p.id, { active: true }), `${p.name} 복귀`)}>
              {p.name} 복귀
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function OtherInputs({ c }: { c: Ctx }) {
  const { data } = c;
  const [quick, setQuick] = useState('');
  const [paste, setPaste] = useState('');
  const [parsed, setParsed] = useState<RosterParse | null>(null);
  const onFile = async (f?: File) => {
    if (!f) return;
    try {
      setParsed(await parseRosterFile(f));
    } catch {
      c.toast('파일을 읽지 못했습니다. 엑셀 또는 CSV 파일인지 확인하세요.');
    }
  };
  return (
    <div className="list" style={{ marginTop: 8 }}>
      <p className="small mute" style={{ margin: 0 }}>
        처음 선수단을 등록할 때 편리합니다. 새 이름은 선수단 명단 끝에 순서대로 추가됩니다. 비고의 <code>9+8+7</code>은 일행 구성으로 인식합니다.
      </p>
      <h3>빠른 입력</h3>
      <p className="small mute" style={{ margin: 0 }}>한 줄에 한 명씩 <code>이름 직책 응원석 가족석 비고</code> 순서로 띄어 씁니다.</p>
      <textarea value={quick} onChange={(e) => setQuick(e.target.value)} placeholder={'선수A 선수 6 4 4+2\n코치B 코치 4\n선수C 선수 0 0'} />
      <button onClick={() => setParsed(parseQuickLines(quick))} disabled={!quick.trim()}>미리보기</button>
      <h3>엑셀/CSV 파일</h3>
      <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => onFile(e.target.files?.[0])} aria-label="명단 파일" />
      <h3>엑셀 표 붙여넣기</h3>
      <textarea value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'이름\t직책\t응원석\t가족석\t비고\n선수A\t선수\t6\t4\t4+2'} />
      <button onClick={() => setParsed(parsePastedTable(paste))} disabled={!paste.trim()}>읽기</button>
      {parsed && (
        <div>
          {parsed.errors.map((e, i) => <div key={i} className="err small">{e}</div>)}
          <p className="small">
            <b>{parsed.rows.length}명</b> / 응원 <b>{parsed.rows.reduce((a, r) => a + r.cheer, 0)}</b> / 가족 <b>{parsed.rows.reduce((a, r) => a + r.family, 0)}</b>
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
              onClick={() =>
                c.run(async () => {
                  // 이미 이번 경기 요청이 있는 사람은 숫자만 갱신, 없는 사람은 새로 등록
                  const have = new Map(data.requests.filter((r) => r.source === 'ROSTER').map((r) => [r.personnel_id, r.id]));
                  const known = new Map(data.personnel.map((p) => [`${p.name}|${p.role}`, p.id]));
                  const upd: RequestNumbers[] = [];
                  const add = parsed.rows.filter((r) => {
                    const pid = known.get(`${r.name}|${r.role}`);
                    if (pid && have.has(pid)) {
                      upd.push({ personnel_id: pid, request_id: have.get(pid)!, cheer: r.cheer, family: r.family, note: r.note });
                      return false;
                    }
                    return true;
                  });
                  if (upd.length) await c.repo.saveRequestNumbers(data.match.id, upd);
                  if (add.length) await c.repo.addRequests(data.match.id, add);
                  setParsed(null);
                  setQuick('');
                  setPaste('');
                }, `${parsed.rows.length}명을 반영했습니다`)
              }
            >
              {parsed.rows.length}명 반영
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 종이 명단 순서를 그대로 붙여넣어 선수단 순번을 한 번에 지정 */
function OrderPaste({ c }: { c: Ctx }) {
  const [open, setOpen] = useState(false);
  const [t, setT] = useState('');
  const list = t
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .filter((x) => x[0])
    .map((x) => ({ name: x[0], role: x[1] && !/^\d+$/.test(x[1]) ? x[1] : '' }));
  if (!open) return <button onClick={() => setOpen(true)}>순서 붙여넣기로 한 번에 지정</button>;
  return (
    <div className="list">
      <p className="small mute" style={{ margin: 0 }}>
        한 줄에 한 명씩 <code>이름 직책</code>을 명단 순서대로 붙여넣습니다. 뒤에 숫자가 있어도 무시합니다. 목록에 없는 인원은 명단에서 제외되고, 없는 이름은 새로 추가됩니다.
      </p>
      <textarea value={t} onChange={(e) => setT(e.target.value)} placeholder={'석진욱 감독\n남광구 코치'} />
      <div className="row">
        <button onClick={() => setOpen(false)}>닫기</button>
        <button
          className="primary"
          disabled={!list.length}
          onClick={() => c.run(async () => { await c.repo.setSquadOrder(list); setT(''); setOpen(false); }, `${list.length}명 순서로 지정했습니다`)}
        >
          {list.length}명 순서 적용
        </button>
      </div>
    </div>
  );
}

/** 제외된 인원 영구 삭제 (두 번 눌러 확인) */
function PurgeButton({ c, people }: { c: Ctx; people: Personnel[] }) {
  const [armed, setArmed] = useState(false);
  const [note, setNote] = useState('');
  return (
    <div className="list">
      <button
        className={armed ? 'danger' : ''}
        onClick={() => {
          if (!armed) return setArmed(true);
          setArmed(false);
          c.run(async () => {
            const r = await c.repo.deletePersonnel(people.map((p) => p.id));
            setNote(r.kept.length ? `${r.kept.join(', ')}은(는) 지난 경기 기록이 있어 남겨두었습니다. 해당 경기를 삭제하면 지울 수 있습니다.` : '');
          }, '제외된 인원을 삭제했습니다');
        }}
      >
        {armed ? `${people.length}명 영구 삭제 확인` : `제외된 인원 ${people.length}명 영구 삭제`}
      </button>
      {note && <p className="small mute" style={{ margin: 0 }}>{note}</p>}
    </div>
  );
}
