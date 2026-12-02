import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <div className="boot-screen" role="alert">
          <h1>화면을 표시하지 못했어요</h1>
          <p>새로고침하면 서버에 저장된 내용을 다시 불러와요.</p>
          <button className="button primary" onClick={() => location.reload()}>
            다시 불러오기
          </button>
        </div>
      );
    return this.props.children;
  }
}
