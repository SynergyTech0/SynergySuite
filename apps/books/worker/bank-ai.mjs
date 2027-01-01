import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const books = (process.env.BOOKS_URL || 'http://books:3055').replace(/\/+$/, '');
const token = process.env.BOOKS_BANK_AI_TOKEN || '';
const signIn = process.env.CLAUDE_CODE_OAUTH_TOKEN || '';
const model = process.env.BANK_AI_MODEL || 'haiku';
const depth = process.env.BANK_AI_EFFORT || 'medium';
const every = Number(process.env.BANK_AI_POLL_SECONDS || 30) * 1000;
const rest = Number(process.env.BANK_AI_REST_MINUTES || 60) * 60_000;
const home = mkdtempSync(join(tmpdir(), 'bank-ai-'));

export function cliArgs({ system, schema, model: wanted, effort, files }) {
  return [
    '-p',
    '--model', wanted || model,
    '--effort', effort || depth,
    ...(files ? ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'] : ['--output-format', 'json']),
    '--system-prompt', system,
    '--json-schema', JSON.stringify(schema),
    '--tools', '',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--safe-mode',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--permission-prompts', 'none',
  ];
}

export function cliEnv() {
  return { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_OAUTH_TOKEN: signIn, DISABLE_AUTOUPDATER: '1' };
}

export function cliInput({ prompt, files }) {
  if (!files) return prompt;
  const content = files.map(({ mimeType, base64 }) => {
    if (mimeType === 'text/plain') return { type: 'text', text: `The receipt, as text:\n\n${Buffer.from(base64, 'base64').toString('utf8')}` };
    return { type: mimeType === 'application/pdf' ? 'document' : 'image', source: { type: 'base64', media_type: mimeType, data: base64 } };
  });
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content: [...content, { type: 'text', text: prompt }] } })}\n`;
}

export function lastResult(out) {
  for (const line of out.trim().split('\n').reverse()) {
    try {
      const event = JSON.parse(line);
      if (event.type === 'result' || event.structured_output || event.is_error) return event;
    } catch {}
  }
  throw new Error('no answer');
}

export function readResult(out) {
  const result = lastResult(out);
  if (result.is_error || !result.structured_output) throw new Error(String(result.result || result.subtype || 'no answer').slice(0, 200));
  return result.structured_output;
}

export function ask(job, { command = 'claude', env = cliEnv(), timeout = 180_000, report } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, cliArgs(job), { cwd: home, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.stdin.on('error', () => undefined);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const answer = readResult(out);
        report?.(lastResult(out));
        resolve(answer);
      } catch (e) {
        reject(new Error(out ? e.message : `exit ${code}: ${err.trim().slice(0, 200)}`));
      }
    });
    child.stdin.end(cliInput(job));
  });
}

async function call(method, body, path = 'bank-suggestions') {
  const res = await fetch(`${books}/api/svc/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Books answered ${res.status}`);
  return res.json();
}

const missed = new Map();
const AT_LIMIT = /limit|sign|log ?in|auth|credit|overload/i;

export async function readReceipt({ send = call, answerFor = ask, misses = missed } = {}) {
  const { job } = await send('GET', undefined, 'receipt-reading');
  if (!job) return false;
  let value;
  try {
    value = await answerFor(job);
    misses.delete(job.id);
  } catch (e) {
    const times = (misses.get(job.id) ?? 0) + 1;
    misses.set(job.id, times);
    const limit = AT_LIMIT.test(e.message);
    if (limit) misses.delete(job.id);
    if (limit || times < 3) throw Object.assign(e, { rest: limit });
    misses.delete(job.id);
    value = null;
  }
  const { read } = await send('POST', { id: job.id, value }, 'receipt-reading');
  console.log(`${new Date().toISOString()} ${read ? 'read a receipt' : 'could not read a receipt, so it waits for a person'}`);
  return true;
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function main() {
  if (!token || !signIn) {
    console.log('Bank suggestions are off: no sign-in or Books token is set.');
    for (;;) await wait(rest);
  }
  for (;;) {
    let pause = every;
    let asked = false;
    try {
      const { job } = await call('GET');
      if (job) {
        asked = true;
        const { applied } = await call('POST', await ask(job));
        console.log(`${new Date().toISOString()} asked about ${job.lines} vendors, ${applied} lines got an account`);
        if (applied === 0) pause = every * 10;
      } else if (await readReceipt()) pause = 2000;
    } catch (e) {
      console.error(`${new Date().toISOString()} ${e.message}`);
      if (asked || e.rest) pause = rest;
    }
    await wait(pause);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
