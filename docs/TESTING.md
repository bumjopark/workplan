# 개발과 검사

한국어 · [English](TESTING.en.md)

[설치 가이드](DEPLOYMENT.md)의 개발 도구를 준비하고 프로젝트 루트에서 실행합니다. DB를 사용하는 Python 검사와 브라우저 검사는 임시 PostgreSQL을 시작하고 종료할 때 정리합니다. `test:core`는 Node.js와 Python 가상환경만으로 실행할 수 있으며, 실행 중인 DB나 설치된 브라우저가 필요하지 않습니다. 브라우저 검사는 작업 디렉터리의 빌드 결과를 읽습니다. 실행 중인 설치와 분리된 체크아웃에서 검사하세요.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r tests/requirements.lock
npm ci
npx playwright install chromium
npm run format:check
npm run test:release
```

Linux에서 브라우저 시스템 라이브러리도 필요하면 `npx playwright install --with-deps chromium`을 사용합니다. `test:release`는 타입 검사·화면 빌드, Python 검사, 일정 전체 검사, 제품 브라우저 검사 순서로 실행합니다.

푸시와 풀 리퀘스트마다 CI는 포맷·린트 검사, 타입 검사와 빌드, Python 단위 테스트, 14개 파일의 핵심 검사를 실행하고, 제품 브라우저 검사 중에서는 Chromium으로 `selfhost.spec.ts`만 실행합니다.

| 변경한 부분 | 빠르게 확인할 명령 |
| --- | --- |
| 저장·접근 권한·DB | `npm test` |
| 일정 엔진·WBS·공수·엑셀의 계산 규칙 | `npm run test:core` |
| 막대 조작·휴가·화면에 반영된 일정 | `npm run test:schedule` |
| 첫 로그인·공간 생성·삭제 | `npm run test:e2e -- selfhost.spec.ts` |
| 공유 방문자·편집자 | `npm run test:e2e -- workspace-editors.spec.ts` |
| 보관 문서 조회·일정 반영 | `npm run test:e2e -- legacy-documents.spec.ts` |

`test:core`는 일정 전체 검사에도 포함됩니다. 화면을 바꾼 뒤 개별 브라우저 검사를 실행할 때는 먼저 `npm run build`를 실행하세요. 서로 다른 테스트 서버를 함께 띄우려면 검사마다 고유한 `MOA_TEST_PORT`를 지정합니다. 예를 들어 `MOA_TEST_PORT=8210 npm run test:e2e`와 `MOA_TEST_PORT=8211 npm run test:schedule`을 별도 터미널에서 실행합니다.

Firefox·WebKit 제품 검사는 `npx playwright install firefox webkit` 후 `npm run test:compat`로 실행합니다. 일정 조작의 호환성을 추가로 확인하려면 `PLAYWRIGHT_TEST_ENGINE=webkit npm run test:cross`처럼 엔진을 지정하세요. 별도 Chromium 실행 파일은 `PLAYWRIGHT_CHROMIUM_EXECUTABLE`로 지정할 수 있습니다.
