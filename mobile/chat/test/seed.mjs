const base = 'http://127.0.0.1:3080';
const as = name => async (method, path, body, raw) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      'x-proxy-auth-secret': process.env.PX,
      'x-auth-request-email': `${name.toLowerCase().split(' ')[0]}@example.com`,
      'x-auth-request-user': name,
      'x-auth-request-preferred-username': name,
      'content-type': raw ? 'application/octet-stream' : 'application/json',
    },
    body: raw || (body && JSON.stringify(body)),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
};

const ann = as('Ann Lee');
const [, , action, ...rest] = process.argv;
const home = await ann('GET', '/api/me');
const ws = home.activeWorkspace || (await ann('POST', '/api/workspaces', { name: 'Test Company' })).id;
const find = async name => (await ann('GET', `/api/me?ws=${ws}`)).channels.find(c => c.name === name);

if (action === 'say') {
  const c = await find(rest[0]);
  const m = await ann('POST', `/api/channels/${c.id}/messages`, { body: rest.slice(1).join(' ') });
  console.log(m.id);
} else if (action === 'dm') {
  const owner = home.users.find(u => u.email === 'owner@example.com');
  const c = await ann('POST', '/api/dms', { userId: owner.id, workspaceId: ws });
  await ann('POST', `/api/channels/${c.id}/messages`, { body: rest.join(' ') });
} else {
  const c = await find('roof-job') || await ann('POST', '/api/channels', { name: 'roof-job', workspaceId: ws, kind: 'public' });
  const say = (body, parentId) => ann('POST', `/api/channels/${c.id}/messages`, { body, parentId });
  const first = await say('Morning all. The **Hillside** quote is due _today_.\n- Measure the east side\n- Call `supplier`\n> They want slate, not tile');
  await say('I can take the photos after lunch', first.id);
  for (let i = 1; i <= 60; i++) await say(`Measurement ${i}: ${(i * 7) % 50 + 10} m`);
  await ann('POST', `/api/messages/${first.id}/reactions`, { emoji: '👍' });
  const last = await say('```\nwidth  = 12\nlength = 30\n```\nPlans are at https://example.com/plans.');
  await ann('POST', `/api/messages/${last.id}/reactions`, { emoji: '🎉' });
  if (rest[0] || action) {
    const { readFile } = await import('node:fs/promises');
    const f = await ann('POST', `/api/channels/${c.id}/files?name=site.png`, null, await readFile(action));
    await say(`${f.body}\nThe site this morning`);
  }
  console.log('seeded', c.id);
}
