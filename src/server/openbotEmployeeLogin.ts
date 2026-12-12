export type OpenBotLoginResult =
  | { ok: true; email: string; role: '项目负责人' | '药物化学' }
  | { ok: false; status: number; error: string; message: string };

type FetchLike = typeof fetch;

export async function verifyOpenBotEmployeeLogin(
  params: { email: string; password: string },
  options?: { gatewayUrl?: string; fetchImpl?: FetchLike },
): Promise<OpenBotLoginResult> {
  const email = params.email.trim().toLowerCase();
  const password = params.password;
  if (!email || !email.includes('@') || email.length > 120) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_USERNAME',
      message: '内部员工请填写 OpenBot 的邮箱用户名。',
    };
  }
  if (!password) {
    return {
      ok: false,
      status: 400,
      error: 'PASSWORD_REQUIRED',
      message: '请填写 OpenBot 密码。',
    };
  }
  const gateway = (options?.gatewayUrl ?? process.env.OPENBOT_GATEWAY_URL ?? 'http://127.0.0.1:18789')
    .trim()
    .replace(/\/+$/, '');
  const fetchImpl = options?.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${gateway}/__openbot/platform-auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        sessionDomain: 'employee',
        loginIntent: 'employee',
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'OPENBOT_UNREACHABLE',
      message: '现在连不上 OpenBot，无法核对该用户名和密码。',
    };
  }
  const body = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    code?: string;
    error?: string;
    platformAuth?: { platformRole?: string; canManagePlatform?: boolean };
  };
  if (!response.ok || body.ok !== true) {
    if (body.code === 'PLATFORM_AUTH_MFA_REQUIRED' || body.code === 'PLATFORM_AUTH_MFA_REQUIRED_ENROLL_FIRST') {
      return {
        ok: false,
        status: 401,
        error: 'OPENBOT_MFA_REQUIRED',
        message: '这个 OpenBot 账号还要完成二次验证，请先在 OpenBot 登录后再进入。',
      };
    }
    return {
      ok: false,
      status: 401,
      error: 'OPENBOT_CREDENTIALS_REJECTED',
      message: 'OpenBot 用户名或密码不正确。',
    };
  }
  const platformRole = body.platformAuth?.platformRole;
  const managesPlatform =
    body.platformAuth?.canManagePlatform === true ||
    platformRole === 'admin' ||
    platformRole === 'super-admin';
  return {
    ok: true,
    email,
    role: managesPlatform ? '项目负责人' : '药物化学',
  };
}
