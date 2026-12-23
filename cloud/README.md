# 실시간 공유 설정

`../sif-config.js`에 Firebase 설정을 넣으면 공장과 본부가 같은 데이터를 실시간으로 봅니다. 값이 `null`이면 기존처럼 각 브라우저에만 저장됩니다.

- `firestore.rules`: 접근 규칙. Firebase 콘솔의 Firestore 규칙 탭에 게시합니다. **게시 전에는 실제 데이터를 올리지 마세요.**
- 계정 9개: `hq@sif.local`, `sunchang@`, `cheonan@`, `osan@`, `giheung@`, `gunsan@`, `danyang@`, `gumi@`, `icheon@sif.local`. 규칙이 이메일로 소속을 판단하므로, 로그인을 켠 직후 9개를 모두 만들어야 다른 사람이 먼저 가입할 수 없습니다.
- 비밀번호를 잊으면 Firebase 콘솔에서 해당 계정을 지우고 같은 이메일로 다시 만듭니다. 6자 미만 비밀번호는 뒤에 `-sif`를 붙여 넣습니다(예: `abcd` → `abcd-sif`). 화면에서는 `abcd`만 입력하면 됩니다.
- `sif-cloud.src.js`나 `sif-state.js`를 고친 뒤에는 `npm install && npm run build`로 `../sif-cloud.js`를 다시 만듭니다.
- `sif-config.js`를 고친 뒤에도 `npm run build`를 실행하세요. `index.html`의 스크립트 주소가 바뀌어 접속자가 바로 새 버전을 받습니다.
