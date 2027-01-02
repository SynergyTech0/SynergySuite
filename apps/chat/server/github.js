const express = require('express');
const { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const db = require('./db');
const { appUrl } = require('@synergy/config');
const { plain, link, fail } = require('./planner');

const SEEN = 100;
const COMMITS = 5;
const sha = s => createHash('sha256').update(s).digest('hex');
const text = (s, n) => plain(String(s ?? '').replace(/<!--[\s\S]*?-->/g, ''), n).replace(/@/g, '＠');
const quote = s => { const t = text(s, 240); return t ? `\n> ${t}` : ''; };
const web = u => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href.replace(/\(/g, '%28').replace(/\)/g, '%29') : ''; } catch { return ''; } };
const to = (label, url) => web(url) ? link(label, web(url)) : label;
const who = p => `**${text(p?.login, 60) || 'Someone'}**`;
const FAILED = ['failure', 'timed_out', 'startup_failure'];

const numbered = (repo, x) => ({
  item: { kind: 'item', id: `${repo.full_name}#${x.number}` },
  title: to(`${text(repo.name, 100)}#${x.number} ${text(x.title, 120)}`, x.html_url),
});

const READ = {
  pull_request(p, repo) {
    const x = p.pull_request;
    const { item, title } = numbered(repo, x);
    const by = who(p.sender);
    if (p.action === 'opened') return { event: 'pulls', item, body: `${by} opened ${x.draft ? 'a draft pull request' : 'a pull request'}: ${title}${quote(x.body)}` };
    const did = p.action === 'closed' ? (x.merged ? 'merged' : 'closed without merging')
      : { reopened: 'reopened', ready_for_review: 'marked ready for review' }[p.action];
    return did && { event: 'pulls', item, thread: true, body: `${title} was **${did}** by ${by}` };
  },
  pull_request_review(p, repo) {
    if (p.action !== 'submitted') return null;
    const { item, title } = numbered(repo, p.pull_request);
    const did = { approved: 'approved', changes_requested: 'asked for changes on', commented: p.review.body && 'reviewed' }[p.review.state];
    return did && { event: 'reviews', item, thread: true, body: `${who(p.sender)} ${did} ${title}${quote(p.review.body)}` };
  },
  pull_request_review_comment(p, repo) {
    if (p.action !== 'created') return null;
    const { item } = numbered(repo, p.pull_request);
    return { event: 'reviews', item, thread: true, body: `${who(p.sender)} ${to('commented', p.comment.html_url)} on ${text(p.comment.path, 120)} in ${text(repo.name, 100)}#${p.pull_request.number}${quote(p.comment.body)}` };
  },
  issues(p, repo) {
    const { item, title } = numbered(repo, p.issue);
    if (p.action === 'opened') return { event: 'issues', item, body: `${who(p.sender)} opened an issue: ${title}${quote(p.issue.body)}` };
    return ['closed', 'reopened'].includes(p.action) ? { event: 'issues', item, thread: true, body: `${title} was **${p.action}** by ${who(p.sender)}` } : null;
  },
  issue_comment(p, repo) {
    if (p.action !== 'created') return null;
    const { item, title } = numbered(repo, p.issue);
    return { event: 'comments', item, thread: true, body: `${who(p.sender)} ${to('commented', p.comment.html_url)} on ${title}${quote(p.comment.body)}` };
  },
  push(p, repo) {
    if (p.deleted || p.ref !== `refs/heads/${repo.default_branch}` || !p.commits?.length) return null;
    const n = p.commits.length;
    const lines = p.commits.slice(0, COMMITS).map(c => `- ${to(String(c.id).slice(0, 7), c.url)} ${text(String(c.message).split('\n')[0], 120)}`);
    if (n > COMMITS) lines.push(`- and ${n - COMMITS} more`);
    return { event: 'pushes', body: `${who(p.sender)} pushed ${to(`${n} ${n === 1 ? 'commit' : 'commits'}`, p.compare)} to **${text(repo.name, 100)}** ${text(repo.default_branch, 80)}\n${lines.join('\n')}` };
  },
  workflow_run(p, repo) {
    const r = p.workflow_run;
    if (p.action !== 'completed' || !FAILED.includes(r.conclusion)) return null;
    const pull = r.pull_requests?.[0];
    return {
      event: 'checks', thread: !!pull, item: pull && { kind: 'item', id: `${repo.full_name}#${pull.number}` },
      body: `🔴 ${to(text(r.name, 100) || 'A check', r.html_url)} failed on ${text(repo.name, 100)}${pull ? `#${pull.number}` : ''}, ${text(r.head_branch, 100)}`,
    };
  },
  release(p, repo) {
    if (p.action !== 'published') return null;
    return { event: 'releases', body: `${who(p.sender)} released ${to(`${text(repo.name, 100)} ${text(p.release.name || p.release.tag_name, 120)}`, p.release.html_url)}${quote(p.release.body)}` };
  },
};

function read(event, payload) {
  if (!Object.hasOwn(READ, event) || !payload.repository?.full_name) return null;
  return READ[event](payload, payload.repository) || null;
}

const SOURCE = {
  name: 'GitHub', color: '#24292f', url: 'https://github.com', pushed: true,
  about: 'Pull requests, reviews, issues and releases from a repository or a whole organization.',
  events: [['pulls', 'Pull requests'], ['reviews', 'Reviews'], ['issues', 'Issues'], ['comments', 'Comments'], ['releases', 'Releases'], ['pushes', 'Pushes to the main branch'], ['checks', 'Failed checks']],
  defaults: ['pulls', 'reviews', 'issues', 'releases'],
};

async function open(linkId) {
  const token = `gh_${randomBytes(32).toString('base64url')}`;
  const secret = randomBytes(32).toString('hex');
  await db.q('INSERT INTO github_hooks (link_id, token_hash, secret) VALUES ($1,$2,$3)', [linkId, sha(token), secret]);
  return { address: `${appUrl('chat')}/hooks/github/${token}`, secret };
}

const signed = (secret, raw, header) => {
  const want = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
  const got = Buffer.from(String(header || ''));
  return got.length === want.length && timingSafeEqual(got, want);
};

function parse(raw, type) {
  const s = raw.toString('utf8');
  let v = null;
  try { v = JSON.parse(/^application\/x-www-form-urlencoded/i.test(type || '') ? new URLSearchParams(s).get('payload') : s); } catch { v = null; }
  if (!v || typeof v !== 'object') throw fail(400, 'That isn’t a GitHub event.');
  return v;
}

function incoming(deliver) {
  const router = express.Router();
  const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);
  router.post('/:token', wrap(async (req, res, next) => {
    req.hook = (await db.q('SELECT link_id, secret FROM github_hooks WHERE token_hash = $1', [sha(req.params.token)])).rows[0];
    if (!req.hook) throw fail(404, 'This address isn’t in use.');
    next();
  }), express.raw({ type: () => true, limit: '25mb' }), wrap(async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!signed(req.hook.secret, raw, req.get('x-hub-signature-256'))) throw fail(401, 'The secret doesn’t match. Copy it again from Chat, or remove GitHub there and add it again.');
    const event = String(req.get('x-github-event') || '');
    const payload = parse(raw, req.get('content-type'));
    res.json({ ok: true, posted: await deliver(req.hook.link_id, {
      delivery: String(req.get('x-github-delivery') || randomUUID()).slice(0, 80),
      from: text(payload.hook?.type === 'Organization' ? payload.organization?.login : payload.repository?.full_name || payload.organization?.login, 150),
      ping: event === 'ping', out: read(event, payload),
    }) });
  }));
  router.use((req, res) => res.status(req.method === 'POST' ? 404 : 405).json({ error: 'GitHub posts events here.' }));
  router.use((err, req, res, next) => {
    if (!err.status) return next(err);
    if (!req.readableEnded) res.set('Connection', 'close');
    res.status(err.status).json({ error: err.message });
  });
  return router;
}

const seen = (state, delivery) => (state.seen || []).includes(delivery);
const remember = (state, delivery) => ({ ...state, seen: [...(state.seen || []), delivery].slice(-SEEN) });

module.exports = { SOURCE, open, incoming, read, seen, remember };
