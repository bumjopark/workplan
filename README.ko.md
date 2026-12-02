# 모아 (Moa)

한국어 · [English](README.md)

모아는 팀의 일정·WBS·인력 배치와 월별 공수를 한 프로젝트에서 관리하는 한국어 웹 앱입니다. 직접 설치해 팀원들과 일정표를 공유하고, 엑셀로 가져오거나 내보낼 수 있습니다.

**[설치 없이 데모 체험하기 →](https://moa.coco-ai.shop/demo)** · [설치된 모아의 첫 화면](https://moa.coco-ai.shop/)

데모에서 일정 막대를 옮기거나, ‘일정 조정’으로 여러 사람의 일정을 함께 미뤄 보세요. 변경은 내 브라우저 탭에만 남고 새로고침하면 처음 예시로 돌아옵니다.

## 실제 사용 영상

https://github.com/user-attachments/assets/4125ed3b-665b-4823-a003-aa1ecdfaaf7b

구간 바로 보기: [00:53 WBS에서 산출물과 완료 기준 작성](https://moa.coco-ai.shop/media/moa-tour-0c7597df5da2.mp4#t=53) · [01:28 투입률 조정과 월별 M/M 확인](https://moa.coco-ai.shop/media/moa-tour-0c7597df5da2.mp4#t=88)

## 내 컴퓨터에서 시작하기

Linux 또는 macOS에 **Python 3.12**, **Node.js 22.12 이상**과 npm, **PostgreSQL 16 서버 도구**를 설치하세요. `python3 -m venv`, `pg_config --bindir`와 해당 디렉터리의 `initdb`·`pg_ctl`을 사용할 수 있어야 합니다. 일반 사용자 계정으로 다음 명령을 실행합니다. 이미 복제했다면 프로젝트 디렉터리에서 설치 단계부터 시작하세요.

```sh
git clone https://github.com/bumjopark/workplan.git
cd workplan
sh scripts/setup.sh
npm start
```

**http://localhost:8100**을 열고 설치 과정에서 만든 `.env`의 `MOA_OWNER_PASSWORD`로 로그인합니다. **첫 워크스페이스**에 이름을 적고 **워크스페이스 만들기**를 누르세요. 공간을 더 만들 때는 **워크스페이스 추가**를 사용합니다. 비밀번호는 설치마다 무작위로 생성하며 기존 `.env`가 있으면 보존합니다.

서버를 끌 때는 실행한 터미널에서 Ctrl+C를 누릅니다. 다시 `npm start`하면 같은 공간이 열립니다. 기본 데이터 위치는 `data/postgres/`입니다.

## 팀원과 사용하기

| 원하는 사용 방식 | 설정 |
| --- | --- |
| 혼자 사용 | 기본값 그대로 실행 |
| 같은 네트워크에서 사용 | `.env`에서 `MOA_HOST=0.0.0.0`, `PUBLIC_SITE_URL=http://192.168.1.20:8100`, `MOA_ALLOW_HTTP=true`. 예시 IP는 서버의 실제 내부 IP로 바꾸세요. |
| 자체 도메인 사용 | HTTPS 리버스 프록시 또는 터널을 연결하고 `PUBLIC_SITE_URL`을 실제 HTTPS 주소로 지정합니다. [설치와 운영](docs/DEPLOYMENT.md)에 예가 있습니다. |

설정을 바꾸면 서버를 재시작합니다. **공유 링크**를 받은 사람은 그 공간을 조회할 수 있습니다. 편집할 팀원에게만 공간별 **편집 비밀번호**를 별도로 전달하세요. 공간 생성·삭제와 공유 관리는 설치 소유자가 맡습니다.

[사용 안내](docs/USAGE.md) · [설치와 운영](docs/DEPLOYMENT.md) · [구조](docs/ARCHITECTURE.md) · [개발·검사](docs/TESTING.md)

## 라이선스

모아 소스 코드는 [MIT](LICENSE)로 배포합니다. IBM Plex Sans KR에는 [SIL Open Font License](public/licenses/IBM-Plex-Sans-KR.txt), 비밀번호 목록에는 [원 저작자의 MIT 고지](server/common_passwords.LICENSE)가 적용됩니다. 빌드 시 브라우저 번들의 의존성 라이선스도 `dist/licenses/dependencies.md`에 생성됩니다.
