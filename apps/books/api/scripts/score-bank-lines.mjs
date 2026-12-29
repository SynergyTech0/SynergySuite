import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [half = 'all', model = '', effort = '', codeDir = join(here, '../dist/modules/banking'), workerFile = join(here, '../../worker/bank-ai.mjs')] =
  process.argv.slice(2);
const load = (name) => {
  const ts = join(codeDir, `${name}.ts`);
  return import(pathToFileURL(resolve(existsSync(ts) ? ts : join(codeDir, `${name}.js`))).href);
};
const { cleanText, holdReason, isPayout } = await load('bank-text');
const { CATEGORIES, accountFor, isSureCategory, refundedCategory, suggestCategory } = await load('bank-categories');
const { AI_BATCH, AI_SYSTEM, aiPrompt, aiSchema, questionFor, readAnswers } = await load('bank-ai');
const { ask } = await import(pathToFileURL(resolve(workerFile)).href);

const data = join(here, '../test/bank-lines');
const chart = JSON.parse(readFileSync(join(data, 'chart.json'), 'utf8')).map((a) => ({ id: a.number, accountNumber: a.number, name: a.name, accountType: a.type }));
const lines = JSON.parse(readFileSync(join(data, 'lines.json'), 'utf8')).filter((l) => half === 'all' || (half === 'dev') === (l.id % 2 === 1));

const result = new Map();
const questions = new Map();
for (const l of lines) {
  const d = l.direction;
  if (isPayout(l.description, d)) {
    result.set(l.id, { by: 'held', why: 'payout' });
    continue;
  }
  const why = holdReason(l.description, d);
  if (why) {
    result.set(l.id, { by: 'held', why });
    continue;
  }
  const refund = d === 'CREDIT' ? refundedCategory(l.description) : undefined;
  const key = refund ?? suggestCategory(l.description, d);
  const category = CATEGORIES.find((c) => c.key === key);
  const account = category && accountFor(category, chart);
  if (account) result.set(l.id, { by: 'vendor', account: account.accountNumber, sure: !refund && isSureCategory(key) ? 'high' : 'medium' });
  else {
    const q = questionFor(l.description, d);
    if (q) questions.set(q.ref, q);
    result.set(l.id, { by: 'none', ref: q?.ref });
  }
}

const list = [...questions.values()];
if (model) {
  const accounts = chart.map((a) => ({ number: a.accountNumber, name: a.name, type: a.accountType }));
  const answers = new Map();
  for (let i = 0; i < list.length; i += AI_BATCH) {
    const batch = list.slice(i, i + AI_BATCH);
    const started = Date.now();
    const env = { ...process.env };
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) delete env[name];
    const reply = await ask({ system: AI_SYSTEM, prompt: aiPrompt(accounts, batch), schema: aiSchema(accounts), model, effort }, { command: process.env.BANK_AI_COMMAND || undefined, env, report: (r) => console.log('usage', JSON.stringify(r.usage), 'cost', r.total_cost_usd) });
    for (const a of readAnswers(reply, accounts, batch)) answers.set(a.ref, a);
    console.log(`asked ${batch.length}, ${Date.now() - started} ms`);
  }
  for (const r of result.values()) {
    const a = r.ref && answers.get(r.ref);
    if (a) Object.assign(r, { by: 'ai', account: a.kind === 'business' ? a.account : undefined, sure: a.sure, why: a.kind });
  }
}

const count = {};
const add = (k) => (count[k] = (count[k] || 0) + 1);
for (const l of lines) {
  const r = result.get(l.id);
  const truth = l.personal ? 'personal' : l.transfer ? 'transfer' : l.hard ? 'unclear' : 'business';
  const right = r.account ? l.accept.includes(r.account) : truth !== 'business';
  add(`${truth} | ${r.account ? `suggested ${r.sure}` : 'left for review'} | ${r.account ? (right ? 'right' : 'WRONG') : right ? 'right' : 'missed'}`);
  if (half !== 'test' && r.account && !right) console.log('wrong', r.by, r.sure, r.account, '|', cleanText(l.description), l.accept);
  if (half !== 'test' && !r.account && !right) console.log('missed', r.by, r.why ?? '', '|', cleanText(l.description), l.accept);
}
console.log(`${lines.length} lines, ${list.length} vendors for the AI`);
for (const k of Object.keys(count).sort()) console.log(String(count[k]).padStart(4), k);
