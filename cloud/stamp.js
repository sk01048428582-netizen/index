// index.html이 부르는 스크립트 주소에 내용 해시를 붙여, 브라우저가 예전 사본을 쓰지 않게 한다.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, '..');
const page = path.join(root, 'index.html');
let html = fs.readFileSync(page, 'utf8');
['sif-config.js', 'sif-cloud.js'].forEach((f) => {
  const v = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex').slice(0, 8);
  html = html.replace(new RegExp(`src="${f.replace('.', '\\.')}[^"]*"`), `src="${f}?v=${v}"`);
});
fs.writeFileSync(page, html);
