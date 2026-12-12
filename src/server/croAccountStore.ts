import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface CroAccountRecord {
  username: string;
  displayName: string;
  phone: string;
  email: string;
  croPartner: string;
  passcodeSalt: string;
  passcodeHash: string;
  createdAt: string;
  createdBy: string;
  disabled: boolean;
  pipelines: string[];
}

interface CroAccountFile {
  accounts: CroAccountRecord[];
}

export interface CroAccountPublic {
  username: string;
  displayName: string;
  phone: string;
  email: string;
  croPartner: string;
  createdAt: string;
  createdBy: string;
  disabled: boolean;
  pipelines: string[];
}

function hashPasscode(passcode: string, salt = crypto.randomBytes(16).toString('hex')): { salt: string; hash: string } {
  const hash = crypto.scryptSync(passcode, salt, 32).toString('hex');
  return { salt, hash };
}

function passcodeMatches(passcode: string, record: CroAccountRecord): boolean {
  const actual = crypto.scryptSync(passcode, record.passcodeSalt, 32);
  const stored = Buffer.from(record.passcodeHash, 'hex');
  if (actual.length !== stored.length) return false;
  return crypto.timingSafeEqual(actual, stored);
}

export class CroAccountStore {
  private filePath: string;
  private accounts: CroAccountRecord[] = [];

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.resolve(process.cwd(), '.nexpharma-state', 'cro-accounts.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as CroAccountFile;
      this.accounts = Array.isArray(parsed.accounts) ? parsed.accounts : [];
    } catch {
      this.accounts = [];
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ accounts: this.accounts }, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  private toPublic(account: CroAccountRecord): CroAccountPublic {
    return {
      username: account.username,
      displayName: account.displayName ?? '',
      phone: account.phone ?? '',
      email: account.email ?? '',
      croPartner: account.croPartner,
      createdAt: account.createdAt,
      createdBy: account.createdBy,
      disabled: account.disabled,
      pipelines: account.pipelines ?? [],
    };
  }

  list(): CroAccountPublic[] {
    return [...this.accounts]
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .map((account) => this.toPublic(account));
  }

  create(params: {
    username: string;
    displayName: string;
    phone: string;
    email: string;
    croPartner: string;
    passcode: string;
    createdBy: string;
    pipelines: string[];
  }):
    | { ok: true; account: CroAccountPublic }
    | { ok: false; status: number; error: string; message: string } {
    const username = params.username.trim();
    const displayName = params.displayName.trim();
    const phone = params.phone.trim();
    const email = params.email.trim();
    const croPartner = params.croPartner.trim();
    const passcode = params.passcode.trim();
    if (!displayName || displayName.length > 40) {
      return { ok: false, status: 400, error: 'INVALID_CRO_NAME', message: '请填写姓名。' };
    }
    if (!/^[\d+\-\s]{6,20}$/.test(phone)) {
      return { ok: false, status: 400, error: 'INVALID_CRO_PHONE', message: '请填写有效手机号。' };
    }
    if (!email.includes('@') || email.length > 120) {
      return { ok: false, status: 400, error: 'INVALID_CRO_EMAIL', message: '请填写有效邮件地址。' };
    }
    if (!username || username.length > 80 || username.includes('|')) {
      return { ok: false, status: 400, error: 'INVALID_CRO_USERNAME', message: '请填写外部 CRO 登录名。' };
    }
    if (!croPartner || croPartner.length > 80) {
      return { ok: false, status: 400, error: 'INVALID_CRO_PARTNER', message: '请填写机构名。' };
    }
    if (passcode.length < 8) {
      return { ok: false, status: 400, error: 'CRO_PASSCODE_TOO_SHORT', message: '分配给外部 CRO 的口令至少 8 位。' };
    }
    if (params.pipelines.length === 0) {
      return { ok: false, status: 400, error: 'PIPELINE_REQUIRED', message: '请至少选择一条管线。' };
    }
    if (this.accounts.some((account) => account.username === username && !account.disabled)) {
      return { ok: false, status: 409, error: 'CRO_USERNAME_EXISTS', message: '这个外部 CRO 登录名已经分配过。' };
    }
    const hashed = hashPasscode(passcode);
    const record: CroAccountRecord = {
      username,
      displayName,
      phone,
      email,
      croPartner,
      passcodeSalt: hashed.salt,
      passcodeHash: hashed.hash,
      createdAt: new Date().toISOString(),
      createdBy: params.createdBy,
      disabled: false,
      pipelines: params.pipelines,
    };
    this.accounts = this.accounts.filter((account) => account.username !== username);
    this.accounts.unshift(record);
    this.persist();
    return { ok: true, account: this.toPublic(record) };
  }

  disable(username: string): boolean {
    const account = this.accounts.find((item) => item.username === username.trim() && !item.disabled);
    if (!account) return false;
    account.disabled = true;
    this.persist();
    return true;
  }

  verify(username: string, passcode: string): CroAccountPublic | null {
    const account = this.accounts.find((item) => item.username === username.trim() && !item.disabled);
    if (!account || !passcode) return null;
    if (!passcodeMatches(passcode, account)) return null;
    return this.toPublic(account);
  }
}

export const croAccountStore = new CroAccountStore();
