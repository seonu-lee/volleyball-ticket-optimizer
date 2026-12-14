import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_VENUE } from './engine/venue';
import { parseSeatText } from './engine/parser';
import { LocalRepo, type Repo } from './data/repo';
import { getRepo } from './data/supabaseRepo';
import type { Match, MatchData } from './data/types';
import { inventory } from './data/selectors';
import { SAMPLE_ROSTER, SAMPLE_SEATS } from './data/sample';
import type { Ctx } from './ui/ctx';
import { Distribute } from './ui/Distribute';
import { SeatsTab } from './ui/SeatsTab';
import { RosterTab } from './ui/RosterTab';
import { StatusTab } from './ui/StatusTab';
import { Login } from './ui/Login';

const TABS = ['배부', '좌석', '명단', '현황'] as const;
type Tab = (typeof TABS)[number];
const venue = DEFAULT_VENUE;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function App() {
  const [repo, setRepo] = useState<Repo | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  useEffect(() => {
    getRepo()
      .then((r) => (r === 'login' ? setNeedLogin(true) : setRepo(r ?? new LocalRepo())))
      .catch(() => setRepo(new LocalRepo()));
  }, []);
  if (needLogin) return <Login onDone={() => getRepo().then((r) => { if (r && r !== 'login') { setRepo(r); setNeedLogin(false); } })} />;
  if (!repo) return <div className="app"><p>불러오는 중…</p></div>;
  return <Main repo={repo} />;
}

function Main({ repo }: { repo: Repo }) {
  const [matches, setMatches] = useState<Match[]>([]);
  const [matchId, setMatchId] = useState<string | null>(() => {
    try { return localStorage.getItem('vto:match'); } catch { return null; }
  });
  const [data, setData] = useState<MatchData | null>(null);
  const [tab, setTab] = useState<Tab>('배부');
  const [msg, setMsg] = useState<string | null>(null);

  const toast = useCallback((m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(null), 2600);
  }, []);

  const refresh = useCallback(async () => {
    const ms = await repo.listMatches();
    setMatches(ms);
    const id = matchId && ms.some((m) => m.id === matchId) ? matchId : ms[0]?.id ?? null;
    if (id !== matchId) setMatchId(id);
    setData(id ? await repo.loadMatch(id) : null);
  }, [repo, matchId]);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    try { if (matchId) localStorage.setItem('vto:match', matchId); } catch { /* 없음 */ }
  }, [matchId]);

  const run = useCallback(async (fn: () => Promise<void>, ok?: string) => {
    try {
      await fn();
      await refresh();
      if (ok) toast(ok);
    } catch (e) {
      toast(e instanceof Error ? e.message : '오류가 발생했습니다');
      await refresh();
    }
  }, [refresh, toast]);

  const newSample = () =>
    run(async () => {
      const m = await repo.createMatch(today(), '가상 경기');
      await repo.addTickets(m.id, parseSeatText(SAMPLE_SEATS, venue).seats, 'INITIAL');
      await repo.addRequests(m.id, SAMPLE_ROSTER);
      setMatchId(m.id);
    }, '가상 경기를 만들었습니다 (가상 명단)');

  if (!data) {
    return (
      <div className="app">
        <div className="card list" style={{ marginTop: 24 }}>
          <h1>배구 응원석 티켓 배부</h1>
          <p className="mute">경기를 만들고 좌석과 명단을 등록한 뒤 배부를 시작하세요.</p>
          <NewMatchForm onCreate={async (d, o) => { const m = await repo.createMatch(d, o); setMatchId(m.id); }} />
          <button className="big" onClick={newSample}>가상 데이터로 체험하기</button>
        </div>
      </div>
    );
  }

  const inv = inventory(data);
  const ctx: Ctx = { venue, repo, data, refresh, toast, run };

  return (
    <div className="app">
      <div className="top">
        <div className="row">
          <select value={data.match.id} onChange={(e) => setMatchId(e.target.value)} aria-label="경기 선택" style={{ flex: '1 1 60%' }}>
            {matches.map((m) => (
              <option key={m.id} value={m.id}>{m.match_date} vs {m.opponent}{m.status === 'CLOSED' ? ' (마감)' : ''}</option>
            ))}
          </select>
          <details style={{ flex: 'none' }}>
            <summary className="small">+ 경기</summary>
            <div className="card list" style={{ position: 'absolute', right: 12, zIndex: 30, width: 290, maxHeight: '70vh', overflowY: 'auto' }}>
              <NewMatchForm onCreate={async (d, o) => { const m = await repo.createMatch(d, o); setMatchId(m.id); }} />
              <button onClick={newSample}>가상 경기 만들기</button>
              <MatchList
                matches={matches}
                onDelete={(id) =>
                  run(async () => {
                    await repo.deleteMatch(id);
                    if (id === matchId) setMatchId(null);
                  }, '경기를 삭제했습니다')
                }
              />
            </div>
          </details>
        </div>
        <div className="strip">
          <div><b>{inv.available}</b><small>배부 가능</small></div>
          <div><b>{inv.allocated}</b><small>배부 완료</small></div>
          <div><b>{inv.expectedPeople}</b><small>미도착 인원</small></div>
          <div className={inv.confirmedShortage ? 'alert' : ''}><b>{inv.confirmedShortage || inv.expectedShortage}</b><small>{inv.confirmedShortage ? '확정 부족' : '예상 부족'}</small></div>
        </div>
      </div>

      {tab === '배부' && <Distribute {...ctx} />}
      {tab === '좌석' && <SeatsTab {...ctx} />}
      {tab === '명단' && <RosterTab key={`${data.match.id}-${data.requests.length}-${data.personnel.length}`} {...ctx} />}
      {tab === '현황' && <StatusTab {...ctx} />}

      {msg && <div className="toast" role="status">{msg}</div>}
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>
    </div>
  );
}

function NewMatchForm({ onCreate }: { onCreate: (date: string, opp: string) => Promise<void> }) {
  const [d, setD] = useState(today());
  const [o, setO] = useState('');
  return (
    <div className="list">
      <input type="date" value={d} onChange={(e) => setD(e.target.value)} aria-label="경기 날짜" />
      <input placeholder="상대 팀" value={o} onChange={(e) => setO(e.target.value)} />
      <button className="primary" disabled={!o} onClick={() => onCreate(d, o)}>새 경기 만들기</button>
    </div>
  );
}

function MatchList({ matches, onDelete }: { matches: Match[]; onDelete: (id: string) => void }) {
  const [armed, setArmed] = useState<string | null>(null);
  return (
    <div className="list">
      <h3 style={{ marginTop: 8 }}>경기 삭제</h3>
      {matches.map((m) => (
        <div key={m.id} className="row" style={{ flexWrap: 'nowrap' }}>
          <span className="small" style={{ flex: '1 1 auto' }}>{m.match_date} vs {m.opponent}</span>
          <button
            className={armed === m.id ? 'danger' : ''}
            style={{ flex: 'none', minHeight: 36, padding: '0 10px', fontSize: 13 }}
            onClick={() => (armed === m.id ? (setArmed(null), onDelete(m.id)) : setArmed(m.id))}
          >
            {armed === m.id ? '삭제 확인' : '삭제'}
          </button>
        </div>
      ))}
      <p className="small mute" style={{ margin: 0 }}>삭제하면 해당 경기의 좌석, 명단, 배부 기록이 모두 지워집니다.</p>
    </div>
  );
}
