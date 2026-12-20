// Homepage manual sections (Home Manager) store a snapshot of each product
// card in homepage/layout_config at add time: _adminItems carries
// originalImage (= product images[0] when added) plus an optional
// customImage override, and the rendered cards/products arrays carry
// image = customImage || originalImage. Price, rating and the product link
// were already refreshed from the live product in /api/homepage, but the
// image was not — so after a product gallery swap (e.g. the #FEFDFB
// background batch) the homepage kept showing the old stored image forever.
//
// This module resolves the image from the CURRENT product at render time,
// with the same rules for every manual section shape (products, cards and
// the _adminItems that FloatingCollectionsSection renders directly):
//   - a deliberate customImage override (different from originalImage) is
//     preserved exactly as the admin set it;
//   - otherwise the stored snapshot is kept only while it is still in the
//     product's current gallery (same photo, even if the gallery was
//     reordered); once it leaves the gallery it is stale and the product's
//     current first image wins;
//   - if the product has no current image, the stored image is the fallback.
//
// The KV payload is cached with no TTL, so the cache key is bumped: the
// pre-fix payload (with stale images) must not keep being served after
// deploy. Invalidations delete both keys so the legacy entry is cleaned up
// and every existing invalidation path keeps working.
export const HOMEPAGE_CACHE_KEY = "homepage_data_v2";
export const HOMEPAGE_CACHE_KEYS = [HOMEPAGE_CACHE_KEY, "homepage_data_v1"];

export function chunkIds(ids, size = 30) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}

function productGallery(product) {
  if (!product) return [];
  const images = Array.isArray(product.images)
    ? product.images.filter((url) => typeof url === "string" && url)
    : [];
  if (images.length > 0) return images;
  const single = product.mainImage || product.mainImageUrl || product.image;
  return typeof single === "string" && single ? [single] : [];
}

export function resolveHomepageProductImage({ storedImage, originalImage, customImage, product } = {}) {
  const stored = storedImage || "";
  const original = originalImage || "";
  const custom = customImage || "";
  // A custom override the admin typed in deliberately. customImage equal to
  // originalImage is not an override: the legacy Home Manager parse copied
  // the snapshot into both fields, so it must still refresh.
  if (custom && custom !== original) return custom;
  const gallery = productGallery(product);
  if (gallery.length === 0) return stored || custom || original;
  const snapshot = original || stored;
  if (snapshot && gallery.includes(snapshot)) return snapshot;
  return gallery[0];
}

function productIdFromLink(linkUrl) {
  if (typeof linkUrl !== "string") return "";
  const match = linkUrl.match(/^\/?products\/([^/?#]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

function sectionItemArrays(section) {
  const data = section?.data || {};
  const arrays = [];
  if (Array.isArray(data.cards)) arrays.push({ key: "cards", items: data.cards });
  if (Array.isArray(data.products)) arrays.push({ key: "products", items: data.products });
  return arrays;
}

// Every product id a manual section references, from the rendered items and
// from _adminItems (legacy cards were saved without productId, and the
// floating section renders _adminItems directly).
export function homepageProductIds(sections) {
  const ids = new Set();
  for (const section of sections || []) {
    for (const { items } of sectionItemArrays(section)) {
      for (const item of items) {
        const id = item?.productId || productIdFromLink(item?.linkUrl);
        if (id) ids.add(id);
      }
    }
    for (const adminItem of section?.data?._adminItems || []) {
      if (adminItem?.itemType === "product" && adminItem.itemId) ids.add(adminItem.itemId);
    }
  }
  return [...ids];
}

// Pair a rendered item with its _adminItems entry (which knows whether the
// image is a custom override). Rendered products carry productId; tabbed
// sections reorder by tab, so prefer a tabIndex match, then an image match.
// Legacy cards have no productId but were saved in _adminItems order.
function pairAdminItem(adminItems, used, item, index) {
  const candidates = adminItems
    .map((adminItem, adminIndex) => ({ adminItem, adminIndex }))
    .filter(({ adminItem, adminIndex }) => !used.has(adminIndex) && adminItem?.itemType === "product");
  let match = null;
  if (item?.productId) {
    const sameProduct = candidates.filter(({ adminItem }) => adminItem.itemId === item.productId);
    match =
      sameProduct.find(
        ({ adminItem }) => item.tabIndex != null && adminItem.tabIndex === item.tabIndex,
      ) ||
      sameProduct.find(
        ({ adminItem }) => (adminItem.customImage || adminItem.originalImage) === item.image,
      ) ||
      sameProduct[0] ||
      null;
  } else {
    const byIndex = candidates.find(({ adminIndex }) => adminIndex === index);
    if (
      byIndex &&
      ((byIndex.adminItem.customImage || byIndex.adminItem.originalImage) === item?.image ||
        (byIndex.adminItem.itemId && String(item?.linkUrl || "").includes(byIndex.adminItem.itemId)))
    ) {
      match = byIndex;
    }
  }
  if (match) used.add(match.adminIndex);
  return match?.adminItem || null;
}

// Refresh price/rating/link/image on manual-section items from the live
// products. productsById/statsById are keyed by final (post-redirect) and
// stored product id respectively; redirectMap maps stored -> final id and
// hiddenIds holds final ids hidden from listings.
export function enrichHomepageSections(
  sections,
  { productsById = {}, statsById = {}, redirectMap = {}, hiddenIds = new Set() } = {},
) {
  return (sections || []).map((section) => {
    const data = section?.data || {};
    const itemArrays = sectionItemArrays(section);
    const adminItems = Array.isArray(data._adminItems) ? data._adminItems : [];
    if (itemArrays.every(({ items }) => items.length === 0) && adminItems.length === 0) return section;

    const usedAdmin = new Set();
    const enrichItems = (items) => items
      .map((item, index) => ({ item, adminItem: pairAdminItem(adminItems, usedAdmin, item, index) }))
      .filter(({ item, adminItem }) => {
        const storedId = item?.productId || adminItem?.itemId || productIdFromLink(item?.linkUrl);
        if (!storedId) return true;
        return !hiddenIds.has(redirectMap[storedId] || storedId);
      })
      .map(({ item, adminItem }) => {
        const storedId = item?.productId || adminItem?.itemId || productIdFromLink(item?.linkUrl);
        if (!storedId) return item;
        const finalId = redirectMap[storedId] || storedId;
        const product = productsById[finalId] || {};
        const stats = statsById[storedId] || statsById[finalId] || {};
        return {
          ...item,
          productId: finalId,
          // Always rebuild the link from the current id, not the stored
          // linkUrl; non-product links (e.g. /collections/..) stay as-is.
          linkUrl:
            item.linkUrl && !item.linkUrl.startsWith("/products/")
              ? item.linkUrl
              : `/products/${finalId}`,
          image: resolveHomepageProductImage({
            storedImage: item.image,
            originalImage: adminItem?.originalImage,
            customImage: adminItem?.customImage,
            product,
          }),
          price: product.price || item.price,
          compareAtPrice: product.compareAtPrice || item.compareAtPrice,
          reviewsCount:
            stats.reviewsCount != null ? stats.reviewsCount : item.reviewsCount != null ? item.reviewsCount : 0,
          rating: stats.rating != null ? stats.rating : item.rating != null ? item.rating : 5,
        };
      });

    // FloatingCollectionsSection renders _adminItems directly, so a hidden or
    // seasonal product must be filtered out here too — otherwise the floating
    // section keeps showing a product the rest of the homepage has dropped.
    // This only mutates the API response; the admin reads Firestore itself.
    const enrichedAdminItems = adminItems
      .filter((adminItem) => {
        if (adminItem?.itemType !== "product" || !adminItem.itemId) return true;
        const finalId = redirectMap[adminItem.itemId] || adminItem.itemId;
        return !hiddenIds.has(finalId);
      })
      .map((adminItem) => {
        if (adminItem?.itemType !== "product" || !adminItem.itemId) return adminItem;
        const finalId = redirectMap[adminItem.itemId] || adminItem.itemId;
        const resolved = resolveHomepageProductImage({
          storedImage: adminItem.customImage || adminItem.originalImage,
          originalImage: adminItem.originalImage,
          customImage: adminItem.customImage,
          product: productsById[finalId],
        });
        if (adminItem.customImage && adminItem.customImage !== adminItem.originalImage) {
          return adminItem; // deliberate override, preserved
        }
        return {
          ...adminItem,
          originalImage: resolved,
          // Legacy parse copied the snapshot into customImage too; keep both
          // in sync or the floating section would keep rendering the old one.
          ...(adminItem.customImage ? { customImage: resolved } : {}),
        };
      });

    const enrichedArrays = {};
    for (const { key, items } of itemArrays) enrichedArrays[key] = enrichItems(items);
    return {
      ...section,
      data: {
        ...data,
        ...enrichedArrays,
        ...(Array.isArray(data._adminItems) ? { _adminItems: enrichedAdminItems } : {}),
      },
    };
  });
}
