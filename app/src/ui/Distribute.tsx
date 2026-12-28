// 현장 배부 화면: 이름 검색 → 인원/구성 확인 → 추천 → 확정
import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Ctx } from './ctx';
import { fmtGroups, nameOf, parseGroups } from './ctx';
import { blocksOf, cheerTarget, expectedAll, familyTarget, heldFor, inventory, pendingGroups, peopleOf, seatsOfRequest } from '../data/selectors';
import { recommend, type Condition, type RecommendResult } from '../engine/recommend';
import { SeatMap, LEGEND } from './SeatMap';
import { formatSeats } from '../engine/parser';
import type { MatchData, MatchRequest, Ticket } from '../data/types';

export const COND: { v: Condition; label: string }[] = [
  // 일행끼리 자리: 붙어 있는 정도 순서 (DL-040)
  { v: 'C', label: '붙여서' },
  { v: 'B', label: '가깝게' },
  { v: 'A', label: '상관없음' },
  { v: 'D', label: '따로' },
];

export function Distribute(c: Ctx & { mode?: 'live' | 'hold' }) {
  const { data } = c;
  const hold = c.mode === 'hold';
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const inv = inventory(data);

  const list = useMemo(() => {
    // 진행 중 → 요청 없음 → 미방문/취소 → 배부/입장 완료 순, 같은 묶음 안에서는 명단 탭 순서 (DL-047)
    const pOf = (r: MatchRequest) => data.personnel.find((x) => x.id === r.personnel_id);
    const seqOf = (r: MatchRequest) => pOf(r)?.seq ?? 999;
    const rank = (r: MatchRequest) => (progress(data, r).done ? 3 : none(r) ? 1 : r.status === 'NO_SHOW' || r.status === 'CANCELLED' ? 2 : 0);
    return data.requests
      .filter((r) => !q || (nameOf(data, r.personnel_id)?.name ?? '').includes(q.trim()))
      // 미리 확보 단계: 아직 안 온 응원석 요청만
      .filter((r) => !hold || (r.status === 'EXPECTED' && cheerTarget(r) > 0))
      .sort((a, b) => rank(a) - rank(b) || seqOf(a) - seqOf(b) || (pOf(a)?.name ?? '').localeCompare(pOf(b)?.name ?? '') || (a.source === 'ROSTER' ? -1 : 1));
  }, [data, q, hold]);

  const req = data.requests.find((r) => r.id === sel);
  const short = inv.confirmedShortage || inv.expectedShortage;

  return (
    <div>
      {!hold && (
        <div className="livebar" role="group" aria-label="재고 현황">
          <div><b>{inv.available}</b><small>남은 표</small></div>
          <div><b>{inv.expectedPeople + inv.waitingPeople}</b><small>아직 못 받은 인원</small></div>
          <div className={short ? 'bad' : 'good'}><b>{short}</b><small>{inv.confirmedShortage ? '확정 부족' : '예상 부족'}</small></div>
        </div>
      )}
      <label className="search">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5B6475" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></svg>
        <input placeholder="이름으로 찾기" value={q} onChange={(e) => setQ(e.target.value)} aria-label="이름으로 찾기" />
      </label>
      <div className="list" style={{ gap: 8 }}>
        {list.map((r) => {
          const p = nameOf(data, r.personnel_id);
          const done = progress(data, r).done;
          return (
            <motion.button layout="position" transition={{ duration: 0.2 }} className={`item ${done ? 'done' : ''}`} key={r.id} onClick={() => setSel(r.id)}>
              <span>
                <b className="nm">{p?.name}</b> <span className="mute small">{p?.role}</span>
                {r.source === 'ONSITE' && <span className="chip" style={{ marginLeft: 6 }}>{r.note.includes('추가 요청') ? '추가 요청' : '현장'}</span>}
                <br />
                <span className="small mute">
                  응원 {r.cheer_requested}석 ({fmtGroups(r.expected_groups)}){r.extra_cheer ? ` + 추가 ${r.extra_cheer}` : ''}{r.family_requested || r.extra_family ? ` / 가족 ${r.family_requested}${r.extra_family ? ` + 추가 ${r.extra_family}` : ''}` : ''}
                  {r.actual_groups ? ` / 실제 ${fmtGroups(r.actual_groups)}` : ''}
                </span>
              </span>
              <Chips d={data} r={r} />
            </motion.button>
          );
        })}
        {!list.length && <p className="mute">{hold ? '확보할 수 있는 요청이 없습니다.' : '등록된 명단이 없습니다. 명단 단계에서 먼저 등록하세요.'}</p>}
      </div>
      {!hold && (
        <div className="card">
          {adding ? <OnsiteForm c={c} done={() => setAdding(false)} /> : <button className="big" onClick={() => setAdding(true)}>+ 명단에 없는 사람 현장 추가</button>}
        </div>
      )}
      <AnimatePresence>
        {req && (
          <Sheet key="sheet" onClose={() => setSel(null)} label={`${nameOf(data, req.personnel_id)?.name ?? ''} 배부`}>
            <Panel key={`${req.id}-${req.status}-${(req.actual_groups ?? []).join('+')}-${(req.extra_groups ?? []).join('+')}`} c={c} req={req} back={() => setSel(null)} hold={hold} />
          </Sheet>
        )}
      </AnimatePresence>
    </div>
  );
}

/** 아래에서 올라오는 시트 (Motion). 바깥을 누르거나 닫기 버튼으로 닫는다 */
export function Sheet({ children, onClose, label }: { children: React.ReactNode; onClose: () => void; label: string }) {
  const reduce = useReducedMotion();
  return (
    <>
      <motion.div className="sheet-back" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.section
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        initial={reduce ? { opacity: 0 } : { y: '100%' }}
        animate={reduce ? { opacity: 1 } : { y: 0 }}
        exit={reduce ? { opacity: 0 } : { y: '100%' }}
        transition={{ type: 'spring', damping: 32, stiffness: 320 }}
      >
        <div className="sheet-grip"><span /></div>
        {children}
      </motion.section>
    </>
  );
}

/** 명단에는 있지만 이번 경기 요청이 없는 사람 (현장에서 요청하면 그대로 배부 가능) */
const none = (r: MatchRequest) => r.source === 'ROSTER' && r.status === 'EXPECTED' && cheerTarget(r) === 0 && familyTarget(r) === 0;

/** 가족석만 요청한 사람은 "입장 완료"로 보여준다 */
export const familyOnlyDone = (r: MatchRequest, entered: boolean) =>
  cheerTarget(r) === 0 && !(r.actual_groups ?? []).length && (r.status === 'ALLOCATED' || (r.status === 'EXPECTED' && entered));
export const statusLabel = (r: MatchRequest, entered = false) => (familyOnlyDone(r, entered) ? '입장 완료' : STATUS[r.status]);

type ChipInfo = { label: string; cls: string };
/**
 * 응원석과 가족석을 따로 판단한다.
 * 응원석: 받은 좌석 수가 명단 요청 수 이상이어야 "배부 완료", 모자라면 "배부 4/5".
 * 가족석: 입장 인원이 요청 수 이상이어야 "입장 완료", 모자라면 "입장 3/5".
 * 둘 다 있는 사람은 둘 다 채워야 완료로 보고 목록 맨 아래로 내린다.
 */
export function progress(d: MatchData, r: MatchRequest): { chips: ChipInfo[]; done: boolean } {
  if (none(r)) return { chips: [{ label: '요청 없음', cls: 'NONE' }], done: false };
  const need = cheerTarget(r);
  const famNeed = familyTarget(r);
  const hasCheer = need > 0 || (r.actual_groups ?? []).length > 0;
  const hasFamily = famNeed > 0;
  const chips: ChipInfo[] = [];
  let done = true;

  if (hasCheer) {
    if (r.status === 'ALLOCATED') {
      const seats = seatsOfRequest(d, r.id).length;
      if (seats >= need) chips.push({ label: '배부 완료', cls: 'DONE' });
      else { chips.push({ label: `배부 ${seats}/${need}`, cls: 'ARRIVED' }); done = false; }
    } else { chips.push({ label: STATUS[r.status], cls: r.status }); done = false; }
  }

  if (hasFamily) {
    const entered = d.familyEntries.filter((f) => f.request_id === r.id).reduce((a, f) => a + f.entered_count, 0);
    if (entered >= famNeed) chips.push({ label: '입장 완료', cls: 'DONE' });
    else {
      done = false;
      if (entered > 0) chips.push({ label: `입장 ${entered}/${famNeed}`, cls: 'ARRIVED' });
      else if (hasCheer) chips.push({ label: '미입장', cls: 'EXPECTED' });
      else chips.push({ label: r.status === 'NO_SHOW' || r.status === 'CANCELLED' ? STATUS[r.status] : '미입장', cls: r.status === 'ALLOCATED' ? 'EXPECTED' : r.status });
    }
  }
  if (!hasCheer && !hasFamily) { chips.push({ label: STATUS[r.status], cls: r.status }); done = r.status === 'ALLOCATED'; }
  return { chips, done };
}

function Chips({ d, r }: { d: MatchData; r: MatchRequest }) {
  const { chips } = progress(d, r);
  const h = heldFor(d, r.id).length;
  if (h) chips.push({ label: `확보 ${h}석`, cls: 'HELD' });
  return (
    <span className="row" style={{ gap: 4, flex: 'none', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
      {chips.map((x) => <span key={x.label} className={`chip ${x.cls}`}>{x.label}</span>)}
    </span>
  );
}

export const STATUS: Record<MatchRequest['status'], string> = {
  EXPECTED: '미배부',
  ARRIVED: '도착',
  ALLOCATED: '배부 완료',
  NO_SHOW: '미방문',
  CANCELLED: '취소',
};

function OnsiteForm({ c, done }: { c: Ctx; done: () => void }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [groups, setGroups] = useState('');
  const [fam, setFam] = useState('');
  const g = parseGroups(groups);
  const famN = Number(fam) || 0;
  return (
    <div className="list">
      <h3>현장 추가</h3>
      <input placeholder="이름 (관계자명 또는 방문자명)" value={name} onChange={(e) => setName(e.target.value)} />
      <input placeholder="직책 (선택)" value={role} onChange={(e) => setRole(e.target.value)} />
      <GroupInput value={groups} onChange={setGroups} placeholder="응원석 인원" />
      <input placeholder="가족석 인원 (없으면 비워둬)" inputMode="numeric" value={fam} onChange={(e) => setFam(e.target.value)} />
      <div className="row">
        <button onClick={done}>닫기</button>
        <button
          className="primary"
          disabled={!name || (!g.length && !famN)}
          onClick={() =>
            c.run(async () => {
              await c.repo.addRequests(c.data.match.id, [
                { name, role: role || '현장', cheer: g.reduce((a, b) => a + b, 0), family: famN, note: g.join('+'), source: 'ONSITE' },
              ]);
              done();
            }, '현장 요청을 추가했습니다')
          }
        >
          추가
        </button>
      </div>
    </div>
  );
}

function Panel({ c, req, back, hold }: { c: Ctx; req: MatchRequest; back: () => void; hold?: boolean }) {
  const { data, venue } = c;
  const p = nameOf(data, req.personnel_id);
  const allocated = seatsOfRequest(data, req.id);
  // 티켓 부족으로 일부만 받은 경우: 아직 못 받은 일행만 남긴다
  const doneSizes = data.groups
    .filter((g) => g.request_id === req.id && data.allocations.some((a) => a.group_id === g.id && !a.cancelled_at))
    .map((g) => g.size);
  const remaining = [...(req.actual_groups ?? expectedAll(req))];
  for (const s of doneSizes) {
    const i = remaining.indexOf(s);
    if (i >= 0) remaining.splice(i, 1);
  }
  const partial = allocated.length > 0 && req.status !== 'ALLOCATED';
  const [groupsText, setGroupsText] = useState(fmtGroups(partial ? remaining : req.actual_groups ?? expectedAll(req)).replace('-', ''));
  const [cond, setCond] = useState<Condition>(req.condition);
  const [front, setFront] = useState(req.front_requested);
  const [res, setRes] = useState<RecommendResult | null>(null);
  const [pick, setPick] = useState(0);
  const [place, setPlace] = useState<Place>(nearPref.get(req.id) ?? 'any');
  const groups = parseGroups(groupsText);
  const total = groups.reduce((a, b) => a + b, 0);
  const held = heldFor(data, req.id);
  const span = (t: Ticket) => ({ section: t.section, row: t.row_no, start: t.seat_no, end: t.seat_no });

  const run = () => {
    const blocks = blocksOf(venue, data, held);
    const near = partial && place === 'near' ? allocated.map(span) : undefined;
    const away = partial && place === 'away' ? allocated.map(span) : undefined;
    const r = recommend(venue, blocks, { groups, condition: cond, front, near, away, held: held.length ? held.map(span) : undefined }, pendingGroups(data, req.id));
    setRes(r);
    setPick(0);
    c.repo.logRecommendation({
      match_id: data.match.id,
      request_id: req.id,
      status: r.status,
      candidates: r.candidates.map((x) => ({ pieces: x.pieces, pending: x.pending, blockCount: x.blockCount })),
      chosen_rank: null,
    });
  };

  // 추가 방문에서 넘어오면 고른 옵션으로 바로 추천을 띄운다
  useEffect(() => {
    if (partial && autoRun.delete(req.id)) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirm = () => {
    if (!res) return;
    const cand = res.candidates[pick];
    const byKey = new Map(data.tickets.map((t) => [`${t.section}-${t.row_no}-${t.seat_no}`, t.id]));
    const allocGroups = cand.unitSizes.map((size, u) => {
      const ids: string[] = [];
      for (const pc of cand.pieces.filter((x) => x.unit === u))
        for (let n = pc.start; n <= pc.end; n++) ids.push(byKey.get(`${pc.section}-${pc.row}-${n}`)!);
      return { size, seq: u, ticketIds: ids };
    });
    c.run(async () => {
      await c.repo.updateRequest(req.id, { condition: cond, front_requested: front, ...(partial ? {} : { actual_groups: groups }) });
      // 미리 확보한 좌석: 쓰는 좌석은 풀어서 배부하고, 안 쓴 확보 좌석은 배부 후 돌려놓는다
      const chosen = new Set(allocGroups.flatMap((g) => g.ticketIds));
      const used = held.filter((t) => chosen.has(t.id)).map((t) => t.id);
      const unused = held.filter((t) => !chosen.has(t.id)).map((t) => t.id);
      if (used.length) await c.repo.releaseSeats(data.match.id, used);
      await c.repo.allocate(data.match.id, req.id, allocGroups);
      if (unused.length) await c.repo.releaseSeats(data.match.id, unused);
      await c.repo.logRecommendation({ match_id: data.match.id, request_id: req.id, status: 'CONFIRMED', candidates: null, chosen_rank: pick + 1 });
      setRes(null);
    }, `${p?.name} ${cand.unitSizes.reduce((a, b) => a + b, 0)}석 배부를 완료했습니다`);
  };

  // 미리 와서 자리를 정해 둔 경우: 추천 후보를 배부하지 않고 이 사람 몫으로 확보만 한다 (DL-049)
  const holdPick = () => {
    if (!res) return;
    const cd = res.candidates[pick];
    const byKey = new Map(data.tickets.map((t) => [`${t.section}-${t.row_no}-${t.seat_no}`, t.id]));
    const ids: string[] = [];
    for (const pc of cd.pieces) for (let n = pc.start; n <= pc.end; n++) ids.push(byKey.get(`${pc.section}-${pc.row}-${n}`)!);
    const fresh = ids.filter((id) => !held.some((t) => t.id === id));
    c.run(async () => {
      await c.repo.updateRequest(req.id, { condition: cond, front_requested: front, actual_groups: groups });
      const free = held.filter((t) => !ids.includes(t.id)).map((t) => t.id);
      if (free.length) await c.repo.releaseSeats(data.match.id, free);
      if (fresh.length) await c.repo.holdSeats(data.match.id, req.id, fresh);
      setRes(null);
    }, `${p?.name} 몫으로 ${ids.length}석을 확보했습니다`);
  };

  const hl = new Set<string>();
  const cand = res?.candidates[pick];
  if (cand) for (const pc of cand.pieces) for (let n = pc.start; n <= pc.end; n++) hl.add(`${pc.section}-${pc.row}-${n}`);
  for (const t of allocated) hl.add(`${t.section}-${t.row_no}-${t.seat_no}`);

  return (
    <div>
      <div className="card" style={{ marginTop: 0 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ flex: 'none' }}>
            {p?.name} <span className="mute small">{p?.role}</span>
            {req.source === 'ONSITE' && <span className="chip" style={{ marginLeft: 6 }}>{req.note.includes('추가 요청') ? '추가 요청' : '현장'}</span>}
          </h2>
          <span className="row" style={{ flex: 'none', gap: 6 }}>
            <Chips d={data} r={req} />
            <button className="icon-btn plain" aria-label="닫기" onClick={back} style={{ background: 'var(--bg)' }}>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1B2B4B" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </span>
        </div>
        <p className="small mute" style={{ margin: 0 }}>
          응원석 {req.cheer_requested}{req.extra_cheer ? ` + 추가 ${req.extra_cheer}(${fmtGroups(req.extra_groups ?? [])})` : ''} / 가족석 {req.family_requested}{req.extra_family ? ` + 추가 ${req.extra_family}` : ''} / 명단 구성 {fmtGroups(req.expected_groups)}
          {req.note ? ` / 비고: ${req.note}` : ''}
        </p>
      </div>

      {hold && <HoldCard c={c} req={req} held={held} />}
      {req.source === 'ROSTER' && <ExtraRequest c={c} req={req} />}

      {allocated.length > 0 && (
        <div className="card">
          <h3>배부 좌석 ({allocated.length}석, 구성 {fmtGroups(req.actual_groups)})</h3>
          <pre style={{ whiteSpace: 'pre-wrap', margin: '4px 0 12px' }}>
            {formatSeats(allocated.map((t) => ({ section: t.section, row: t.row_no, num: t.seat_no })))}
          </pre>
          <button className="danger big" onClick={() => c.run(() => c.repo.cancelAllocation(data.match.id, req.id), '배부를 취소하고 좌석을 복구했습니다')}>
            배부 취소 (좌석 복구)
          </button>
          {req.status === 'ALLOCATED' && <MoreForm c={c} req={req} />}
          {partial && <p className="err small">{fmtGroups(remaining)}명은 아직 좌석 미배정 상태입니다. 아래에서 연석 추천을 누르세요. 티켓이 부족하면 추가발권 후 다시 진행합니다.</p>}
        </div>
      )}
      {(req.status !== 'ALLOCATED' || familyOnlyDone(req, true)) && (
        <div className="card list">
          <label className="small mute">실제 방문 인원</label>
          <GroupInput value={groupsText} onChange={(v) => { setGroupsText(v); setRes(null); }} placeholder="인원" />
          <div className="row small mute">
            합계 {total}명{partial ? ` (이미 받은 ${allocated.length}석 포함 ${total + allocated.length}명)` : ''}
            {(partial ? total + allocated.length : total) !== cheerTarget(req) ? <span className="err"> (요청 {cheerTarget(req)}명과 다름)</span> : null}
          </div>
          {groups.length > 1 && (
            <>
              <label className="small mute">일행끼리 자리 (각 일행은 항상 연석)</label>
              <div className="seg seg4" role="group" aria-label="일행끼리 자리">
                {COND.map((x) => (
                  <button key={x.v} aria-pressed={cond === x.v} onClick={() => { setCond(x.v); setRes(null); }}>{x.label}</button>
                ))}
              </div>
            </>
          )}
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={front} onChange={(e) => { setFront(e.target.checked); setRes(null); }} style={{ width: 22, minHeight: 22, flex: 'none' }} />
            <span>앞자리 요청</span>
          </label>
          {partial && (
            <div className="seg" role="group" aria-label="추가 인원 좌석 위치">
              {PLACES.map((x) => (
                <button key={x.v} aria-pressed={place === x.v} onClick={() => { setPlace(x.v); setRes(null); }}>{x.label}</button>
              ))}
            </div>
          )}
          <button className="primary big" disabled={!groups.length} onClick={run}>연석 추천</button>
          <div className="row">
            {req.status === 'EXPECTED' && (
              <button onClick={() => c.run(() => c.repo.updateRequest(req.id, { status: 'NO_SHOW' }), '미방문 처리했습니다')}>미방문 처리</button>
            )}
            {req.source === 'ONSITE' && allocated.length === 0 && <DeleteReq c={c} id={req.id} />}
            {req.status === 'NO_SHOW' && (
              <button onClick={() => c.run(() => c.repo.updateRequest(req.id, { status: 'EXPECTED' }), '미배부 상태로 되돌렸습니다')}>미방문 취소</button>
            )}
          </div>
        </div>
      )}

      {res && <Result c={c} res={res} pick={pick} setPick={setPick} confirm={hold ? undefined : confirm} hold={req.status === 'EXPECTED' ? holdPick : undefined} />}

      {!hold && req.status !== 'ALLOCATED' && req.status !== 'NO_SHOW' && <HoldCard c={c} req={req} held={held} />}

      {!hold && <FamilyCard c={c} req={req} />}

      <div className="card">
        {LEGEND}
        <SeatMap venue={venue} tickets={data.tickets} highlight={hl} />
      </div>
    </div>
  );
}

function Result({ c, res, pick, setPick, confirm, hold }: { c: Ctx; res: RecommendResult; pick: number; setPick: (n: number) => void; confirm?: () => void; hold?: () => void }) {
  const sh = res.shortage;
  return (
    <div>
      {sh && (
        <div className="banner warn">
          <b>{sh.cause === 'DEMAND' ? `티켓 ${sh.need}장 부족 (수요 초과)` : '연석 블록 없음 (파편화)'}</b>
          <div className="small">{sh.note}</div>
          <div className="list" style={{ marginTop: 8 }}>
            {sh.options.map((o, i) => (
              <button
                key={i}
                onClick={() => c.run(() => c.repo.addExtraIssue(c.data.match.id, o.qty, o.blocks.join('+'), sh.cause), `추가발권 ${o.qty}장 요청을 기록했습니다`)}
              >
                {o.label} / 요청 기록
              </button>
            ))}
          </div>
        </div>
      )}
      {res.candidates.map((cand, i) => (
        <button key={i} className={`card cand ${i === pick ? 'sel' : ''}`} style={{ width: '100%', textAlign: 'left', fontWeight: 400, display: 'block' }} onClick={() => setPick(i)}>
          <b>
            후보 {i + 1}
            {i === 0 ? ' (추천)' : ''}
            {!cand.contiguous ? ' / 분할' : ''}
          </b>
          <ul>{cand.reasons.map((r, k) => <li key={k}>{r}</li>)}</ul>
        </button>
      ))}
      {res.candidates.length > 0 && confirm && (
        <button className="primary big" onClick={confirm}>
          후보 {pick + 1}로 배부 확정
        </button>
      )}
      {res.candidates.length > 0 && hold && (
        <button className={confirm ? 'big' : 'primary big'} style={{ marginTop: 6 }} onClick={hold}>
          {confirm ? `후보 ${pick + 1}을 미리 확보만 하기 (아직 도착 전)` : `후보 ${pick + 1}로 미리 확보`}
        </button>
      )}
      {res.candidates.length === 0 && <p className="err">배부 가능한 좌석이 없습니다.</p>}
    </div>
  );
}

export { peopleOf };

/** 배부 완료 후 남은 인원(여석)이 따로 온 경우: 실제 구성에 추가하고 도착 상태로 돌려 남은 인원만 추천 */
/** 추가 방문 인원을 기존 좌석 옆으로 붙일지 (요청별, 이 화면을 쓰는 동안만 기억) */
type Place = 'any' | 'near' | 'away';
const PLACES: { v: Place; label: string }[] = [
  { v: 'any', label: '아무 데나' },
  { v: 'near', label: '기존 좌석 옆으로' },
  { v: 'away', label: '떨어진 자리로' },
];
const nearPref = new Map<string, Place>();
/** 추가 방문 입력 직후 자동으로 추천을 띄울 요청 */
const autoRun = new Set<string>();

function MoreForm({ c, req }: { c: Ctx; req: MatchRequest }) {
  const [open, setOpen] = useState(false);
  const [t, setT] = useState('');
  const [near, setNear] = useState<Place>('any');
  const g = parseGroups(t);
  if (!open) return <button className="big" style={{ marginTop: 8 }} onClick={() => setOpen(true)}>+ 추가 방문</button>;
  return (
    <div className="list" style={{ marginTop: 8 }}>
      <GroupInput value={t} onChange={setT} placeholder="추가로 온 인원" />
      <div className="seg" role="group" aria-label="추가 인원 좌석 위치">
        {PLACES.map((x) => (
          <button key={x.v} aria-pressed={near === x.v} onClick={() => setNear(x.v)}>{x.label}</button>
        ))}
      </div>
      <div className="row">
        <button onClick={() => setOpen(false)}>닫기</button>
        <button
          className="primary"
          disabled={!g.length}
          onClick={() => {
            nearPref.set(req.id, near);
            autoRun.add(req.id);
            c.run(() => c.repo.updateRequest(req.id, { status: 'ARRIVED', actual_groups: [...(req.actual_groups ?? []), ...g] }), `${g.join('+')}명을 추가했습니다. 추천 후보를 확인하세요`);
          }}
        >
          추가하고 좌석 추천
        </button>
      </div>
    </div>
  );
}

/** 가족석: 티켓 없이 입장 인원만 기록. 여러 번 나눠서 와도 누적, 명단보다 많아도 기록 */
function FamilyCard({ c, req }: { c: Ctx; req: MatchRequest }) {
  const entries = c.data.familyEntries.filter((f) => f.request_id === req.id);
  const entered = entries.reduce((a, f) => a + f.entered_count, 0);
  const [n, setN] = useState('');
  const left = familyTarget(req) - entered;
  return (
    <div className="card list">
      <h3>가족석</h3>
      <p className="small" style={{ margin: 0 }}>
        요청 {familyTarget(req)}명{req.extra_family ? ` (명단 ${req.family_requested} + 추가 ${req.extra_family})` : ''} / 입장 <b>{entered}</b>명
        {left > 0 ? <span className="mute"> (미입장 {left}명)</span> : left < 0 ? <span className="err"> (명단 대비 +{-left}명)</span> : entered > 0 ? <span className="okc"> (명단과 같음)</span> : null}
      </p>
      <div className="row">
        {[1, 2, 3, 4].map((k) => (
          <button key={k} style={{ flex: '1 1 0' }} onClick={() => c.run(() => c.repo.addFamilyEntry(c.data.match.id, req.id, k), `가족석 ${k}명 입장 기록`)}>+{k}</button>
        ))}
      </div>
      <div className="row">
        <input inputMode="numeric" placeholder="직접 입력" value={n} onChange={(e) => setN(e.target.value)} style={{ flex: '1 1 50%' }} />
        <button disabled={!Number(n)} onClick={() => c.run(async () => { await c.repo.addFamilyEntry(c.data.match.id, req.id, Number(n)); setN(''); }, `가족석 ${n}명 입장 기록`)}>입장</button>
      </div>
      {entries.length > 0 && (
        <div className="row small mute" style={{ justifyContent: 'space-between' }}>
          <span style={{ flex: '1 1 auto' }}>{entries.map((f) => `${new Date(f.entered_at).toTimeString().slice(0, 5)} ${f.entered_count}명`).join(' / ')}</span>
          <button
            className="mini"
            onClick={() => {
              const last = [...entries].sort((a, b) => a.entered_at.localeCompare(b.entered_at)).pop()!;
              c.run(() => c.repo.deleteFamilyEntry(c.data.match.id, last.id), `마지막 입장 기록(${last.entered_count}명)을 취소했습니다`);
            }}
          >
            마지막 기록 취소
          </button>
        </div>
      )}
    </div>
  );
}

/** 명단 외 추가 요청 (예: 감독이 2+2 추가 요청). 명단 숫자는 그대로 두고 같은 줄에 추가분만 따로 기록 (DL-048) */
function ExtraRequest({ c, req }: { c: Ctx; req: MatchRequest }) {
  const [open, setOpen] = useState(false);
  const [t, setT] = useState('');
  const [fam, setFam] = useState('');
  const p = nameOf(c.data, req.personnel_id);
  const g = parseGroups(t);
  const famN = Number(fam) || 0;
  const add = g.reduce((a, b) => a + b, 0);
  const hasExtra = (req.extra_cheer ?? 0) > 0 || (req.extra_family ?? 0) > 0;
  const seats = seatsOfRequest(c.data, req.id).length;
  // 예전 방식(별도 줄)으로 기록된 추가 요청
  const legacy = c.data.requests.filter((r) => r.personnel_id === req.personnel_id && r.source === 'ONSITE');

  const summary = (hasExtra || legacy.length > 0) && (
    <div className="card list">
      <h3>명단 외 추가 요청</h3>
      {hasExtra && (
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <span className="small" style={{ flex: '1 1 auto' }}>
            응원 +{req.extra_cheer ?? 0}석{req.extra_groups?.length ? ` (${fmtGroups(req.extra_groups)})` : ''}
            {req.extra_family ? ` / 가족 +${req.extra_family}` : ''}
          </span>
          <button
            className="danger"
            disabled={seats > req.cheer_requested}
            title={seats > req.cheer_requested ? '추가분 좌석이 이미 배부되었습니다. 배부를 먼저 취소하세요' : ''}
            onClick={() => c.run(() => c.repo.updateRequest(req.id, { extra_cheer: 0, extra_family: 0, extra_groups: [] }), '추가 요청을 취소했습니다')}
          >
            추가 취소
          </button>
        </div>
      )}
      {legacy.map((x) => (
        <div key={x.id} className="row" style={{ flexWrap: 'nowrap' }}>
          <span className="small mute" style={{ flex: '1 1 auto' }}>
            (별도 기록) 응원 {x.cheer_requested}석{x.family_requested ? ` / 가족 ${x.family_requested}` : ''} / {STATUS[x.status]}
          </span>
          <DeleteReq c={c} id={x.id} disabled={x.status === 'ALLOCATED'} />
        </div>
      ))}
    </div>
  );
  if (!open)
    return (
      <>
        {summary}
        <button className="big" style={{ marginBottom: 4 }} onClick={() => setOpen(true)}>
          + 명단 외 추가 요청
        </button>
      </>
    );
  return (
    <div className="card list">
      <h3>명단 외 추가 요청</h3>
      <p className="small mute" style={{ margin: 0 }}>명단 숫자는 그대로 두고 추가분만 따로 기록합니다. 이 화면에서 원래 요청과 함께 배부합니다.</p>
      <GroupInput value={t} onChange={setT} placeholder="추가 응원석" />
      <input inputMode="numeric" placeholder="가족석 (없으면 비워두기)" value={fam} onChange={(e) => setFam(e.target.value)} />
      <div className="row">
        <button onClick={() => setOpen(false)}>닫기</button>
        <button
          className="primary"
          disabled={!g.length && !famN}
          onClick={() =>
            c.run(async () => {
              await c.repo.updateRequest(req.id, {
                extra_cheer: (req.extra_cheer ?? 0) + add,
                extra_family: (req.extra_family ?? 0) + famN,
                extra_groups: [...(req.extra_groups ?? []), ...g],
              });
              setOpen(false);
              setT('');
              setFam('');
            }, `${p?.name} 추가 요청을 기록했습니다${req.status === 'ALLOCATED' && add ? '. 도착하면 "+ 추가 방문"으로 배부하세요' : ''}`)
          }
        >
          기록
        </button>
      </div>
    </div>
  );
}

function DeleteReq({ c, id, disabled }: { c: Ctx; id: string; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      className={`mini ${armed ? 'danger' : ''}`}
      disabled={disabled}
      onClick={() => (armed ? (setArmed(false), c.run(() => c.repo.deleteRequest(c.data.match.id, id), '요청을 삭제했습니다')) : setArmed(true))}
    >
      {armed ? '삭제 확인' : '삭제'}
    </button>
  );
}

/** 좌석 미리 확보: 이 사람 몫으로 좌석을 잡아 두면 다른 사람에게 추천되지 않고, 도착하면 1순위로 추천된다 (DL-044) */
function HoldCard({ c, req, held }: { c: Ctx; req: MatchRequest; held: Ticket[] }) {
  const { data, venue } = c;
  const key = (t: Ticket) => `${t.section}-${t.row_no}-${t.seat_no}`;
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const byKey = new Map(data.tickets.map((t) => [key(t), t]));
  const start = () => { setSel(new Set(held.map(key))); setOpen(true); };
  const heldKeys = new Set(held.map(key));
  const toHold = [...sel].filter((k) => !heldKeys.has(k)).map((k) => byKey.get(k)!.id);
  const toFree = held.filter((t) => !sel.has(key(t))).map((t) => t.id);
  const save = () =>
    c.run(async () => {
      if (toFree.length) await c.repo.releaseSeats(data.match.id, toFree);
      if (toHold.length) await c.repo.holdSeats(data.match.id, req.id, toHold);
      setOpen(false);
    }, `확보 좌석을 ${sel.size}석으로 저장했습니다`);

  return (
    <div className="card list">
      <h3>좌석 미리 확보</h3>
      {held.length > 0 ? (
        <>
          <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{formatSeats(held.map((t) => ({ section: t.section, row: t.row_no, num: t.seat_no })))}</pre>
          <p className="small mute" style={{ margin: 0 }}>다른 사람에게는 추천되지 않습니다. 도착하면 연석 추천에서 1순위로 나옵니다. 마감 때 남아 있으면 함께 회수됩니다.</p>
        </>
      ) : (
        !open && <p className="small mute" style={{ margin: 0 }}>도착 전에 이 사람 몫으로 좌석을 잡아 둡니다.</p>
      )}
      {!open ? (
        <div className="row">
          <button onClick={start}>{held.length ? '확보 좌석 변경' : '좌석 미리 확보'}</button>
          {held.length > 0 && (
            <button onClick={() => c.run(() => c.repo.releaseSeats(data.match.id, held.map((t) => t.id)), '확보를 해제했습니다')}>확보 해제</button>
          )}
        </div>
      ) : null}
      {!open && held.length > 0 && req.status === 'EXPECTED' && (
        <div className="row">
          <button
            className="primary"
            onClick={() =>
              c.run(async () => {
                // 확보한 좌석 그대로 한 번에 배부 (도착 인원 = 확보 좌석 수)
                // 이어진 좌석끼리 한 일행으로 묶어 배부 (4+2로 확보했으면 4, 2로 나뉜다)
                const ids = held.map((t) => t.id);
                const runs = runsOf(venue, held);
                await c.repo.updateRequest(req.id, { actual_groups: runs.map((r) => r.length) });
                await c.repo.releaseSeats(data.match.id, ids);
                await c.repo.allocate(data.match.id, req.id, runs.map((r, i) => ({ size: r.length, seq: i, ticketIds: r.map((t) => t.id) })));
              }, `확보 좌석 ${held.length}석을 그대로 배부했습니다`)
            }
          >
            확보 좌석 그대로 배부 ({held.length}석)
          </button>
        </div>
      )}
      {open && (
        <>
          <p className="small mute" style={{ margin: 0 }}>배치도에서 확보할 좌석을 누르거나 쓸어서 선택하세요. ({sel.size}석 선택)</p>
          <SeatMap
            venue={venue}
            tickets={data.tickets}
            paint={{
              selected: sel,
              onPaint: (k, add) => setSel((prev) => { const n = new Set(prev); if (add) n.add(k); else n.delete(k); return n; }),
              canSelect: (_k, t) => !!t && (t.status === 'AVAILABLE' || (t.status === 'HELD' && t.held_for === req.id)),
            }}
          />
          <div className="row">
            <button onClick={() => setOpen(false)}>취소</button>
            <button className="primary" onClick={save} disabled={!toHold.length && !toFree.length}>확보 저장</button>
          </div>
        </>
      )}
    </div>
  );
}

/** 확보 좌석을 이어진 좌석(같은 열, 번호 연속)끼리 묶는다 */
function runsOf(_venue: unknown, ts: Ticket[]): Ticket[][] {
  const sorted = [...ts].sort((a, b) => a.section.localeCompare(b.section) || a.row_no - b.row_no || a.seat_no - b.seat_no);
  const out: Ticket[][] = [];
  for (const t of sorted) {
    const last = out[out.length - 1]?.at(-1);
    if (last && last.section === t.section && last.row_no === t.row_no && last.seat_no + 1 === t.seat_no) out[out.length - 1].push(t);
    else out.push([t]);
  }
  return out;
}

/** 인원 입력: 기본은 숫자 하나, 동시에 나뉘어 오면 "+ 일행 나누기"로 칸을 늘린다 (휴대폰 숫자 키패드에 +가 없어서, DL-049) */
function GroupInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const parts = value === '' ? [''] : value.split('+');
  const set = (i: number, v: string) => onChange(parts.map((x, k) => (k === i ? v.replace(/\D/g, '') : x)).join('+'));
  const remove = (i: number) => onChange(parts.filter((_, k) => k !== i).join('+'));
  return (
    <div className="list" style={{ gap: 6 }}>
      {parts.map((x, i) => (
        <div key={i} className="row" style={{ flexWrap: 'nowrap' }}>
          <input
            inputMode="numeric"
            pattern="[0-9]*"
            value={x}
            onChange={(e) => set(i, e.target.value)}
            placeholder={parts.length > 1 ? `일행 ${i + 1}` : placeholder}
            style={{ flex: '1 1 auto' }}
          />
          {parts.length > 1 && <button onClick={() => remove(i)} aria-label={`일행 ${i + 1} 삭제`} style={{ flex: 'none' }}>×</button>}
        </div>
      ))}
      <button className="small" onClick={() => onChange([...parts, ''].join('+'))} style={{ alignSelf: 'flex-start' }}>
        + 일행 나누기
      </button>
    </div>
  );
}
