import { useState, type FormEvent } from 'react';
import { api } from './api';

export function OwnerLogin() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function login(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/login', 'POST', { password });
      location.replace(location.pathname === '/login' ? '/app' : location.pathname);
    } catch (e) {
      setError(e instanceof Error ? e.message : '로그인하지 못했어요.');
      setBusy(false);
    }
  }
  return (
    <main className="owner-login">
      <form className="owner-login-form" onSubmit={login}>
        <h1>모아 소유자 로그인</h1>
        <p>이 설치의 공간을 만들고 공유 설정을 관리하세요.</p>
        <label htmlFor="owner-password">소유자 비밀번호</label>
        <input
          autoComplete="current-password"
          autoFocus
          type="password"
          id="owner-password"
          value={password}
          required
          maxLength={128}
          onChange={e => setPassword(e.target.value)}
        />
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <button className="product-button" disabled={busy}>
          {busy ? '확인 중…' : '로그인'}
        </button>
        <a className="text-link" href="/demo">
          예시 일정표 체험하기
        </a>
      </form>
    </main>
  );
}
