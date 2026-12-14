// 가상 데이터 (실제 명단 아님). 티켓 수 = 명단 응원석 합계로 맞춘다.
import type { NewRequest } from './types';

export const SAMPLE_SEATS = [
  'C1 4열 4-8',
  'C1 5열 2-14',
  'C1 6열 2-16',
  'C1 7열 13-16',
  'C1 8열 13-16',
  'S02 1열 3-4, 8-9, 13',
  'S02 2열 3-16',
  'S02 3열 1-2, 5-15',
  'S02 4열 8-9, 11-12',
].join('\n');

const r = (name: string, role: string, cheer: number, family: number, note = ''): NewRequest => ({ name, role, cheer, family, note, source: 'ROSTER' });

export const SAMPLE_ROSTER: NewRequest[] = [
  r('감독A', '감독', 9, 0, '5+4 앞자리'),
  r('코치A', '코치', 6, 6, '4+2'),
  r('코치B', '코치', 4, 0),
  r('트레이너A', '트레이너', 2, 0),
  r('분석관A', '분석관', 3, 0),
  r('선수A', '선수', 8, 3, '5+3'),
  r('선수B', '선수', 6, 5, '4+2'),
  r('선수C', '선수', 3, 2),
  r('선수D', '선수', 7, 0, '4+3'),
  r('선수E', '선수', 2, 3),
  r('선수F', '선수', 5, 0),
  r('선수G', '선수', 4, 4, '2+2'),
  r('선수H', '선수', 6, 0),
  r('선수I', '선수', 3, 0),
  r('외국인선수A', '외국인선수', 2, 0),
  r('아시아쿼터A', '아시아쿼터', 2, 1),
  r('선수J', '선수', 5, 0),
];
