// src/lib/seo-helpers.js
//
// دوال بناء JSON-LD بسيطة، بدون أي علاقة بـ Tracking/Pixel/CAPI/GA4/Catalog.
// الهدف فقط: تفادي تكرار نفس الـ schema في أكثر من مكان.

import { buildFeedDescription } from "./googleFeedText";
import { CONTACT_INFO } from "./contactInfo";
import { extractProductColorsSizes, extractProductVariants, isProductVisible, resolveRequestedColor } from "./variantOptions";
import { getVariantBehavior, INVENTORY_STATUS } from "./inventoryHelpers";

const SITE_URL = "https://windeg.com";
export const STORE_ID = `${SITE_URL}/#store`;
export const WEBSITE_ID = `${SITE_URL}/#website`;
// نفس نص وصف الموقع في layout.js — مصدر واحد عشان ما يحصلش اختلاف بين meta وschema.
export const STORE_DESCRIPTION =
  "تشكيلة واسعة من المنتجات بأسعار مناسبة في WIND Shopping، وجهتك الموثوقة للتسوق مع شحن سريع لجميع المحافظات، والدفع عند الاستلام أو ببطاقة الائتمان والمحافظ الإلكترونية، وخطط تقسيط مرنة.";

export function buildMerchantReturnPolicyJsonLd(settings) {
  return {
    "@type": "MerchantReturnPolicy",
    applicableCountry: "EG",
    returnPolicyCountry: "EG",
    returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
    merchantReturnDays: settings?.returnPolicy?.merchantReturnDays ?? 14,
    // طريقة الإرجاع ورسومها — من سياسة الاسترجاع المنشورة: العميل بيرجع المنتج
    // بالشحن (مفيش فرع استلام)، وبيدفع شحن الإرجاع في حالة تغيير الرأي، ومجاني
    // في حالة العيب أو استلام منتج خطأ (itemDefectReturnFees تحت).
    returnMethod: "https://schema.org/ReturnByMail",
    returnFees: "https://schema.org/ReturnShippingFees",
    itemDefectReturnFees: "https://schema.org/FreeReturn",
    customerRemorseReturnFees: "https://schema.org/ReturnFeesCustomerResponsibility",
  };
}

/** OnlineStore JSON-LD, rendered once by the root layout. */
export function buildOrganizationJsonLd(settings) {
  const telephone = CONTACT_INFO.phone.href.slice("tel:".length);
  const store = {
    "@context": "https://schema.org",
    "@type": "OnlineStore",
    "@id": STORE_ID,
    name: "WIND Shopping",
    url: SITE_URL,
    logo: settings?.logoUrl || `${SITE_URL}/logo.png`,
    description: STORE_DESCRIPTION,
    telephone,
    contactPoint: {
      "@type": "ContactPoint",
      telephone,
      contactType: "customer service",
      areaServed: "EG",
      availableLanguage: ["ar"],
    },
    // وسائل دفع حقيقية موجودة في checkout: كاش عند الاستلام + كارت (Kashier) + InstaPay.
    currenciesAccepted: "EGP",
    paymentAccepted: "Cash on Delivery, Credit Card, InstaPay",
    address: {
      "@type": "PostalAddress",
      streetAddress: "Villa 27, Samira Moussa Street, Fifth District",
      addressLocality: "El Obour",
      addressRegion: "Cairo Governorate",
      addressCountry: "EG",
    },
    sameAs: [CONTACT_INFO.facebook.href, CONTACT_INFO.instagram.href, CONTACT_INFO.tiktok.href],
    hasMerchantReturnPolicy: buildMerchantReturnPolicyJsonLd(settings),
  };
  return store;
}

/**
 * WebSite JSON-LD — يُستخدم مرة واحدة فقط في Root Layout.
 */
export function buildWebSiteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    "name": "WIND Shopping",
    "url": SITE_URL,
    "inLanguage": "ar-EG",
    "publisher": { "@id": STORE_ID },
  };
}

/**
 * OfferShippingDetails JSON-LD — يُستخدم داخل offers لصفحة المنتج.
 * ملاحظة مهمة: تكلفة الشحن تختلف فعلياً حسب المحافظة (shippingCostByGovernorate)،
 * وGoogle Search حالياً لا يدعم تمييز المحافظات المصرية عبر addressRegion (مدعوم فقط
 * لـ US/AU/JP حسب توثيق Google الرسمي) — لذلك نستخدم shippingRate.maxValue (بدل value)
 * لتمثيل أعلى تكلفة شحن فعلية موجودة، وهو الاستخدام الموثّق رسمياً من Google لهذه الحالة
 * بالتحديد (تكلفة متغيرة وليست رقماً ثابتاً واحداً)، مع addressCountry: "EG" فقط.
 * transitTime (٢-٥ أيام عمل) مطابق حرفياً للنص المعروض فعلياً في checkout/thank-you.
 * handlingTime: المتجر أكد إن الشحن بياخد يوم عمل واحد (dispatch = 1 يوم).
 * الوعد المنشور للعميل هو ٢-٥ أيام عمل من تأكيد الطلب، وجوجل بتحسب وقت
 * التوصيل = handlingTime + transitTime، فالـ transitTime هنا ١-٤ أيام عشان
 * المجموع يفضل ٢-٥ بالحرف. ده طرح حسابي من رقمين منشورين (٢-٥ إجمالي،
 * ويوم dispatch) مش تقسيم تقديري من عندنا للكورير. لو الوعد كان اتحسب
 * handlingTime على ٢-٥ كما هي كان المجموع بقى ٣-٦ أيام، وده يتعارض مع
 * سياسة الشحن وصفحة المنتج.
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
      "handlingTime": {
        "@type": "QuantitativeValue",
        "minValue": 1,
        "maxValue": 1,
        "unitCode": "DAY"
      },
      "transitTime": {
        "@type": "QuantitativeValue",
        "minValue": 1,
        "maxValue": 4,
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
  items.push({ name: product.title, url: `${SITE_URL}/products/${encodeURIComponent(id)}` });
  return buildBreadcrumbJsonLd(items);
}

const SCHEMA_IN_STOCK = "https://schema.org/InStock";
const SCHEMA_OUT_OF_STOCK = "https://schema.org/OutOfStock";

/**
 * توفّر الـ variant الواحد — نفس منطق ProductView بالحرف:
 * inventoryStatus الحقيقي (أي قيمة غير NEEDS_REVIEW) هو اللي بيحكم،
 * والـ variant اللي لسه بدون حالة حقيقية بيرجع لسلوك المنتج القديم
 * (quantity / sellOutOfStock) بدل ما يظهر غير متاح غلط.
 */
function getVariantAvailability(product, variant) {
  const status = variant.inventoryStatus;
  if (status && status !== INVENTORY_STATUS.NEEDS_REVIEW) {
    return getVariantBehavior(status).canPurchase ? SCHEMA_IN_STOCK : SCHEMA_OUT_OF_STOCK;
  }
  const legacyAvailable = Number(product?.quantity) > 0 || product?.sellOutOfStock === "Yes";
  return legacyAvailable ? SCHEMA_IN_STOCK : SCHEMA_OUT_OF_STOCK;
}

/**
 * Product JSON-LD لصفحة المنتج.
 * قواعد صدق البيانات:
 * - offers تُحذف تماماً لو السعر مش رقم أكبر من صفر (Google merchant listing
 *   يشترط price > 0؛ سعر صفر/فاضي بيبوّظ الـ rich result كله).
 * - الصور الفاضية والوصف الفاضي بيتحذفوا بدل ما يتبعتوا كقيم فاضية.
 * - aggregateRating بس من تقييمات حقيقية (stats) وبعدد أكبر من صفر.
 * - سياسة الاسترجاع تُنشر على مستوى المتجر (OnlineStore) وتُكرر بنفس القيم
 *   داخل كل Offer. ده يعكس قرار PR #151 بعد ما تقرير Merchant listings في
 *   Search Console فضل يعرض hasMerchantReturnPolicy ناقصاً في offers على كل
 *   العناصر، رغم إن جوجل بتقرأ السياسة صح على مستوى المتجر. نفس الكائن بالحرف،
 *   بدون أي قيمة جديدة (المصدر الوحيد: buildMerchantReturnPolicyJsonLd).
 */
export function buildProductJsonLd(product, id, { availability, shippingDetails, returnPolicy, stats, category } = {}) {
  const images = (Array.isArray(product.images) ? product.images : [product.mainImage])
    .filter((src) => typeof src === "string" && src.trim());
  const cleanDesc = product.description
    ? String(product.description).replace(/<[^>]+>/g, "").substring(0, 200).trim()
    : "";
  const description = (product.seo?.description || cleanDesc || "").trim();

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    sku: product.sku || product.id || id,
    brand: { "@type": "Brand", name: product.vendor || "WIND" },
  };
  if (images.length) jsonLd.image = images;
  if (description) jsonLd.description = description;
  if (category?.cleanName) jsonLd.category = category.cleanName;

  // اللون والمقاس والخامة موجودين فعلاً في بيانات المنتج:
  // اللون/المقاس من options أو variants (variantOptions.js)، والخامة من
  // خانة material في لوحة التحكم. يُرسل كل واحد فقط لو متعبي فعلاً.
  //
  // المنتج اللي بيتغيّر فيه اللون أو المقاس فعلاً (أكثر من قيمة واحدة) بيتحوّل
  // لـ ProductGroup فيه Product لكل تركيبة حقيقية من product.variants — لأن
  // "أحمر/أزرق" أو "M/L" مش قيمة واحدة صحيحة، دي بدائل مختلفة لكل واحدة سعرها
  // ومخزونها. المنتج اللي عنده لون واحد ومقاس واحد بس بيفضل Product عادي
  // بقيمة نصية واحدة زي ما هو، والبُعد اللي ما بيتغيّرش في المنتج المتغيّر
  // بيفضل كمان قيمة نصية واحدة على الأب.
  const price = Number(product.price);
  const hasProductPrice = Number.isFinite(price) && price > 0;

  const { colors, sizes } = extractProductColorsSizes(product);
  const variesBy = [];
  if (colors.length > 1) variesBy.push("https://schema.org/color");
  if (sizes.length > 1) variesBy.push("https://schema.org/size");
  // Google بتشترط Offer على كل Product، فتركيبة مش قادرة تحمل سعر (لا سعرها
  // ولا سعر المنتج رقم أكبر من صفر) ما ينفعش تتبعت كـ Product من غير offers:
  // بتتشال من hasVariant. ولو مفيش ولا تركيبة قادرة تحمل Offer، الصفحة تفضل
  // Product عادي زي اليوم بدل ProductGroup من غير variants.
  const variants = extractProductVariants(product).filter((variant) => {
    const own = Number(variant.price);
    return (Number.isFinite(own) && own > 0) || hasProductPrice;
  });
  const isProductGroup = variesBy.length > 0 && variants.length > 0;

  if (isProductGroup) {
    jsonLd["@type"] = "ProductGroup";
    jsonLd.productGroupID = String(product.handle || id || "").trim();
    jsonLd.variesBy = variesBy;
  }
  if (colors.length === 1) jsonLd.color = colors[0];
  if (sizes.length === 1) jsonLd.size = sizes[0];
  const material = typeof product.material === "string" ? product.material.trim() : "";
  if (material) jsonLd.material = material;

  // offers على الأب للـ Product العادي فقط. Google بتعرّف خصائص ProductGroup من
  // غير offers (المطلوب فيها name، والمستحسن brand/description/productGroupID/
  // variesBy/hasVariant/url/aggregateRating)، وأمثلتها الرسمية بتحط الـ Offer
  // جوه كل Product variant، وoffers مطلوبة على كل Product في merchant listing.
  if (!isProductGroup && hasProductPrice) {
    jsonLd.offers = {
      "@type": "Offer",
      url: `${SITE_URL}/products/${encodeURIComponent(id)}`,
      priceCurrency: "EGP",
      price,
      availability,
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@id": STORE_ID },
    };
    if (shippingDetails) jsonLd.offers.shippingDetails = shippingDetails;
    if (returnPolicy) jsonLd.offers.hasMerchantReturnPolicy = returnPolicy;
  }

  // hasVariant: Product لكل تركيبة موجودة فعلاً في الـ variants، بلونها ومقاسها
  // وسعرها ومخزونها. كل variant بياخد رقمه الحقيقي (sku، ولو فاضي variantId)
  // عشان لكل واحدة ID فريد زي ما Google بتشترط. صورة الـ variant هي الصورة
  // الأساسية للمنتج (نفس أول صورة في images) — مفيش صور منفصلة لكل variant في
  // البيانات، وتكرار ٢٩ صورة × ١٨ variant في نفس الصفحة مش مقبول.
  if (isProductGroup) {
    const pageUrl = `${SITE_URL}/products/${encodeURIComponent(id)}`;
    const primaryImage = images[0];
    // رابط كل variant: لما المنتج بيتغيّر باللون والـ variant له لون حقيقي، الرابط
    // بياخد ?color= باللون ده عشان الصفحة تحلّه على السيرفر وتعرض اللون نفسه
    // (نفس اللي ProductView بيعمله). المقاس ما يدخلش في الرابط لأن الصفحة ما
    // بتختاروش مسبقاً، والمنتج اللي بيتغيّر بالمقاس بس بيفضل على رابط المنتج.
    // resolveRequestedColor هي نفس الدالة اللي الصفحة بتحلّ بيها الباراميتر،
    // فبنستخدمها هنا كضمان: مفيش ?color= يتنشر إلا لو الصفحة فعلاً هتختار اللون
    // ده (لون الـ variant لازم يكون من ألوان المنتج).
    const variesByColor = colors.length > 1;
    jsonLd.hasVariant = variants.map((variant) => {
      const variantJsonLd = { "@type": "Product" };
      const variantSku = variant.sku || variant.variantId;
      if (variantSku) variantJsonLd.sku = variantSku;
      variantJsonLd.name = [product.title, [variant.color, variant.size].filter(Boolean).join(" / ")]
        .filter(Boolean)
        .join(" - ");
      if (primaryImage) variantJsonLd.image = primaryImage;
      if (variant.color) variantJsonLd.color = variant.color;
      if (variant.size) variantJsonLd.size = variant.size;
      // وصف لكل variant: جوجل بتعتبر كل Product (كل تركيبة) عنصر منفصل في
      // merchant listings، وكانت بتشتكي إن الوصف ناقص على 137 من 141 عنصر لأن
      // الأب بس هو اللي كان بياخد description. بنستخدم نفس مولّد نص الفيد
      // (googleFeedText) عشان الصفحة والفيد يقولوا نفس الكلام، ونفس المصدر
      // (seo.description ثم description المنتج) بدون أي معلومة جديدة.
      const variantDescription = buildFeedDescription({
        seoDescription: (product.seo?.description || "").trim(),
        description: product.description,
        material,
        fit: product.metafields?.fit || "",
        fabric: product.metafields?.fabric || "",
        color: variant.color || "",
        size: variant.size || "",
        colors,
        sizes,
      });
      if (variantDescription) variantJsonLd.description = variantDescription;

      const variantColor = variesByColor ? resolveRequestedColor(product, variant.color) : "";
      const variantUrl = variantColor
        ? `${pageUrl}?color=${encodeURIComponent(variantColor)}`
        : pageUrl;

      const ownPrice = Number(variant.price);
      const variantPrice = Number.isFinite(ownPrice) && ownPrice > 0 ? ownPrice : price;
      variantJsonLd.offers = {
        "@type": "Offer",
        url: variantUrl,
        priceCurrency: "EGP",
        price: variantPrice,
        availability: getVariantAvailability(product, variant),
        itemCondition: "https://schema.org/NewCondition",
        seller: { "@id": STORE_ID },
      };
      if (shippingDetails) variantJsonLd.offers.shippingDetails = shippingDetails;
      if (returnPolicy) variantJsonLd.offers.hasMerchantReturnPolicy = returnPolicy;
      return variantJsonLd;
    });
  }

  if (stats && stats.count > 0 && stats.rating > 0) {
    jsonLd.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: stats.rating,
      reviewCount: stats.count,
      bestRating: 5,
      worstRating: 1,
    };
  }
  return jsonLd;
}

/**
 * CollectionPage JSON-LD لصفحة الكولكشن، مع ItemList بأسماء المنتجات
 * (الاسم بيخلي القائمة مفهومة لمحركات البحث والذكاء الاصطناعي، مش روابط بس).
 * القيم الفاضية (وصف/صورة) بتتحذف بدل إرسالها فاضية.
 */
export function buildCollectionJsonLd(category, slug, products = []) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: category.name,
    url: `${SITE_URL}/collections/${encodeURIComponent(slug)}`,
    isPartOf: { "@id": WEBSITE_ID },
  };
  const description = (category.seoDescription || category.description || "").trim();
  if (description) jsonLd.description = description;
  if (typeof category.image === "string" && category.image.trim()) jsonLd.image = category.image;

  const items = (Array.isArray(products) ? products : [])
    .filter((p) => p && (p.handle || p.id) && isProductVisible(p))
    .map((p, index) => {
      const item = {
        "@type": "ListItem",
        position: index + 1,
        url: `${SITE_URL}/products/${encodeURIComponent(p.handle || p.id)}`,
      };
      if (typeof p.title === "string" && p.title.trim()) item.name = p.title.trim();
      return item;
    });
  if (items.length) {
    jsonLd.mainEntity = {
      "@type": "ItemList",
      numberOfItems: items.length,
      itemListElement: items,
    };
  }
  return jsonLd;
}
