"use client";

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useCart } from '../context/CartContext';
import { getRtdb } from '@/lib/firebase';
import { ref, set, onDisconnect, serverTimestamp, remove, onValue } from 'firebase/database';

// The admin live board hides sessions older than 90 s (src/app/admin/live/page.js),
// so the heartbeat must stay well under that. 30 s keeps three beats of margin.
const HEARTBEAT_MS = 30000;

// Extra, optional fields on the live session (visitor id + approximate location)
// feed the admin Live View. If the Realtime Database rules reject them, the
// tracker falls back to the original payload for the rest of the page's life,
// so the existing live board keeps working exactly as before.
let extraFieldsRejected = false;

function readVisitorId() {
  try {
    const m = document.cookie.match(/(?:^|;\s*)wind_vid=([0-9a-f]{32})\.\d{4}-\d{2}-\d{2}/);
    return m ? m[1] : '';
  } catch (_) {
    return '';
  }
}

/**
 * Live visitor presence.
 *
 * One connection watcher and one onDisconnect registration per session (standard Firebase
 * presence pattern), instead of remove + onDisconnect + set on every navigation or cart change.
 * Navigation and cart changes only send one `set` with the new path/status.
 * The visitor is removed by the server (onDisconnect) when the connection drops, and by this
 * component when the visitor moves into /admin.
 */
export default function LiveTracker() {
  const pathname = usePathname();
  const { cartItems, subtotal } = useCart();
  const isAdminPath = !!pathname?.startsWith('/admin');

  // Latest values, read by the sender without re-creating the connection.
  const stateRef = useRef({ pathname, itemsCount: 0, subtotal: 0 });
  const sendRef = useRef(null);

  stateRef.current = {
    pathname: pathname || '/',
    itemsCount: cartItems?.length || 0,
    subtotal: subtotal || 0,
  };

  // Connection, onDisconnect and heartbeat: set up once, and again only when entering/leaving /admin.
  useEffect(() => {
    if (isAdminPath) return; // admin is never tracked

    let sessionId = sessionStorage.getItem('wind_live_session');
    if (!sessionId) {
      sessionId = 'sess_' + Math.random().toString(36).substr(2, 9);
      sessionStorage.setItem('wind_live_session', sessionId);
    }

    let sessionRef;
    let unsubscribeConnected = () => {};
    let heartbeat = null;
    let connected = false;
    let pending = false;
    let cancelled = false;
    let geo = null;

    // Approximate location (city level) from Cloudflare, once per tab session.
    try {
      const cached = sessionStorage.getItem('wind_live_geo');
      if (cached) geo = JSON.parse(cached);
    } catch (_) {}
    if (!geo) {
      fetch('/api/live-geo', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(g => {
          if (cancelled || !g || typeof g.country !== 'string') return;
          geo = { country: g.country, city: g.city || '', lat: g.lat, lon: g.lon };
          try { sessionStorage.setItem('wind_live_geo', JSON.stringify(geo)); } catch (_) {}
          if (sendRef.current) sendRef.current();
        })
        .catch(() => {});
    }

    const send = () => {
      if (!connected || !sessionRef) return;
      // Hidden tab: skip, and send immediately when it becomes visible again.
      if (document.hidden) { pending = true; return; }
      pending = false;

      const { pathname: path, itemsCount, subtotal: cartValue } = stateRef.current;
      let status = 'browsing';
      if (path.includes('/thank-you')) status = 'purchased';
      else if (path.includes('/checkout')) status = 'checkout';
      else if (itemsCount > 0) status = 'active_cart';

      const base = {
        path,
        cartValue,
        itemsCount,
        status,
        lastActive: serverTimestamp(),
        lastActiveClient: Date.now(),
        device: window.innerWidth < 768 ? 'Mobile' : 'Desktop',
      };

      const vid = readVisitorId();
      const extra = {};
      if (vid) extra.vid = vid;
      if (geo && geo.country) {
        extra.country = geo.country;
        if (geo.city) extra.city = geo.city;
        if (typeof geo.lat === 'number' && typeof geo.lon === 'number') {
          extra.lat = geo.lat;
          extra.lon = geo.lon;
        }
      }

      if (!extraFieldsRejected && Object.keys(extra).length > 0) {
        set(sessionRef, { ...base, ...extra }).catch((err) => {
          // Rules refused the new fields: remember it and resend the original payload.
          if (String(err?.code || err?.message || '').toUpperCase().includes('PERMISSION_DENIED')) {
            extraFieldsRejected = true;
            set(sessionRef, base).catch(() => {});
          }
        });
        return;
      }

      set(sessionRef, base).catch(() => {
        // Silent fail on quota/network issues
      });
    };
    sendRef.current = send;

    const onVisibility = () => {
      if (!document.hidden && pending) send();
    };

    try {
      const rtdb = getRtdb();
      sessionRef = ref(rtdb, `LiveSessions/${sessionId}`);

      // Runs on every (re)connect: register the server-side cleanup, then publish the state.
      unsubscribeConnected = onValue(ref(rtdb, '.info/connected'), (snap) => {
        connected = snap.val() === true;
        if (!connected) return;
        onDisconnect(sessionRef).remove().catch(() => {});
        send();
      });

      heartbeat = setInterval(send, HEARTBEAT_MS);
      document.addEventListener('visibilitychange', onVisibility);
    } catch (error) {
      console.warn("LiveTracker initialization skipped (Edge Runtime Protection)");
    }

    return () => {
      cancelled = true;
      sendRef.current = null;
      if (heartbeat) clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribeConnected();
      // Leaving the tracked area (into /admin) or unmounting: clean up the node,
      // except after a purchase, which stays until the connection drops.
      if (sessionRef && !stateRef.current.pathname.includes('/thank-you')) {
        remove(sessionRef).catch(() => {});
      }
    };
  }, [isAdminPath]);

  // Navigation or cart change: one set with the new values, no remove, no re-registration.
  useEffect(() => {
    if (sendRef.current) sendRef.current();
  }, [pathname, cartItems?.length, subtotal]);

  return null;
}
