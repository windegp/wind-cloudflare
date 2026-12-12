// src/lib/seo-helpers.js
//
// دوال بناء JSON-LD بسيطة، بدون أي علاقة بـ Tracking/Pixel/CAPI/GA4/Catalog.
// الهدف فقط: تفادي تكرار نفس الـ schema في أكثر من مكان.

import { CONTACT_INFO } from "./contactInfo";

const SITE_URL = "https://windeg.com";

export function buildMerchantReturnPolicyJsonLd(settings) {
  return {
    "@type": "MerchantReturnPolicy",
    applicableCountry: "EG",
    returnPolicyCountry: "EG",
    returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
    merchantReturnDays: settings?.returnPolicy?.merchantReturnDays ?? 14,
    itemDefectReturnFees: "https://schema.org/FreeReturn",
    customerRemorseReturnFees: "https://schema.org/ReturnFeesCustomerResponsibility",
  };
}

/** OnlineStore JSON-LD, rendered once by the root layout. */
export function buildOrganizationJsonLd(settings) {
  return {
    "@context": "https://schema.org",
    "@type": "OnlineStore",
    name: "WIND Shopping",
    url: SITE_URL,
    logo: settings?.logoUrl || `${SITE_URL}/logo.png`,
    telephone: CONTACT_INFO.phone.href.slice("tel:".length),
    address: {
      "@type": "PostalAddress",
      streetAddress: "Villa 27, Samira Moussa Street, Fifth District",
      addressLocality: "El Obour",
      addressRegion: "Cairo Governorate",
      addressCountry: "EG",
    },
    sameAs: [CONTACT_INFO.facebook.href, CONTACT_INFO.instagram.href],
    hasMerchantReturnPolicy: buildMerchantReturnPolicyJsonLd(settings),
  };
}

/**
 * WebSite JSON-LD — يُستخدم مرة واحدة فقط في Root Layout.
 */
export function buildWebSiteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "name": "WIND Shopping",
    "url": SITE_URL,
  };
}

/**
 * OfferShippingDetails JSON-LD — يُستخدم داخل offers لصفحة المنتج.
 * ملاحظة مهمة: تكلفة الشحن تختلف فعلياً حسب المحافظة (shippingCostByGovernorate)،
 * وGoogle Search حالياً لا يدعم تمييز المحافظات المصرية عبر addressRegion (مدعوم فقط
 * لـ US/AU/JP حسب توثيق Google الرسمي) — لذلك نستخدم shippingRate.maxValue (بدل value)
 * لتمثيل أعلى تكلفة شحن فعلية موجودة، وهو الاستخدام الموثّق رسمياً من Google لهذه الحالة
 * بالتحديد (تكلفة متغيرة وليست رقماً ثابتاً واحداً)، مع addressCountry: "EG" فقط.
 * transitTime (٣-٥ أيام عمل) مطابق حرفياً للنص المعروض فعلياً في checkout/thank-you —
 * لا يوجد handlingTime لأنه غير موجود في أي مكان بالموقع فلا يُضاف.
 */
export function buildShippingDetailsJsonLd(settings) {
  const generalCost = settings?.promotions?.shippingCost ?? 70;
  const governorateRates = settings?.promotions?.shippingCostByGovernorate || {};

  const allRates = [generalCost, ...Object.values(governorateRates)]
    .map(Number)
    .filter((n) => !isNaN(n) && n >= 0);

  if (allRates.length === 0) return null;
  const maxRate = Math.max(...allRates);

  return {
    "@type": "OfferShippingDetails",
    "shippingRate": {
      "@type": "MonetaryAmount",
      "maxValue": maxRate,
      "currency": "EGP"
    },
    "shippingDestination": {
      "@type": "DefinedRegion",
      "addressCountry": "EG"
    },
    "deliveryTime": {
      "@type": "ShippingDeliveryTime",
      "transitTime": {
        "@type": "QuantitativeValue",
        "minValue": 3,
        "maxValue": 5,
        "unitCode": "DAY"
      }
    }
  };
}

/**
 * BreadcrumbList JSON-LD — items: [{ name, url }] بترتيب من الرئيسية للصفحة الحالية.
 */
export function buildBreadcrumbJsonLd(items = []) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": items.map((item, index) => ({
      "@type": "ListItem",
      "position": index + 1,
      "name": item.name,
      "item": item.url,
    })),
  };
}


const GENERAL_COLLECTIONS = ["shop-all", "best-sellers", "new-arrivals", "sale"];

export function getProductBreadcrumbCategory(product, sourceCategory) {
  const cleanSlug = (value) => {
    if (typeof value !== "string") return null;
    const slug = value.trim().replace(/^\/+/, "");
    return /^(?!\.{1,2}$)[\p{L}\p{M}\p{N}._'-]{1,100}$/u.test(slug) && /[\p{L}\p{N}]/u.test(slug) ? slug : null;
  };
  const collections = Array.isArray(product.collections) ? product.collections.map(cleanSlug).filter(Boolean) : [];
  const categories = collections.length ? collections : Array.isArray(product.categories) ? product.categories.map(cleanSlug).filter(Boolean) : [];
  const slug = cleanSlug(sourceCategory) || categories.find((value) => !GENERAL_COLLECTIONS.some((term) => value.includes(term))) || categories[0];
  if (!slug) return null;
  const cleanName = slug.split(/[-_]+/).filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
  return { cleanName, href: `/collections/${encodeURIComponent(slug)}` };
}

export function buildProductBreadcrumbJsonLd(product, id, category) {
  const items = [{ name: "WIND Shopping", url: SITE_URL }];
  if (category) items.push({ name: category.cleanName, url: `${SITE_URL}${category.href}` });
  items.push({ name: product.title, url: `${SITE_URL}/products/${id}` });
  return buildBreadcrumbJsonLd(items);
}
