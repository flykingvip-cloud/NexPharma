import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContextChangedMessage,
  buildNexPharmaEventMessage,
  parseAllowedPostMessageOrigins,
  parseOpenBotInboundMessage,
  postToVerifiedOpenBotParent,
  resolveParentTargetOrigin,
} from './openBotBridge';

test('strictly rejects OPENBOT_IDENTITY_SYNC and OPENBOT_NAVIGATE from untrusted origins', () => {
  const allowed = parseAllowedPostMessageOrigins(
    'https://openbot.nexpharma.internal, http://127.0.0.1:4173',
    'http://127.0.0.1:3000',
  );

  assert.equal(
    parseOpenBotInboundMessage(
      'https://evil.example.com',
      {
        type: 'OPENBOT_NAVIGATE',
        payload: { view: 'evidence', projectId: 'PRJ-KRAS-G12D', moleculeId: 'MF-108' },
      },
      allowed,
    ),
    null,
  );

  assert.equal(
    parseOpenBotInboundMessage(
      'https://evil.example.com',
      {
        type: 'OPENBOT_IDENTITY_SYNC',
        payload: { actor: '林知行 博士', role: '项目负责人' },
      },
      allowed,
    ),
    null,
  );
});

test('parses OPENBOT_NAVIGATE payload from trusted origin and strips invalid views', () => {
  const allowed = parseAllowedPostMessageOrigins(
    'https://openbot.nexpharma.internal',
    'http://127.0.0.1:3000',
  );

  const parsed = parseOpenBotInboundMessage(
    'https://openbot.nexpharma.internal',
    {
      type: 'OPENBOT_NAVIGATE',
      payload: {
        view: 'evidence',
        projectId: 'PRJ-TYK2-JH2',
        moleculeId: 'TYK-204',
        traceId: 'trace-9981',
        botId: 'bot-sar-copilot',
        tool: 'get_molecule_evidence',
      },
    },
    allowed,
  );

  assert.ok(parsed && parsed.type === 'OPENBOT_NAVIGATE');
  assert.deepEqual(parsed.payload, {
    view: 'evidence',
    projectId: 'PRJ-TYK2-JH2',
    moleculeId: 'TYK-204',
    traceId: 'trace-9981',
    botId: 'bot-sar-copilot',
    tool: 'get_molecule_evidence',
  });

  const invalidViewOnly = parseOpenBotInboundMessage(
    'https://openbot.nexpharma.internal',
    {
      type: 'OPENBOT_NAVIGATE',
      payload: { view: 'nonexistent-view' },
    },
    allowed,
  );
  assert.equal(invalidViewOnly, null);
});

test('parses OPENBOT_IDENTITY_SYNC with allowedPipelines and croPartner', () => {
  const allowed = parseAllowedPostMessageOrigins('http://127.0.0.1:4173');
  const parsed = parseOpenBotInboundMessage(
    'http://127.0.0.1:4173',
    {
      type: 'OPENBOT_IDENTITY_SYNC',
      payload: {
        actor: '周明哲 (TYK2 专项)',
        role: '计算化学',
        tenantId: 'pharma-demo-tenant',
        allowedPipelines: ['PRJ-TYK2-JH2'],
        projectId: 'PRJ-TYK2-JH2',
      },
    },
    allowed,
  );

  assert.ok(parsed && parsed.type === 'OPENBOT_IDENTITY_SYNC');
  assert.equal(parsed.identity.actor, '周明哲 (TYK2 专项)');
  assert.equal(parsed.identity.role, '计算化学');
  assert.deepEqual(parsed.identity.allowedPipelines, ['PRJ-TYK2-JH2']);
  assert.equal(parsed.projectId, 'PRJ-TYK2-JH2');
});

test('outbound postToVerifiedOpenBotParent enforces strict targetOrigin and never sends wildcard', () => {
  const allowed = parseAllowedPostMessageOrigins(
    'https://openbot.nexpharma.internal, http://127.0.0.1:4173',
    'http://127.0.0.1:3000',
  );

  const sentCalls: Array<{ msg: unknown; targetOrigin: string }> = [];
  const fakeParent = {
    postMessage(msg: unknown, targetOrigin: string) {
      sentCalls.push({ msg, targetOrigin });
    },
  };
  const fakeWindow = { parent: fakeParent } as unknown as Pick<Window, 'parent'>;

  // Without verified parent origin or trusted referrer (and multiple configured origins), do not send
  const blocked = postToVerifiedOpenBotParent({
    message: buildContextChangedMessage({ projectId: 'PRJ-KRAS-G12D', moleculeId: 'MF-108', view: 'evidence' }),
    allowedOrigins: allowed,
    referrer: 'https://untrusted.example.com/page',
    envRaw: 'https://openbot.nexpharma.internal, http://127.0.0.1:4173',
    currentWindow: fakeWindow,
  });
  assert.equal(blocked.sent, false);
  assert.equal(sentCalls.length, 0);

  // With verified parent origin, sends exact NEXPHARMA_CONTEXT_CHANGED
  const ctxResult = postToVerifiedOpenBotParent({
    message: buildContextChangedMessage({ projectId: 'PRJ-KRAS-G12D', moleculeId: 'MF-108', view: 'evidence' }),
    allowedOrigins: allowed,
    verifiedParentOrigin: 'https://openbot.nexpharma.internal',
    currentWindow: fakeWindow,
  });
  assert.equal(ctxResult.sent, true);
  assert.equal(ctxResult.targetOrigin, 'https://openbot.nexpharma.internal');
  assert.deepEqual(sentCalls[0], {
    msg: {
      type: 'NEXPHARMA_CONTEXT_CHANGED',
      payload: { projectId: 'PRJ-KRAS-G12D', moleculeId: 'MF-108', view: 'evidence' },
    },
    targetOrigin: 'https://openbot.nexpharma.internal',
  });

  // With trusted referrer fallback, sends exact NEXPHARMA_EVENT
  const evtResult = postToVerifiedOpenBotParent({
    message: buildNexPharmaEventMessage({
      eventType: 'CRO_TASK_DISPATCHED',
      summary: '工单 EXP-2026-043 已移交 OpenBot 外发',
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      traceId: 'trace-cro-043',
    }),
    allowedOrigins: allowed,
    referrer: 'http://127.0.0.1:4173/workspace/pharma',
    currentWindow: fakeWindow,
  });
  assert.equal(evtResult.sent, true);
  assert.equal(evtResult.targetOrigin, 'http://127.0.0.1:4173');
  assert.deepEqual(sentCalls[1], {
    msg: {
      type: 'NEXPHARMA_EVENT',
      payload: {
        eventType: 'CRO_TASK_DISPATCHED',
        summary: '工单 EXP-2026-043 已移交 OpenBot 外发',
        projectId: 'PRJ-KRAS-G12D',
        moleculeId: 'MF-108',
        traceId: 'trace-cro-043',
      },
    },
    targetOrigin: 'http://127.0.0.1:4173',
  });

  // Top-level window (not embedded) never posts
  const topWindow = {} as { parent?: unknown };
  topWindow.parent = topWindow;
  const notEmbedded = postToVerifiedOpenBotParent({
    message: buildContextChangedMessage({ view: 'overview' }),
    allowedOrigins: allowed,
    verifiedParentOrigin: 'https://openbot.nexpharma.internal',
    currentWindow: topWindow as Pick<Window, 'parent'>,
  });
  assert.equal(notEmbedded.sent, false);

  // Single configured origin fallback works when referrer is stripped
  const singleOrigin = resolveParentTargetOrigin({
    allowedOrigins: parseAllowedPostMessageOrigins('https://openbot.nexpharma.internal', 'http://127.0.0.1:3000'),
    referrer: '',
    envRaw: 'https://openbot.nexpharma.internal',
  });
  assert.equal(singleOrigin, 'https://openbot.nexpharma.internal');
});
