import assert from 'node:assert/strict';
import test from 'node:test';
import { parseActorDirectory, resolveLogin } from './loginDirectory.ts';

const DIRECTORY = [
  '陈明远 博士|药物化学',
  '林知行 博士|项目负责人',
  '药明康德 CRO 协作者|外部 CRO|药明康德',
].join(',');

test('internal login keeps the OpenBot username and does not accept a CRO row', () => {
  const directory = parseActorDirectory(DIRECTORY);
  const ok = resolveLogin({ audience: 'internal', username: '陈明远 博士', directory });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.entry.actor, '陈明远 博士');
    assert.equal(ok.entry.role, '药物化学');
  }
  const cro = resolveLogin({
    audience: 'internal',
    username: '药明康德 CRO 协作者',
    directory,
  });
  assert.equal(cro.ok, false);
  if (!cro.ok) assert.equal(cro.error, 'USE_CRO_ENTRY');
});

test('CRO login requires the institution and rejects an internal username', () => {
  const directory = parseActorDirectory(DIRECTORY);
  const ok = resolveLogin({
    audience: 'cro',
    username: '药明康德 CRO 协作者',
    directory,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.entry.croPartner, '药明康德');

  const internal = resolveLogin({ audience: 'cro', username: '林知行 博士', directory });
  assert.equal(internal.ok, false);
  if (!internal.ok) assert.equal(internal.error, 'USE_INTERNAL_ENTRY');
});

test('unknown username cannot self-register', () => {
  const missing = resolveLogin({
    audience: 'internal',
    username: 'enterprise-admin',
    directory: parseActorDirectory(DIRECTORY),
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.error, 'USERNAME_NOT_LISTED');
});

test('CRO row without an institution is rejected', () => {
  const directory = parseActorDirectory('访客|外部 CRO');
  const result = resolveLogin({ audience: 'cro', username: '访客', directory });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error, 'CRO_PARTNER_REQUIRED');
});
