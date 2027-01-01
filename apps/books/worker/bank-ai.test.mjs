import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ask, cliArgs, cliEnv, cliInput, readReceipt, readResult } from './bank-ai.mjs';

const job = { system: 'sort', prompt: 'line one', schema: { type: 'object' } };

test('runs with no tools, servers, settings or saved session', () => {
  const args = cliArgs(job);
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  for (const flag of ['--strict-mcp-config', '--safe-mode', '--no-session-persistence', '--disable-slash-commands']) assert.ok(args.includes(flag));
  assert.ok(!args.includes(job.prompt));
});

test('passes only its own sign-in, never a key or the Books token', () => {
  process.env.ANTHROPIC_API_KEY = 'x';
  process.env.BOOKS_BANK_AI_TOKEN = 'y';
  assert.deepEqual(Object.keys(cliEnv()).sort(), ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'DISABLE_AUTOUPDATER', 'HOME', 'PATH']);
});

test('reads the structured answer and reports a refusal or a limit', () => {
  assert.deepEqual(readResult(JSON.stringify({ structured_output: { answers: [] } })), { answers: [] });
  assert.throws(() => readResult(JSON.stringify({ is_error: true, result: 'limit reached' })), /limit reached/);
});

test('sends the lines on stdin and gives up on a failed run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-'));
  const command = join(dir, 'fake');
  writeFileSync(command, '#!/bin/sh\nread line\nprintf \'{"structured_output":{"answers":["%s"]}}\' "$line"\n');
  chmodSync(command, 0o755);
  assert.deepEqual(await ask({ ...job, prompt: 'line one\n' }, { command }), { answers: ['line one'] });
  writeFileSync(command, '#!/bin/sh\necho signed out >&2\nexit 1\n');
  await assert.rejects(ask(job, { command }), /signed out/);
});

test('hands a receipt over as a picture, a document or text, next to the question', () => {
  const files = [
    { mimeType: 'image/png', base64: 'aaaa' },
    { mimeType: 'application/pdf', base64: 'bbbb' },
    { mimeType: 'text/plain', base64: Buffer.from('Total 5.00').toString('base64') },
  ];
  const { content } = JSON.parse(cliInput({ prompt: 'read it', files })).message;
  assert.deepEqual(content.map((c) => c.type), ['image', 'document', 'text', 'text']);
  assert.match(content[2].text, /Total 5\.00/);
  assert.equal(content[3].text, 'read it');
  assert.ok(cliArgs({ ...job, files }).includes('stream-json'));
  assert.equal(cliInput(job), job.prompt);
});

test('finds the answer at the end of a stream', () => {
  const stream = ['{"type":"system"}', '{"type":"assistant","message":{}}', '{"type":"result","structured_output":{"total":5}}'].join('\n');
  assert.deepEqual(readResult(stream), { total: 5 });
  assert.throws(() => readResult('{"type":"system"}'), /no answer/);
});

test('gives up on a receipt after three tries, but waits when the plan is at its limit', async () => {
  const sent = [];
  const send = async (method, body) => (method === 'GET' ? { job: { id: 'r1' } } : (sent.push(body), { read: false }));
  const misses = new Map();
  const bad = async () => { throw new Error('exit 1'); };
  await assert.rejects(readReceipt({ send, answerFor: bad, misses }));
  await assert.rejects(readReceipt({ send, answerFor: bad, misses }));
  assert.equal(await readReceipt({ send, answerFor: bad, misses }), true);
  assert.deepEqual(sent, [{ id: 'r1', value: null }]);
  for (let i = 0; i < 5; i++) await assert.rejects(readReceipt({ send, answerFor: async () => { throw new Error('usage limit reached'); }, misses }));
  assert.equal(sent.length, 1);
});
