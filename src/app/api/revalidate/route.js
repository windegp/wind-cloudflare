import { getKV, kvDeleteManyReport } from '@/lib/kv-cache';
import { revalidatePath } from 'next/cache';
import { verifyAdminPermission } from '@/lib/verifyAdminIdToken';
import { PERMISSIONS } from '@/lib/rbac';
import { isSameOrigin, enforceRateLimit } from '@/lib/apiGuards';
import { getDb } from '@/lib/firebase';
import { kvGet } from '@/lib/kv-cache';
import { collectionsOf, listingKeysForCollections, readProductCollectionsFromFirestore } from '@/lib/listingCache';

import { SITEMAP_KV_KEY } from '@/lib/sitemapCache';
import { HOMEPAGE_CACHE_KEYS } from '@/lib/homepageSections';

export const dynamic = 'force-dynamic';

// Customer pages may only refresh the cache of ONE product after a like or a review.
// Every other type (and raw `keys`) is admin-only.
const PUBLIC_TYPES = new Set(['likes', 'product_stats']);
// Raw cache keys an admin may delete. Rate-limit, idempotency and write-guard keys are never touched.
const ALLOWED_KEY_PREFIXES = [
  'homepage_', 'site_settings_', 'sitemap_', 'fb_catalog_', 'google_catalog_',
  'tiktok_catalog_', 'tt_catalog_', 'product_', 'collection_', 'offers_',
  'catpage_', 'relcol_',
];
const isAllowedKey = (key) =>
  typeof key === 'string' && key.length <= 200 && ALLOWED_KEY_PREFIXES.some((p) => key.startsWith(p));

const SAFE_ID = /^[^\s/\\?#]{1,200}$/;

export async function POST(request) {
  let body;
  try { body = await request.json(); }
  catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const { type, id, slug, handle, keys } = body;

  const isPublicRequest =
    PUBLIC_TYPES.has(type) &&
    !(Array.isArray(keys) && keys.length > 0) &&
    (id === undefined || SAFE_ID.test(String(id))) &&
    (handle === undefined || SAFE_ID.test(String(handle)));

  if (isPublicRequest) {
    if (!isSameOrigin(request)) {
      return Response.json({ error: 'Forbidden' }, { status: 403 });
    }
    const limited = await enforceRateLimit(request, 'REVALIDATE_PUBLIC');
    if (limited) return limited;
  } else {
    // الطلبات غير العامة (إبطال الكاش بعد تعديل محتوى أو منتج)
    // تتطلب content.edit أو products.edit.
    const auth = await verifyAdminPermission(request, [
      PERMISSIONS.CONTENT_EDIT,
      PERMISSIONS.PRODUCTS_EDIT,
    ]);
    if (!auth.ok) {
      return Response.json(
        { error: auth.status === 403 ? 'Forbidden' : 'Unauthorized' },
        { status: auth.status || 401 },
      );
    }
  }
  
  let keysToDelete = [];

  if (keys?.length > 0) {
    if (!Array.isArray(keys) || keys.length > 100 || !keys.every(isAllowedKey)) {
      return Response.json({ error: 'Key not allowed' }, { status: 400 });
    }
    keysToDelete = keys;
  } else if (type === 'homepage') {
    keysToDelete = [...HOMEPAGE_CACHE_KEYS];
    revalidatePath('/');
  } else if (type === 'sitemap') {
    keysToDelete.push(SITEMAP_KV_KEY);
  } else if ((type === 'product' || type === 'product_update') && id) {
    // عند تعديل/إنشاء/حذف منتج → نحذف sitemap cache كمان
    // اجمع المفاتيح المطلوبة من دون الكتابة فوق القيم السابقة
    keysToDelete = Array.from(
  new Set([
    `product_${id}`,
    ...HOMEPAGE_CACHE_KEYS,
    SITEMAP_KV_KEY,
    'fb_catalog_xml_v10',
    'google_catalog_xml_v3',
    ...keysToDelete,
  ])
);
    if (handle) keysToDelete.push(`product_stats_${handle}`);
    // Cached category pages and related lists: clear the product's OLD collections (from its cached
    // copy, still the pre-edit version here) and NEW ones (from Firestore, already saved).
    // Covers create, edit, delete, inventory and import, whatever the admin page sends.
    try {
      const old = collectionsOf(await kvGet(`product_${id}`));
      let current = [];
      try { current = await readProductCollectionsFromFirestore(getDb(), id); } catch {}
      keysToDelete.push(...listingKeysForCollections([...old, ...current, ...(Array.isArray(body.collections) ? body.collections.slice(0, 20).filter((c) => typeof c === 'string' && c.length <= 100) : [])]));
    } catch {}
    revalidatePath('/');
    if (handle) revalidatePath(`/products/${handle}`);
  } else if (type === 'product_stats' && handle) {
    keysToDelete = [`product_stats_${handle}`, ...HOMEPAGE_CACHE_KEYS, 'homepage_reviews_v1'];
    if (id) keysToDelete.push(`product_${id}`);
    revalidatePath('/');
    revalidatePath(`/products/${handle}`);
  } else if (type === 'likes' && id) {
    keysToDelete = [`product_${id}`, ...HOMEPAGE_CACHE_KEYS];
    if (handle) keysToDelete.push(`product_stats_${handle}`);
    if (handle) revalidatePath(`/products/${handle}`);
    revalidatePath('/');
  }
  else if (type === 'collection' && slug) {
    keysToDelete = [`collection_${slug}`, ...HOMEPAGE_CACHE_KEYS, SITEMAP_KV_KEY, ...listingKeysForCollections([slug])];
    revalidatePath('/');
    revalidatePath(`/collections/${slug}`);
  } else if (type === 'offers') {
    // The offers endpoint is KV-cached per environment (offers_active_v1_production /
    // offers_active_v1_preview) — delete both keys after admin edits.
    keysToDelete = ['offers_active_v1_production', 'offers_active_v1_preview'];
    revalidatePath('/api/offers');
    revalidatePath('/', 'layout');
  } else if (type === 'site_settings') {
    keysToDelete = ['site_settings_v1'];
    revalidatePath('/', 'layout');
  } else if (type === 'fb_catalog') {
    keysToDelete = ['fb_catalog_xml_v10'];
    } else if (type === 'google_catalog') {
    keysToDelete = ['google_catalog_xml_v3'];
  } else if (type === 'all') {
  try {
    const kv = await getKV();
    if (kv) {
        const list = await kv.list();
        keysToDelete = list.keys.map(k => k.name).filter(isAllowedKey);
      }
      revalidatePath('/', 'layout');
    } catch {}
  }

  if (keysToDelete.length === 0) {
    return Response.json({
      revalidated: type === 'offers',
      keys: [],
      timestamp: Date.now(),
      ...(type === 'offers' ? {} : { note: 'No keys to delete' }),
    });
  }

  const result = await kvDeleteManyReport(keysToDelete);
  if (result && result.ok === false) {
    console.error('[revalidate] cache clear incomplete, failed keys:', (result.failed || []).join(', '));
    return Response.json(
      { revalidated: false, error: 'Cache clear incomplete', failedKeys: result.failed || [], keys: keysToDelete, timestamp: Date.now() },
      { status: 502 }
    );
  }
  if (keysToDelete.includes(SITEMAP_KV_KEY)) revalidatePath('/sitemap.xml');
  return Response.json({ revalidated: true, keys: keysToDelete, timestamp: Date.now() });
}
