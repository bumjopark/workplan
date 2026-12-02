import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowRight, ChevronLeft, ExternalLink, Eye, LoaderCircle, LockKeyhole } from 'lucide-react';
const Planner = lazy(() => import('./Planner'));
import { OwnerLogin } from './OwnerLogin';
const SharedDocument = lazy(() => import('./SharedDocument'));
import { api, ApiError } from './api';
import { Sharing } from './Sharing';
const WorkspaceDashboard = lazy(() => import('./WorkspaceDashboard'));
import { clearSharedRecovery, listenRecoveryReset, setRecoveryUser } from './recoveryStorage';

import type { Session } from './session';

function Brand() {
  return (
    <a className="product-brand" href="/" aria-label="모아 홈">
      <span className="brand-mark">
        <span />
        <span />
        <span />
      </span>
      모아<span className="brand-caption">팀의 흐름을 한눈에</span>
    </a>
  );
}

function Header() {
  return (
    <header className="product-header">
      <Brand />
      <nav aria-label="주요 메뉴">
        <a className="nav-demo" href="/demo">
          직접 체험하기
        </a>
        <a className="product-button small" href="/app">
          내 공간
          <ArrowRight size={15} />
        </a>
      </nav>
    </header>
  );
}

function BoardPage({ workspace, share, session }: { workspace: string; share?: string; session: Session }) {
  const [sharing, setSharing] = useState(false);
  const demo = workspace === 'demo';
  return (
    <div className={`product-board-frame${share ? ' shared-board-frame' : ''}`}>
      {demo && <h1 className="sr-only">모아 체험 공간</h1>}
      <div className={`board-context ${demo ? 'demo-context' : ''}`}>
        <a href={session.user ? '/app' : '/'}>
          <ChevronLeft size={15} />
          {session.user ? '내 공간' : '모아 홈'}
        </a>
        <span>
          {demo ? (
            <>
              <span className="live-dot" />
              나만의 임시 체험 공간
              <span className="context-detail"> · 새로고침하거나 나가면 초기화돼요</span>
            </>
          ) : share ? (
            <>
              <Eye size={15} />
              공유된 일정표
              <span className="context-detail"> · 로그인 없이 볼 수 있어요</span>
            </>
          ) : (
            <>
              <LockKeyhole size={15} />내 워크스페이스
            </>
          )}
        </span>
        <a href={session.user ? '/app' : '/login'}>
          {session.user ? '내 공간' : '소유자 로그인'}
          <ExternalLink size={13} />
        </a>
      </div>
      <Planner
        key={`${session.user?.id ?? ''}:${workspace}:${share ?? ''}`}
        workspaceId={workspace}
        userId={session.user?.id ?? null}
        shareToken={share}
        onShare={() => setSharing(true)}
      />
      {share && (
        <footer className="shared-board-footer">
          <span>모아로 만든 일정표</span>
          <span aria-hidden="true">·</span>
          <a href="/">
            모아 홈 <ArrowRight size={14} />
          </a>
        </footer>
      )}
      {sharing && <Sharing workspace={workspace} close={() => setSharing(false)} />}
    </div>
  );
}

function ServiceApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [shared, setShared] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState('');
  const path = location.pathname;
  const token = path.startsWith('/s/') ? path.slice(3).replace(/\/+$/, '') : undefined;
  useEffect(() => {
    let active = true;
    const bootstrap = token
      ? api<{ id: string; name: string; session: Session }>(`/api/shared/${encodeURIComponent(token)}`).then(
          ({ id, name, session }) => ({ session, workspace: { id, name } }),
        )
      : api<Session>('/api/session').then(session => ({ session, workspace: null }));
    bootstrap
      .then(({ session: next, workspace }) => {
        if (active) {
          setRecoveryUser(next.user?.id ?? null);
          setSession(next);
          setShared(workspace);
        }
      })
      .catch(e => {
        if (active) {
          if (token && e instanceof ApiError && [401, 404].includes(e.status)) clearSharedRecovery(undefined, token);
          setError(e instanceof Error ? e.message : '요청을 처리하지 못했어요. 다시 시도해 주세요.');
        }
      });
    return () => {
      active = false;
    };
  }, [token]);
  if (error)
    return (
      <div className="product-error">
        <Brand />
        <h1>페이지를 열 수 없어요.</h1>
        <p role="alert">{error}</p>
        <a className="product-button" href="/">
          처음으로
          <ArrowRight size={17} />
        </a>
        <button className="text-link" onClick={() => location.reload()}>
          다시 시도
        </button>
      </div>
    );
  if (!session)
    return (
      <div className="product-loading">
        <Brand />
        <LoaderCircle className="spin" size={24} />
        <p>모아를 열고 있어요.</p>
      </div>
    );
  if (['/', '/app', '/login'].includes(path))
    return session.user ? <WorkspaceDashboard user={session.user} header={<Header />} /> : <OwnerLogin />;
  if (token && shared) return <BoardPage workspace={shared.id} share={token} session={session} />;
  if (/^\/workspace\/[^/]+$/.test(path))
    return session.user ? <BoardPage workspace={path.slice(11)} session={session} /> : <OwnerLogin />;
  return (
    <div className="product-error">
      <Brand />
      <h1>페이지를 찾을 수 없어요.</h1>
      <a className="product-button" href="/">
        처음으로
      </a>
    </div>
  );
}

function Routes() {
  useEffect(() => {
    const titles: Record<string, string> = {
      '/': '모아 · 팀의 실행과 계획을 한곳에',
      '/demo': '체험 공간 · 모아',
      '/app': '내 워크스페이스 · 모아',
      '/login': '로그인 · 모아',
    };
    document.title =
      titles[location.pathname] ?? (location.pathname.startsWith('/d/') ? '공유 문서 · 모아' : '워크스페이스 · 모아');
  }, []);
  useEffect(() => {
    const refresh = () => {
      if (location.pathname !== '/demo') location.reload();
    };
    const stop = listenRecoveryReset(refresh);
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) refresh();
    };
    window.addEventListener('pageshow', restored);
    return () => {
      stop();
      window.removeEventListener('pageshow', restored);
    };
  }, []);
  if (/^\/d\/[^/]+\/?$/.test(location.pathname))
    return (
      <Suspense fallback={<p>문서를 불러오고 있어요.</p>}>
        <SharedDocument token={location.pathname.slice(3).replace(/\/+$/, '')} />
      </Suspense>
    );
  if (location.pathname === '/demo') return <BoardPage workspace="demo" session={{ user: null }} />;
  return <ServiceApp />;
}

export default function App() {
  return (
    <Suspense
      fallback={
        <div className="product-loading">
          <p role="status">화면을 불러오고 있어요.</p>
        </div>
      }
    >
      <Routes />
    </Suspense>
  );
}
