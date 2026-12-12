import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CroAccountStore } from './croAccountStore.ts';

test('admin-assigned CRO account can log in and a disabled account cannot', () => {
  const filePath = path.join(os.tmpdir(), `cro-accounts-${Date.now()}.json`);
  const store = new CroAccountStore(filePath);
  const created = store.create({
    username: 'wuxi.operator',
    displayName: '王工',
    phone: '13800001111',
    email: 'wang@wuxi.example',
    croPartner: '药明康德',
    passcode: 'cro-pass-1',
    createdBy: 'daniel.hhd@gmail.com',
    pipelines: ['PRJ-KRAS-G12D'],
  });
  assert.equal(created.ok, true);
  assert.deepEqual(store.verify('wuxi.operator', 'cro-pass-1')?.pipelines, ['PRJ-KRAS-G12D']);
  assert.equal(store.verify('wuxi.operator', 'wrong'), null);
  assert.equal(store.disable('wuxi.operator'), true);
  assert.equal(store.verify('wuxi.operator', 'cro-pass-1'), null);
  fs.rmSync(filePath, { force: true });
});
