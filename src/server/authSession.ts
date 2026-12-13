/**
 * Server-Signed Identity Session & 21 CFR Part 11 Re-Authentication Module.
 *
 * Replaces trust in spoofable client HTTP headers (X-KB-Actor / X-OpenBot-Role) with
 * HMAC-SHA256 signed Bearer tokens carrying immutable canonical subject IDs, roles,
 * pipeline ACLs, CRO partner scoping, and 21 CFR Part 11 re-authentication timestamps.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CANONICAL_ROLES = [
  '药物化学',
  '计算化学',
  '药理',
  '毒理',
  '项目负责人',
  '研发评审负责人',
  'QA 合规官',
  '外部 CRO',
] as const;

export type CanonicalRole = (typeof CANONICAL_ROLES)[number];

export interface VerifiedSessionClaims {
  sub: string;
  actor: string;
  role: string;
  allowedPipelines: string[] | null;
  croPartner: string | null;
  iat: number;
  exp: number;
  reauthAt: number | null;
}

interface StoredCredentialRecord {
  saltHex: string;
  hashHex: string;
  claimedBy: string;
  claimedAt: string;
}

interface AuthPolicyFile {
  signatureCredential?: StoredCredentialRecord;
  adminCredential?: StoredCredentialRecord;
}

const TOKEN_PREFIX = 'nxp1';
const DEFAULT_TTL_SEC = 12 * 60 * 60; // 12 hours
const FALLBACK_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
let persistedSessionSecret: string | null = null;

function readOrCreateSessionSecret(): string {
  const filePath = path.resolve(process.cwd(), '.nexpharma-state', 'session-secret');
  try {
    if (fs.existsSync(filePath)) {
      const existing = fs.readFileSync(filePath, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const created = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(filePath, `${created}\n`, { mode: 0o600 });
    return created;
  } catch {
    return FALLBACK_SESSION_SECRET;
  }
}

function getSessionSecret(): string {
  const configured = process.env.NEXPHARMA_SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  if (!persistedSessionSecret) persistedSessionSecret = readOrCreateSessionSecret();
  return persistedSessionSecret;
}

/**
 * Strips common academic/clinical titles & whitespace so "陈明远 博士" and "陈明远"
 * resolve to the same canonical identity stem for Four-Eyes enforcement.
 */
export function normalizeActorStem(rawActor: string): string {
  const cleaned = rawActor
    .trim()
    .toLowerCase()
    .replace(
      /(?:^|\s|\(|（)(?:dr\.?|prof\.?|ph\.?d\.?|m\.?d\.?|博士|硕士|教授|研究员|副研究员|高级工程师|工程师|顾问|主管|总监|经理|律师)(?:$|\s|\)|）)/gi,
      ' ',
    )
    .replace(/[\s·._-]+/g, '')
    .trim();
  return cleaned || rawActor.trim().toLowerCase();
}

export function deriveCanonicalSubjectId(actor: string, explicitSub?: string): string {
  if (explicitSub && /^[a-z0-9_-]{4,64}$/i.test(explicitSub.trim())) {
    return explicitSub.trim().toLowerCase();
  }
  const stem = normalizeActorStem(actor);
  const digest = crypto.createHash('sha256').update(`nexpharma-sub:${stem}`).digest('hex').slice(0, 12);
  return `usr_${digest}`;
}

export function isSamePersonForFourEyes(
  a: { subjectId?: string | null; actor: string },
  b: { subjectId?: string | null; actor: string },
): boolean {
  if (a.subjectId && b.subjectId && a.subjectId.trim().toLowerCase() === b.subjectId.trim().toLowerCase()) {
    return true;
  }
  const stemA = normalizeActorStem(a.actor);
  const stemB = normalizeActorStem(b.actor);
  if (!stemA || !stemB) return true;
  return stemA === stemB;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function signSegment(payloadB64: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`${TOKEN_PREFIX}.${payloadB64}`).digest('base64url');
}

export function signSessionToken(
  input: {
    sub?: string;
    actor: string;
    role: string;
    allowedPipelines?: string[] | null;
    croPartner?: string | null;
    reauthAt?: number | null;
    ttlSeconds?: number;
  },
  secretOverride?: string,
): { token: string; claims: VerifiedSessionClaims } {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(24 * 60 * 60, input.ttlSeconds ?? DEFAULT_TTL_SEC));
  const actor = input.actor.trim().slice(0, 120) || '未命名用户';
  const role = input.role.trim().slice(0, 60) || '药物化学';
  const claims: VerifiedSessionClaims = {
    sub: deriveCanonicalSubjectId(actor, input.sub),
    actor,
    role,
    allowedPipelines:
      Array.isArray(input.allowedPipelines) && input.allowedPipelines.length > 0
        ? input.allowedPipelines.map((p) => p.trim()).filter(Boolean)
        : null,
    croPartner: input.croPartner?.trim() || null,
    iat: nowSec,
    exp: nowSec + ttl,
    reauthAt: typeof input.reauthAt === 'number' ? input.reauthAt : null,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(claims));
  const sigB64 = signSegment(payloadB64, secretOverride || getSessionSecret());
  return {
    token: `${TOKEN_PREFIX}.${payloadB64}.${sigB64}`,
    claims,
  };
}

export function verifySessionToken(
  token: string | undefined | null,
  secretOverride?: string,
): { ok: true; claims: VerifiedSessionClaims } | { ok: false; error: string } {
  if (!token || typeof token !== 'string') {
    return { ok: false, error: 'MISSING_TOKEN' };
  }
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return { ok: false, error: 'MALFORMED_TOKEN' };
  }
  const [, payloadB64, sigB64] = parts;
  const expectedSig = signSegment(payloadB64, secretOverride || getSessionSecret());
  const providedBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { ok: false, error: 'INVALID_SIGNATURE' };
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(payloadB64)) as Partial<VerifiedSessionClaims>;
    if (!parsed || typeof parsed.sub !== 'string' || typeof parsed.actor !== 'string' || typeof parsed.role !== 'string') {
      return { ok: false, error: 'INVALID_CLAIMS' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp !== 'number' || parsed.exp < nowSec) {
      return { ok: false, error: 'TOKEN_EXPIRED' };
    }
    return {
      ok: true,
      claims: {
        sub: parsed.sub,
        actor: parsed.actor,
        role: parsed.role,
        allowedPipelines: Array.isArray(parsed.allowedPipelines) ? parsed.allowedPipelines : null,
        croPartner: typeof parsed.croPartner === 'string' ? parsed.croPartner : null,
        iat: typeof parsed.iat === 'number' ? parsed.iat : nowSec,
        exp: parsed.exp,
        reauthAt: typeof parsed.reauthAt === 'number' ? parsed.reauthAt : null,
      },
    };
  } catch {
    return { ok: false, error: 'CORRUPT_PAYLOAD' };
  }
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function hashPasscodeScrypt(passcode: string, saltHex?: string): { saltHex: string; hashHex: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 32).toString('hex');
  return { saltHex: salt, hashHex: derived };
}

function verifyPasscodeScrypt(passcode: string, record: StoredCredentialRecord): boolean {
  const derived = crypto.scryptSync(passcode, record.saltHex, 32);
  const stored = Buffer.from(record.hashHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function constantTimeStringMatch(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

export class AuthPolicyStore {
  private storagePath: string | null;
  private data: AuthPolicyFile;

  constructor(
    storagePath: string | null = path.resolve(process.cwd(), '.bionexus-data', 'auth-policy.json'),
  ) {
    this.storagePath = storagePath;
    this.data = this.load();
  }

  private load(): AuthPolicyFile {
    if (!this.storagePath) return {};
    try {
      if (fs.existsSync(this.storagePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storagePath, 'utf8')) as AuthPolicyFile;
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore corrupted file
    }
    return {};
  }

  private persist(): void {
    if (!this.storagePath) return;
    fs.mkdirSync(path.dirname(this.storagePath), { recursive: true });
    const tmp = `${this.storagePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.storagePath);
  }

  public isSignaturePasscodeConfigured(): { configured: boolean; source: 'env' | 'claimed' | 'unclaimed' } {
    if (process.env.NEXPHARMA_SIGNATURE_PASSCODE?.trim()) {
      return { configured: true, source: 'env' };
    }
    if (this.data.signatureCredential) {
      return { configured: true, source: 'claimed' };
    }
    return { configured: false, source: 'unclaimed' };
  }

  public isAdminPasscodeConfigured(): { configured: boolean; source: 'env' | 'claimed' | 'unclaimed' } {
    if (process.env.NEXPHARMA_ADMIN_PASSCODE?.trim()) {
      return { configured: true, source: 'env' };
    }
    if (this.data.adminCredential) {
      return { configured: true, source: 'claimed' };
    }
    return { configured: false, source: 'unclaimed' };
  }

  public claimSignaturePasscode(passcode: string, claimedBy: string): { ok: true } | { ok: false; error: string; message: string } {
    const trimmed = passcode.trim();
    if (trimmed.length < 6) {
      return { ok: false, error: 'PASSCODE_TOO_SHORT', message: '电子签章复核口令长度不得少于 6 位。' };
    }
    if (process.env.NEXPHARMA_SIGNATURE_PASSCODE?.trim()) {
      return { ok: false, error: 'ENV_PASSCODE_LOCKED', message: '服务端已通过环境变量锁定签章口令，不可覆盖。' };
    }
    if (this.data.signatureCredential) {
      return { ok: false, error: 'ALREADY_CLAIMED', message: '工作区签章口令已初始化锁定，请使用已配置的口令完成二次认证。' };
    }
    const hashed = hashPasscodeScrypt(trimmed);
    this.data.signatureCredential = {
      ...hashed,
      claimedBy,
      claimedAt: new Date().toISOString(),
    };
    this.persist();
    return { ok: true };
  }

  public claimAdminPasscode(passcode: string, claimedBy: string): { ok: true } | { ok: false; error: string; message: string } {
    const trimmed = passcode.trim();
    if (trimmed.length < 8) {
      return { ok: false, error: 'PASSCODE_TOO_SHORT', message: '管理员口令长度不得少于 8 位。' };
    }
    if (process.env.NEXPHARMA_ADMIN_PASSCODE?.trim()) {
      return { ok: false, error: 'ENV_PASSCODE_LOCKED', message: '服务端已通过环境变量锁定管理员口令。' };
    }
    if (this.data.adminCredential) {
      return { ok: false, error: 'ALREADY_CLAIMED', message: '管理员口令已完成初始化认领。' };
    }
    const hashed = hashPasscodeScrypt(trimmed);
    this.data.adminCredential = {
      ...hashed,
      claimedBy,
      claimedAt: new Date().toISOString(),
    };
    this.persist();
    return { ok: true };
  }

  public verifyProductionAdminPasscode(passcode: string | undefined | null): boolean {
    const envPass = process.env.NEXPHARMA_ADMIN_PASSCODE?.trim();
    if (!envPass) return false;
    const provided = typeof passcode === 'string' ? passcode.trim() : '';
    if (!provided) return false;
    return constantTimeStringMatch(provided, envPass);
  }

  public verifyCroPasscode(
    passcode: string | undefined | null,
  ): { configured: boolean; ok: boolean } {
    const envPass = process.env.NEXPHARMA_CRO_PASSCODE?.trim();
    if (!envPass) return { configured: false, ok: false };
    const provided = typeof passcode === 'string' ? passcode.trim() : '';
    if (!provided) return { configured: true, ok: false };
    return { configured: true, ok: constantTimeStringMatch(provided, envPass) };
  }

  public verifyAdminPasscode(passcode: string | undefined | null): boolean {
    const provided = typeof passcode === 'string' ? passcode.trim() : '';
    if (!provided) return false;
    const envPass = process.env.NEXPHARMA_ADMIN_PASSCODE?.trim();
    if (envPass) {
      return constantTimeStringMatch(provided, envPass);
    }
    if (this.data.adminCredential) {
      return verifyPasscodeScrypt(provided, this.data.adminCredential);
    }
    return false;
  }

  /**
   * Verifies 21 CFR Part 11 re-authentication passcode on every signature creation / co-sign.
   * - If NEXPHARMA_SIGNATURE_PASSCODE env var is set -> must match env var (constant time).
   * - Else if a workspace signature passcode was claimed -> must match stored scrypt hash.
   * - Else (first-run preview before env config) -> requires a >=6 char passcode and atomically
   *   claims it as a salted scrypt hash so subsequent signings must present the exact same credential.
   */
  public verifyOrClaimSignaturePasscode(
    passcode: string | undefined | null,
    _actor: string,
  ): { ok: true; newlyClaimed?: boolean } | { ok: false; error: string; message: string } {
    const provided = typeof passcode === 'string' ? passcode.trim() : '';
    if (!provided) {
      return {
        ok: false,
        error: 'REAUTH_REQUIRED',
        message: '依据 21 CFR Part 11 §11.200 要求，执行电子签章或二审复核必须提供二次认证口令 (reauthPasscode)。',
      };
    }
    if (
      process.env.NODE_ENV === 'production' &&
      !process.env.NEXPHARMA_SIGNATURE_PASSCODE?.trim() &&
      !this.data.signatureCredential
    ) {
      return {
        ok: false,
        error: 'REAUTH_REQUIRED',
        message: '生产环境签章口令必须由 NEXPHARMA_SIGNATURE_PASSCODE 预先配置，不能由请求抢注。',
      };
    }
    const envPass = process.env.NEXPHARMA_SIGNATURE_PASSCODE?.trim();
    if (envPass) {
      if (!constantTimeStringMatch(provided, envPass)) {
        return {
          ok: false,
          error: 'REAUTH_INVALID',
          message: '电子签章二次认证口令校验失败，已拒绝签章并记录安全审计。',
        };
      }
      return { ok: true };
    }
    if (this.data.signatureCredential) {
      if (!verifyPasscodeScrypt(provided, this.data.signatureCredential)) {
        return {
          ok: false,
          error: 'REAUTH_INVALID',
          message: '电子签章二次认证口令校验失败，已拒绝签章并记录安全审计。',
        };
      }
      return { ok: true };
    }
    return {
      ok: false,
      error: 'REAUTH_REQUIRED',
      message: '签章口令尚未由 NEXPHARMA_SIGNATURE_PASSCODE 配置，不能在请求里首次认领。',
    };
  }

  public resetForTests(): void {
    this.data = {};
    if (this.storagePath && fs.existsSync(this.storagePath)) {
      try {
        fs.unlinkSync(this.storagePath);
      } catch {
        // ignore
      }
    }
  }
}

export const authPolicyStore = new AuthPolicyStore();
