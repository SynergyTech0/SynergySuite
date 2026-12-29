import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ask, cliArgs, cliEnv, readResult } from './bank-ai.mjs';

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
