"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import useSWR from 'swr';
import { shouldRefreshSettingsOnPath } from '@/lib/settingsRefreshPolicy';

const SettingsContext = createContext();

export const SettingsProvider = ({ children }) => {
  const pathname = usePathname();
  const isAdmin = pathname && pathname.startsWith('/admin');

  const { data: settings, isLoading, mutate } = useSWR('site-settings', async () => {
    const res = await fetch("/api/site-settings");
    const result = await res.json();
    return result.success ? result.data : null;
  }, {
    revalidateOnFocus: false,
    dedupingInterval: 300000,
  });

  // Fresh promotion settings: refreshed on navigation only at checkout, and after a
  // successful subscription on any page. Other pages use the cached settings, which
  // avoids a fresh read (KV write + Firestore read) on every navigation.
  // The server quote still reads Firestore directly and owns checkout pricing.
  const refreshFresh = useCallback(async () => {
    try {
      const response = await fetch("/api/site-settings?fresh=true", { cache: "no-store" });
      const result = await response.json();
      if (response.ok && result.success) mutate(result.data, false);
    } catch (_) {}
  }, [mutate]);

  useEffect(() => {
    if (shouldRefreshSettingsOnPath(pathname)) refreshFresh();
  }, [pathname, refreshFresh]);

  useEffect(() => {
    window.addEventListener("wind:subscribed", refreshFresh);
    return () => window.removeEventListener("wind:subscribed", refreshFresh);
  }, [refreshFresh]);

  // 🔥 Visit beacon — the visitor counter moved server-side (/api/track/visit).
  // One beacon per document load; the server dedupes per visitor per Cairo day
  // (first-party cookie + atomic Firestore commit), filters bots, and writes
  // with the service account. The browser no longer writes counters itself,
  // so extra tabs and reloads can no longer inflate the numbers.
  useEffect(() => {
    if (isAdmin) return;
    if (typeof window === "undefined") return;
    const host = window.location.hostname;
    if (host !== "windeg.com" && host !== "www.windeg.com") return; // production only
    try {
      fetch("/api/track/visit", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          page: window.location.pathname || "/",
          referrer: document.referrer || "",
          device: window.innerWidth < 768 ? "Mobile" : "Desktop",
        }),
      }).catch(() => {});
    } catch (_) {}
    // Mount-only: one beacon per document load, never on client-side navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <SettingsContext.Provider value={{ settings, loading: isLoading }}>
      {children}
    </SettingsContext.Provider>
  );
};

export const useSettings = () => useContext(SettingsContext);