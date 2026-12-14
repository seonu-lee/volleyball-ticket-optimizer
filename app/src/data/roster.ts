// 관계자 명단 읽기: 엑셀/CSV 파일 또는 엑셀에서 복사한 표(탭 구분) 붙여넣기
import * as XLSX from 'xlsx';
import type { NewRequest } from './types';

export interface RosterParse {
  rows: NewRequest[];
  errors: string[];
}

const pick = (header: string[], keys: string[]) => header.findIndex((h) => keys.some((k) => h.replace(/\s/g, '').includes(k)));

export function rowsToRequests(table: (string | number | null | undefined)[][]): RosterParse {
  const errors: string[] = [];
  const hi = table.findIndex((r) => r.some((c) => /이름|성명/.test(String(c ?? ''))));
  if (hi < 0) return { rows: [], errors: ['머리글에 "이름" 또는 "성명" 열이 없습니다'] };
  const header = table[hi].map((c) => String(c ?? ''));
  const iName = pick(header, ['이름', '성명']);
  const iRole = pick(header, ['직책', '구분']);
  const iCheer = pick(header, ['응원석']);
  const iFam = pick(header, ['가족석']);
  const iNote = pick(header, ['비고', '메모']);
  if (iCheer < 0) errors.push('"응원석" 열이 없습니다');
  const rows: NewRequest[] = [];
  table.slice(hi + 1).forEach((r, k) => {
    const name = String(r[iName] ?? '').trim();
    if (!name) return;
    const num = (i: number) => {
      if (i < 0) return 0;
      const v = String(r[i] ?? '').replace(/[^\d]/g, '');
      return v ? Number(v) : 0;
    };
    const cheer = num(iCheer);
    const family = num(iFam);
    if (cheer === 0 && family === 0) return; // 요청 없음
    rows.push({
      name,
      role: iRole >= 0 ? String(r[iRole] ?? '').trim() : '',
      cheer,
      family,
      note: iNote >= 0 ? String(r[iNote] ?? '').trim() : '',
      source: 'ROSTER',
    });
    void k;
  });
  return { rows, errors };
}

export function parsePastedTable(text: string): RosterParse {
  const table = text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => (l.includes('\t') ? l.split('\t') : l.split(',')));
  return rowsToRequests(table);
}

export async function parseRosterFile(file: File): Promise<RosterParse> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const table = XLSX.utils.sheet_to_json<(string | number)[]>(ws, { header: 1, raw: false });
  return rowsToRequests(table);
}

/**
 * 빠른 입력: 한 줄에 한 명, 띄어쓰기 구분
 *   이름 [직책] 응원석 [가족석] [비고...]
 *   예) 선수A 선수 6 4 4+2 / 코치B 코치 4 / 선수C 3 2
 */
export function parseQuickLines(text: string): RosterParse {
  const rows: NewRequest[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const t = raw.trim();
    if (!t) return;
    const tok = t.split(/\s+/);
    const name = tok.shift()!;
    let role = '';
    if (tok.length && !/^\d+$/.test(tok[0])) role = tok.shift()!;
    if (!tok.length || !/^\d+$/.test(tok[0])) {
      errors.push(`${i + 1}줄: 응원석 숫자 누락 (${t})`);
      return;
    }
    const cheer = Number(tok.shift());
    const family = tok.length && /^\d+$/.test(tok[0]) ? Number(tok.shift()) : 0;
    const note = tok.join(' ');
    if (cheer === 0 && family === 0) {
      errors.push(`${i + 1}줄: 응원석과 가족석이 모두 0 (${t})`);
      return;
    }
    rows.push({ name, role, cheer, family, note, source: 'ROSTER' });
  });
  return { rows, errors };
}
