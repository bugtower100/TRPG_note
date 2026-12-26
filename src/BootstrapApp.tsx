import React, { useCallback, useEffect, useState } from 'react';
import App from './App';
import MigrationStatusScreen from './components/system/MigrationStatusScreen';
import StartupSplashScreen from './components/system/StartupSplashScreen';
import { migrationService, type MigrationStatus } from './services/migrationService';

type BootstrapState =
  | { phase: 'checking'; status: MigrationStatus | null; error: string | null }
  | { phase: 'blocked'; status: MigrationStatus | null; error: string | null }
  | { phase: 'ready'; status: MigrationStatus; error: null };

const BootstrapApp: React.FC = () => {
  const [state, setState] = useState<BootstrapState>({
    phase: 'checking',
    status: null,
    error: null,
  });
  const [adminRequired, setAdminRequired] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [backupPath, setBackupPath] = useState<string | null>(null);

  const runBootstrap = useCallback(async () => {
    setState((prev) => ({
      phase: 'checking',
      status: prev.status,
      error: null,
    }));
    setActionMessage(null);
    setAdminRequired(false);

    try {
      const status = await migrationService.getStatus();
      if (!status.canEnterApp) {
        setState({
          phase: 'blocked',
          status,
          error: null,
        });
        return;
      }

      setState({
        phase: 'ready',
        status,
        error: null,
      });
    } catch (error) {
      setState((prev) => ({
        phase: 'blocked',
        status: prev.status,
        error: error instanceof Error ? error.message : '启动检查失败，请稍后重试。',
      }));
    }
  }, []);

  const handleStartMigration = useCallback(async (adminToken?: string) => {
    setActionLoading(true);
    setActionMessage(null);
    try {
      const result = await migrationService.startMigration(adminToken);
      setBackupPath(result.backupPath ?? null);
      setActionMessage(result.message);
      if (result.status.canEnterApp) {
        await runBootstrap();
      } else {
        setState({
          phase: 'blocked',
          status: result.status,
          error: null,
        });
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'admin_required') {
        setAdminRequired(true);
        setActionMessage('请从服务器本机启动迁移，或输入正确的服务器管理密钥后重试。');
      } else {
        setActionMessage(error instanceof Error ? error.message : '数据库迁移执行失败，请稍后重试。');
      }
    } finally {
      setActionLoading(false);
    }
  }, [runBootstrap]);

  useEffect(() => {
    void runBootstrap();
  }, [runBootstrap]);

  if (state.phase === 'checking') {
    return <StartupSplashScreen message="正在检查数据库状态..." />;
  }

  if (state.phase === 'ready') {
    return <App />;
  }

  return (
    <MigrationStatusScreen
      status={state.status}
      loading={false}
      error={state.error}
      adminRequired={adminRequired}
      actionLoading={actionLoading}
      actionMessage={actionMessage}
      backupPath={backupPath}
      onRetry={() => {
        void runBootstrap();
      }}
      onStartMigration={handleStartMigration}
    />
  );
};

export default BootstrapApp;
