import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpenCheck,
  ChartNoAxesCombined,
  FilePenLine,
  Trash2,
  ShieldCheck,
  Check,
  Link2,
  ArrowLeft,
} from 'lucide-react';
import { accessToken, pagesApi } from '../lib/pages-cloud';
import { unlockPages } from '../lib/pages-vault';
import { switchAccount } from '../lib/store';
import './studio-connect.css';

const endpoint =
  'https://svaaepnixdoxubjxqgyr.supabase.co/functions/v1/review-studio/web';
const params = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
const changeId = new URLSearchParams(location.search).get('change');
const connecting = Boolean(params.client_id);
const scopes = [
  ['content', '读取学习内容', '学习包、题目、课程与考试范围', BookOpenCheck],
  [
    'records',
    '分析学习记录',
    '作答记录、错题、掌握度和考试成绩',
    ChartNoAxesCombined,
  ],
  ['write', '创建和更新内容', '每次写入前都需要你在此确认', FilePenLine],
  ['delete', '删除学习内容', '删除题目或移除学习包需单独确认', Trash2],
] as const;
const date = (v: string) =>
  new Date(v).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const status = (o: any) =>
  o.applied
    ? '已应用'
    : o.cancelled
      ? '已取消'
      : Date.now() - Date.parse(o.created) > 86400000
        ? '已过期'
        : '待确认';
async function request(
  action: string,
  data: Record<string, unknown> = {},
  expected?: string,
) {
  const token = await accessToken();
  const account = (await (await pagesApi('/api/account')).json()) as {
    vaultLocked?: boolean;
    user?: { id: string; email: string };
  };
  if (!token || !account.user || (expected && account.user.id !== expected))
    throw Error('账号已变化，请刷新后重新确认。');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify({ action, ...data }),
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(30000),
  });
  const result = (await response.json()) as Record<string, any>;
  if (!response.ok) throw Error(result.error ?? '连接未完成，请重试');
  return result;
}
function Diff({ op }: { op: any }) {
  const [index, set] = useState(0);
  const row = op.changes[index];
  if (!row) return null;
  const before = row.before?.deleted ? undefined : row.before?.payload,
    after = row.after.deleted ? undefined : row.after.payload;
  const fields = Array.from(
    new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]),
  ).filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]));
  return (
    <section className="sc-diff">
      <div className="sc-row">
        <button disabled={!index} onClick={() => set(index - 1)}>
          上一条
        </button>
        <span>
          {index + 1} / {op.changes.length} ·{' '}
          {after ? (before ? '修改' : '新增') : '删除'}
        </span>
        <button
          disabled={index + 1 === op.changes.length}
          onClick={() => set(index + 1)}
        >
          下一条
        </button>
      </div>
      <b>{row.id}</b>
      {fields.map((k) => (
        <div key={k}>
          <small>{k}</small>
          <div className="sc-values">
            {[before, after].map((v, i) => (
              <pre key={i}>
                {v?.[k] === undefined
                  ? '—'
                  : typeof v[k] === 'string'
                    ? v[k]
                    : JSON.stringify(v[k], null, 2)}
              </pre>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
export default function Connect() {
  const [user, setUser] = useState<any>(),
    [locked, setLocked] = useState(false),
    [account, setAccount] = useState<any>();
  const [op, setOp] = useState<any>(),
    [ok, setOK] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [choices, setChoices] = useState(['content', 'records', 'write']);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '请重试');
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    const a = (await (await pagesApi('/api/account')).json()) as {
      vaultLocked?: boolean;
      user?: { id: string; email: string };
    };
    if (a.vaultLocked || !a.user) {
      setLocked(!!a.vaultLocked);
      setUser(null);
      setAccount(null);
      setOp(null);
      return;
    }
    setUser(a.user);
    setLocked(false);
    const info = await request('list', {}, a.user.id);
    setAccount(info);
    if (changeId) setOp(await request('inspect', { id: changeId }, a.user.id));
  }
  useEffect(() => {
    if (window.top !== window.self) {
      setError('请在独立窗口打开 Reviewbox Connect。');
      return;
    }
    void run(refresh);
  }, []);
  const task = connecting
    ? '连接 Reviewbox Studio'
    : op
      ? op.title
      : user
        ? '管理连接'
        : '登录 Reviewbox';
  const allowed = account?.connections?.some((g: any) => g.id === op?.grant_id);
  return (
    <main className="rb-connect">
      <header>
        <a href="./">
          Reviewbox<span>.</span>
        </a>
        <span>
          <Link2 size={17} /> Connect
        </span>
      </header>
      <article>
        <h1>{task}</h1>
        {user && (
          <div className="sc-row">
            <span>
              {user.email} · {account?.plan ?? '…'}
            </span>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await pagesApi('/api/account', {
                    method: 'POST',
                    body: JSON.stringify({ action: 'logout' }),
                  });
                  await switchAccount(null);
                  await refresh();
                })
              }
            >
              切换账号
            </button>
          </div>
        )}
        {user === null && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              void run(async () => {
                if (locked) {
                  await unlockPages(String(form.get('key')));
                  await refresh();
                  return;
                }
                const r = await pagesApi('/api/account', {
                  method: 'POST',
                  body: JSON.stringify({
                    action: 'login',
                    email: form.get('email'),
                    password: form.get('password'),
                  }),
                });
                const data = (await r.json()) as {
                  error?: string;
                  user?: { id: string };
                };
                if (!data.user) throw Error(data.error ?? '登录未完成');
                await switchAccount(data.user.id);
                await refresh();
              });
            }}
          >
            <p>
              {locked
                ? '首次在此浏览器使用，请先解锁 Reviewbox 的站点配置。'
                : '使用现有账号继续，密码只提交给 Reviewbox 账号服务。'}
            </p>
            {locked ? (
              <label>
                站点解锁口令
                <input
                  key="unlock"
                  name="key"
                  type="password"
                  autoComplete="off"
                  required
                />
              </label>
            ) : (
              <>
                <label>
                  邮箱
                  <input
                    type="email"
                    name="email"
                    autoComplete="username"
                    required
                  />
                </label>
                <label>
                  密码
                  <input
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                </label>
              </>
            )}
            <button className="sc-primary" disabled={busy}>
              {locked ? '解锁站点' : '登录并继续'}
              <ArrowRight size={18} />
            </button>
          </form>
        )}
        {account && connecting && (
          <>
            <p>选择允许 Studio 使用的云端数据。你可以随时在这里撤销授权。</p>
            {scopes.map(([id, label, hint, Icon]) => (
              <label className="sc-choice" key={id}>
                <Icon size={21} />
                <span>
                  <b>{label}</b>
                  <small>{hint}</small>
                </span>
                <input
                  type="checkbox"
                  checked={choices.includes(id)}
                  onChange={(e) =>
                    setChoices(
                      e.target.checked
                        ? [
                            ...new Set([
                              ...choices,
                              id,
                              ...(id === 'write'
                                ? ['content']
                                : id === 'delete'
                                  ? ['content', 'write']
                                  : []),
                            ]),
                          ]
                        : choices.filter(
                            (s) =>
                              s !== id &&
                              !(
                                id === 'content' &&
                                ['write', 'delete'].includes(s)
                              ) &&
                              !(id === 'write' && s === 'delete'),
                          ),
                    )
                  }
                />
              </label>
            ))}
            <button
              className="sc-primary"
              disabled={!choices.length || busy}
              onClick={() =>
                void run(async () => {
                  const result = await request(
                    'authorize',
                    { params, permissions: choices },
                    user.id,
                  );
                  const next = new URL(result.redirect);
                  if (
                    next.origin !== 'https://chatgpt.com' ||
                    next.pathname !== '/connector_platform_oauth_redirect'
                  )
                    throw Error('回调地址不受信任');
                  location.replace(next.href);
                })
              }
            >
              允许 {choices.length} 项并返回 ChatGPT <ArrowRight size={18} />
            </button>
            <a className="sc-back" href="./">
              取消并返回 Reviewbox
            </a>
          </>
        )}
        {op && !connecting && (
          <>
            <p>
              {status(op)} · {date(op.created)} · 左侧为原内容，右侧为变更后内容
            </p>
            <Diff op={op} key={op.id} />
            {status(op) === '待确认' && (
              <>
                {!allowed && (
                  <p>原连接已过期或撤销，请重新连接后再次生成预览。</p>
                )}
                {op.requires_delete && (
                  <label className="sc-choice">
                    <Trash2 size={18} />
                    我已核对并同意本次删除
                    <input
                      type="checkbox"
                      checked={ok}
                      onChange={(e) => setOK(e.target.checked)}
                    />
                  </label>
                )}
                <button
                  className="sc-primary"
                  disabled={busy || !allowed || (op.requires_delete && !ok)}
                  onClick={() =>
                    void run(async () => {
                      await request(
                        'apply',
                        { id: op.id, confirm: true, confirmDelete: ok },
                        user.id,
                      );
                      await refresh();
                    })
                  }
                >
                  确认并写入 Reviewbox <Check size={18} />
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await request('cancel', { id: op.id }, user.id);
                      await refresh();
                    })
                  }
                >
                  取消本次修改
                </button>
              </>
            )}
            {op.applied && (
              <p>
                已写入云端。请在学习设备上同步。需要撤销时，可让 Studio
                为下方操作编号生成回滚预览。
                <br />
                {op.id}
              </p>
            )}
            <a className="sc-back" href="?connect=studio">
              <ArrowLeft size={16} />
              全部连接与记录
            </a>
          </>
        )}
        {account && !connecting && !op && (
          <>
            <h2>已授权的连接</h2>
            {!account.connections.length && (
              <p>
                还未连接。请在 ChatGPT 中打开 Reviewbox
                Studio，选择连接账号，再返回此页授权。
              </p>
            )}
            {account.connections.map((g: any) => (
              <div className="sc-row" key={g.id}>
                <span>
                  Reviewbox Studio · {date(g.created)}
                  <small>
                    {scopes
                      .filter(([id]) => g.permissions.includes(id))
                      .map((s) => s[1])
                      .join('、')}
                  </small>
                </span>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await request('revoke', { id: g.id }, user.id);
                      await refresh();
                    })
                  }
                >
                  撤销授权
                </button>
              </div>
            ))}
            <h2>最近的操作</h2>
            {!account.history.length && <p>暂无修改记录</p>}
            {account.history.map((h: any) => (
              <a
                className="sc-row"
                key={h.id}
                href={'?connect=studio&change=' + h.id}
              >
                <span>
                  {h.title}
                  <small>{date(h.created)}</small>
                </span>
                {status(h)}
                <ArrowRight size={17} />
              </a>
            ))}
          </>
        )}
        {busy && <small role="status">正在连接…</small>}
        {error && <p role="alert">{error}</p>}
      </article>
      <footer>
        <ShieldCheck size={17} />
        考试成绩与作答历史始终只读
      </footer>
    </main>
  );
}
