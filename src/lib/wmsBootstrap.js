import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { auth } from './auth.js';
import { db } from './db.js';

export function needsWmsProjection(session) {
  return ['warehouse_manager', 'warehouse_operator'].includes(session?.role);
}

export async function fetchWmsWorkstation({ fetchImpl = fetch, poOnly = false } = {}) {
  try {
    const response = await fetchImpl('/api/wms/workstation' + (poOnly ? '?view=purchase_orders' : ''), { credentials: 'include' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, reason: body.error || 'workstation_bootstrap_failed', status: response.status };
    return { ok: true, data: body };
  } catch (error) {
    if (import.meta.env?.DEV) return { ok: true, local: true, data: null };
    return { ok: false, reason: 'workstation_unreachable', detail: error.message };
  }
}

export function useWmsWorkstationBootstrap() {
  const session = auth.use();
  const isReceiving = useLocation().pathname === '/admin/inventory/receive';
  useEffect(() => {
    let cancelled = false;
    // Administrators already hydrate full records through remoteDb. Applying the
    // restricted warehouse projection afterwards erases prices, images and variants.
    if (!needsWmsProjection(session)) return () => { cancelled = true; };
    fetchWmsWorkstation().then((result) => {
      if (cancelled) return;
      if (result.ok && result.data) db.applyRemoteSnapshot(result.data);
      else if (result.status === 401) auth.logout();
    });
    return () => { cancelled = true; };
  }, [session]);
  useEffect(() => {
    if (!isReceiving || !needsWmsProjection(session)) return undefined;
    let cancelled = false;
    let pending = false;
    async function refreshOrders() {
      if (pending || document.visibilityState === 'hidden') return;
      pending = true;
      const result = await fetchWmsWorkstation({ poOnly: true });
      pending = false;
      if (!cancelled && result.ok && result.data) {
        const orders = (result.data.purchase_orders || []).filter((po) => {
          const local = db.get('purchase_orders', po.id);
          return Number(po.receiving_revision || 0) >= Number(local?.receiving_revision || 0);
        });
        if (orders.length) db.applyRemoteSnapshot({ purchase_orders: orders });
      }
    }
    const timer = setInterval(refreshOrders, 30_000);
    document.addEventListener('visibilitychange', refreshOrders);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshOrders);
    };
  }, [isReceiving, session]);
}
