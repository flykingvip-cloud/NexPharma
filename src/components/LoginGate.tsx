import { useState } from 'react';
import { loginWithDirectory, type StoredLogin } from '../services/knowledgeClient';

export function LoginGate(props: {
  prefillUsername: string;
  prefillAudience: 'internal' | 'cro';
  onSuccess: (session: StoredLogin) => void;
}) {
  const [audience, setAudience] = useState(props.prefillAudience);
  const [username, setUsername] = useState(props.prefillUsername);
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    setError('');
    setSubmitting(true);
    try {
      const session = await loginWithDirectory({ audience, username, passcode });
      props.onSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center px-6">
      <form
        className="w-full max-w-md"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p className="text-sm text-slate-500">灵犀药枢</p>

        <div className="mt-4 flex gap-2" role="group" aria-label="登录身份">
          {(
            [
              ['internal', '内部员工'],
              ['cro', '外部 CRO'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={audience === value}
              onClick={() => setAudience(value)}
              className={`px-3 py-1.5 text-sm rounded ${
                audience === value
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 border border-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="block mt-6 text-sm text-slate-700" htmlFor="login-username">
          用户名
        </label>
        <input
          id="login-username"
          name="username"
          autoComplete="username"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
        />

        <label className="block mt-4 text-sm text-slate-700" htmlFor="login-passcode">
          {audience === 'internal' ? '密码' : '口令'}
        </label>
        <input
          id="login-passcode"
          name="passcode"
          type="password"
          autoComplete="current-password"
          value={passcode}
          onChange={(event) => setPasscode(event.target.value)}
          className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
        />

        {error && (
          <p className="mt-4 text-sm text-rose-700" role="alert">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="mt-6 w-full rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-60"
        >
          {submitting ? '正在进入…' : '进入工作台'}
        </button>
      </form>
    </div>
  );
}
