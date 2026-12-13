import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ENTERPRISE_PUBLIC_WORKERS,
  PERSONAL_COPILOT_TEMPLATES,
  type DigitalWorkerTemplate,
} from '../data/openBotCatalog.ts';

export const PERSONNEL_ROLES = ['药物化学', '计算化学', '药理', '毒理', '项目负责人', 'QA 合规官'] as const;
export type PersonnelRole = (typeof PERSONNEL_ROLES)[number];

export interface OpenBotPersonnel {
  email: string;
  displayName: string;
  status: string;
  role: PersonnelRole;
  roleSource: 'assigned' | 'default';
  /** 为 true 时可以进入全部管线。 */
  allPipelines: boolean;
  pipelines: string[];
}

export interface PromptVersion {
  version: number;
  prompt: string;
  savedAt: string;
  savedBy: string;
}

export interface DigitalWorkerView {
  id: string;
  name: string;
  tier: DigitalWorkerTemplate['tier'];
  duty: string;
  allowedTools: string[];
  humanGate: string;
  readOnly: boolean;
  enabled: boolean;
  activePrompt: string;
  baselinePrompt: string;
  versions: PromptVersion[];
}

interface PersonnelAssignment {
  role: PersonnelRole;
  pipelines: string[] | null;
}

interface RoleFile {
  roles?: Record<string, PersonnelRole>;
  assignments?: Record<string, PersonnelAssignment>;
}

interface PromptFile {
  workers: Record<string, { enabled: boolean; versions: PromptVersion[] }>;
}

const ALL_WORKERS = [...ENTERPRISE_PUBLIC_WORKERS, ...PERSONAL_COPILOT_TEMPLATES];

function stateDir(): string {
  return path.resolve(process.cwd(), '.nexpharma-state');
}

function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function openBotAuthStorePath(): string {
  const override =
    process.env.OPENBOT_STATE_DIR?.trim() ||
    process.env.OPENCLAW_STATE_DIR?.trim() ||
    process.env.CLAWDBOT_STATE_DIR?.trim();
  const root = override ? path.resolve(override) : path.join(os.homedir(), '.openbot');
  return path.join(root, 'openbot-platform-auth.json');
}

export function isOpenBotPlatformAdmin(email: string, storePath = openBotAuthStorePath()): boolean {
  const normalized = email.trim().toLowerCase();
  const raw = readJson<{
    users?: Record<string, { email?: string; platformAdmin?: boolean; platformRole?: string }>;
  }>(storePath, {});
  const user = Object.values(raw.users ?? {}).find(
    (item) => typeof item.email === 'string' && item.email.trim().toLowerCase() === normalized,
  );
  if (!user) return false;
  return user.platformAdmin === true || user.platformRole === 'admin' || user.platformRole === 'super-admin';
}

function readAssignments(): Record<string, PersonnelAssignment> {
  const file = readJson<RoleFile>(path.join(stateDir(), 'personnel-roles.json'), {});
  const assignments = { ...(file.assignments ?? {}) };
  for (const [email, role] of Object.entries(file.roles ?? {})) {
    if (!assignments[email] && PERSONNEL_ROLES.includes(role)) {
      assignments[email] = { role, pipelines: null };
    }
  }
  return assignments;
}

export function findActiveOpenBotEmployee(
  email: string,
  storePath = openBotAuthStorePath(),
): OpenBotPersonnel | null {
  const normalized = email.trim().toLowerCase();
  if (!normalized.includes('@')) return null;
  const person = listOpenBotPersonnel(storePath).find((item) => item.email === normalized);
  if (!person || person.status !== 'active') return null;
  return person;
}

export function listOpenBotPersonnel(storePath = openBotAuthStorePath()): OpenBotPersonnel[] {
  const assignments = readAssignments();
  const raw = readJson<{ users?: Record<string, { email?: string; displayName?: string; status?: string }> }>(
    storePath,
    {},
  );
  return Object.values(raw.users ?? {})
    .map((user) => {
      const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
      if (!email) return null;
      const assigned = assignments[email];
      const admin = isOpenBotPlatformAdmin(email, storePath);
      return {
        email,
        displayName: typeof user.displayName === 'string' && user.displayName.trim() ? user.displayName.trim() : email,
        status: typeof user.status === 'string' ? user.status : 'unknown',
        role: assigned?.role ?? '药物化学',
        roleSource: assigned ? 'assigned' : 'default',
        allPipelines: assigned ? assigned.pipelines === null : admin,
        pipelines: assigned?.pipelines ?? [],
      } satisfies OpenBotPersonnel;
    })
    .filter((user): user is OpenBotPersonnel => user !== null)
    .sort((left, right) => left.email.localeCompare(right.email));
}

export function normalizePipelineIds(value: unknown, knownIds: string[]): string[] | { error: string; message: string; status: number } {
  if (!Array.isArray(value) || value.length === 0) {
    return { status: 400, error: 'PIPELINE_REQUIRED', message: '请至少选择一条管线。' };
  }
  const ids = [...new Set(value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()))];
  if (ids.length === 0 || ids.some((id) => !knownIds.includes(id))) {
    return { status: 400, error: 'UNKNOWN_PIPELINE', message: '管线不存在。' };
  }
  return ids;
}

export function assignPersonnelRole(
  email: string,
  role: string,
  pipelines: string[] | null,
): OpenBotPersonnel | { error: string; message: string; status: number } {
  const normalized = email.trim().toLowerCase();
  if (!normalized.includes('@')) {
    return { status: 400, error: 'INVALID_EMAIL', message: '研发人员必须使用 OpenBot 邮箱。' };
  }
  if (!PERSONNEL_ROLES.includes(role as PersonnelRole)) {
    return { status: 400, error: 'INVALID_ROLE', message: '这个角色不能分配给内部研发人员。' };
  }
  const filePath = path.join(stateDir(), 'personnel-roles.json');
  const file = readJson<RoleFile>(filePath, {});
  file.assignments = readAssignments();
  file.assignments[normalized] = { role: role as PersonnelRole, pipelines };
  delete file.roles;
  writeJson(filePath, file);
  const person = listOpenBotPersonnel().find((item) => item.email === normalized);
  return person ?? {
    email: normalized,
    displayName: normalized,
    status: 'assigned',
    role: role as PersonnelRole,
    roleSource: 'assigned',
    allPipelines: pipelines === null,
    pipelines: pipelines ?? [],
  };
}

function promptFile(): PromptFile {
  return readJson<PromptFile>(path.join(stateDir(), 'digital-worker-prompts.json'), { workers: {} });
}

export function listDigitalWorkers(): DigitalWorkerView[] {
  const file = promptFile();
  return ALL_WORKERS.map((worker) => {
    const saved = file.workers[worker.id];
    const versions = saved?.versions ?? [];
    const active = versions[0];
    return {
      id: worker.id,
      name: worker.name,
      tier: worker.tier,
      duty: worker.autoResponsibilities,
      allowedTools: worker.allowedMcpTools,
      humanGate: worker.humanGateBoundary,
      readOnly: worker.readOnly,
      enabled: saved?.enabled !== false,
      activePrompt: active?.prompt ?? worker.systemPrompt,
      baselinePrompt: worker.systemPrompt,
      versions,
    };
  });
}

export function activeSystemPrompt(workerId: string): string | undefined {
  return listDigitalWorkers().find((worker) => worker.id === workerId)?.activePrompt;
}

export function saveDigitalWorkerPrompt(params: {
  workerId: string;
  prompt: string;
  savedBy: string;
}): DigitalWorkerView | { error: string; message: string; status: number } {
  const worker = ALL_WORKERS.find((item) => item.id === params.workerId);
  if (!worker) {
    return { status: 404, error: 'WORKER_NOT_FOUND', message: '没有这个数字员工。' };
  }
  const prompt = params.prompt.trim();
  if (!prompt || prompt.length > 2000) {
    return { status: 400, error: 'INVALID_PROMPT', message: '提示词不能为空，并且不能超过 2000 字。' };
  }
  const filePath = path.join(stateDir(), 'digital-worker-prompts.json');
  const file = promptFile();
  const current = file.workers[worker.id] ?? { enabled: true, versions: [] };
  const next: PromptVersion = {
    version: (current.versions[0]?.version ?? 0) + 1,
    prompt,
    savedAt: new Date().toISOString(),
    savedBy: params.savedBy,
  };
  file.workers[worker.id] = { enabled: current.enabled, versions: [next, ...current.versions].slice(0, 20) };
  writeJson(filePath, file);
  const view = listDigitalWorkers().find((item) => item.id === worker.id);
  if (!view) return { status: 500, error: 'WORKER_SAVE_FAILED', message: '提示词没有保存成功。' };
  return view;
}

export function setDigitalWorkerEnabled(workerId: string, enabled: boolean): DigitalWorkerView | { error: string; message: string; status: number } {
  const worker = ALL_WORKERS.find((item) => item.id === workerId);
  if (!worker) return { status: 404, error: 'WORKER_NOT_FOUND', message: '没有这个数字员工。' };
  const filePath = path.join(stateDir(), 'digital-worker-prompts.json');
  const file = promptFile();
  const current = file.workers[worker.id] ?? { enabled: true, versions: [] };
  file.workers[worker.id] = { ...current, enabled };
  writeJson(filePath, file);
  const view = listDigitalWorkers().find((item) => item.id === worker.id);
  if (!view) return { status: 500, error: 'WORKER_SAVE_FAILED', message: '启用状态没有保存成功。' };
  return view;
}
