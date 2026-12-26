import { isAndroidOffline } from '../utils/offlineMode';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type SetStateAction } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { v4 as uuidv4 } from 'uuid';
import { CampaignData, CampaignSummary, CampaignTheme } from '../types';
import { dataService, DEFAULT_CAMPAIGN_DATA } from '../services/dataService';
import {
  applyThemeToDocument,
  loadStoredCustomThemes,
  removeCustomTheme as removeStoredCustomTheme,
  resolveSelectedCustomTheme,
  saveCustomThemes,
  type CustomThemeConfig,
  upsertCustomTheme as upsertStoredCustomTheme,
} from '../features/themes/themeService';
import {
  CampaignContextType,
  CampaignDataContextValue,
  CampaignSessionContextValue,
  CampaignTabsContextValue,
  CampaignThemeContextValue,
  Tab,
} from './campaign/types';
import { authError, authService, importLegacyProfiles, userProfile } from '../services/authService';
import { campaignAccessService } from '../services/campaignAccessService';
import { campaignV2Service } from '../services/campaignV2Service';
import { VersionConflictError } from '../services/conflictError';
import { getCampaignBundleQueryOptions, getCampaignListQueryOptions } from '../query/campaignQueries';
import { queryKeys } from '../query/queryKeys';

const CampaignDataContext = createContext<CampaignDataContextValue | undefined>(undefined);
const CampaignSessionContext = createContext<CampaignSessionContextValue | undefined>(undefined);
const CampaignThemeContext = createContext<CampaignThemeContextValue | undefined>(undefined);
const CampaignTabsContext = createContext<CampaignTabsContextValue | undefined>(undefined);

const AUTO_SAVE_DELAY_MS = 1200;
const SAVE_NOTICE_DELAY_MS = 900;
const UNSAVED_WARNING_DELAY_MS = 5000;

const useRequiredContext = <T,>(context: React.Context<T | undefined>, name: string) => {
  const value = useContext(context);
  if (value === undefined) {
    throw new Error(`${name} must be used within a CampaignProvider`);
  }
  return value;
};

export const CampaignProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<CampaignSessionContextValue['user']>(null);
  const [authStatus, setAuthStatus] = useState<CampaignSessionContextValue['authStatus']>(null);
  const [currentCampaignId, setCurrentCampaignId] = useState<string | null>(null);
  const [campaignDataState, setCampaignDataState] = useState<CampaignData>(DEFAULT_CAMPAIGN_DATA);
  const [campaignList, setCampaignList] = useState<CampaignSessionContextValue['campaignList']>([]);
  const [theme, setTheme] = useState<CampaignTheme>('default');
  const [customThemes, setCustomThemes] = useState<CustomThemeConfig[]>([]);
  const [selectedCustomThemeName, setSelectedCustomThemeName] = useState<string | null>(null);
  const [fileHandle, setFileHandle] = useState<any>(null);
  const [isSessionBootstrapping, setIsSessionBootstrapping] = useState(true);
  const [isCampaignLoading, setIsCampaignLoading] = useState(false);
  const [isCampaignSaving, setIsCampaignSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [lastSaveError, setLastSaveError] = useState<string | null>(null);
  const [showSavingNotice, setShowSavingNotice] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [showUnsavedWarning, setShowUnsavedWarning] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsavedWarningTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<CampaignData | null>(null);
  const isComposingRef = useRef(false);
  const saveDeferredByCompositionRef = useRef(false);
  const bundleVersionRef = useRef(0);
  const bundleWriteTokenRef = useRef('');
  const savePromiseRef = useRef<Promise<boolean> | null>(null);
  const isReloadingRef = useRef(false);
  const mountedRef = useRef(true);

  const clearSessionError = useCallback(() => {
    setSessionError(null);
  }, []);

  const clearUnsavedWarningTimer = useCallback(() => {
    if (unsavedWarningTimerRef.current) {
      clearTimeout(unsavedWarningTimerRef.current);
      unsavedWarningTimerRef.current = null;
    }
  }, []);

  const clearSavingNoticeTimer = useCallback(() => {
    if (savingNoticeTimerRef.current) {
      clearTimeout(savingNoticeTimerRef.current);
      savingNoticeTimerRef.current = null;
    }
  }, []);

  const resetUnsavedState = useCallback(() => {
    clearUnsavedWarningTimer();
    setHasUnsavedChanges(false);
    setShowUnsavedWarning(false);
    setLastSaveError(null);
  }, [clearUnsavedWarningTimer]);

  const scheduleUnsavedWarning = useCallback(() => {
    clearUnsavedWarningTimer();
    unsavedWarningTimerRef.current = setTimeout(() => {
      unsavedWarningTimerRef.current = null;
      if (mountedRef.current && pendingSaveRef.current) {
        setShowUnsavedWarning(true);
      }
    }, UNSAVED_WARNING_DELAY_MS);
  }, [clearUnsavedWarningTimer]);

  const mergeCampaignSummary = useCallback((
    items: CampaignSummary[],
    nextSummary: Pick<CampaignSummary, 'id' | 'name' | 'description' | 'lastModified'> & Partial<CampaignSummary>
  ) => (
    items.map((item) => (
      item.id === nextSummary.id
        ? {
            ...item,
            ...nextSummary,
          }
        : item
    ))
  ), []);

  const setCampaignListForUser = useCallback((
    targetUserId: string | undefined,
    updater: CampaignSummary[] | ((prev: CampaignSummary[]) => CampaignSummary[])
  ) => {
    setCampaignList((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (targetUserId) {
        queryClient.setQueryData(queryKeys.campaigns.v2List(targetUserId), next);
      }
      return next;
    });
  }, [queryClient]);

  const syncCampaignSummary = useCallback((data: CampaignData, campaignId: string, targetUserId?: string) => {
    setCampaignList((prev) => {
      const nextSummary = {
        id: campaignId,
        name: data.meta.projectName,
        description: data.meta.description || '',
        lastModified: data.meta.lastModified || Date.now(),
      };
      const next = mergeCampaignSummary(prev, nextSummary);
      if (targetUserId) {
        queryClient.setQueryData(queryKeys.campaigns.v2List(targetUserId), next);
      }
      return next;
    });
  }, [mergeCampaignSummary, queryClient]);

  const refreshCampaignList = useCallback(async (nextUser: CampaignSessionContextValue['user']) => {
    if (!nextUser) {
      setCampaignList([]);
      return [];
    }
    const items = await queryClient.fetchQuery({
      ...getCampaignListQueryOptions(nextUser),
      staleTime: 0,
    });
    if (mountedRef.current) {
      setCampaignList(items);
    }
    return items;
  }, [queryClient]);

  const applyLoadedCampaign = useCallback((
    campaignId: string,
    bundle: CampaignData,
    version: number,
    targetUserId?: string,
    writeToken: string = ''
  ) => {
    bundleVersionRef.current = version;
    bundleWriteTokenRef.current = writeToken;
    setLastSavedAt(typeof bundle.meta.lastModified === 'number' ? bundle.meta.lastModified : null);
    pendingSaveRef.current = null;
    resetUnsavedState();
    if (targetUserId) {
      queryClient.setQueryData(queryKeys.campaigns.bundle(campaignId, targetUserId), {
        campaignId,
        version,
        bundle,
        writeToken,
        redacted: !writeToken,
      });
    }
    setCampaignDataState({
      ...bundle,
      id: campaignId,
    });
    setCurrentCampaignId(campaignId);
    syncCampaignSummary(
      {
        ...bundle,
        id: campaignId,
      },
      campaignId,
      targetUserId
    );
  }, [queryClient, resetUnsavedState, syncCampaignSummary]);

  const reloadCurrentCampaign = useCallback(async (options?: { discardUnsavedChanges?: boolean }) => {
    if (!currentCampaignId || !user) {
      return;
    }
    if (isReloadingRef.current) return;
    const blockedReason = savePromiseRef.current
      ? '正在保存当前修改，请等待保存结束后再重新加载。'
      : pendingSaveRef.current && !options?.discardUnsavedChanges
        ? '当前有未保存修改，已阻止重新加载。请先导出当前内容，或通过“重新加载远端版本”明确选择放弃修改。'
        : null;
    if (blockedReason) {
      setSessionError(blockedReason);
      throw new Error(blockedReason);
    }
    const pendingBeforeReload = pendingSaveRef.current;
    isReloadingRef.current = true;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    saveDeferredByCompositionRef.current = false;
    clearSessionError();
    setIsCampaignLoading(true);
    try {
      const result = await queryClient.fetchQuery({
        ...getCampaignBundleQueryOptions(currentCampaignId, user),
        staleTime: 0,
      });
      if (!mountedRef.current) {
        return;
      }
      if (pendingSaveRef.current !== pendingBeforeReload) {
        throw new Error('加载期间产生了新的修改，已保留当前内容并取消替换。请先导出或保存当前内容后再重新加载。');
      }
      applyLoadedCampaign(currentCampaignId, result.bundle, result.version, user.id, result.writeToken || '');
    } catch (error) {
      if (mountedRef.current) {
        setSessionError(error instanceof Error ? error.message : '重新加载模组失败。');
      }
      throw error;
    } finally {
      isReloadingRef.current = false;
      if (mountedRef.current) {
        setIsCampaignLoading(false);
      }
    }
  }, [applyLoadedCampaign, clearSessionError, currentCampaignId, queryClient, user]);

  const reloadCampaignList = useCallback(async () => {
    if (!user) {
      setCampaignList([]);
      return;
    }
    clearSessionError();
    try {
      await refreshCampaignList(user);
    } catch (error) {
      if (mountedRef.current) {
        setSessionError(error instanceof Error ? error.message : '刷新模组列表失败。');
      }
      throw error;
    }
  }, [clearSessionError, refreshCampaignList, user]);

  const flushPendingSave = useCallback(async () => {
    const campaignId = currentCampaignId;
    const targetUser = user;
    if (isReloadingRef.current) return false;
    if (savePromiseRef.current) {
      return savePromiseRef.current;
    }
    if (!campaignId || !targetUser || !pendingSaveRef.current) {
      return true;
    }

    const savePromise = (async () => {
      if (mountedRef.current) {
        setIsCampaignSaving(true);
      }

      while (pendingSaveRef.current) {
        const targetData = pendingSaveRef.current;
        const nextData: CampaignData = {
          ...targetData,
          id: campaignId,
          meta: {
            ...targetData.meta,
            lastModified: Date.now(),
          },
        };

        // Claim this snapshot before the request starts. Any edits made while it
        // is in flight will install a newer snapshot for the next loop iteration.
        pendingSaveRef.current = null;

        try {
          const result = await campaignV2Service.saveBundle(
            campaignId,
            nextData,
            targetUser,
            bundleVersionRef.current,
            bundleWriteTokenRef.current
          );
          if (!mountedRef.current) {
            return true;
          }

          bundleVersionRef.current = result.version;
          bundleWriteTokenRef.current = result.writeToken || '';
          setLastSavedAt(Date.now());
          setLastSaveError(null);
          queryClient.setQueryData(queryKeys.campaigns.bundle(campaignId, targetUser.id), result);
          syncCampaignSummary(result.bundle, campaignId, targetUser.id);
          setSessionError(null);

          if (!pendingSaveRef.current) {
            applyLoadedCampaign(campaignId, result.bundle, result.version, targetUser.id, result.writeToken || '');
          }
        } catch (error) {
          if (mountedRef.current) {
            setLastSaveError(error instanceof Error ? error.message : '保存失败');
            // A newer pending snapshot already contains this snapshot's changes.
            pendingSaveRef.current ??= nextData;
            setHasUnsavedChanges(true);
            setShowUnsavedWarning(true);
            clearUnsavedWarningTimer();
            if (error instanceof VersionConflictError) {
              setSessionError('检测到模组版本冲突：远端已有更新，当前修改仍保留在本页，尚未写入后端。请先导出当前内容，再决定是否放弃修改并加载远端版本。');
            } else {
              setSessionError(
                `模组保存失败：${error instanceof Error ? error.message : '未知错误'}。当前修改尚未写入后端，请在保存成功前不要刷新页面或关闭窗口。`
              );
            }
          }
          return false;
        }
      }

      return true;
    })();
    savePromiseRef.current = savePromise;

    try {
      return await savePromise;
    } finally {
      if (savePromiseRef.current === savePromise) {
        savePromiseRef.current = null;
      }
      if (mountedRef.current) {
        setIsCampaignSaving(false);
      }
    }
  }, [applyLoadedCampaign, clearUnsavedWarningTimer, currentCampaignId, queryClient, syncCampaignSummary, user]);

  const scheduleCampaignSave = useCallback((data: CampaignData) => {
    pendingSaveRef.current = data;
    setHasUnsavedChanges(true);
    scheduleUnsavedWarning();
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      if (isComposingRef.current) {
        // Avoid interrupting IME composition with a save-triggered rerender.
        saveDeferredByCompositionRef.current = true;
        return;
      }
      void flushPendingSave();
    }, AUTO_SAVE_DELAY_MS);
  }, [flushPendingSave, scheduleUnsavedWarning]);

  const setCampaignData = useCallback((update: SetStateAction<CampaignData>) => {
    setCampaignDataState((prev) => {
      const next = typeof update === 'function' ? update(prev) : update;
      if (next === prev) return prev;
      if (currentCampaignId) {
        scheduleCampaignSave({
          ...next,
          id: currentCampaignId,
        });
      }
      return next;
    });
  }, [currentCampaignId, scheduleCampaignSave]);

  useEffect(() => {
    const handleCompositionStart = () => {
      isComposingRef.current = true;
    };
    const handleCompositionEnd = () => {
      isComposingRef.current = false;
      if (!saveDeferredByCompositionRef.current || !pendingSaveRef.current) {
        return;
      }
      saveDeferredByCompositionRef.current = false;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        if (isComposingRef.current) {
          saveDeferredByCompositionRef.current = true;
          return;
        }
        void flushPendingSave();
      }, AUTO_SAVE_DELAY_MS);
    };

    window.addEventListener('compositionstart', handleCompositionStart, true);
    window.addEventListener('compositionend', handleCompositionEnd, true);

    return () => {
      window.removeEventListener('compositionstart', handleCompositionStart, true);
      window.removeEventListener('compositionend', handleCompositionEnd, true);
    };
  }, [flushPendingSave]);

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    void (async () => {
      try {
        let status = await authService.status();
        if (!active) return;
        // Keep sign-in available even if conflicting browser profiles need manual attention.
        setAuthStatus(status);
        if (!isAndroidOffline && status.canImportLegacy && await importLegacyProfiles()) {
          status = await authService.status();
          if (!active) return;
          setAuthStatus(status);
        }
        if (!active) return;
        let currentUser = status.user ? userProfile(status.user) : null;
        if (isAndroidOffline && currentUser?.id !== 'android-local') {
          currentUser = await authService.login('本机', '');
        }
        if (!active || !currentUser) return;
        setUser(currentUser);
        const items = await refreshCampaignList(currentUser);
        const lastCampaignId = localStorage.getItem('trpg_last_campaign_id');
        if (!active || !lastCampaignId || !items.some((item) => item.id === lastCampaignId)) return;
        setIsCampaignLoading(true);
        const result = await queryClient.fetchQuery(getCampaignBundleQueryOptions(lastCampaignId, currentUser));
        if (active) applyLoadedCampaign(lastCampaignId, result.bundle, result.version, currentUser.id, result.writeToken || '');
      } catch (error) {
        if (active) {
          const message = authError(error, '启动失败，请检查连接后重试。');
          setSessionError(localStorage.getItem('trpg_users') ? '旧档案仍保留在浏览器中。' + message : message);
        }
      } finally {
        if (active) {
          setIsCampaignLoading(false);
          setIsSessionBootstrapping(false);
        }
      }
    })();
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [applyLoadedCampaign, queryClient, refreshCampaignList]);

  useEffect(() => {
    const storedCustomThemes = loadStoredCustomThemes();
    setCustomThemes(storedCustomThemes.themes);
    setSelectedCustomThemeName(storedCustomThemes.selectedName);
    const storedTheme = localStorage.getItem('trpg_theme') as CampaignTheme;
    if (storedTheme) {
      setTheme(storedTheme);
    }
  }, []);

  const activeCustomTheme = useMemo(
    () => resolveSelectedCustomTheme(customThemes, selectedCustomThemeName),
    [customThemes, selectedCustomThemeName]
  );

  useEffect(() => {
    if (isSessionBootstrapping) return;
    if (currentCampaignId) {
      localStorage.setItem('trpg_last_campaign_id', currentCampaignId);
    } else {
      localStorage.removeItem('trpg_last_campaign_id');
    }
  }, [currentCampaignId, isSessionBootstrapping]);

  useEffect(() => {
    localStorage.setItem('trpg_theme', theme);
    applyThemeToDocument(theme, activeCustomTheme);
  }, [activeCustomTheme, theme]);

  useEffect(() => {
    if (theme === 'custom' && !activeCustomTheme) {
      setTheme('default');
    }
  }, [activeCustomTheme, theme]);

  const selectCustomTheme = useCallback((name: string | null) => {
    setSelectedCustomThemeName(name);
    saveCustomThemes(customThemes, name);
  }, [customThemes]);

  const upsertCustomTheme = useCallback((nextTheme: CustomThemeConfig) => {
    setCustomThemes((prev) => {
      const nextThemes = upsertStoredCustomTheme(prev, nextTheme);
      saveCustomThemes(nextThemes, nextTheme.name);
      return nextThemes;
    });
    setSelectedCustomThemeName(nextTheme.name);
  }, []);

  const removeCustomTheme = useCallback((name: string) => {
    const nextThemes = removeStoredCustomTheme(customThemes, name);
    const nextSelectedName =
      selectedCustomThemeName === name ? nextThemes[0]?.name || null : selectedCustomThemeName;
    setCustomThemes(nextThemes);
    setSelectedCustomThemeName(nextSelectedName);
    saveCustomThemes(nextThemes, nextSelectedName);
  }, [customThemes, selectedCustomThemeName]);

  useEffect(() => {
    setTabs((prevTabs) =>
      prevTabs.map((tab) => {
        const list = (campaignDataState as unknown as Record<string, any[]>)[tab.type];
        if (!Array.isArray(list)) return tab;
        const target = list.find((item) => item.id === tab.entityId);
        if (!target?.name || target.name === tab.title) return tab;
        return { ...tab, title: target.name };
      })
    );
  }, [campaignDataState]);

  useEffect(() => {
    clearSavingNoticeTimer();
    if (!isCampaignSaving || !currentCampaignId) {
      setShowSavingNotice(false);
      return;
    }
    savingNoticeTimerRef.current = setTimeout(() => {
      savingNoticeTimerRef.current = null;
      if (mountedRef.current && isCampaignSaving) {
        setShowSavingNotice(true);
      }
    }, SAVE_NOTICE_DELAY_MS);

    return () => {
      clearSavingNoticeTimer();
    };
  }, [clearSavingNoticeTimer, currentCampaignId, isCampaignSaving]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
      clearSavingNoticeTimer();
      clearUnsavedWarningTimer();
    };
  }, [clearSavingNoticeTimer, clearUnsavedWarningTimer]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges) {
        return;
      }
      event.preventDefault();
      event.returnValue = '当前模组仍有未保存修改，关闭页面可能丢失这些变更。';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges]);

  const login = useCallback<CampaignSessionContextValue['login']>(async (username, password, createAccount, adminToken) => {
    const nextUser = await authService.login(username, password, createAccount, adminToken);
    queryClient.clear();
    campaignAccessService.clearAll();
    setSessionError(null);
    setUser(nextUser);
    try {
      const [status] = await Promise.all([authService.status(), refreshCampaignList(nextUser)]);
      setAuthStatus(status);
    } catch (error) {
      setSessionError(authError(error, '获取模组列表失败，请刷新重试。'));
    }
  }, [queryClient, refreshCampaignList]);

  const updateLoginPassword = useCallback(async (password: string) => {
    if (user) setUser(await authService.updatePassword(user, password));
  }, [user]);

  const updateAuthMode = useCallback<CampaignSessionContextValue['updateAuthMode']>(async (mode) => {
    if (user) setAuthStatus(await authService.updateMode(user, mode));
  }, [user]);

  const logout = useCallback(async () => {
    if (!user || isCampaignLoading || isCampaignSaving) return;
    if (!(await flushPendingSave())) return;
    setIsSessionBootstrapping(true);
    try {
      await authService.logout(user);
      queryClient.clear();
      campaignAccessService.clearAll();
      localStorage.removeItem('trpg_last_campaign_id');
      setUser(null);
      setAuthStatus(null);
      setCurrentCampaignId(null);
      setCampaignDataState(DEFAULT_CAMPAIGN_DATA);
      setCampaignList([]);
      setFileHandle(null);
      setTabs([]);
      setActiveTabId(null);
      setLastSavedAt(null);
      resetUnsavedState();
      setSessionError(null);
      bundleVersionRef.current = 0;
      bundleWriteTokenRef.current = '';
      pendingSaveRef.current = null;
      setAuthStatus(await authService.status());
    } catch (error) {
      setSessionError(authError(error, '无法确认退出状态，请刷新后重试。'));
    } finally {
      setIsSessionBootstrapping(false);
    }
  }, [user, isCampaignLoading, isCampaignSaving, flushPendingSave, queryClient, resetUnsavedState]);

  const switchCampaign = useCallback(async (id: string) => {
    if (!user) {
      throw new Error('当前用户信息缺失，请重新登录后再试。');
    }
    if (currentCampaignId === id && currentCampaignId) {
      return;
    }
    clearSessionError();
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const flushed = await flushPendingSave();
    if (!flushed) {
      return;
    }
    setIsCampaignLoading(true);
    try {
      const result = await queryClient.fetchQuery({
        ...getCampaignBundleQueryOptions(id, user),
        staleTime: 0,
      });
      if (!mountedRef.current) {
        return;
      }
      applyLoadedCampaign(id, result.bundle, result.version, user.id, result.writeToken || '');
    } catch (error) {
      if (mountedRef.current) {
        setSessionError(error instanceof Error ? error.message : '模组加载失败。');
      }
      throw error;
    } finally {
      if (mountedRef.current) {
        setIsCampaignLoading(false);
      }
    }
  }, [applyLoadedCampaign, clearSessionError, currentCampaignId, flushPendingSave, queryClient, user]);

  const createNewCampaign = useCallback(async (name: string, description: string) => {
    if (!user) {
      throw new Error('当前用户信息缺失，请重新登录后再试。');
    }
    clearSessionError();
    setIsCampaignLoading(true);
    try {
      const result = await campaignV2Service.create(user, name, description);
      if (!mountedRef.current) {
        return;
      }
      setCampaignListForUser(user.id, (prev) => [result.summary, ...prev.filter((item) => item.id !== result.summary.id)]);
      applyLoadedCampaign(result.summary.id, result.bundle.bundle, result.bundle.version, user.id, result.bundle.writeToken || '');
    } catch (error) {
      if (mountedRef.current) {
        setSessionError(error instanceof Error ? error.message : '创建模组失败。');
      }
      throw error;
    } finally {
      if (mountedRef.current) {
        setIsCampaignLoading(false);
      }
    }
  }, [applyLoadedCampaign, clearSessionError, setCampaignListForUser, user]);

  const exitCampaign = useCallback(() => {
    void (async () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const flushed = await flushPendingSave();
      if (!flushed) {
        return;
      }
      setCurrentCampaignId(null);
      setCampaignDataState(DEFAULT_CAMPAIGN_DATA);
      resetUnsavedState();
      pendingSaveRef.current = null;
      bundleVersionRef.current = 0;
      bundleWriteTokenRef.current = '';
    })();
  }, [flushPendingSave, resetUnsavedState]);

  const deleteCampaign = useCallback(async (id: string) => {
    if (!user) {
      throw new Error('当前用户信息缺失，请重新登录后再试。');
    }
    clearSessionError();
    setIsCampaignLoading(true);
    try {
      await campaignV2Service.delete(id, user);
      if (!mountedRef.current) {
        return;
      }
      setCampaignListForUser(user.id, (prev) => prev.filter((item) => item.id !== id));
      queryClient.removeQueries({ queryKey: queryKeys.campaigns.bundle(id, user.id) });
      if (currentCampaignId === id) {
        setCurrentCampaignId(null);
        setCampaignDataState(DEFAULT_CAMPAIGN_DATA);
        resetUnsavedState();
        pendingSaveRef.current = null;
        bundleVersionRef.current = 0;
        bundleWriteTokenRef.current = '';
      }
    } catch (error) {
      if (mountedRef.current) {
        setSessionError(error instanceof Error ? error.message : '删除模组失败。');
      }
      throw error;
    } finally {
      if (mountedRef.current) {
        setIsCampaignLoading(false);
      }
    }
  }, [clearSessionError, currentCampaignId, queryClient, resetUnsavedState, setCampaignListForUser, user]);

  const saveCampaign = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await flushPendingSave();
  }, [flushPendingSave]);

  const saveToFileSystem = useCallback(async () => {
    const handle = await dataService.saveToFileSystem(campaignDataState, fileHandle);
    if (handle) setFileHandle(handle);
  }, [campaignDataState, fileHandle]);

  const exportData = useCallback(() => {
    dataService.exportData(campaignDataState);
  }, [campaignDataState]);

  const updateEntity = useCallback((collection: keyof CampaignData, item: any) => {
    setCampaignData((prev) => {
      if (!Array.isArray(prev[collection])) return prev;
      const list = prev[collection] as any[];
      const index = list.findIndex((entry: any) => entry.id === item.id);
      const newList = index >= 0
        ? list.map((entry, entryIndex) => (entryIndex === index ? { ...item, updatedAt: Date.now() } : entry))
        : [...list, { ...item, updatedAt: Date.now() }];
      return { ...prev, [collection]: newList } as CampaignData;
    });
  }, [setCampaignData]);

  const addEntity = useCallback((collection: keyof CampaignData, item: any) => {
    updateEntity(collection, item);
  }, [updateEntity]);

  const deleteEntity = useCallback(async (collection: keyof CampaignData, id: string) => {
    // Persist the latest content before the server captures the deleted entity.
    if (savePromiseRef.current && !(await savePromiseRef.current)) return false;
    if (!(await flushPendingSave())) return false;
    setCampaignData((prev) => {
      if (prev.id !== currentCampaignId) return prev;
      if (!Array.isArray(prev[collection])) return prev;
      const list = prev[collection] as any[];
      const newList = list.filter((entry: any) => entry.id !== id);
      return { ...prev, [collection]: newList } as CampaignData;
    });
    return true;
  }, [currentCampaignId, flushPendingSave, setCampaignData]);

  const reorderEntities = useCallback((collection: keyof CampaignData, orderedIds: string[]) => {
    setCampaignData((prev) => {
      if (!Array.isArray(prev[collection])) return prev;
      const list = prev[collection] as any[];
      const byId = new Map(list.map((item: any) => [item.id, item]));
      const idSet = new Set(orderedIds);
      const orderedItems = orderedIds
        .map((id) => byId.get(id))
        .filter(Boolean);
      const remainingItems = list.filter((item: any) => !idSet.has(item.id));
      const newList = [...orderedItems, ...remainingItems].map((item: any, index) => ({
        ...item,
        updatedAt: item.updatedAt || Date.now(),
        sortOrder: index,
      }));
      return { ...prev, [collection]: newList } as CampaignData;
    });
  }, [setCampaignData]);

  const openInTab = useCallback((
    type: string,
    entityId: string,
    title: string,
    targetSectionTitleLower?: string,
    targetSubItemId?: string
  ) => {
    setTabs((prevTabs) => {
      const current = prevTabs.find((tab) => tab.type === type && tab.entityId === entityId);
      if (current) {
        setActiveTabId(current.id);
        if (!targetSectionTitleLower && !targetSubItemId) {
          return prevTabs;
        }
        return prevTabs.map((tab) =>
          tab.id === current.id
            ? {
                ...tab,
                targetSectionTitleLower,
                targetSubItemId,
              }
            : tab
        );
      }

      const newTab: Tab = {
        id: uuidv4(),
        type,
        entityId,
        title,
        targetSectionTitleLower,
        targetSubItemId,
      };
      setActiveTabId(newTab.id);
      return [...prevTabs, newTab];
    });
  }, []);

  const closeTab = useCallback((tabId: string) => {
    setTabs((prevTabs) => {
      const newTabs = prevTabs.filter((tab) => tab.id !== tabId);
      setActiveTabId((currentActiveTabId) => (
        currentActiveTabId === tabId ? (newTabs.length > 0 ? newTabs[newTabs.length - 1].id : null) : currentActiveTabId
      ));
      return newTabs;
    });
  }, []);

  const dataValue = useMemo<CampaignDataContextValue>(() => ({
    campaignData: campaignDataState,
    setCampaignData,
    updateEntity,
    deleteEntity,
    addEntity,
    reorderEntities,
  }), [addEntity, campaignDataState, deleteEntity, reorderEntities, setCampaignData, updateEntity]);

  const sessionValue = useMemo<CampaignSessionContextValue>(() => ({
    saveCampaign,
    saveToFileSystem,
    user,
    authStatus,
    login,
    logout,
    updateLoginPassword,
    updateAuthMode,
    currentCampaignId,
    campaignList,
    isSessionBootstrapping,
    isCampaignLoading,
    isCampaignSaving,
    lastSavedAt,
    lastSaveError,
    showSavingNotice,
    hasUnsavedChanges,
    showUnsavedWarning,
    sessionError,
    clearSessionError,
    reloadCampaignList,
    reloadCurrentCampaign,
    switchCampaign,
    createNewCampaign,
    deleteCampaign,
    exitCampaign,
    exportData,
  }), [
    saveCampaign,
    saveToFileSystem,
    user,
    authStatus,
    login,
    logout,
    updateLoginPassword,
    updateAuthMode,
    currentCampaignId,
    campaignList,
    isSessionBootstrapping,
    isCampaignLoading,
    isCampaignSaving,
    lastSavedAt,
    lastSaveError,
    showSavingNotice,
    hasUnsavedChanges,
    showUnsavedWarning,
    sessionError,
    clearSessionError,
    reloadCampaignList,
    reloadCurrentCampaign,
    switchCampaign,
    createNewCampaign,
    deleteCampaign,
    exitCampaign,
    exportData,
  ]);

  const themeValue = useMemo<CampaignThemeContextValue>(() => ({
    theme,
    setTheme,
    customThemes,
    activeCustomTheme,
    selectedCustomThemeName,
    upsertCustomTheme,
    removeCustomTheme,
    selectCustomTheme,
  }), [activeCustomTheme, customThemes, selectCustomTheme, selectedCustomThemeName, theme, upsertCustomTheme, removeCustomTheme]);

  const tabsValue = useMemo<CampaignTabsContextValue>(() => ({
    tabs,
    activeTabId,
    openInTab,
    closeTab,
    setActiveTabId,
  }), [activeTabId, closeTab, openInTab, tabs]);

  return (
    <CampaignSessionContext.Provider value={sessionValue}>
      <CampaignThemeContext.Provider value={themeValue}>
        <CampaignDataContext.Provider value={dataValue}>
          <CampaignTabsContext.Provider value={tabsValue}>
            {children}
          </CampaignTabsContext.Provider>
        </CampaignDataContext.Provider>
      </CampaignThemeContext.Provider>
    </CampaignSessionContext.Provider>
  );
};

export const useCampaignData = () => useRequiredContext(CampaignDataContext, 'useCampaignData');
export const useCampaignSession = () => useRequiredContext(CampaignSessionContext, 'useCampaignSession');
export const useCampaignTheme = () => useRequiredContext(CampaignThemeContext, 'useCampaignTheme');
export const useCampaignTabs = () => useRequiredContext(CampaignTabsContext, 'useCampaignTabs');

export const useCampaign = (): CampaignContextType => {
  const data = useCampaignData();
  const session = useCampaignSession();
  const themeValue = useCampaignTheme();
  const tabsValue = useCampaignTabs();

  return useMemo(() => ({
    ...data,
    ...session,
    ...themeValue,
    ...tabsValue,
  }), [data, session, themeValue, tabsValue]);
};

export type { Tab, CampaignContextType } from './campaign/types';
