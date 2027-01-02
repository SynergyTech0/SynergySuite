const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const at = host => new URL(`https://${host}/`);
const ID = '0b5e2d2c-1111-4222-8333-444455556666';
const load = () => import(pathToFileURL(path.join(__dirname, '../web/src/inapp.js')));

test('only the suite apps that work in a panel open in one', async () => {
  const { placeOf } = await load();
  const loc = at('chat.example.com:9443');
  assert.deepStrictEqual(placeOf('https://whiteboard.example.com:9443/b/x', '', loc), { key: 'https://whiteboard.example.com:9443/b/x', app: 'whiteboard', call: false, title: 'Whiteboard', icon: 'board', url: 'https://whiteboard.example.com:9443/b/x' });
  for (const url of [
    'https://whiteboard.example.com/b/x', 'http://whiteboard.example.com:9443/b/x', 'https://whiteboard.example.com.evil.test:9443/',
    'https://auth.example.com:9443/login', 'https://sso.example.com:9443/', 'https://planner.example.com:9443/b/1', 'https://phone.example.com:9443/?call=a',
    'https://x@meet.example.com:9443/room/a', 'javascript:alert(1)', 'https://news.test/', 'not a link',
  ]) assert.strictEqual(placeOf(url, '', loc), null, url);
});

test('Social opens in one panel, and its public links open outside', async () => {
  const { placeOf } = await load();
  const loc = at('chat.example.com');
  assert.deepStrictEqual([placeOf('https://social.example.com/', '', loc).key, placeOf('https://social.example.com/', '', loc).title], ['social', 'Social']);
  for (const p of ['go/abc', 'p/ann', 'm/x.mp4']) assert.strictEqual(placeOf(`https://social.example.com/${p}`, '', loc), null);
});

test('calls, files and Office documents', async () => {
  const { placeOf } = await load();
  const loc = at('chat.example.com');
  const call = placeOf('https://meet.example.com/room/chat-1-abc', 'Join the call', loc);
  assert.deepStrictEqual([call.key, call.call, call.title], ['meet', true, 'Huddle']);
  assert.strictEqual(placeOf('https://meet.example.com/', '', loc).call, false);
  const file = `https://drive.example.com/?preview=${ID}`;
  assert.deepStrictEqual([placeOf(file, 'photo.png', loc).url, placeOf(file, 'photo.png', loc).title], [file, 'photo.png']);
  for (const name of ['Plan.docx', 'Costs.XLSX', 'Macros.xlsm', 'Deck.pptx']) {
    const doc = placeOf(file, name, loc);
    assert.deepStrictEqual([doc.app, doc.title, doc.url], ['office', name, `https://office.example.com/open?drive=${ID}`]);
  }
  assert.strictEqual(placeOf('https://drive.example.com/?preview=../x', 'Plan.docx', loc).app, 'drive');
  assert.strictEqual(placeOf('http://localhost:3750/b/1', '', new URL('http://localhost:5180/')).app, 'whiteboard');
});

test('open apps stay open behind the conversation until closed', async () => {
  const { placeOf, closed, inAppReducer: step, interruptsCall } = await load();
  const loc = at('chat.example.com');
  const call = placeOf('https://meet.example.com/room/a', '', loc);
  const board = placeOf('https://whiteboard.example.com/b/1', '', loc);
  let s = step(step(closed, { type: 'open', place: call }), { type: 'open', place: board });
  assert.deepStrictEqual([s.apps.length, s.shown], [2, board.key]);
  s = step(step(s, { type: 'full', on: true }), { type: 'hide' });
  assert.deepStrictEqual([s.apps.length, s.shown, s.full], [2, null, false]);
  s = step(s, { type: 'open', place: placeOf('https://meet.example.com/', '', loc) });
  assert.strictEqual(s.apps[0].url, call.url);
  assert.strictEqual(s.shown, 'meet');
  assert.strictEqual(interruptsCall(s, call), false);
  assert.strictEqual(interruptsCall(s, placeOf('https://meet.example.com/room/b', '', loc)), true);
  s = step(s, { type: 'close', key: 'meet' });
  assert.deepStrictEqual([s.apps.length, s.shown], [1, board.key]);
  assert.deepStrictEqual(step(s, { type: 'close', key: board.key }), closed);
});

test('only an open suite app can ask Chat to open another', async () => {
  const { placeOf, openRequest } = await load();
  const loc = at('chat.example.com');
  const drive = placeOf('https://drive.example.com/', '', loc);
  const win = {};
  const frames = new Map([[drive.key, { contentWindow: win }]]);
  const ask = (over, url = `https://office.example.com/open?drive=${ID}`) => openRequest({ source: win, origin: 'https://drive.example.com', data: { type: 'synergy:open', url, name: 'a.docx' }, ...over }, [drive], frames, loc);
  assert.strictEqual(ask({}).app, 'office');
  assert.strictEqual(ask({ source: {} }), null);
  assert.strictEqual(ask({ origin: 'https://evil.test' }), null);
  assert.strictEqual(ask({}, 'https://evil.test/'), null);
  assert.strictEqual(ask({ data: null }), null);
});

test('only Meet gets the camera and microphone', async () => {
  const { framePermissions } = await load();
  for (const p of ['camera', 'microphone', 'display-capture', 'fullscreen', 'autoplay']) assert.ok(framePermissions('meet').includes(p));
  for (const app of ['drive', 'office', 'whiteboard']) assert.doesNotMatch(framePermissions(app), /camera|microphone|display-capture/);
});
