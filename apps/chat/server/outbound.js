const { lookup } = require('node:dns/promises');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const MAX_BODY = 64 * 1024;
const v4 = new net.BlockList();
for (const [a, n] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) v4.addSubnet(a, n, 'ipv4');
const v6Public = new net.BlockList();
v6Public.addSubnet('2000::', 3, 'ipv6');
const v6Reserved = new net.BlockList();
for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) v6Reserved.addSubnet(a, n, 'ipv6');

function isPublic(address) {
  const family = net.isIP(address);
  if (family === 4) return !v4.check(address, 'ipv4');
  return family === 6 && v6Public.check(address, 'ipv6') && !v6Reserved.check(address, 'ipv6');
}

class Refused extends Error {
  constructor(message) { super(message); this.status = 400; }
}

const allowedHosts = () => String(process.env.CHAT_WEBHOOK_ALLOW_HOSTS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);

function checkUrl(raw) {
  let url;
  try { url = new URL(String(raw)); } catch { throw new Refused('That isn’t a web address.'); }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const trusted = allowedHosts().includes(host);
  if (url.username || url.password) throw new Refused('Leave the user name and password out of the address. Use the authorization field.');
  if (!trusted) {
    if (url.protocol !== 'https:') throw new Refused('The address must start with https://.');
    if (!['', '443', '8443'].includes(url.port)) throw new Refused('Only the standard secure web ports can be used.');
    if (net.isIP(host) ? !isPublic(host) : !host.includes('.') || /\.(localhost|internal|local)\.?$/.test(host)) {
      throw new Refused('That address is on a private or local network.');
    }
  } else if (!['https:', 'http:'].includes(url.protocol)) throw new Refused('That isn’t a web address.');
  url.hash = '';
  return { url, host, trusted };
}

async function send(raw, body, headers, timeoutMs = 30000) {
  const { url, host, trusted } = checkUrl(raw);
  let found;
  try { found = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await lookup(host, { all: true }); } catch { found = []; }
  if (!found.length) throw Object.assign(new Error(`The address ${host} could not be found`), { retry: true });
  if (!trusted && found.some(a => !isPublic(a.address))) throw new Refused('That address is on a private or local network.');
  const at = found[0];
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      method: 'POST', agent: false,
      headers: { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'user-agent': 'SynergyChat-Webhook/1' },
      lookup: (_h, o, cb) => (o && o.all ? cb(null, [at]) : cb(null, at.address, at.family)),
    }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', c => {
        size += c.length;
        if (size > MAX_BODY) req.destroy(new Error('It answered with too much data'));
        else chunks.push(c);
      });
      res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }); });
      res.on('error', reject);
    });
    const timer = setTimeout(() => req.destroy(new Error('It didn’t answer in time')), timeoutMs);
    req.on('error', e => {
      clearTimeout(timer);
      if (['ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'].includes(e.code)) e.retry = true;
      reject(e);
    });
    req.end(body);
  });
}

module.exports = { send, checkUrl, isPublic };
