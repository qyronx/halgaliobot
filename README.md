# HalGal 디스코드 봇

디스코드 어디서든 `/create 방제목 인원수 [확장모드]`를 입력하면, 봇이 HalGal 비공개 친선방을 미리 만들어 두고 모두가 볼 수 있는 답장을 보내요.

답장에는 다음이 들어가요.
- QR 이미지
- **친선코드 복사** 버튼
- **게임 열기** 링크: 누르면 닉네임만 정하고 바로 그 방으로 들어가요.

명령어를 쓴 사람의 디스코드 유저네임과 같은 닉네임이 들어오면, 봇이 그 사람에게 방장을 넘기고 나가요. 디스코드 로그인으로 들어오면 닉네임이 자동으로 유저네임이 돼요.
- 그 사람이 1시간 안에 오지 않거나 봇의 웹소켓이 끊기면 명령어가 끝나고 답장도 삭제돼요.
- 방장이 오기 전에 방이 다 차면 마지막 입장자를 내보내요. 방장 자리를 비워 두기 위해서예요.
- 명령어 하나에 웹소켓 하나를 써요. 한 사람이 동시에 대기시킬 수 있는 방은 하나예요.

## 24/7 동작 방식 (GitHub Actions)

GitHub Actions 작업은 6시간이 지나면 강제로 종료돼요. 그래서 실행을 이어 붙여서 봇을 계속 돌려요. 자세한 내용은 [src/lifecycle.js](src/lifecycle.js)를 참고하세요.

| 시점 | 하는 일 |
|---|---|
| 0분 | 시작, 명령어 받기 |
| 약 270분 | 다음 실행을 미리 띄움 |
| 약 280분 | 다음 실행이 뜬 게 확인되면 새 명령어는 다음 실행에 맡기고, 이미 연 방(최대 1시간)만 지킴 |
| 방이 다 끝나면 (늦어도 345분) | 깔끔하게 종료 |

- 두 실행은 약 1시간 겹쳐요. 그래서 끊김이 없고, 교대 때문에 방이 잘리지도 않아요.
- 두 실행이 같은 명령어를 동시에 받아도 디스코드는 먼저 응답한 쪽만 받아들여요. 그래서 방이 두 번 만들어지지 않아요.
- 봇이 크래시하면 [scripts/run.sh](scripts/run.sh)가 바로 다시 띄워요.
- 실행이 아예 죽으면 30분마다 도는 예약 실행이 확인해서 다시 띄워요.

## 설정

### 1. 디스코드 개발자 포털 (https://discord.com/developers/applications)
1. 디스코드 로그인에 쓰는 앱을 그대로 쓰거나 새 앱을 만드세요.
2. **Bot** 탭에서 **Reset Token**을 눌러 토큰을 복사하세요. 토큰은 GitHub Secrets에만 넣고 다른 곳에는 절대 두지 마세요.
3. **Installation** 탭에서 아래처럼 설정하세요.
   - Installation Contexts에서 **Guild Install**과 **User Install**을 둘 다 체크하세요.
   - Guild Install의 Scopes는 `applications.commands`와 `bot`이에요. Permissions는 `Send Messages`, `Embed Links`, `Attach Files`예요.
   - User Install의 Scopes는 `applications.commands`예요.
   - 여기서 나온 Install Link로 서버에 봇을 추가하거나 내 계정에 추가하세요. 내 계정에 추가하면 봇이 없는 서버나 DM에서도 명령어를 쓸 수 있어요.

### 2. GitHub 저장소
1. 이 폴더(`halgalbot`)를 새 저장소로 올리세요.
   - **Public 저장소**를 권장해요. Private 저장소의 무료 Actions 시간은 한 달 2,000분인데, 24/7로 돌리려면 한 달에 약 45,000분이 필요해요.
   - Public이어도 Secrets는 공개되지 않아요.
2. **Settings → Secrets and variables → Actions**에서 설정하세요.
   - Secrets: `DISCORD_TOKEN` = 봇 토큰
   - Variables (선택):

     | 이름 | 기본값 |
     |---|---|
     | `GAME_WS_URL` | `wss://halgalio.onrender.com/ws` |
     | `GAME_URL` | `https://qyronx.github.io/halgalio/` |
     | `COMMAND_NAME` | `create` |

3. **Actions** 탭에서 **HalGal Discord Bot**을 고르고 **Run workflow**를 한 번 누르세요. 이후로는 알아서 이어져요.
4. 처음 실행하면 `/create` 명령어가 전역으로 등록돼요. 디스코드에 보이기까지 몇 분 걸릴 수 있어요.

### 3. 게임 페이지
게임 열기 링크는 `GAME_URL?join=<방코드>` 형식이에요. HalGal의 `static/app.js`가 이 링크를 처리해요. 그러니 GitHub Pages 쪽에도 최신 `static/`을 올려 두세요.

## 알아 둘 점
- **버튼으로는 클립보드에 직접 복사할 수 없어요.** 디스코드 제한이에요. 그래서 복사 버튼을 누르면 코드만 담긴 메시지가 나에게만 보여요. 모바일은 꾹 눌러 "텍스트 복사", PC는 드래그해서 복사하면 돼요.
- **답장 삭제가 안 되는 경우가 있어요.** 내 계정에 추가한 앱으로 봇이 없는 서버나 그룹 DM에서 명령어를 썼고, 15분이 지났을 때예요. 디스코드 응답 토큰은 15분 동안만 유효해서, 그 뒤에는 봇이 그 채널에 접근할 수 있어야 삭제할 수 있어요. 봇이 들어가 있는 서버나 봇과의 DM에서는 항상 삭제돼요.
- **Render 무료 서버가 잠들어 있으면 첫 방 생성에 최대 1분쯤 걸려요.** 봇은 100초까지 기다려요.
- **GitHub 정책 관련:** GitHub는 저장소의 소프트웨어와 관계없는 상시 서버 용도로 Actions를 쓰는 것을 약관에서 제한하고 있어요. 계정 제재 위험이 있다는 점을 알고 쓰세요.
- **예약 실행은 꺼질 수 있어요.** Public 저장소에 60일 동안 커밋이 없으면 GitHub가 예약 실행을 끄거든요. 실행 이어 붙이기는 그대로 동작하지만, 안전망이 꺼지니 가끔 커밋하세요.

## 로컬 실행
```bash
npm install
DISCORD_TOKEN=... npm start      # RUN_MINUTES 없이 실행하면 교대 없이 계속 돌아요
```
