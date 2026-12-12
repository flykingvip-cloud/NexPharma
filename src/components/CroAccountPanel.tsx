import { useEffect, useState } from 'react';
import { createCroAccount, disableCroAccount, listCroAccounts } from '../services/knowledgeClient';

type CroAccount = {
  username: string;
  croPartner: string;
  createdAt: string;
  createdBy: string;
  disabled: boolean;
};

export function CroAccountPanel(props: { onClose: () => void }) {
  const [accounts, setAccounts] = useState<CroAccount[]>([]);
  const [username, setUsername] = useState('');
  const [croPartner, setCroPartner] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');

  const reload = async () => {
    setAccounts(await listCroAccounts());
  };

  useEffect(() => {
    void reload().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : '无法读取外部 CRO 账号');
    });
  }, []);

  const assign = async () => {
    setError('');
    try {
      await createCroAccount({
        username,
        displayName: username,
        phone: '13800000000',
        email: username.includes('@') ? username : `${username}@example.com`,
        croPartner,
        passcode,
        pipelines: [],
      });
      setUsername('');
      setCroPartner('');
      setPasscode('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '分配失败');
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-slate-900/30 flex justify-end" onClick={props.onClose}>
      <form
        className="h-full w-full max-w-md bg-white px-6 py-5 overflow-auto"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          void assign();
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">外部 CRO 账号</h2>
          <button type="button" className="text-sm text-slate-500" onClick={props.onClose}>
            关闭
          </button>
        </div>
        <p className="mt-2 text-sm text-slate-600">分配登录名和口令后，交给对应机构的人员使用。</p>
        <label className="block mt-5 text-sm" htmlFor="cro-username">登录名</label>
        <input id="cro-username" value={username} onChange={(event) => setUsername(event.target.value)} className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" />
        <label className="block mt-3 text-sm" htmlFor="cro-partner">机构</label>
        <input id="cro-partner" value={croPartner} onChange={(event) => setCroPartner(event.target.value)} className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" />
        <label className="block mt-3 text-sm" htmlFor="cro-passcode">口令</label>
        <input id="cro-passcode" type="password" value={passcode} onChange={(event) => setPasscode(event.target.value)} className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" />
        {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}
        <button type="submit" className="mt-4 rounded bg-slate-900 px-3 py-2 text-sm text-white">分配</button>
        <ul className="mt-6 divide-y divide-slate-200">
          {accounts.filter((account) => !account.disabled).map((account) => (
            <li key={account.username} className="py-3 flex items-center justify-between gap-3 text-sm">
              <span>
                <span className="font-medium">{account.username}</span>
                <span className="text-slate-500"> · {account.croPartner}</span>
              </span>
              <button
                type="button"
                className="text-slate-500"
                onClick={() => {
                  void disableCroAccount(account.username).then(reload).catch((err: unknown) => {
                    setError(err instanceof Error ? err.message : '停用失败');
                  });
                }}
              >
                停用
              </button>
            </li>
          ))}
        </ul>
      </form>
    </div>
  );
}
