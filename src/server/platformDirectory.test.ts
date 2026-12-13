import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assignPersonnelRole,
  findActiveOpenBotEmployee,
  isOpenBotPlatformAdmin,
  listOpenBotPersonnel,
  saveDigitalWorkerPrompt,
} from './platformDirectory.ts';

test('personnel roles are assigned onto OpenBot emails without copying passwords', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-dir-'));
  const previous = process.cwd();
  process.chdir(dir);
  const store = path.join(dir, 'auth.json');
  fs.writeFileSync(
    store,
    JSON.stringify({
      users: {
        a: { email: 'Scientist@Example.com', displayName: '科学家', status: 'active', passwordHash: 'secret' },
      },
    }),
  );
  const listed = listOpenBotPersonnel(store);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.email, 'scientist@example.com');
  assert.equal(listed[0]?.role, '药物化学');
  assert.equal(findActiveOpenBotEmployee('Scientist@Example.com', store)?.email, 'scientist@example.com');
  assert.equal(findActiveOpenBotEmployee('enterprise-admin', store), null);
  assert.equal(JSON.stringify(listed).includes('secret'), false);
  assert.equal(isOpenBotPlatformAdmin('scientist@example.com', store), false);
  fs.writeFileSync(
    store,
    JSON.stringify({
      users: {
        a: { email: 'Scientist@Example.com', platformAdmin: true, passwordHash: 'secret' },
      },
    }),
  );
  assert.equal(isOpenBotPlatformAdmin('scientist@example.com', store), true);
  const assigned = assignPersonnelRole('scientist@example.com', 'QA 合规官', ['PRJ-KRAS-G12D']);
  assert.ok(!('error' in assigned));
  if (!('error' in assigned)) {
    assert.equal(assigned.role, 'QA 合规官');
    assert.equal(assigned.allPipelines, false);
    assert.deepEqual(assigned.pipelines, ['PRJ-KRAS-G12D']);
  }
  process.chdir(previous);
});

test('digital worker prompt versions keep the baseline tools untouched', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-prompt-'));
  const previous = process.cwd();
  process.chdir(dir);
  const saved = saveDigitalWorkerPrompt({
    workerId: 'bot_qa_auditor',
    prompt: '只汇报合规异常，不改任何研发数据。',
    savedBy: 'lead@example.com',
  });
  assert.ok(!('error' in saved));
  if (!('error' in saved)) {
    assert.equal(saved.activePrompt, '只汇报合规异常，不改任何研发数据。');
    assert.equal(saved.versions[0]?.version, 1);
    assert.ok(saved.allowedTools.includes('verify_fto_and_sop'));
    assert.equal(saved.readOnly, true);
  }
  process.chdir(previous);
});
