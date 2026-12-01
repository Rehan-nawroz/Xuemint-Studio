import { useCallback, useEffect, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import type { CatalogDetailResponse, CatalogOverview } from './types.js';

export type PluginsData = {
  overview: CatalogOverview | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  details: Record<string, CatalogDetailResponse>;
  detailErrors: Record<string, string>;
  detailLoading: string | null;
  reload: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  loadDetail: (id: string) => Promise<void>;
};

export function usePluginsData(client: StudioApi): PluginsData {
  const [overview, setOverview] = useState<CatalogOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, CatalogDetailResponse>>({});
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});
  const [detailLoading, setDetailLoading] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    try {
      setOverview(await client.get<CatalogOverview>('api/plugin-catalog'));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(false);
    }
  }, [client]);

  const refreshCatalog = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      setOverview(await client.post<CatalogOverview>('api/plugin-catalog/refresh'));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, [client]);

  const loadDetail = useCallback(
    async (id: string) => {
      setDetailLoading(id);
      setDetailErrors((current) => {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
      try {
        const detail = await client.get<CatalogDetailResponse>(`api/plugin-catalog/${encodeURIComponent(id)}`);
        setDetails((current) => ({ ...current, [id]: detail }));
      } catch (failure) {
        setDetailErrors((current) => ({ ...current, [id]: describeError(failure) }));
      } finally {
        setDetailLoading((current) => (current === id ? null : current));
      }
    },
    [client],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  return {
    overview,
    loading,
    refreshing,
    error,
    details,
    detailErrors,
    detailLoading,
    reload,
    refreshCatalog,
    loadDetail,
  };
}
