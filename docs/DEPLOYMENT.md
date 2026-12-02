# 설치와 운영

한국어 · [English](DEPLOYMENT.en.md)

## 처음 설치하기

1. Linux 또는 macOS에서 Python 3.12(venv 포함), Node.js 22.12 이상과 npm을 준비합니다. 기본 설치에는 PostgreSQL 16의 서버 도구도 필요합니다. `pg_config --bindir`가 출력하는 경로에 `initdb`와 `pg_ctl`이 있는지 확인하세요. 이미 외부 DB를 준비했다면 서버 도구는 생략할 수 있습니다.
2. [README](../README.ko.md)의 복제 명령으로 소스를 받습니다. 프로젝트 루트에서 일반 사용자로 `sh scripts/setup.sh`를 실행하면 Python 가상환경, 프런트엔드 빌드와 소유자 전용 `.env`가 만들어집니다. Python 실행 파일의 이름이 다르면 `PYTHON=python3.12 sh scripts/setup.sh`를 사용하세요.
3. 기본 설정은 같은 컴퓨터에서 쓰는 용도입니다. `npm start`를 실행한 뒤 **http://localhost:8100**에서 로그인하세요. 소유자 비밀번호는 설치 서버의 `.env`에서 확인합니다. 첫 실행 때 전용 DB를 만들며 다음 실행부터 같은 DB를 엽니다.

## 주소와 포트

화면과 API는 한 포트를 사용합니다. 포트를 8090으로 바꾼다면 `MOA_PORT=8090`과 `PUBLIC_SITE_URL=http://localhost:8090`을 함께 설정하고 재시작하세요. 같은 네트워크의 팀원에게 열려면 `MOA_HOST=0.0.0.0`으로 수신하고, 브라우저와 공유 링크에는 팀원이 접근할 수 있는 실제 서버 주소를 사용합니다.

| 환경변수 | 용도 |
| --- | --- |
| `MOA_HOST`, `MOA_PORT` | 수신 주소와 포트. 기본 `127.0.0.1:8100`. LAN 전체 인터페이스는 `0.0.0.0`. |
| `PUBLIC_SITE_URL` | 사용자가 브라우저에 입력할 하나의 주소. 공유 링크 생성, Host·Origin 검사에 사용합니다. 포트가 기본 포트가 아니면 포함합니다. |
| `MOA_OWNER_PASSWORD` | 소유자 로그인용 8~128자. 값을 교체한 후 재시작하면 이전 소유자 세션이 만료됩니다. |
| `AUTH_SECRET` | 세션에 사용하는 32자 이상의 비밀값. 설치 때 생성됩니다. |
| `MOA_ALLOW_HTTP` | 로컬 루프백 이외 주소의 평문 HTTP를 허용하려면 `true`. HTTP에서는 네트워크에 비밀번호와 세션이 평문으로 전달되므로 신뢰하는 LAN에서만 사용하세요. |
| `MOA_TRUSTED_PROXIES` | 전달 헤더를 신뢰할 프록시 IP나 네트워크(쉼표 구분). 기본은 비어 있습니다. |
| `PG_BIN` | 로컬 PostgreSQL 실행 파일 디렉터리. 생략하면 `pg_config --bindir` 값을 사용합니다. |
| `DATABASE_URL` | 외부 PostgreSQL을 사용할 때 지정합니다. 이 경우 실행기가 로컬 DB를 시작하지 않습니다. |

환경변수가 파일보다 우선합니다. 설정 파일을 다른 경로에서 읽으려면 `MOA_ENV_FILE`을 지정하세요. 소유자 비밀번호를 잃어버렸으면 설치 서버에서 `.env`를 열어 새 값을 설정할 수 있습니다. 팀원의 편집 비밀번호는 공간의 ‘공유’에서 변경합니다.

## 도메인과 HTTPS

예를 들어 같은 기기의 Caddy가 HTTPS를 종료하고 모아를 기본 포트로 실행한다면 다음 값을 사용합니다.

```dotenv
MOA_HOST=127.0.0.1
MOA_PORT=8100
PUBLIC_SITE_URL=https://planner.example.com
MOA_TRUSTED_PROXIES=127.0.0.1
```

도메인의 DNS를 서버로 연결하고 Caddyfile에 다음을 추가합니다.

```caddyfile
planner.example.com {
    reverse_proxy 127.0.0.1:8100
}
```

터널을 쓰는 경우에도 원본 대상은 `http://127.0.0.1:8100`입니다. 원본 요청에 실제 공개 `Host`와 `X-Forwarded-Proto: https`가 전달되도록 설정하고, 신뢰 프록시를 실제 연결하는 주소로 제한하세요. 브라우저와 공유 링크 모두 `PUBLIC_SITE_URL`의 주소를 사용합니다.

## 데이터와 백업

기본 PostgreSQL은 설치 디렉터리의 `data/postgres`에 영구 저장하고, 실행 중에 생성한 비공개 Unix 소켓으로만 연결합니다. **동일한 PostgreSQL 메이저 버전을 사용하는 설치**에서는 모아를 정상 종료한 다음 `data/postgres/` 전체와 `.env`를 권한을 보존해 비공개 위치에 백업할 수 있습니다. 복원할 때도 서비스를 종료한 상태에서 복사하고 원래 파일 소유자로 실행하세요. 다른 메이저 버전으로 이전할 때는 PostgreSQL의 논리 백업·복원 절차를 사용합니다.

전용 PostgreSQL이 예기치 않게 중지되면 모아도 오류 상태로 종료됩니다. 자동으로 다시 시작하려면 systemd 같은 서비스 관리자에서 모아의 재시작 정책을 설정하세요(예: `Restart=on-failure`).
여러 PostgreSQL 버전이 설치된 서버에서는 `PG_BIN`을 PostgreSQL 16의 실행 파일 디렉터리(예: `/usr/lib/postgresql/16/bin`)로 고정하세요.

별도 서버를 쓰면 빈 전용 DB와 그 안에서 테이블을 만들 수 있는 사용자를 준비하고 `DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DBNAME`을 지정합니다. 외부 DB의 백업은 PostgreSQL의 `pg_dump`·`pg_restore`를 사용합니다.

일정표 한 개를 옮길 때는 원래 공간의 **일정 → 내보내기 → 일정 전체 데이터 백업**에서 JSON 파일을 내려받으세요. 새 공간의 **일정표 메뉴 → 프로젝트 설정 → 데이터 관리 → 백업 불러오기**에서 이 파일을 선택한 뒤 공유 링크와 편집 비밀번호를 새로 설정하세요. JSON에는 일정 이력과 별도로 저장된 기준선이 들어가지 않습니다.

## 업데이트와 문제 해결

업데이트할 때는 실행 중인 서버를 Ctrl+C로 종료하고 백업한 뒤, 사용할 버전의 코드를 받습니다. 같은 디렉터리에서 `sh scripts/setup.sh`와 `npm start`를 차례로 실행하세요. 기존 `.env`와 `data/postgres/`는 보존됩니다.

| 증상 | 확인할 곳 |
| --- | --- |
| `initdb` 또는 `pg_ctl`을 찾을 수 없음 | PostgreSQL 서버 도구를 설치하고 필요하면 `PG_BIN`에 실제 실행 파일 디렉터리를 지정합니다. |
| 주소가 등록되지 않았다는 메시지 | 브라우저 주소의 프로토콜·호스트·포트와 `PUBLIC_SITE_URL`을 맞춥니다. `localhost`와 `127.0.0.1`도 브라우저에서는 다른 주소입니다. |
| 포트가 사용 중 | 모아의 수신 포트와 공개 주소를 함께 바꾸고, 프록시를 쓴다면 연결 대상 포트도 맞춥니다. |
| 재시작 뒤 확인 | 설정한 공개 주소의 `/api/health`가 HTTP 200과 `"storage":"postgresql"`을 반환하는지 확인합니다. |
