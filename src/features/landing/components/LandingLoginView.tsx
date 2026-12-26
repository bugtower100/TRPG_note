import React from 'react';
import { ChevronDown } from 'lucide-react';
import { useGuide } from '../../../components/common/InteractiveGuide';
import './LandingLoginView.css';

interface LoginUserOption {
  id: string;
  username: string;
  hasPassword: boolean;
}

interface LandingLoginViewProps {
  appVersion: string;
  username: string;
  password: string;
  shared: boolean;
  adminTokenEnabled: boolean;
  legacyPending: boolean;
  working: boolean;
  loginError: string;
  users: LoginUserOption[];
  historyOpen: boolean;
  onlinePreview: boolean | null;
  latency: number | null;
  historyRef: React.RefObject<HTMLDivElement>;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onToggleHistory: () => void;
  onSelectHistoryUser: (username: string) => void;
  onFocusUsername: () => void;
  onRefreshLatency: () => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
}

const LandingLoginView: React.FC<LandingLoginViewProps> = ({
  appVersion,
  username,
  password,
  shared,
  adminTokenEnabled,
  legacyPending,
  working,
  loginError,
  users,
  historyOpen,
  onlinePreview,
  latency,
  historyRef,
  onUsernameChange,
  onPasswordChange,
  onToggleHistory,
  onSelectHistoryUser,
  onFocusUsername,
  onRefreshLatency,
  onSubmit,
}) => {
  const { openUpdates } = useGuide();
  const needsPassword = shared || users.some((user) => user.username === username.trim() && user.hasPassword);
  return (
    <main className="login-page theme-page">
      <svg className="login-stars login-stars--left" viewBox="0 0 220 160" aria-hidden="true" focusable="false">
        <path d="M47 2 C51 26 59 34 83 38 C59 42 51 50 47 74 C43 50 35 42 11 38 C35 34 43 26 47 2Z" />
        <path d="M168 42 C171 61 177 67 196 70 C177 73 171 79 168 98 C165 79 159 73 140 70 C159 67 165 61 168 42Z" />
        <path d="M105 104 C107 116 111 120 123 122 C111 124 107 128 105 140 C103 128 99 124 87 122 C99 120 103 116 105 104Z" />
      </svg>
      <svg className="login-stars" viewBox="0 0 220 160" aria-hidden="true" focusable="false">
        <path d="M47 2 C51 26 59 34 83 38 C59 42 51 50 47 74 C43 50 35 42 11 38 C35 34 43 26 47 2Z" />
        <path d="M168 42 C171 61 177 67 196 70 C177 73 171 79 168 98 C165 79 159 73 140 70 C159 67 165 61 168 42Z" />
        <path d="M105 104 C107 116 111 120 123 122 C111 124 107 128 105 140 C103 128 99 124 87 122 C99 120 103 116 105 104Z" />
      </svg>
      <div className="login-shell">
        <div className="login-panel">
          <div className="login-header">
            <span className="login-eyebrow">欢迎回到冒险之中</span>
            <h1>TRPG 模组笔记</h1>
            <button type="button" className="login-version hover:underline" onClick={openUpdates}>{appVersion} · 本次更新与手册</button>
            <p className="login-subtitle">{shared ? '共享模式 · 使用服务器账号登录' : '本机模式 · 选择已有档案或输入新名字'}</p>
            <img
              src="/login-illustration.gif"
              alt=""
              aria-hidden="true"
              className="login-illustration"
            />
          </div>

        <form onSubmit={onSubmit} className="login-form">
          <div className="login-field">
            <label htmlFor="login-username">用户名 / 昵称</label>
            <div className="relative" ref={historyRef}>
              <div className="login-username-row">
                <input
                  id="login-username"
                  type="text"
                  value={username}
                  onChange={(event) => onUsernameChange(event.target.value)}
                  onFocus={onFocusUsername}
                  autoComplete="username"
                  placeholder="请输入您的名字"
                  required
                />
                {!shared && users.length > 0 && <button
                  type="button"
                  className="login-history-toggle"
                  onClick={onToggleHistory}
                  aria-label="展开历史用户"
                  aria-expanded={historyOpen}
                >
                  <ChevronDown size={18} strokeWidth={1.7} />
                </button>}
              </div>
              {!shared && historyOpen && users.length > 0 && (
                <div className="login-history-list">
                  {users
                    .filter((user) => !username || user.username.toLowerCase().includes(username.toLowerCase()))
                    .map((user) => (
                      <button
                        type="button"
                        key={user.id}
                        onClick={() => onSelectHistoryUser(user.username)}
                      >
                        {user.username}
                      </button>
                    ))}
                </div>
              )}
            </div>
          </div>
          <div className="login-field">
            <label htmlFor="login-password">登录密码</label>
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(event) => onPasswordChange(event.target.value)}
              autoComplete="current-password"
              required={needsPassword}
              placeholder={shared ? '注册时密码至少 4 个字符' : needsPassword ? '请输入档案密码' : '未设置密码时可留空'}
            />
          </div>
          {adminTokenEnabled && (
            <details className="login-field text-sm theme-text-secondary">
              <summary className="cursor-pointer">服务器管理密钥（可选）</summary>
              <input name="adminToken" type="password" autoComplete="off" className="mt-2" aria-label="服务器管理密钥" placeholder="仅服务器管理员填写" />
              <p className="mt-2">填写后，本次登录可管理自动备份和共享资源库。{legacyPending && '登录前会将旧档案导入服务器。'}</p>
            </details>
          )}
          {shared && legacyPending && <p className="text-sm theme-text-secondary">此浏览器有旧档案。请先联系管理员迁移，避免重复注册。</p>}
          <div className="login-connection">
            <span className={`login-connection-dot ${onlinePreview === false ? 'is-offline' : ''}`} aria-hidden="true" />
            <span>
              {onlinePreview === null ? '正在检测连接状态' : (
                onlinePreview
                  ? `已连接后端${typeof latency === 'number' ? `（≈${latency}ms）` : ''}`
                  : '未连接到服务器，请检查地址或重启程序'
              )}
            </span>
            <button
              type="button"
              onClick={onRefreshLatency}
            >
              重新检测
            </button>
          </div>
          {loginError && (
            <div className="login-error" role="alert">{loginError}</div>
          )}

          <div className="flex gap-3">
            <button type="submit" disabled={working} className="login-submit flex-1 disabled:opacity-60">
              {working ? '请稍候…' : shared ? '登录' : '进入系统'}
            </button>
            {shared && <button type="submit" name="register" disabled={working} className="border border-theme px-6 font-semibold text-primary">注册账号</button>}
          </div>
        </form>
        </div>
      </div>
    </main>
  );
};

export default LandingLoginView;
