import { useState } from 'react';
import { supabase } from '../data/supabaseRepo';

export function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const go = async () => {
    setErr('');
    const { error } = await supabase()!.auth.signInWithPassword({ email, password: pw });
    if (error) setErr('로그인에 실패했습니다. 이메일과 비밀번호를 확인하세요.');
    else onDone();
  };
  return (
    <div className="app">
      <form className="card list" style={{ marginTop: 40 }} onSubmit={(e) => { e.preventDefault(); go(); }}>
        <h1>응원석 티켓 배부</h1>
        <input type="email" autoComplete="username" placeholder="이메일" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input type="password" autoComplete="current-password" placeholder="비밀번호" value={pw} onChange={(e) => setPw(e.target.value)} />
        {err && <p className="err small">{err}</p>}
        <button className="primary big" type="submit">로그인</button>
      </form>
    </div>
  );
}
