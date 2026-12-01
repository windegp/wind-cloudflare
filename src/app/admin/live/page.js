"use client";

import React, { useEffect, useState } from "react";
import { getRtdb } from "@/lib/firebase";
import { ref, onValue } from "firebase/database";
import { adminFetch } from "@/lib/adminFetch";
import { activeVisitors } from "@/lib/liveStats";
import LiveViewScreen from "@/components/admin-live/LiveViewScreen";

export const dynamic = "force-dynamic";

const STATS_POLL_MS = 60000;
const TICK_MS = 5000;

export default function LiveViewPage() {
  const [raw, setRaw] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [liveError, setLiveError] = useState(false);
  const [stats, setStats] = useState(null);
  const [statsError, setStatsError] = useState(false);

  // Live sessions: same RTDB node and subscription as before.
  useEffect(() => {
    let unsubscribe = null;
    let rtdb;
    try {
      rtdb = getRtdb();
    } catch (error) {
      console.warn("Live View Page initialization skipped (Edge Runtime Protection)");
      return;
    }
    unsubscribe = onValue(
      ref(rtdb, "LiveSessions"),
      snapshot => {
        setRaw(snapshot.val() || {});
        setNow(Date.now());
        setLiveError(false);
      },
      error => {
        console.error("RTDB Live View Error:", error);
        setLiveError(true);
      },
    );
    return () => { if (unsubscribe) unsubscribe(); };
  }, []);

  // Re-evaluate the 90 s window and the "منذ" labels even when RTDB is quiet.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, []);

  // Today's orders, sales and sessions: once a minute, only while the tab is visible.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (document.hidden) return;
      try {
        const res = await adminFetch("/api/admin/live-stats", { cache: "no-store" });
        if (!res.ok) throw new Error(`status ${res.status}`);
        const json = await res.json();
        if (cancelled) return;
        setStats(json);
        setStatsError(false);
      } catch (_) {
        if (!cancelled) setStatsError(true);
      }
    };
    load();
    const t = setInterval(load, STATS_POLL_MS);
    const onVis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const visitors = activeVisitors(raw, now);

  return (
    <LiveViewScreen
      visitors={visitors}
      stats={stats}
      statsError={statsError}
      liveError={liveError}
      loading={raw === null && !liveError}
    />
  );
}
