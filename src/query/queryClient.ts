import { QueryClient } from '@tanstack/react-query';
import { isAndroidOffline } from '../utils/offlineMode';

export const appQueryClient = new QueryClient({
  defaultOptions: {
    // The embedded backend remains reachable even when Android is in airplane mode.
    mutations: { networkMode: isAndroidOffline ? 'always' : 'online' },
    queries: {
      networkMode: isAndroidOffline ? 'always' : 'online',
      retry: false,
      staleTime: 5_000,
      gcTime: 5 * 60 * 1000,
      refetchOnWindowFocus: true,
    },
  },
});
