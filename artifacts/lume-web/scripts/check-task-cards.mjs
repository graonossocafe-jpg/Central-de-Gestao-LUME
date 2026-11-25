// Run with: node artifacts/lume-web/scripts/check-task-cards.mjs
// Requires the local preview and Chromium. Uses only an isolated demo session.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const profile = await mkdtemp(join(tmpdir(), 'lume-card-test-'));
const chrome = spawn(process.env.CHROMIUM_PATH || '/repl/tools/bin/chromium', [
  '--headless', '--no-sandbox', '--disable-dev-shm-usage',
  '--remote-debugging-port=9333', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
let ws;
try {
  let tabs;
  for (let i = 0; i < 80; i++) {
    try { tabs = await (await fetch('http://127.0.0.1:9333/json')).json(); break; }
    catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  assert.ok(tabs, 'Chromium debugging endpoint started');
  ws = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));
  let sequence = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); }
    if (message.method === 'Fetch.requestPaused') {
      void send('Fetch.fulfillRequest', {
        requestId: message.params.requestId, responseCode: 500,
        responseHeaders: [{ name: 'content-type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify({ error: 'Falha de teste controlada' })).toString('base64'),
      });
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, (message) => { clearTimeout(timeout); message.error ? reject(message.error) : resolve(message.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const wait = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression)) return;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`Timeout: ${expression}`);
  };
  const selector = (id) => `[data-testid="${id}"]`;
  const click = (id) => evaluate(`document.querySelector(${JSON.stringify(selector(id))}).click()`);
  const key = async (value, code) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: value, code: value, windowsVirtualKeyCode: code });
  };
  await send('Page.navigate', { url: 'http://localhost:80/demo/quadro' });
  await wait(`!!document.querySelector('[data-testid^="board-tile-"] button')`);
  await evaluate(`document.querySelector('[data-testid^="board-tile-"] button').click()`);
  await wait(`!!document.querySelector('[data-testid^="button-task-details-"]')`);
  const id = await evaluate(`document.querySelector('[data-testid^="card-task-"]').dataset.testid.slice(10)`);
  await evaluate(`document.querySelector('${selector(`button-task-details-${id}`)}').focus()`);
  await key('Enter', 13);
  await wait(`!!document.querySelector('${selector('dialog-task-details')}')`);
  await click('button-edit-task-details');
  await wait(`!!document.querySelector('${selector('input-task-title')}') && !document.querySelector('${selector('dialog-task-details')}')`);
  await click('button-save-task');
  await wait(`!document.querySelector('${selector('input-task-title')}')`);
  await evaluate(`document.querySelector('${selector(`button-task-menu-${id}`)}').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,ctrlKey:false,pointerType:'mouse'}))`);
  await wait(`!!document.querySelector('[role="menu"]')`);
  assert.equal(await evaluate(`!!document.querySelector('${selector('dialog-task-details')}')`), false);
  await key('Escape', 27);
  await wait(`!document.querySelector('[role="menu"]')`);
  await click(`button-complete-task-${id}`);
  await wait(`document.querySelector('${selector(`button-complete-task-${id}`)}')?.getAttribute('aria-checked')==='true'`);
  assert.equal(await evaluate(`!!document.querySelector('${selector('dialog-task-details')}')`), false);
  assert.deepEqual(await evaluate(`(()=>{const card=document.querySelector('${selector(`card-task-${id}`)}');return {column:card.closest('section').querySelector('h2').textContent,green:card.className.includes('border-emerald-500/50')&&card.className.includes('bg-emerald-950/40')}})()`), { column: 'Feito', green: true });
  await send('Page.reload');
  await wait(`!!document.querySelector('[data-testid^="board-tile-"] button')`);
  await evaluate(`document.querySelector('[data-testid^="board-tile-"] button').click()`);
  await wait(`document.querySelector('${selector(`button-complete-task-${id}`)}')?.getAttribute('aria-checked')==='true'`);

  const failedId = await evaluate(`document.querySelector('[data-testid^="button-complete-task-"][aria-checked="false"]').dataset.testid.slice('button-complete-task-'.length)`);
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/lume/tasks/*', requestStage: 'Request' }] });
  await click(`button-complete-task-${failedId}`);
  await wait(`document.body.textContent.includes('Não foi possível salvar')`);
  assert.equal(await evaluate(`document.querySelector('${selector(`button-complete-task-${failedId}`)}').getAttribute('aria-checked')`), 'false');
  await send('Fetch.disable');

  await evaluate(`document.querySelector('${selector(`card-task-${id}`)}').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:new DataTransfer()}))`);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await evaluate(`(()=>{const section=[...document.querySelectorAll('[data-testid^="column-"]')].find(s=>s.querySelector('h2').textContent==='Esta semana');section.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true}));section.dispatchEvent(new DragEvent('drop',{bubbles:true}));})()`);
  await wait(`document.querySelector('${selector(`card-task-${id}`)}')?.closest('section').querySelector('h2').textContent==='Esta semana'`);
  assert.equal(await evaluate(`!!document.querySelector('${selector('dialog-task-details')}')`), false);
  await evaluate(`document.querySelector('${selector(`button-complete-task-${id}`)}').focus()`);
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  await wait(`document.querySelector('${selector(`button-complete-task-${id}`)}')?.getAttribute('aria-checked')==='true'`);

  await send('Emulation.setDeviceMetricsOverride', { width: 402, height: 874, deviceScaleFactor: 1, mobile: true });
  await click(`button-task-details-${id}`);
  await wait(`!!document.querySelector('${selector('dialog-task-details')}')`);
  // Wait for the dialog's entrance animation before measuring.
  await new Promise((resolve) => setTimeout(resolve, 250));
  const bounds = await evaluate(`(()=>{const r=document.querySelector('${selector('dialog-task-details')}').getBoundingClientRect();return {width:r.width,height:r.height,x:r.x,y:r.y}})()`);
  assert.ok(bounds.width <= 402 && bounds.height <= 874 && bounds.x >= 0 && bounds.y >= 0, JSON.stringify(bounds));
  await click('button-close-task-details');
  await wait(`!document.querySelector('${selector('dialog-task-details')}')`);
  console.log('PASS: keyboard details and completion, edit, menu isolation, completion, green state, reload persistence, save failure feedback, drag movement, responsive dialog and close.');
} finally {
  ws?.close();
  const exited = new Promise((resolve) => chrome.once('exit', resolve));
  chrome.kill();
  await exited;
  await rm(profile, { recursive: true, force: true });
}
