// 사용법 (오른쪽 위 책 아이콘): 단계별 장으로 넘기는 카드. 화면 그림 + 누르는 곳 + 설명 3줄 (DL-052)
import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

type Blk = { h: number; kind?: 'dark' | 'soft' | 'bar' | 'seats' | 'warn'; w?: string };
interface Chapter {
  chip: string;
  title: string;
  art: Blk[];
  tap: { x: string; y: string };
  how: [string, string][];
}

const CHAPTERS: Chapter[] = [
  {
    chip: '1 좌석',
    title: '받은 좌석 등록하기',
    art: [{ h: 9, kind: 'bar', w: '60%' }, { h: 26, kind: 'soft' }, { h: 120, kind: 'seats' }, { h: 34, kind: 'dark' }],
    tap: { x: '62%', y: '52%' },
    how: [
      ['구역을 고르고 쓸기', 'C1 / S01 / S02 중 받은 구역을 고르고, 배치도에서 받은 좌석을 손가락으로 쓸어 선택합니다.'],
      ['번호 확인', '오른쪽 끝이 1번입니다. 누르고 있는 칸의 위치가 위에 "C1 5열 7번"처럼 보입니다.'],
      ['등록하고 다음', '아래 버튼을 누르면 등록되고 명단 단계로 넘어갑니다. 텍스트로 "C1 5열 1-11"처럼 넣어도 됩니다.'],
    ],
  },
  {
    chip: '2 명단 사진',
    title: '명단 사진으로 채우기',
    art: [{ h: 9, kind: 'bar', w: '50%' }, { h: 48, kind: 'soft' }, { h: 18 }, { h: 18 }, { h: 18 }, { h: 18, kind: 'warn' }, { h: 18 }],
    tap: { x: '72%', y: '24%' },
    how: [
      ['명단을 책상에 놓고 찍기', 'TOTAL 칸까지 다 나오게 위에서 정면으로 찍습니다. 이미 찍었다면 갤러리에서 고르세요.'],
      ['네 모서리 맞추기', '1번 줄 왼쪽 위, TOTAL 오른쪽 위와 아래, 마지막 줄 왼쪽 아래에 점을 옮깁니다.'],
      ['주황색 칸만 확인', '자신 없는 숫자는 주황색으로 표시됩니다. 사진 조각과 비교해 고치면 끝입니다.'],
    ],
  },
  {
    chip: '3 미리 확보',
    title: '먼저 연락받은 자리 잡아 두기',
    art: [{ h: 9, kind: 'bar', w: '70%' }, { h: 40 }, { h: 40 }, { h: 90, kind: 'seats' }, { h: 34, kind: 'dark' }],
    tap: { x: '50%', y: '84%' },
    how: [
      ['사람 고르기', '미리 확보 단계에서 이름을 누릅니다. 따로 앉아야 하면 "+ 일행 나누기"로 4, 2처럼 나눕니다.'],
      ['추천받아 확보', '연석 추천에서 후보를 고르고 "미리 확보"를 누릅니다. 배치도에서 직접 골라도 됩니다.'],
      ['도착하면 그대로 배부', '배부 중에 그 사람을 열고 "확보 좌석 그대로 배부"를 누르면 끝입니다.'],
    ],
  },
  {
    chip: '4 배부',
    title: '도착한 사람에게 배부하기',
    art: [{ h: 40, kind: 'dark' }, { h: 26, kind: 'soft' }, { h: 34 }, { h: 34 }, { h: 34 }, { h: 34 }],
    tap: { x: '40%', y: '46%' },
    how: [
      ['이름 찾기', '위 숫자는 남은 표 / 아직 못 받은 인원 / 부족입니다. 이름으로 찾아 누르면 아래에서 시트가 올라옵니다.'],
      ['인원 넣고 추천', '실제 온 인원을 넣고 연석 추천을 누릅니다. 추천 1번이 아직 안 온 일행 자리까지 고려한 자리입니다.'],
      ['확정', '"배부 확정"을 누르면 좌석이 기록되고, 다 받은 사람은 목록 맨 아래로 내려갑니다.'],
    ],
  },
  {
    chip: '5 추가 방문',
    title: '나중에 더 온 사람 / 추가 요청',
    art: [{ h: 30 }, { h: 46, kind: 'soft' }, { h: 34, kind: 'dark' }, { h: 26 }, { h: 26 }],
    tap: { x: '50%', y: '42%' },
    how: [
      ['+ 추가 방문', '이미 받은 사람 일행이 따로 오면 "+ 추가 방문"으로 인원을 넣고 자리 위치(아무 데나 / 옆으로 / 떨어진 자리로)를 고릅니다.'],
      ['명단 외 추가 요청', '관계자가 응원석을 더 요청하면 "+ 명단 외 추가 요청"으로 남깁니다. 같은 줄에서 함께 배부됩니다.'],
      ['가족석', '가족석은 티켓이 없어 +1~+4로 입장 인원만 누릅니다. 명단보다 많아도 바로 입력해도 됩니다.'],
    ],
  },
  {
    chip: '6 마감',
    title: '2세트 종료, 회수하고 마감',
    art: [{ h: 9, kind: 'bar', w: '60%' }, { h: 46, kind: 'warn' }, { h: 60 }, { h: 40, kind: 'soft' }, { h: 34, kind: 'dark' }],
    tap: { x: '50%', y: '88%' },
    how: [
      ['경고 먼저 확인', '도착했는데 좌석을 못 받은 사람이 있으면 위에 표시됩니다. 실제로 줬다면 먼저 배부를 기록하세요.'],
      ['실물 잔여 입력', '손에 남은 티켓 수를 넣으면 앱 기록과 비교해 재고가 맞는지 남깁니다.'],
      ['잘못 마감했다면', '마감 화면의 "마감 취소"로 되돌린 뒤 빠진 배부를 기록하고 다시 마감합니다.'],
    ],
  },
];

export function Guide({ start, onClose, onDemo }: { start: number; onClose: () => void; onDemo?: () => void }) {
  const [i, setI] = useState(Math.min(Math.max(start, 0), CHAPTERS.length - 1));
  const [dir, setDir] = useState(1);
  const reduce = useReducedMotion();
  const ch = CHAPTERS[i];
  const go = (n: number) => {
    if (n < 0 || n >= CHAPTERS.length) return;
    setDir(n > i ? 1 : -1);
    setI(n);
  };
  const off = reduce ? 0 : 40;

  return (
    <motion.div className="guide" role="dialog" aria-modal="true" aria-label="사용법" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 16px 8px 20px' }}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span className="small mute">사용법 {i + 1} / {CHAPTERS.length}</span>
          <strong style={{ fontSize: 18 }}>{ch.title}</strong>
        </div>
        <button className="icon-btn plain" aria-label="닫기" onClick={onClose} style={{ background: 'var(--bg)' }}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1B2B4B" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>
      <div className="guide-chips">
        {CHAPTERS.map((c, k) => (
          <button key={c.chip} aria-current={k === i} onClick={() => go(k)}>{c.chip}</button>
        ))}
      </div>
      <div className="guide-body">
        <AnimatePresence mode="wait" custom={dir}>
          <motion.div
            key={i}
            initial={{ opacity: 0, x: dir * off }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -dir * off }}
            transition={{ duration: 0.22 }}
            drag={reduce ? false : 'x'}
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.3}
            onDragEnd={(_, info) => { if (info.offset.x < -60) go(i + 1); else if (info.offset.x > 60) go(i - 1); }}
          >
            <section className="guide-art" aria-label="화면 예시">
              <div className="phone">
                {ch.art.map((b, k) => (
                  <div
                    key={k}
                    style={{
                      height: b.h,
                      width: b.w ?? '100%',
                      borderRadius: 8,
                      background: b.kind === 'dark' ? '#1B2B4B' : b.kind === 'soft' ? '#EEF1F6' : b.kind === 'bar' ? '#E6E9EF' : b.kind === 'warn' ? '#FFF4EA' : '#fff',
                      border: b.kind === 'warn' ? '1px solid #E3842F' : b.kind ? 0 : '1px solid #E6E9EF',
                      backgroundImage: b.kind === 'seats' ? 'radial-gradient(#C9D6EE 55%, transparent 56%)' : undefined,
                      backgroundSize: b.kind === 'seats' ? '14px 14px' : undefined,
                    }}
                  />
                ))}
                <motion.span
                  className="tap"
                  style={{ left: ch.tap.x, top: ch.tap.y }}
                  animate={reduce ? undefined : { scale: [1, 1.5, 1], opacity: [1, 0.5, 1] }}
                  transition={{ duration: 1.4, repeat: Infinity }}
                />
              </div>
            </section>
            <ol className="how">
              {ch.how.map(([t, d], k) => (
                <li key={t}>
                  <span className="n">{k + 1}</span>
                  <div><strong>{t}</strong><span>{d}</span></div>
                </li>
              ))}
            </ol>
          </motion.div>
        </AnimatePresence>
      </div>
      <footer style={{ padding: '12px 16px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="dots" aria-hidden="true">{CHAPTERS.map((_, k) => <i key={k} className={k === i ? 'on' : ''} />)}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
          <button className="btn-ghost" onClick={() => go(i - 1)} disabled={i === 0}>이전</button>
          {i < CHAPTERS.length - 1 ? (
            <button className="btn-primary" onClick={() => go(i + 1)}>다음: {CHAPTERS[i + 1].chip.replace(/^\d+ /, '')}</button>
          ) : (
            <button className="btn-primary" onClick={onClose}>시작하기</button>
          )}
        </div>
        {onDemo && <button onClick={onDemo} style={{ border: 0, background: 'transparent', color: '#B4530A', fontWeight: 700 }}>체험 모드에서 직접 해보기</button>}
      </footer>
    </motion.div>
  );
}
