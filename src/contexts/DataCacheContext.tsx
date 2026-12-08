"use client";

import { createContext, useContext, useRef, useCallback, type ReactNode } from "react";
import type { DocumentData } from "firebase/firestore";
import { loadFirestore } from "../lib/lazyFirestore";
import { ADMIN_UID } from "../lib/constants";

/** `users/{ADMIN_UID}/aggregations/mapClusters`: job counts per city for the US map. */
export interface MapClustersData extends DocumentData {
  clusters?: Record<string, unknown>;
  totalJobs?: number;
}

/** `users/{ADMIN_UID}/aggregations/companyStats`: per-company job counts. */
export interface CompanyStatsData extends DocumentData {
  companies?: Record<string, unknown>;
  totalCompanies?: number;
}

interface CacheEntry {
  data: unknown;
  fetchedAt: number;
}

export interface DataCacheValue {
  getCached: <T = unknown>(key: string) => T | null;
  setCached: (key: string, data: unknown) => void;
  /** Drop one key, or everything when no key is given. */
  invalidate: (key?: string) => void;
  getMapClusters: () => Promise<MapClustersData>;
  getCompanyStats: () => Promise<CompanyStatsData>;
}

const DataCacheContext = createContext<DataCacheValue | null>(null);

const TTL: Record<string, number> = {
  mapClusters: 5 * 60 * 1000,
  companyStats: 5 * 60 * 1000,
  jobs: 2 * 60 * 1000,
};

export function DataCacheProvider({ children }: { children: ReactNode }) {
  const cache = useRef<Record<string, CacheEntry>>({});

  const getCached = useCallback(<T = unknown,>(key: string): T | null => {
    const entry = cache.current[key];
    if (!entry) return null;
    if (Date.now() - entry.fetchedAt > (TTL[key] || 120_000)) {
      delete cache.current[key];
      return null;
    }
    return entry.data as T;
  }, []);

  const setCached = useCallback((key: string, data: unknown) => {
    cache.current[key] = { data, fetchedAt: Date.now() };
  }, []);

  const invalidate = useCallback((key?: string) => {
    if (key) {
      delete cache.current[key];
    } else {
      cache.current = {};
    }
  }, []);

  const getMapClusters = useCallback(async (): Promise<MapClustersData> => {
    const cached = getCached<MapClustersData>("mapClusters");
    if (cached) return cached;

    // (This provider wraps every page, so Firestore is fetched when a page first asks for data: lib/lazyFirestore.)
    const { db, doc, getDoc } = await loadFirestore();
    const snap = await getDoc(doc(db, "users", ADMIN_UID, "aggregations", "mapClusters"));
    if (!snap.exists()) return { clusters: {}, totalJobs: 0 };
    const data = snap.data();
    setCached("mapClusters", data);
    return data;
  }, [getCached, setCached]);

  const getCompanyStats = useCallback(async (): Promise<CompanyStatsData> => {
    const cached = getCached<CompanyStatsData>("companyStats");
    if (cached) return cached;

    const { db, doc, getDoc } = await loadFirestore();
    const snap = await getDoc(doc(db, "users", ADMIN_UID, "aggregations", "companyStats"));
    if (!snap.exists()) return { companies: {}, totalCompanies: 0 };
    const data = snap.data();
    setCached("companyStats", data);
    return data;
  }, [getCached, setCached]);

  const value: DataCacheValue = { getCached, setCached, invalidate, getMapClusters, getCompanyStats };

  return (
    <DataCacheContext.Provider value={value}>
      {children}
    </DataCacheContext.Provider>
  );
}

export function useDataCache(): DataCacheValue {
  const ctx = useContext(DataCacheContext);
  if (!ctx) throw new Error("useDataCache must be used within DataCacheProvider");
  return ctx;
}
