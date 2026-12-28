import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { DEFAULT_VENUE } from './engine/venue';
import { parseSeatText } from './engine/parser';
import { LocalRepo, type Repo } from './data/repo';
import { getRepo } from './data/supabaseRepo';
import type { Match, MatchData } from './data/types';
import { cheerTarget, inventory } from './data/selectors';
import { SAMPLE_ROSTER, SAMPLE_SEATS } from './data/sample';
import type { Ctx } from './ui/ctx';
import { Distribute } from './ui/Distribute';
import { SeatsTab } from './ui/SeatsTab';
import { RosterTab } from './ui/RosterTab';
import { StatusTab } from './ui/StatusTab';
import { Review } from './ui/Review';
import { Guide } from './ui/Guide';
import { Login } from './ui/Login';
import { STEPS, STEP_TITLES, deriveStep, doneSteps, saveStep, savedStep } from './ui/steps';

const venue = DEFAULT_VENUE;
const DEMO_KEY = 'vto:demo-db';
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 저장소 없음 */ } },
  del: (k: string) => { try { localStorage.removeItem(k); } catch { /* 저장소 없음 */ } },
};
const fmtDate = (d: string) => {
  const [, m, day] = d.split('-');
  const w = '일월화수목금토'[new Date(d).getDay()];
  return `${Number(m)}.${day} (${w})`;
};

const BookIcon = () => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1B2B4B" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z" /><path d="M4 5.5v16" /><path d="M8 7h8M8 11h6" /></svg>
);
const Chevron = ({ left }: { left?: boolean }) => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d={left ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} /></svg>
);

export default function App() {
  const [demo, setDemo] = useState(() => ls.get('vto:demo') === '1');
  const [real, setReal] = useState<Repo | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  // 체험 모드 저장소는 실제 저장소와 따로 만든다. 모드를 바꾸는 순간 다른 저장소가 섞이지 않게 같은 렌더에서 고른다 (DL-052)
  const demoRepo = useMemo(() => (demo ? new LocalRepo(DEMO_KEY) : null), [demo]);
  useEffect(() => {
    getRepo()
      .then((r) => (r === 'login' ? setNeedLogin(true) : setReal(r ?? new LocalRepo())))
      .catch(() => setReal(new LocalRepo()));
  }, []);
  const toggleDemo = (on: boolean) => {
    if (on) ls.set('vto:demo', '1');
    else ls.del('vto:demo');
    setDemo(on);
  };
  const repo = demo ? demoRepo : real;
  if (needLogin && !demo) return <Login onDone={() => getRepo().then((r) => { if (r && r !== 'login') { setReal(r); setNeedLogin(false); } })} />;
  if (!repo) return <div className="app"><p>불러오는 중…</p></div>;
  return <Main key={demo ? 'demo' : 'real'} repo={repo} demo={demo} setDemo={toggleDemo} />;
}

function Main({ repo, demo, setDemo }: { repo: Repo; demo: boolean; setDemo: (on: boolean) => void }) {
  const [matches, setMatches] = useState<Match[]>([]);
  const [matchId, setMatchId] = useState<string | null>(() => ls.get(demo ? 'vto:demo-match' : 'vto:match'));
  const [view, setView] = useState<'home' | 'match'>('home');
  const [data, setData] = useState<MatchData | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [guide, setGuide] = useState<number | null>(() => (ls.get('vto:guideSeen') ? null : 0));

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
  useEffect(() => { if (matchId) ls.set(demo ? 'vto:demo-match' : 'vto:match', matchId); }, [matchId, demo]);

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

  // 체험 모드: 처음 들어오면 가상 경기(좌석 + 가상 명단)를 만들어 둔다
  useEffect(() => {
    if (!demo) return;
    repo.listMatches().then(async (ms) => {
      if (ms.length) return;
      const m = await repo.createMatch(today(), '체험 경기');
      await repo.addTickets(m.id, parseSeatText(SAMPLE_SEATS, venue).seats, 'INITIAL');
      await repo.addRequests(m.id, SAMPLE_ROSTER);
      setMatchId(m.id);
      await refresh();
    });
  }, [demo, repo, refresh]);

  const closeGuide = () => { ls.set('vto:guideSeen', '1'); setGuide(null); };
  const open = (id: string) => { setMatchId(id); setView('match'); };

  const body =
    view === 'match' && data ? (
      <MatchView
        key={data.match.id}
        ctx={{ venue, repo, data, refresh, toast, run }}
        demo={demo}
        home={() => setView('home')}
        guide={(n) => setGuide(n)}
        onDelete={() =>
          run(async () => {
            await repo.deleteMatch(data.match.id);
            setMatchId(null);
            setView('home');
          }, '경기를 삭제했습니다')
        }
      />
    ) : (
      <Home
        matches={matches}
        current={data}
        demo={demo}
        open={open}
        guide={() => setGuide(0)}
        create={(d, o) => run(async () => { const m = await repo.createMatch(d, o); open(m.id); }, '경기를 만들었습니다')}
        setDemo={setDemo}
      />
    );

  return (
    <div className="app">
      {demo && (
        <div className="demo-banner" role="status">
          <span><b>체험 모드</b> / 실제 기록에 남지 않습니다</span>
          <button onClick={() => setDemo(false)}>나가기</button>
        </div>
      )}
      {body}
      <AnimatePresence>{msg && <motion.div className="toast" role="status" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{msg}</motion.div>}</AnimatePresence>
      <AnimatePresence>
        {guide !== null && <Guide key="guide" start={guide} onClose={closeGuide} onDemo={demo ? undefined : () => { closeGuide(); setDemo(true); }} />}
      </AnimatePresence>
    </div>
  );
}

function Home({ matches, current, demo, open, guide, create, setDemo }: {
  matches: Match[]; current: MatchData | null; demo: boolean; open: (id: string) => void; guide: () => void;
  create: (date: string, opp: string) => void; setDemo: (on: boolean) => void;
}) {
  const [addingRaw, setAdding] = useState(false);
  const adding = addingRaw || matches.length === 0;
  const [d, setD] = useState(today());
  const [o, setO] = useState('');
  const live = current && current.match.status !== 'CLOSED' ? current : null;
  const step = live ? savedStep(live.match.id) ?? deriveStep(live) : 0;
  const inv = live ? inventory(live) : null;
  const want = live ? live.requests.reduce((a, r) => a + cheerTarget(r), 0) : 0;
  const others = matches.filter((m) => m.id !== live?.match.id);

  return (
    <div>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '20px 0 8px' }}>
        <div><div className="small mute">관계자 응원석</div><h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: -0.5 }}>배부 도우미</h1></div>
        <button className="icon-btn" aria-label="사용법 보기" onClick={guide}><BookIcon /></button>
      </header>

      {live && inv && (
        <motion.section className="home-hero" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="pill">{live.match.match_date === today() ? '오늘 경기' : '진행 중인 경기'}</span>
            <span className="small" style={{ color: '#C9D2E3' }}>{fmtDate(live.match.match_date)}</span>
          </div>
          <h2 style={{ margin: 0, fontSize: 22 }}>vs {live.match.opponent}</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="small" style={{ display: 'flex', justifyContent: 'space-between', color: '#C9D2E3' }}>
              <span>{step < 4 ? `준비 ${step} / 4 단계` : step === 4 ? '배부 중' : '마감'}</span><span>다음: {STEP_TITLES[step]}</span>
            </div>
            <div className="bars" aria-hidden="true">{STEPS.map((_, i) => <i key={i} className={i < step ? 'on' : i === step ? 'cur' : ''} />)}</div>
          </div>
          <div className="stats">
            <div><b>{inv.total}</b><small>보유 티켓</small></div>
            <div><b>{live.personnel.filter((p) => p.active !== false).length}명</b><small>명단</small></div>
            <div><b>{want}</b><small>응원석 요청</small></div>
          </div>
          <button className="go" onClick={() => open(live.match.id)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            이어서 하기: {STEP_TITLES[step]} <Chevron />
          </button>
        </motion.section>
      )}

      {adding ? (
        <section className="card list">
          <h3 style={{ margin: 0 }}>새 경기</h3>
          <input type="date" value={d} onChange={(e) => setD(e.target.value)} aria-label="경기 날짜" />
          <input placeholder="상대 팀" value={o} onChange={(e) => setO(e.target.value)} aria-label="상대 팀" />
          <div className="row">
            {matches.length > 0 && <button onClick={() => setAdding(false)}>닫기</button>}
            <button className="primary" disabled={!o} onClick={() => create(d, o)}>만들고 좌석 등록 시작</button>
          </div>
        </section>
      ) : (
        <button className="big" onClick={() => setAdding(true)} style={{ marginTop: 14, borderStyle: 'dashed', borderColor: '#B9C1CF', justifyContent: 'flex-start', display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ width: 32, height: 32, borderRadius: 10, background: 'var(--soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>+</span>새 경기 만들기
        </button>
      )}

      {others.length > 0 && (
        <section style={{ marginTop: 16 }}>
          <h3 className="small mute" style={{ fontWeight: 500 }}>지난 경기</h3>
          <div className="card" style={{ padding: 0, overflow: 'hidden', marginTop: 4 }}>
            {others.map((m) => (
              <button key={m.id} className="check-row" style={{ padding: '14px 16px' }} onClick={() => open(m.id)}>
                <span style={{ flex: 1 }}>{fmtDate(m.match_date)} vs {m.opponent}</span>
                <span className="chip" style={m.status === 'CLOSED' ? { background: '#e6f4ee', color: '#0b6b4c' } : undefined}>{m.status === 'CLOSED' ? '마감' : '진행 중'}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {!demo && (
        <section className="card" style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginTop: 16 }}>
          <span aria-hidden="true" style={{ width: 36, height: 36, flex: 'none', borderRadius: 10, background: '#FFF3E8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#B4530A" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 3c3 3 3 15 0 18M3 12h18" /></svg>
          </span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
            <strong>체험 모드로 연습하기</strong>
            <span className="small mute">가상 경기로 처음부터 끝까지 해볼 수 있습니다. 이 폰에만 저장되고 실제 기록에는 남지 않습니다.</span>
            <button onClick={() => setDemo(true)} style={{ alignSelf: 'flex-start', border: 0, padding: 0, minHeight: 32, background: 'transparent', color: '#B4530A', fontWeight: 700 }}>체험 시작</button>
          </div>
        </section>
      )}
    </div>
  );
}

function MatchView({ ctx, demo, home, guide, onDelete }: { ctx: Ctx; demo: boolean; home: () => void; guide: (n: number) => void; onDelete: () => void }) {
  const { data } = ctx;
  const id = data.match.id;
  const [step, setStepRaw] = useState(() => savedStep(id) ?? deriveStep(data));
  const [dir, setDir] = useState(1);
  const [menu, setMenu] = useState(false);
  const [armed, setArmed] = useState(false);
  const reduce = useReducedMotion();
  const closed = data.match.status === 'CLOSED';
  const go = (n: number) => {
    setDir(n >= step ? 1 : -1);
    setStepRaw(n);
    saveStep(id, n);
    window.scrollTo({ top: 0 });
  };
  // 마감하면 마감 단계로
  useEffect(() => { if (closed && step !== 5) go(5); }, [closed]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = doneSteps(data, step);
  const inv = inventory(data);

  const leads: [string, string][] = [
    ['받은 티켓 좌석을 등록하세요', '배치도에서 손가락으로 쓸면 여러 석이 한 번에 선택됩니다.'],
    ['오늘 받은 명단 숫자를 넣으세요', '명단 사진으로 채우면 숫자를 한 번에 넣을 수 있습니다.'],
    ['미리 잡아 둘 자리가 있나요?', '먼저 자리를 잡아 두면 다른 사람에게 추천되지 않습니다. 없으면 건너뛰세요.'],
    ['', ''],
    ['', ''],
    ['', ''],
  ];

  const page = (() => {
    switch (step) {
      case 0: return <SeatsTab {...ctx} />;
      case 1: return <RosterTab key={`${id}-${data.requests.length}-${data.personnel.length}`} {...ctx} />;
      case 2: return <Distribute {...ctx} mode="hold" />;
      case 3: return <Review c={ctx} go={go} />;
      case 4: return <Distribute {...ctx} />;
      default: return <StatusTab {...ctx} />;
    }
  })();

  const foot = (() => {
    switch (step) {
      case 0: return <button className="btn-primary" onClick={() => go(1)}>{inv.total ? `${inv.total}석 등록됨 / 다음: 명단` : '좌석 없이 다음: 명단'}</button>;
      case 1: return <button className="btn-primary" onClick={() => go(2)}>다음: 미리 확보</button>;
      case 2: return (<><button className="btn-ghost" onClick={() => go(3)}>건너뛰기</button><button className="btn-primary grow2" onClick={() => go(3)}>다음: 최종 확인</button></>);
      case 3: return <button className="btn-primary" onClick={() => go(4)}>배부 시작</button>;
      case 4: return <button className="btn-ghost" onClick={() => go(5)}>2세트가 끝나면: 마감하고 회수</button>;
      default: return closed ? <button className="btn-primary" onClick={home}>홈으로</button> : <button className="btn-ghost" onClick={() => go(4)}>배부로 돌아가기</button>;
    }
  })();

  return (
    <div>
      <div className="hdr">
        <div className="hdr-row" style={{ position: 'relative' }}>
          <button className="icon-btn plain" aria-label="홈으로" onClick={home} style={{ color: 'var(--brand)' }}><Chevron left /></button>
          <div className="hdr-title">
            <small>{fmtDate(data.match.match_date)} vs {data.match.opponent}{demo ? ' (체험)' : ''}</small>
            <strong>{STEP_TITLES[step]}{step === 4 && <span aria-hidden="true" style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 99, background: 'var(--ok)', marginLeft: 6, verticalAlign: 2 }} />}{step === 2 && <span className="small mute" style={{ fontWeight: 400 }}> (선택)</span>}</strong>
          </div>
          <button className="icon-btn" aria-label="사용법 보기" onClick={() => guide(step === 0 ? 0 : step === 1 ? 1 : step === 2 ? 2 : step === 5 ? 5 : 3)}><BookIcon /></button>
          <button className="icon-btn" aria-label="더보기" aria-expanded={menu} onClick={() => { setMenu(!menu); setArmed(false); }}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="#1B2B4B"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
          </button>
          <AnimatePresence>
            {menu && (
              <motion.div className="menu-pop" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
                <button onClick={() => { setMenu(false); go(1); }}>명단 수정</button>
                <button onClick={() => { setMenu(false); go(0); }}>좌석 추가 / 추가발권 등록</button>
                <button onClick={() => { setMenu(false); go(2); }}>미리 확보</button>
                <button onClick={() => { setMenu(false); go(5); }}>현황 / 엑셀 내보내기</button>
                <button className={armed ? 'danger' : ''} onClick={() => (armed ? (setMenu(false), onDelete()) : setArmed(true))}>{armed ? '한 번 더 누르면 경기 삭제' : '경기 삭제'}</button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <nav className="stepper" aria-label="진행 단계">
          {STEPS.map((s, i) => (
            <button key={s} className={done[i] ? 'done' : ''} aria-current={i === step ? 'step' : undefined} onClick={() => go(i)}>
              <i />{s}
            </button>
          ))}
        </nav>
      </div>

      <AnimatePresence mode="wait" initial={false} custom={dir}>
        <motion.div
          key={step}
          initial={{ opacity: 0, x: reduce ? 0 : dir * 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: reduce ? 0 : -dir * 24 }}
          transition={{ duration: 0.18 }}
        >
          {leads[step][0] && <h2 className="step-lead">{leads[step][0]}</h2>}
          {leads[step][1] && <p className="step-sub">{leads[step][1]}</p>}
          {page}
        </motion.div>
      </AnimatePresence>

      <div className="footbar"><div className="footbar-in">{foot}</div></div>
    </div>
  );
}
