import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  assignDirectoryRole,
  createCroAccount,
  disableCroAccount,
  loadPlatformDirectory,
  saveWorkerPrompt,
  setWorkerEnabled,
  type DirectorySnapshot,
} from '../services/knowledgeClient';

const ROLES = ['药物化学', '计算化学', '药理', '毒理', '项目负责人', 'QA 合规官'] as const;
type Tab = 'personnel' | 'workers' | 'cro';

export function PlatformDirectory(props: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('personnel');
  const [data, setData] = useState<DirectorySnapshot | null>(null);
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [croPartner, setCroPartner] = useState('');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [croPipelines, setCroPipelines] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [editingWorkerId, setEditingWorkerId] = useState<string | null>(null);
  const [detailUsername, setDetailUsername] = useState<string | null>(null);

  const reload = async () => {
    const next = await loadPlatformDirectory();
    setData(next);
    setDrafts(Object.fromEntries(next.digitalWorkers.map((worker) => [worker.id, worker.activePrompt])));
  };

  useEffect(() => {
    void reload().catch((err: unknown) => setError(err instanceof Error ? err.message : '无法读取平台名录'));
  }, []);

  return (
    <div className="fixed inset-0 z-40 bg-slate-900/30 flex justify-end" onClick={props.onClose}>
      <div className="h-full w-full max-w-xl bg-white px-6 py-5 overflow-auto" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">平台名录</h2>
          <button type="button" className="text-sm text-slate-500" onClick={props.onClose}>关闭</button>
        </div>
        <div className="mt-4 flex gap-2" role="tablist">
          {([
            ['personnel', '研发人员'],
            ['workers', '数字员工'],
            ['cro', '外协账号'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                setError('');
                setTab(id);
              }}
              className={`px-3 py-1.5 text-sm rounded ${tab === id ? 'bg-slate-900 text-white' : 'text-slate-700'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {error && <p className="mt-4 text-sm text-rose-700">{error}</p>}

        {tab === 'personnel' && (
          <ul className="mt-5 divide-y divide-slate-200">
            {(data?.personnel ?? []).map((person) => (
              <li key={person.email} className="py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium truncate">{person.displayName}</span>
                    <span className="block text-xs text-slate-500 truncate">{person.email}</span>
                  </span>
                  <select
                    aria-label={`${person.email} 的平台角色`}
                    value={person.role}
                    className="text-sm border border-slate-300 rounded px-2 py-1"
                    onChange={(event) => {
                      void assignDirectoryRole(person.email, event.target.value, person.allPipelines ? null : person.pipelines)
                        .then(reload)
                        .catch((err: unknown) => setError(err instanceof Error ? err.message : '角色没有保存'));
                    }}
                  >
                    {ROLES.map((role) => <option key={role}>{role}</option>)}
                  </select>
                </div>
                <div className="mt-2 flex flex-col items-start gap-1">
                  <label className="text-xs text-slate-600">
                    <input
                      type="checkbox"
                      className="mr-1"
                      checked={person.allPipelines}
                      onChange={(event) => {
                        void assignDirectoryRole(
                          person.email,
                          person.role,
                          event.target.checked ? null : (data?.pipelines ?? []).slice(0, 1).map((pipeline) => pipeline.id),
                        ).then(reload).catch((err: unknown) => setError(err instanceof Error ? err.message : '管线没有保存'));
                      }}
                    />
                    全部管线
                  </label>
                  {!person.allPipelines && (data?.pipelines ?? []).map((pipeline) => (
                    <label key={pipeline.id} className="text-xs text-slate-600 text-left">
                      <input
                        type="checkbox"
                        className="mr-1"
                        checked={person.pipelines?.includes(pipeline.id) ?? false}
                        onChange={(event) => {
                          const current = person.pipelines ?? [];
                          const next = event.target.checked
                            ? [...current, pipeline.id]
                            : current.filter((id) => id !== pipeline.id);
                          if (next.length === 0) {
                            setError('至少保留一条管线，或改选全部管线。');
                            return;
                          }
                          void assignDirectoryRole(person.email, person.role, next)
                            .then(reload)
                            .catch((err: unknown) => setError(err instanceof Error ? err.message : '管线没有保存'));
                        }}
                      />
                      {pipeline.name}
                    </label>
                  ))}
                </div>
              </li>
            ))}
            {data && data.personnel.length === 0 && <li className="py-6 text-sm text-slate-500">没有读到 OpenBot 用户。</li>}
          </ul>
        )}

        {tab === 'workers' && (
          <ul className="mt-5 divide-y divide-slate-200">
            {(data?.digitalWorkers ?? []).map((worker, index) => {
              const editing = editingWorkerId === worker.id;
              const code = String(index + 1).padStart(2, '0');
              return (
                <li key={worker.id} className="py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 gap-3">
                      <span className="w-6 shrink-0 text-sm text-slate-400 tabular-nums">{code}</span>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold">{worker.name}</h3>
                        <p className="mt-1 text-sm text-slate-600">{worker.duty}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="shrink-0 rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-700"
                      onClick={() => {
                        void setWorkerEnabled(worker.id, !worker.enabled)
                          .then(reload)
                          .catch((err: unknown) => setError(err instanceof Error ? err.message : '启用状态没有保存'));
                      }}
                    >
                      {worker.enabled ? '停用' : '启用'}
                    </button>
                  </div>
                  {editing ? (
                    <textarea
                      id={`prompt-${worker.id}`}
                      aria-label={`${worker.name} 提示词`}
                      value={drafts[worker.id] ?? worker.activePrompt}
                      onChange={(event) => setDrafts((current) => ({ ...current, [worker.id]: event.target.value }))}
                      className="mt-3 ml-9 w-[calc(100%-2.25rem)] min-h-20 rounded border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  ) : (
                    <p className="mt-3 ml-9 text-sm leading-6 text-slate-700">{drafts[worker.id] ?? worker.activePrompt}</p>
                  )}
                  <button
                    type="button"
                    className="mt-2 ml-9 rounded bg-slate-900 px-3 py-1.5 text-sm text-white"
                    onClick={() => {
                      if (!editing) {
                        setEditingWorkerId(worker.id);
                        return;
                      }
                      setError('');
                      void saveWorkerPrompt(worker.id, drafts[worker.id] ?? worker.activePrompt)
                        .then(async () => {
                          setEditingWorkerId(null);
                          await reload();
                        })
                        .catch((err: unknown) => setError(err instanceof Error ? err.message : '提示词没有保存'));
                    }}
                  >
                    {editing ? '保存' : '编辑'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {tab === 'cro' && (
          <div className="mt-5">
            {(() => {
              const accounts = (data?.croAccounts ?? []).filter((account) => !account.disabled);
              const detail = accounts.find((account) => account.username === detailUsername);
              const pipelineName = (id: string) => data?.pipelines.find((pipeline) => pipeline.id === id)?.name ?? id;
              if (detail) {
                return (
                  <article className="mb-6 rounded border border-slate-200 p-4">
                    <button type="button" className="text-sm text-slate-500" onClick={() => setDetailUsername(null)}>
                      返回列表
                    </button>
                    <h3 className="mt-3 text-base font-semibold">{detail.displayName || detail.username}</h3>
                    <dl className="mt-3 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
                      <dt className="text-slate-500">机构</dt>
                      <dd>{detail.croPartner}</dd>
                      <dt className="text-slate-500">姓名</dt>
                      <dd>{detail.displayName || '—'}</dd>
                      <dt className="text-slate-500">手机</dt>
                      <dd>{detail.phone || '—'}</dd>
                      <dt className="text-slate-500">邮件</dt>
                      <dd>{detail.email || '—'}</dd>
                      <dt className="text-slate-500">登录名</dt>
                      <dd>{detail.username}</dd>
                      <dt className="text-slate-500">口令</dt>
                      <dd aria-label="口令已隐藏">••••••</dd>
                      <dt className="text-slate-500">管线</dt>
                      <dd>{detail.pipelines.map(pipelineName).join('、')}</dd>
                    </dl>
                    <button
                      type="button"
                      className="mt-4 rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700"
                      onClick={() => {
                        void disableCroAccount(detail.username)
                          .then(async () => {
                            setDetailUsername(null);
                            await reload();
                          })
                          .catch((err: unknown) => setError(err instanceof Error ? err.message : '停用失败'));
                      }}
                    >
                      停用
                    </button>
                  </article>
                );
              }
              if (accounts.length === 0) return null;
              return (
                <div className="mb-6">
                  <div className="grid grid-cols-[2rem_minmax(0,1.2fr)_minmax(0,1fr)_4.5rem_3.5rem] gap-3 pb-2 text-xs text-slate-500">
                    <span>序号</span>
                    <span>机构</span>
                    <span>姓名</span>
                    <span>口令</span>
                    <span />
                  </div>
                  <ul>
                    {accounts.map((account, index) => (
                      <li key={account.username} className="grid grid-cols-[2rem_minmax(0,1.2fr)_minmax(0,1fr)_4.5rem_3.5rem] gap-3 items-center border-t border-slate-200 py-3 text-sm">
                        <span className="text-slate-400 tabular-nums">{index + 1}</span>
                        <span className="truncate">{account.croPartner}</span>
                        <span className="truncate">{account.displayName || account.username}</span>
                        <span className="text-slate-500 tracking-widest" aria-label="口令已隐藏">••••••</span>
                        <button
                          type="button"
                          className="text-left text-slate-900"
                          onClick={() => setDetailUsername(account.username)}
                        >
                          详情
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })()}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setError('');
                void createCroAccount({ username, displayName, phone, email, croPartner, passcode, pipelines: croPipelines })
                  .then(async () => {
                    setUsername('');
                    setDisplayName('');
                    setPhone('');
                    setEmail('');
                    setPasscode('');
                    await reload();
                  })
                  .catch((err: unknown) => setError(err instanceof Error ? err.message : '添加失败'));
              }}
            >
              <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-3">
                <label className="text-sm text-slate-600" htmlFor="dir-cro-name">姓名</label>
                <input id="dir-cro-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} className="w-full rounded border border-slate-300 px-3 py-2 text-sm" />
                <label className="text-sm text-slate-600" htmlFor="dir-cro-phone">手机</label>
                <input id="dir-cro-phone" value={phone} onChange={(event) => setPhone(event.target.value)} className="w-full rounded border border-slate-300 px-3 py-2 text-sm" />
                <label className="text-sm text-slate-600" htmlFor="dir-cro-mail">邮件</label>
                <input id="dir-cro-mail" type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="w-full rounded border border-slate-300 px-3 py-2 text-sm" />
                <label className="text-sm text-slate-600" htmlFor="dir-cro-user">登录名</label>
                <input id="dir-cro-user" value={username} onChange={(event) => setUsername(event.target.value)} className="w-full rounded border border-slate-300 px-3 py-2 text-sm" />
                <label className="text-sm text-slate-600" htmlFor="dir-cro-org">机构</label>
                <input id="dir-cro-org" value={croPartner} onChange={(event) => setCroPartner(event.target.value)} className="w-full rounded border border-slate-300 px-3 py-2 text-sm" />
                <label className="text-sm text-slate-600" htmlFor="dir-cro-pass">口令</label>
                <div className="relative">
                  <input
                    id="dir-cro-pass"
                    type={showPasscode ? 'text' : 'password'}
                    value={passcode}
                    onChange={(event) => setPasscode(event.target.value)}
                    className="w-full rounded border border-slate-300 px-3 py-2 pr-10 text-sm"
                  />
                  <button
                    type="button"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500"
                    aria-label={showPasscode ? '隐藏口令' : '显示口令'}
                    onClick={() => setShowPasscode((current) => !current)}
                  >
                    {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <fieldset className="mt-3">
                <legend className="text-sm">负责管线</legend>
                {(data?.pipelines ?? []).map((pipeline) => (
                  <label key={pipeline.id} className="mt-1 flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={croPipelines.includes(pipeline.id)}
                      onChange={(event) => {
                        setCroPipelines((current) =>
                          event.target.checked ? [...current, pipeline.id] : current.filter((id) => id !== pipeline.id),
                        );
                      }}
                    />
                    {pipeline.name}
                  </label>
                ))}
              </fieldset>
              <button type="submit" className="mt-4 rounded bg-slate-900 px-3 py-2 text-sm text-white">添加这位人员</button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
