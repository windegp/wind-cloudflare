// app/api/google-catalog/route.js
// Google Merchant Center feed — intentionally independent from Meta/TikTok feeds.
import { catalogVariantPrice, readCatalogPrice } from "@/lib/catalogPrice";
import { NextResponse } from "next/server";
import { getKV } from "@/lib/kv-cache";
import { getMetaAvailability } from "@/lib/inventoryHelpers";
import { slugifyColor } from "@/lib/catalogId";
import { GENERIC_COLLECTIONS } from "@/lib/constants";
import { htmlToPlainText } from "@/lib/htmlToPlainText";
import { getGoogleProductCategory } from "@/lib/productTaxonomy";
import { optionIndexesFromProductOptions, resolveVariantOption } from "@/lib/variantOptions";
import { buildFeedDescription, buildFeedTitle, deriveGenderAge } from "@/lib/googleFeedText";

const SITE_URL = "https://windeg.com";
const BRAND = "WIND Shopping";
const CURRENCY = "EGP";
const KV_KEY = "google_catalog_xml_v3";

export const dynamic = "force-dynamic";

function escapeXml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function cleanText(value = "") {
  return htmlToPlainText(String(value || "")).trim();
}

function slugify(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-");
}

function variantId(handle, color = "", size = "") {
  const base = String(handle || "").trim();
  const colorPart = color ? slugifyColor(color) : "";
  const sizePart = size ? slugify(size) : "";

  const variantKey = [colorPart, sizePart].filter(Boolean).join("-");
  const rawId = variantKey ? `${base}-${variantKey}` : base;

  if (rawId.length <= 50) {
    return rawId;
  }

  const hash = Array.from(rawId)
    .reduce((hash, char) => ((hash << 5) - hash + char.charCodeAt(0)) | 0, 0)
    .toString(36)
    .replace("-", "");

  const suffix = `-${hash.slice(0, 8)}`;
  const maxBaseLength = 50 - suffix.length;

  return `${rawId.slice(0, maxBaseLength)}${suffix}`;
}

function buildVariantOption(name, value) {
  if (!value) return "";
  return `<g:variant_option><g:name>${escapeXml(name)}</g:name><g:value>${escapeXml(value)}</g:value></g:variant_option>`;
}

function buildXml(items) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n  <channel>\n    <title>${escapeXml(BRAND)}</title>\n    <link>${SITE_URL}</link>\n    <description>Google Merchant Center product feed for ${escapeXml(BRAND)}</description>\n    ${items.join("\n    ")}\n  </channel>\n</rss>`;
}

function readFirestoreString(fields, field) {
  return fields[field]?.stringValue ?? "";
}

function readFirestoreArray(fields, field) {
  return fields[field]?.arrayValue?.values
    ?.map((value) => value.stringValue ?? "")
    .filter(Boolean) ?? [];
}

function readFirestoreMap(fields, field) {
  const mapFields = fields[field]?.mapValue?.fields;
  if (!mapFields) return {};
  return Object.fromEntries(
    Object.entries(mapFields).map(([key, value]) => [key, value.stringValue ?? ""])
  );
}

function readFirestoreArrayMaps(fields, field) {
  return fields[field]?.arrayValue?.values
    ?.map((value) => value.mapValue?.fields ?? {})
    .filter((value) => value && Object.keys(value).length > 0) ?? [];
}

// معرفة اللون/المقاس من variant: مصدر واحد مشترك في @/lib/variantOptions
// (كان مكرراً هنا وفي fb-catalog و tiktok-catalog).
const variantColor = (variant, colorOptionIndex) =>
  resolveVariantOption(variant, "color", colorOptionIndex);
const variantSize = (variant, sizeOptionIndex) =>
  resolveVariantOption(variant, "size", sizeOptionIndex);

function variantAvailability(variant) {
  const availability = getMetaAvailability(variant?.inventoryStatus?.stringValue);
  return availability === "in stock" || availability === "preorder" ? "in stock" : "out of stock";
}

function productAvailability(fields, variants) {
  if (variants.length > 0) {
    return variants.some((variant) => variantAvailability(variant) === "in stock")
      ? "in stock"
      : "out of stock";
  }

  const quantity = Number(readFirestoreString(fields, "quantity") || 0);
  const sellOutOfStock = readFirestoreString(fields, "sellOutOfStock");
  return quantity > 0 || sellOutOfStock === "Yes" ? "in stock" : "out of stock";
}

function priceXml(price, compareAtPrice) {
  const current = parseFloat(price);
  const compare = parseFloat(compareAtPrice);
  // سعر صفر/ناقص = منتج مرفوض عند جوجل؛ لا يُرسل أصلاً (يُستبعد قبل هنا)
  if (!Number.isFinite(current) || current <= 0) return "";

  if (Number.isFinite(compare) && compare > current) {
    return `<g:price>${compare.toFixed(2)} ${CURRENCY}</g:price>\n        <g:sale_price>${current.toFixed(2)} ${CURRENCY}</g:sale_price>`;
  }

  return `<g:price>${current.toFixed(2)} ${CURRENCY}</g:price>`;
}

function identifierXml(variant, productFields) {
  const gtin =
    variant?.gtin?.stringValue ||
    variant?.barcode?.stringValue ||
    productFields.gtin?.stringValue ||
    productFields.barcode?.stringValue ||
    "";

  if (gtin) return `<g:gtin>${escapeXml(gtin)}</g:gtin>`;
  const mpn =
    variant?.mpn?.stringValue?.trim() || productFields.mpn?.stringValue?.trim() || "";
  if (mpn) return `<g:mpn>${escapeXml(mpn)}</g:mpn>`;
  // بدون GTIN أو MPN لازم نقول لجوجل صراحة إن مفيش معرف، وإلا المنتج يترفض
  return `<g:identifier_exists>no</g:identifier_exists>`;
}

function productTypeAndLabels(fields) {
  const productTypeRaw = readFirestoreString(fields, "productType");
  const categories = readFirestoreArray(fields, "categories");
  const selectedCollections = readFirestoreArray(fields, "selectedCollections");
  const sourceCollections = categories.length > 0 ? categories : selectedCollections;

  const meaningfulCollections = Array.from(
    new Set(
      sourceCollections
        .map((value) => value.replace(/^\//, "").trim())
        .filter((value) => value && !value.includes(">") && !GENERIC_COLLECTIONS.has(value))
    )
  );

  const productType = productTypeRaw
    ? productTypeRaw.replace(/-/g, " ")
    : meaningfulCollections.length > 0
      ? meaningfulCollections[0].replace(/-/g, " ")
      : "WIND Collection";

  const googleCategory = getGoogleProductCategory(productTypeRaw || "");

  return { productType, googleCategory };
}

function makeItem({
  id,
  itemGroupId,
  itemGroupTitle,
  title,
  description,
  link,
  image,
  additionalImages,
  availability,
  price,
  compareAtPrice,
  gender,
  ageGroup,
  material,
  pattern,
  color,
  size,
  googleCategory,
  productType,
  variantOptions = [],
  identifiers = "",
}) {
  const variantOptionsXml = variantOptions
    .map(({ name, value }) => buildVariantOption(name, value))
    .join("\n        ");

  return `<item>\n        <g:id>${escapeXml(id)}</g:id>\n        ${itemGroupId ? `<g:item_group_id>${escapeXml(itemGroupId)}</g:item_group_id>` : ""}\n        ${itemGroupTitle ? `<g:item_group_title>${escapeXml(itemGroupTitle)}</g:item_group_title>` : ""}\n        <g:title>${escapeXml(title)}</g:title>\n        <g:description>${escapeXml(description)}</g:description>\n        <g:link>${escapeXml(link)}</g:link>\n        <g:image_link>${escapeXml(image)}</g:image_link>\n        ${additionalImages.map((img) => `<g:additional_image_link>${escapeXml(img)}</g:additional_image_link>`).join("\n        ")}\n        <g:availability>${escapeXml(availability)}</g:availability>\n        ${priceXml(price, compareAtPrice)}\n        <g:brand>${escapeXml(BRAND)}</g:brand>\n        <g:condition>new</g:condition>\n        ${identifiers}\n        ${gender ? `<g:gender>${escapeXml(gender)}</g:gender>` : ""}\n        ${ageGroup ? `<g:age_group>${escapeXml(ageGroup)}</g:age_group>` : ""}\n        ${material ? `<g:material>${escapeXml(material)}</g:material>` : ""}\n        ${pattern ? `<g:pattern>${escapeXml(pattern)}</g:pattern>` : ""}\n        ${color ? `<g:color>${escapeXml(color)}</g:color>` : ""}\n        ${size ? `<g:size>${escapeXml(size)}</g:size>` : ""}\n        ${variantOptionsXml}\n        <g:google_product_category>${escapeXml(googleCategory)}</g:google_product_category>\n        <g:product_type>${escapeXml(productType)}</g:product_type>\n      </item>`;
}

export async function GET() {
  try {
    const kv = await getKV();

    if (kv) {
      const cached = await kv.get(KV_KEY);
      if (cached) {
        return new NextResponse(cached, {
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
            "X-Cache": "HIT",
          },
        });
      }
    }

    const PROJECT_ID = "wind-reviews";
    const firestoreUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`;

    const firestoreRes = await fetch(firestoreUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "products" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "status" },
              op: "EQUAL",
              value: { stringValue: "Active" },
            },
          },
        },
      }),
    });

    if (!firestoreRes.ok) {
      throw new Error(`Firestore API error: ${firestoreRes.statusText}`);
    }

    const firestoreData = await firestoreRes.json();
    const items = [];

    if (Array.isArray(firestoreData)) {
      for (const row of firestoreData) {
        if (!row.document?.fields) continue;

        const fields = row.document.fields;
        const handle = row.document.name.split("/").pop() ?? "";
        const title = readFirestoreString(fields, "title");
        const seoTitle = cleanText(fields.seo?.mapValue?.fields?.title?.stringValue || "");
        const seoDescription = cleanText(
          fields.seo?.mapValue?.fields?.description?.stringValue || ""
        );
        const rawDescription = cleanText(readFirestoreString(fields, "description"));
        const metafields = readFirestoreMap(fields, "metafields");
        const basePrice = readCatalogPrice(fields.price);
        const compareAtPrice = readFirestoreString(fields, "compareAtPrice");
        const images = readFirestoreArray(fields, "images");
        const colorSwatches = readFirestoreMap(fields, "colorSwatches");
        const variants = readFirestoreArrayMaps(fields, "variants");
        const productOptions = readFirestoreArrayMaps(fields, "options");
        const material = readFirestoreString(fields, "material");
        const pattern = readFirestoreString(fields, "pattern");
        const fit = metafields.fit || "";
        const fabric = metafields.fabric || "";
        const { productType, googleCategory } = productTypeAndLabels(fields);
        const { gender, ageGroup } = deriveGenderAge({
          gender: readFirestoreString(fields, "gender"),
          ageGroup: readFirestoreString(fields, "ageGroup"),
          categories: [
            ...readFirestoreArray(fields, "categories"),
            ...readFirestoreArray(fields, "selectedCollections"),
          ],
          productType: readFirestoreString(fields, "productType"),
        });

        const productUrl = `${SITE_URL}/products/${handle}`;
        const itemGroupId = handle;
        const itemGroupTitle =
          buildFeedTitle({ seoTitle, title, material, fit });
        const mainImage = images[0] || "";
        if (!mainImage || !title || !itemGroupTitle) continue;

        const { colorOptionIndex, sizeOptionIndex } =
          optionIndexesFromProductOptions(productOptions);

        const hasColors = variants.some((variant) => variantColor(variant, colorOptionIndex));
        const hasSizes = variants.some((variant) => variantSize(variant, sizeOptionIndex));
        const isVariantProduct = hasColors || hasSizes;
        const allColors = Array.from(
          new Set(variants.map((variant) => variantColor(variant, colorOptionIndex)).filter(Boolean))
        );
        const allSizes = Array.from(
          new Set(variants.map((variant) => variantSize(variant, sizeOptionIndex)).filter(Boolean))
        );
        const feedDescription = (color = "", size = "") =>
          buildFeedDescription({
            seoDescription,
            description: rawDescription,
            material,
            fit,
            fabric,
            color,
            size,
            colors: allColors,
            sizes: allSizes,
          }) || itemGroupTitle; // الوصف إجباري عند جوجل؛ العنوان بديل صادق لو فاضي

        if (!isVariantProduct) {
          const pricedVariant = variants.find((variant) => catalogVariantPrice(variant, null) !== null);
          const price = basePrice ?? catalogVariantPrice(pricedVariant, null);
          if (price === null) continue;
          items.push(makeItem({
            id: handle,
            title: itemGroupTitle,
            description: feedDescription(),
            link: productUrl,
            image: mainImage,
            additionalImages: images.slice(1, 11),
            availability: productAvailability(fields, variants),
            price,
            compareAtPrice,
            gender,
            ageGroup,
            material,
            pattern,
            googleCategory,
            productType,
            identifiers: identifierXml(basePrice === null ? pricedVariant : null, fields),
          }));
          continue;
        }

        // Google requires each apparel variant to be a separate product row.
        // Each row has one size and/or one color; item_group_id groups the rows.
        const emittedKeys = new Set();

        for (const variant of variants) {
          const color = variantColor(variant, colorOptionIndex);
          const size = variantSize(variant, sizeOptionIndex);
          if (!color && !size) continue;

          const key = `${slugifyColor(color)}|${slugify(size)}`;
          if (emittedKeys.has(key)) continue;
          const variantPrice = catalogVariantPrice(variant, basePrice);
          if (variantPrice === null) continue;
          emittedKeys.add(key);
          const variantCompareAt = variant.compareAtPrice?.stringValue || compareAtPrice;
          const variantImage = color
  ? colorSwatches[slugifyColor(color)] || colorSwatches[color] || mainImage
  : mainImage;
          const additionalImages = images.filter((image) => image !== variantImage).slice(0, 10);
          const colorLabel = color || "";
          const availability = variantAvailability(variant);

          const variantOptions = [];
          if (color) variantOptions.push({ name: "color", value: colorLabel });
          if (size) variantOptions.push({ name: "size", value: size });

          items.push(makeItem({
            id: variantId(handle, color, size),
            itemGroupId,
            itemGroupTitle,
            title:
              buildFeedTitle({ seoTitle, title, material, fit, color: colorLabel, size }) ||
              itemGroupTitle,
            description: feedDescription(colorLabel, size),
            // WIND currently supports color query parameters. Size is therefore
            // represented in the feed/variant_option but is not invented into the URL.
            link: color
              ? `${productUrl}?color=${encodeURIComponent(color)}`
              : productUrl,
            image: variantImage,
            additionalImages,
            availability,
            price: variantPrice,
            compareAtPrice: variantCompareAt,
            gender,
            ageGroup,
            material,
            pattern,
            color: colorLabel,
            size,
            googleCategory,
            productType,
            variantOptions,
            identifiers: identifierXml(variant, fields),
          }));
        }
      }
    }

    const xml = buildXml(items);

    if (kv) {
      await kv.put(KV_KEY, xml, { expirationTtl: 86400 });
    }

    return new NextResponse(xml, {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        "X-Cache": "MISS",
      },
    });
  } catch (error) {
    console.error("[google-catalog]", error);
    return new NextResponse("Google catalog feed error", { status: 500 });
  }
}
