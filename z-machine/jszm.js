genPrint: function*(text) {
  var x=this.get(16);
  if(x!=this.savedFlags){
    this.savedFlags=x;
    yield*this.highlight(!!(x&2));
  }
  yield*this.print(text,!!(x&1));
},
```[cite: 11]

### 起きていること
`genPrint` はジェネレータ関数（`function*`）で、最後に **`yield* this.print(text, !!(x&1));`** を呼んでいます[cite: 11]。
つまりこの `jszm.js` では、**`this.print` 自体もジェネレータ関数（`function*`）である前提**で作られています[cite: 11]。
ところが、テスト側で `vm.print = function (text) { appendText(text); }` と**通常の関数**を代入していたため、`yield*` がエラーになっていました[cite: 10, 11]。

（同様に `this.highlight` も `yield*` で呼ばれているので、もし `x!=this.savedFlags` の分岐に入った場合は `vm.highlight` も必要になる可能性があります[cite: 11]。）

---

### 修正したテスト用 HTML（`zvm_test.html`）

`vm.print` をジェネレータ関数 `function* (text, bold)` に変更（＋念のため `vm.highlight` も追加）した全文です。これで動かしてみてください！

```html
<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>JSZM Minimal Test</title>
<style>
  :root {
    --bg: #111111;
    --surface: #1a1a1a;
    --border: #3a3a3a;
    --text: #ededed;
    --muted: #999999;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    background: var(--bg);
    color: var(--text);
    height: 100dvh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  #top-bar {
    flex-shrink: 0;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 0.85rem;
  }
  #status { color: var(--muted); }
  #output {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    padding: 14px 12px;
    white-space: pre-wrap;
    word-wrap: break-word;
    line-height: 1.6;
    font-size: 0.92rem;
  }
  #input-bar {
    flex-shrink: 0;
    padding: 10px;
    border-top: 1px solid var(--border);
    background: var(--bg);
    display: flex;
  }
  #cmd-input {
    width: 100%;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 20px;
    padding: 10px 14px;
    font-size: 1rem;
    font-family: inherit;
    outline: none;
  }
  #cmd-input:disabled { opacity: 0.45; }
</style>
</head>
<body>

<div id="top-bar">
  <input type="file" id="rom-file" accept=".dat,.z1,.z2,.z3,.z4,.z5,.z6,.z8">
  <div id="status">状態: jszm.js と ROM の読み込み待ち</div>
</div>

<div id="output"></div>

<form id="input-bar">
  <input type="text" id="cmd-input" placeholder="英語コマンドを入力（例: open mailbox / n）" disabled autocomplete="off">
</form>

<script src="./jszm.js"></script>
<script>
const romInput = document.getElementById('rom-file');
const statusEl = document.getElementById('status');
const outputEl = document.getElementById('output');
const formEl = document.getElementById('input-bar');
const cmdInput = document.getElementById('cmd-input');

let vm = null;
let generator = null;
let pendingInputResolve = null;

function appendText(text) {
  outputEl.textContent += text;
  requestAnimationFrame(() => {
    outputEl.scrollTop = outputEl.scrollHeight;
  });
}

async function pumpVM() {
  if (!generator) return;
  try {
    let step = generator.next();
    while (!step.done) {
      const val = step.value;
      if (val && typeof val.then === 'function') {
        const res = await val;
        step = generator.next(res);
      } else {
        step = generator.next(val);
      }
    }
    statusEl.textContent = '状態: ゲーム終了';
    cmdInput.disabled = true;
  } catch (err) {
    console.error('VM Error Stack:', err);
    statusEl.textContent = `VMエラー: ${err.message}`;
    appendText(`\n[ERROR] ${err.message}\n`);
  }
}

function waitForUserCommand() {
  return new Promise((resolve) => {
    cmdInput.disabled = false;
    cmdInput.focus();
    pendingInputResolve = resolve;
  });
}

romInput.addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  if (typeof JSZM === 'undefined') {
    statusEl.textContent = 'エラー: ./jszm.js が読み込めていません';
    appendText('[ERROR] JSZM が未定義です。同じフォルダに jszm.js を配置してください。\n');
    return;
  }

  outputEl.textContent = '';
  statusEl.textContent = `読み込み中: ${file.name}`;

  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const zVer = bytes[0];

    vm = new JSZM(bytes);

    // genPrint から yield* で呼ばれるためジェネレータ関数にする
    vm.print = function* (text, bold) {
      appendText(text);
    };

    // genPrint から yield* で呼ばれる可能性があるためジェネレータ関数にする
    vm.highlight = function* (isBold) {
      // モノクロ表示のため特別な装飾なし
    };

    vm.read = function () {
      return waitForUserCommand();
    };

    vm.save = function () {
      appendText('\n[Save is not implemented in this minimal test]\n');
      return false;
    };
    vm.restore = function () {
      appendText('\n[Restore is not implemented in this minimal test]\n');
      return null;
    };

    statusEl.textContent = `実行中: ${file.name} (Z-machine v${zVer} / ${bytes.length} bytes)`;
    generator = vm.run();
    pumpVM();
  } catch (err) {
    console.error('ROM Startup Error Stack:', err);
    statusEl.textContent = `起動エラー: ${err.message}`;
    appendText(`[ERROR] ${err.message}\n`);
  }
});

formEl.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!pendingInputResolve) return;
  const cmd = cmdInput.value.trim();
  cmdInput.value = '';
  cmdInput.disabled = true;

  appendText(cmd + '\n');
  const resolve = pendingInputResolve;
  pendingInputResolve = null;
  resolve(cmd);
});
</script>
</body>
</html>