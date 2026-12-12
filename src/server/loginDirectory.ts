import { CANONICAL_ROLES, type CanonicalRole } from './authSession.ts';

export type LoginAudience = 'internal' | 'cro';

export interface DirectoryEntry {
  actor: string;
  role: CanonicalRole;
  croPartner: string | null;
}

export type LoginResolution =
  | { ok: true; entry: DirectoryEntry }
  | { ok: false; status: number; error: string; message: string };

export function parseActorDirectory(raw: string | undefined): DirectoryEntry[] {
  if (!raw) return [];
  const entries: DirectoryEntry[] = [];
  for (const row of raw.split(',')) {
    const parts = row.split('|').map((part) => part.trim());
    const actor = parts[0] ?? '';
    const role = parts[1] ?? '';
    const croPartner = parts[2] ?? '';
    if (!actor || !CANONICAL_ROLES.includes(role as CanonicalRole)) continue;
    entries.push({
      actor,
      role: role as CanonicalRole,
      croPartner: croPartner || null,
    });
  }
  return entries;
}

export function resolveLogin(params: {
  audience: LoginAudience;
  username: string;
  directory: DirectoryEntry[];
}): LoginResolution {
  const username = params.username.trim();
  if (!username || username.length > 120) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_USERNAME',
      message: '请填写用户名。内部员工使用与 OpenBot 相同的用户名。',
    };
  }
  if (params.directory.length === 0) {
    return {
      ok: false,
      status: 403,
      error: 'ACTOR_DIRECTORY_REQUIRED',
      message: '服务端尚未配置 NEXPHARMA_ACTOR_DIRECTORY。不能在这里自行注册。',
    };
  }

  const matches = params.directory.filter((entry) => entry.actor === username);
  if (matches.length === 0) {
    return {
      ok: false,
      status: 403,
      error: 'USERNAME_NOT_LISTED',
      message: '这个用户名不在名录中。内部员工请使用 OpenBot 的同一用户名，不能在灵犀药枢单独注册。',
    };
  }

  if (params.audience === 'internal') {
    const internal = matches.filter((entry) => entry.role !== '外部 CRO');
    if (internal.length === 0) {
      return {
        ok: false,
        status: 403,
        error: 'USE_CRO_ENTRY',
        message: '这个用户名是外部 CRO。请改用外部 CRO 入口登录。',
      };
    }
    if (internal.length > 1) {
      return {
        ok: false,
        status: 409,
        error: 'AMBIGUOUS_USERNAME',
        message: '这个 OpenBot 用户名在名录里对应了多个内部角色，请先由管理员收成一条。',
      };
    }
    return { ok: true, entry: internal[0] };
  }

  const external = matches.filter((entry) => entry.role === '外部 CRO');
  if (external.length === 0) {
    return {
      ok: false,
      status: 403,
      error: 'USE_INTERNAL_ENTRY',
      message: '这个用户名是内部员工。请改用内部员工入口，并使用 OpenBot 的同一用户名。',
    };
  }
  if (external.length > 1) {
    return {
      ok: false,
      status: 409,
      error: 'AMBIGUOUS_USERNAME',
      message: '这个外部 CRO 用户名在名录里出现了多次，请先由管理员收成一条。',
    };
  }
  const entry = external[0];
  if (!entry.croPartner) {
    return {
      ok: false,
      status: 403,
      error: 'CRO_PARTNER_REQUIRED',
      message: '外部 CRO 名录必须写成「用户名|外部 CRO|机构名」，不能只写角色。',
    };
  }
  return { ok: true, entry };
}
