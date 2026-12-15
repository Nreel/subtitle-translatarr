'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../src/core/auth');

test('normalizeUsername trims and slices to 64 chars', () => {
  assert.equal(auth.normalizeUsername('  alice  '), 'alice');
  assert.equal(auth.normalizeUsername('a'.repeat(100)), 'a'.repeat(64));
  assert.equal(auth.normalizeUsername(42), '');
  assert.equal(auth.normalizeUsername(null), '');
});

test('createCredentials validates inputs', () => {
  assert.throws(() => auth.createCredentials('', 'secret'));
  assert.throws(() => auth.createCredentials('  ', 'secret'));
  assert.throws(() => auth.createCredentials('alice', ''));
  assert.throws(() => auth.createCredentials('alice', 123));
  const creds = auth.createCredentials('  alice ', 'hunter2');
  assert.equal(creds.username, 'alice');
  assert.match(creds.salt, /^[0-9a-f]{32}$/);
  assert.match(creds.hash, /^[0-9a-f]{128}$/);
  assert.ok(!Number.isNaN(Date.parse(creds.updatedAt)));
});

test('verifyCredentials accepts correct and rejects wrong', () => {
  const creds = auth.createCredentials('alice', 'hunter2');
  assert.equal(auth.verifyCredentials(creds, 'alice', 'hunter2'), true);
  assert.equal(auth.verifyCredentials(creds, '  alice ', 'hunter2'), true);
  assert.equal(auth.verifyCredentials(creds, 'alice', 'wrong'), false);
  assert.equal(auth.verifyCredentials(creds, 'bob', 'hunter2'), false);
  assert.equal(auth.verifyCredentials(null, 'alice', 'hunter2'), false);
  assert.equal(auth.verifyCredentials({}, 'alice', 'hunter2'), false);
  assert.equal(auth.verifyCredentials(creds, null, 'hunter2'), false);
  assert.equal(auth.verifyCredentials(creds, 'alice', null), false);
});

test('session token roundtrip and tamper detection', () => {
  const secret = auth.generateSecret();
  const now = 1_700_000_000_000;
  const token = auth.createSessionToken(secret, 'alice', { now: () => now });
  assert.equal(typeof token, 'string');
  assert.equal(token.split('.').length, 2);
  const verified = auth.verifySessionToken(secret, token, { now: () => now + 1000 });
  assert.equal(verified.ok, true);
  assert.equal(verified.username, 'alice');
  assert.equal(verified.exp, now + auth.DEFAULT_SESSION_TTL_MS);

  const [payload, sig] = token.split('.');
  const tamperedSig = `${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`;
  const tampered = `${payload}.${tamperedSig}`;
  assert.deepEqual(auth.verifySessionToken(secret, tampered, { now: () => now }), { ok: false });
  assert.deepEqual(auth.verifySessionToken(secret + 'x', token, { now: () => now }), { ok: false });
  assert.deepEqual(auth.verifySessionToken(secret, 'garbage', { now: () => now }), { ok: false });
  assert.deepEqual(auth.verifySessionToken(secret, '', { now: () => now }), { ok: false });
});

test('session token expiry and validation', () => {
  const secret = auth.generateSecret();
  const now = 1_700_000_000_000;
  const token = auth.createSessionToken(secret, 'alice', { ttlMs: 1000, now: () => now });
  assert.equal(auth.verifySessionToken(secret, token, { now: () => now + 999 }).ok, true);
  assert.equal(auth.verifySessionToken(secret, token, { now: () => now + 1000 }).ok, false);
  assert.throws(() => auth.createSessionToken('', 'alice'));
  assert.throws(() => auth.createSessionToken(secret, ''));
});

test('generateSecret returns hex of requested bytes', () => {
  assert.match(auth.generateSecret(), /^[0-9a-f]{64}$/);
  assert.match(auth.generateSecret(8), /^[0-9a-f]{16}$/);
});

test('parseCookies parses and decodes safely', () => {
  assert.deepEqual(auth.parseCookies('a=1; b=hello%20world; c=%E0%A4%A'), {
    a: '1',
    b: 'hello world',
    c: '%E0%A4%A',
  });
  assert.deepEqual(auth.parseCookies('st_session=abc.def; other=x=y'), {
    st_session: 'abc.def',
    other: 'x=y',
  });
  assert.deepEqual(auth.parseCookies(''), {});
  assert.deepEqual(auth.parseCookies(undefined), {});
  assert.deepEqual(auth.parseCookies(null), {});
});

test('serializeSessionCookie and clearSessionCookie', () => {
  const cookie = auth.serializeSessionCookie('tok123', { maxAgeMs: 90_000 });
  assert.equal(cookie, 'st_session=tok123; Path=/; HttpOnly; SameSite=Lax; Max-Age=90');
  const secure = auth.serializeSessionCookie('tok123', { secure: true });
  assert.equal(
    secure,
    `st_session=tok123; Path=/; HttpOnly; SameSite=Lax; Max-Age=${auth.DEFAULT_SESSION_TTL_MS / 1000}; Secure`
  );
  assert.equal(
    auth.clearSessionCookie(),
    'st_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
  );
});
