// ④ 최종 확인: 배부 시작 전에 보유 티켓과 요청 수를 맞춰 본다 (DL-052)
import type { Ctx } from './ctx';
import { cheerTarget, familyTarget, inventory } from '../data/selectors';
import { SECTIONS_ORDER } from './steps';

export function Review({ c, go }: { c: Ctx; go: (step: number) => void }) {
  const { data } = c;
  const inv = inventory(data);
  const roster = data.requests.filter((r) => r.source === 'ROSTER');
  const cheerRoster = roster.reduce((a, r) => a + r.cheer_requested, 0);
  const extra = data.requests.reduce((a, r) => a + (r.extra_cheer ?? 0), 0) + data.requests.filter((r) => r.source === 'ONSITE').reduce((a, r) => a + r.cheer_requested, 0);
  const want = data.requests.reduce((a, r) => a + cheerTarget(r), 0);
  const fam = data.requests.reduce((a, r) => a + familyTarget(r), 0);
  const heldReqs = new Set(data.tickets.filter((t) => t.status === 'HELD' && t.held_for).map((t) => t.held_for));
  const have = inv.available + inv.held;
  const diff = have - want;
  const bySec = SECTIONS_ORDER.map((s) => `${s} ${data.tickets.filter((t) => t.section === s).length}`).join(' / ');
  const people = data.personnel.filter((p) => p.active !== false).length;
  const extraReqs = data.requests.filter((r) => (r.extra_cheer ?? 0) > 0 || r.source === 'ONSITE').length;

  const checks = [
    { ok: data.tickets.length > 0, title: `좌석 ${data.tickets.length}석`, sub: data.tickets.length ? bySec : '아직 등록된 좌석이 없습니다', step: 0 },
    { ok: want + fam > 0, title: `명단 ${people}명`, sub: want + fam > 0 ? `응원 ${cheerRoster} / 가족 ${fam}` : '아직 숫자가 없습니다', step: 1 },
    { ok: true, title: `명단 외 추가 요청 ${extraReqs}건`, sub: extra ? `응원 +${extra}` : '없음', step: 2 },
    { ok: true, title: `미리 확보 ${heldReqs.size}명`, sub: inv.held ? `${inv.held}석` : '없음', step: 2 },
  ];

  return (
    <div>
      <h2 className="step-lead">시작 전에 숫자를 맞춰 보세요</h2>
      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12, borderRadius: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <div><div className="small mute">배부할 수 있는 티켓</div><div style={{ fontSize: 34, fontWeight: 800, letterSpacing: -1 }}>{have}</div></div>
          <span style={{ fontSize: 22, color: '#9AA6BA', paddingBottom: 6 }}>{diff === 0 ? '=' : diff > 0 ? '>' : '<'}</span>
          <div style={{ textAlign: 'right' }}><div className="small mute">응원석 요청</div><div style={{ fontSize: 34, fontWeight: 800, letterSpacing: -1 }}>{want}</div></div>
        </div>
        <div>
          <div className="kv"><span>명단 응원석</span><span>{cheerRoster}</span></div>
          <div className="kv"><span>명단 외 추가 요청</span><span>{extra}</span></div>
          <div className="kv"><span>그중 미리 확보</span><span>{inv.held}석 / {heldReqs.size}명</span></div>
          <div className="kv"><span>가족석 (티켓 없음)</span><span>{fam}명</span></div>
        </div>
        {diff === 0 && <div className="banner" style={{ margin: 0, background: '#e6f4ee', color: '#0b6b4c', fontWeight: 700 }}>남는 표 0장, 부족 없음</div>}
        {diff > 0 && <div className="banner info" style={{ margin: 0 }}>표가 {diff}장 남습니다. 마감 때 회수됩니다.</div>}
        {diff < 0 && <div className="banner warn" style={{ margin: 0 }}><b>{-diff}장 부족합니다.</b> 좌석을 더 등록하거나 명단 숫자를 확인하세요.</div>}
      </section>
      <section className="card" style={{ padding: '4px 12px' }}>
        {checks.map((x) => (
          <button key={x.title} className="check-row" onClick={() => go(x.step)}>
            <span className={`dot ${x.ok ? 'ok' : 'no'}`} aria-hidden="true">{x.ok ? '✓' : '!'}</span>
            <span style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: 14, fontWeight: 500 }}>{x.title}</span>
              <span className="small" style={{ color: x.ok ? 'var(--mute)' : 'var(--warn)' }}>{x.sub}</span>
            </span>
            <span className="small" style={{ color: 'var(--brand)' }}>수정</span>
          </button>
        ))}
      </section>
    </div>
  );
}
