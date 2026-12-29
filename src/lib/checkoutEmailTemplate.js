import { PAYMENT_METHOD_DISPLAY, SITE_NAME, SITE_DOMAIN, CURRENCY } from "@/lib/constants";
import { escapeHtml, safeHttpUrl } from "@/lib/apiGuards";

// ============================================
// 🖼️ صور الإيميل عبر Cloudflare Image Transformations
// ============================================
//
// صور الإيميل كانت بتتبعت بأحجامها الأصلية من media.windeg.com (WebP تحت
// امتداد .jpg)، وجيميل بيعيد ترميزها من البروكسي بتاعه عند أول فتح، فالصورة
// تبان مكسورة ثواني. الحل: رابط تحويل على نفس الهوست بيرجّع JPEG بعرض مناسب
// للخانة، فالحجم أصغر والصيغة مفهومة لكل العملاء.
//
// القواعد:
//   - مفيش تغيير للتصميم أو النصوص؛ الرابط بس.
//   - أي رابط مش http(s) أو مش على نطاق windeg بيرجع زي ما هو.
//   - رابط متحوّل قبل كده ما بيتحوّلش تاني.
//   - **مفتاح تشغيل**: التحويلات لازم تكون مفعّلة على الزون الأول. لحد ما
//     تتفتح، الدالة بترجّع الرابط الأصلي بالحرف (سلوك النهاردة)، فالنشر
//     ما بيكسرش صور أي إيميل.
export const EMAIL_IMAGE_TRANSFORM_FLAG = "EMAIL_IMAGE_TRANSFORMS";

export function emailImageTransformsEnabled(env = process.env) {
  return String(env?.[EMAIL_IMAGE_TRANSFORM_FLAG] || "").trim().toLowerCase() === "true";
}

const EMAIL_IMAGE_HOSTS = ["windeg.com", "media.windeg.com"];
const EMAIL_IMAGE_MAX_WIDTH = 1600;

// اللوجو مستثنى بالكامل: تحويله لـJPEG بيمسح الشفافية (خلفية بيضا في الإيميل)،
// وتحويل PNG بيمرّ بالمسار نفسه اللي ممكن يقع. اللوجو أصلًا صغير (حوالي 8KB)،
// فمكسب التحويل صفر والخطورة على علامة الموقع في كل إيميل. بنسيبه زي ما هو.
export function isLogoUrl(url) {
  try {
    const parsed = new URL(String(url ?? "").trim());
    // أي ملف اسمه logo.png (بأي مجلد): /logo.png و /site-media/logo.png الاتنين
    // مستخدمين في الإيميلات، والاتنين لازم يفضلوا PNG شفاف.
    return /(^|\/)logo\.png$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function emailImageUrl(url, width, { quality = 80, enabled = emailImageTransformsEnabled() } = {}) {
  const raw = String(url ?? "").trim();
  if (!raw || !enabled) return raw;
  const w = Math.round(Number(width));
  if (!Number.isFinite(w) || w <= 0) return raw;
  const clamped = Math.min(w, EMAIL_IMAGE_MAX_WIDTH);
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return raw;
  }
  if (!/^https?:$/.test(parsed.protocol)) return raw;
  const host = parsed.hostname.toLowerCase();
  if (!EMAIL_IMAGE_HOSTS.includes(host)) return raw;
  if (parsed.pathname.startsWith("/cdn-cgi/image/")) return raw;
  if (isLogoUrl(raw)) return raw; // الشفافية والعلامة قبل أي مكسب حجم
  const q = Math.min(Math.max(Math.round(Number(quality) || 80), 40), 95);
  return `${parsed.origin}/cdn-cgi/image/width=${clamped},format=jpeg,quality=${q}${parsed.pathname}${parsed.search}`;
}

// Existing checkout email markup, shared unchanged with durable delivery.
// Itemized money rows shared by both emails. total = subtotal - discount + shipping.
// Every discount the server applied (offer, code, first order, subscriber) gets its own line.
export function buildBreakdownRows(signedQuote) {
  const subtotal = Number(signedQuote.subtotal);
  const shipping = Number(signedQuote.shipping) || 0;
  const discount = Number(signedQuote.discount) || 0;
  const lines = Array.isArray(signedQuote.discountLines)
    ? signedQuote.discountLines.filter(l => Number(l?.amount) > 0).map(l => ({ label: String(l.label || "خصم"), amount: Number(l.amount) }))
    : [];
  const itemized = lines.reduce((sum, l) => sum + l.amount, 0);
  const discountRows = lines.length && Math.abs(itemized - discount) <= 0.01
    ? lines
    : discount > 0 ? [{ label: "الخصم", amount: discount }] : [];
  // Real price markdowns only (compare-at vs price). productDiscountTotal also counts the free-gift
  // value, which is already inside `discount`, so using it double counted. Shipping is never savings.
  const orig = Number(signedQuote.originalSubtotal);
  const markdown = Number.isFinite(orig) ? Math.max(0, orig - subtotal) : 0;
  const saved = markdown + discount;
  return { subtotal, shipping, discountRows, saved, total: Number(signedQuote.total) };
}

// توقيت القاهرة للقيمة المحفوظة على الطلب: "YYYY-MM-DD HH:mm(:ss)" زي
// getCairoTimestamp، أو ISO. بيرجع Date أو null لو القيمة مش صالحة.
// الهدف: نافذة التسليم تتحسب من وقت الطلب نفسه، مش من وقت إرسال الإيميل —
// إعادة الإرسال بعد نص الليل لازم توعد بنفس النافذة.
const CAIRO_TZ = "Africa/Cairo";
const cairoFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: CAIRO_TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});
function cairoWallParts(date) {
  const parts = cairoFormatter.formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return { y: +get("year"), mo: +get("month"), d: +get("day"), h: +get("hour"), mi: +get("minute"), s: +get("second") };
}
// ساعة حائط القاهرة → اللحظة الحقيقية، بفرق التوقيت الصحيح وقتها (صيف/شتاء).
function instantFromCairoWall(y, mo, d, h, mi, s) {
  const target = Date.UTC(y, mo - 1, d, h, mi, s);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = cairoWallParts(new Date(guess));
    const delta = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - target;
    if (!delta) break;
    guess -= delta;
  }
  return new Date(guess);
}
export function orderDateFromStored(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const wall = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (wall) {
    const [, y, mo, d, h, mi, s] = wall;
    return instantFromCairoWall(+y, +mo, +d, +h, +mi, +(s || 0));
  }
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function buildCheckoutEmails({ paymentMethod, formData, orderNumber, signedQuote, orderId, nextOrderDiscount = null, recommendations = [], orderDate = new Date(), heroImage = '' }) {
  const trustedSubtotal = signedQuote.subtotal;
  const trustedTotal = signedQuote.total;
  const trustedCartItems = signedQuote.cartItems || [];
  const trustedLineItems = signedQuote.lineItems || trustedCartItems;
  const actualShipping = Number(signedQuote.shipping) || 0;
  const isFreeShipping = actualShipping === 0;
  const breakdown = buildBreakdownRows(signedQuote);
  const shippingText = isFreeShipping ? `0 ${CURRENCY} (شحن مجاني)` : `${actualShipping} ${CURRENCY}`;
    // Map payment method to display name
    const displayPaymentMethod = PAYMENT_METHOD_DISPLAY[paymentMethod?.toUpperCase()?.replace('-', '_')] || paymentMethod;

   // --- دالة مشتركة لبناء كارت كل منتج (table layout — متوافق مع كل عملاء البريد) ---
    const buildItemCard = (item) => {
      const title = item.productTitle || item.title || item.name || "منتج";
      const quantity = Number(item.quantity ?? item.qty) || 1;
      const originalPrice = Number(item.originalPrice ?? item.compareAtPrice);
      const hasDiscount = Number.isFinite(originalPrice) && originalPrice > Number(item.price);
      const isOfferBenefit = item.isOfferBenefit === true;
      const benefitLabel = isOfferBenefit
        ? (item.isFree ? "هدية مجانية من العرض" : "خصم العرض")
        : item.isCustomerChoiceGiftSelection
          ? "اختيار ضمن العرض"
          : "";
      const imgUrl = item.image || (Array.isArray(item.images) ? item.images[0] : '') || '';
      return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #fafafa; border-radius: 6px; border: 1px solid #f0f0f0; margin-bottom: 8px;">
        <tr>
          <td width="56" style="padding: 10px;">
            <img src="${escapeHtml(emailImageUrl(safeHttpUrl(imgUrl), 104))}" alt="${escapeHtml(title)}" width="52" height="52" style="width: 52px; height: 52px; object-fit: cover; border-radius: 4px; display: block; background: #efefef;" />
          </td>
          <td style="padding: 10px 6px; vertical-align: middle;">
            <span style="color: #111111; font-size: 12px; font-weight: bold; display: block; margin-bottom: 2px;">${escapeHtml(title)}</span>
            <span style="color: #888888; font-size: 11px;">المقاس: ${escapeHtml(item.selectedSize || '-')} &nbsp;|&nbsp; اللون: ${escapeHtml(item.selectedColor || '-')} &nbsp;|&nbsp; الكمية: ${quantity}</span>
            ${benefitLabel ? `<span style="color: #16835f; font-size: 10px; font-weight: bold; display: block; margin-top: 3px;">${benefitLabel}</span>` : ''}
          </td>
          <td width="65" style="padding: 10px; text-align: left; vertical-align: middle; white-space: nowrap;">
            ${hasDiscount ? `<span style="color: #bbbbbb; font-size: 10px; text-decoration: line-through; display: block;">${originalPrice}</span>` : ''}
            <span style="color: #111111; font-size: 12px; font-weight: bold;">${escapeHtml(item.price)} ${CURRENCY}</span>
          </td>
        </tr>
      </table>
    `;
    };
    // --- دالة مشتركة لبناء جسم الإيميل بالكامل (table-based) ---
    const buildEmailHtml = ({ headline, subline, isAdminEmail = false }) => `
      <div dir="rtl" style="background-color: #f0f0f0; padding: 24px 12px; font-family: 'Arial', sans-serif;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 420px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; border-collapse: separate;">

          <tr><td style="padding: 28px 24px 20px; text-align: center; border-bottom: 1px solid #ededed;">
            <span style="color: #111111; font-size: 18px; font-weight: bold; letter-spacing: 2px;">${SITE_NAME}</span>
          </td></tr>

          <tr><td style="padding: 24px 24px 18px; text-align: center;">
            <span style="color: #999999; font-size: 11px; letter-spacing: 1px;">${headline}</span><br>
            <span style="color: #111111; font-size: 19px; font-weight: bold;">${subline}</span><br>
            <span style="color: #888888; font-size: 12px;">رقم الطلب #${escapeHtml(orderNumber)}</span>
          </td></tr>

          <tr><td style="padding: 0 20px 16px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #fafafa; border-radius: 6px; border: 1px solid #f0f0f0;">
              <tr><td style="padding: 12px 14px;">
                <span style="color: #999999; font-size: 9px; letter-spacing: 1px; display: block; margin-bottom: 8px;">بيانات العميل</span>
                <span style="color: #444444; font-size: 12px; line-height: 1.8;">
                  <strong style="color:#111111;">الاسم:</strong> ${escapeHtml(formData.firstName)} ${escapeHtml(formData.lastName)}<br>
                  <strong style="color:#111111;">الهاتف:</strong> ${escapeHtml(formData.phone)}<br>
                  ${isAdminEmail && formData.altPhone ? `<strong style="color:#111111;">هاتف بديل:</strong> ${escapeHtml(formData.altPhone)}<br>` : ''}
                  ${isAdminEmail && formData.email ? `<strong style="color:#111111;">البريد الإلكتروني:</strong> ${escapeHtml(formData.email)}<br>` : ''}
                  ${isAdminEmail && formData.postalCode ? `<strong style="color:#111111;">الرمز البريدي:</strong> ${escapeHtml(formData.postalCode)}<br>` : ''}
                  <strong style="color:#111111;">طريقة الدفع:</strong> <span style="color: #10b981; font-weight: bold;">${escapeHtml(displayPaymentMethod)}</span>
                </span>
              </td></tr>
            </table>
          </td></tr>

          <tr><td style="padding: 0 20px 4px;">
            ${trustedLineItems.map(buildItemCard).join('')}
          </td></tr>

          <tr><td style="padding: 4px 24px 16px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top: 1px solid #ededed; padding-top: 12px;">
              <tr>
                <td style="padding: 6px 0; font-size: 12px; color: #999999;">المجموع الفرعي</td>
                <td style="padding: 6px 0; font-size: 12px; color: #444444; text-align: left;">${breakdown.subtotal} ${CURRENCY}</td>
              </tr>
              ${breakdown.discountRows.map(row => `<tr>
                <td style="padding: 6px 0; font-size: 12px; color: #1d9e75;">${escapeHtml(row.label)}</td>
                <td style="padding: 6px 0; font-size: 12px; color: #1d9e75; text-align: left;">- ${row.amount} ${CURRENCY}</td>
              </tr>`).join('')}
              <tr>
                <td style="padding: 6px 0; font-size: 12px; color: #999999;">الشحن</td>
                <td style="padding: 6px 0; font-size: 12px; color: ${isFreeShipping ? '#1d9e75' : '#444444'}; text-align: left; font-weight: ${isFreeShipping ? 'bold' : 'normal'};">${shippingText}</td>
              </tr>
              <tr>
                <td style="padding: 10px 0 0; font-size: 14px; color: #111111; font-weight: bold; border-top: 1px solid #ededed;">الإجمالي</td>
                <td style="padding: 10px 0 0; font-size: 16px; color: #111111; font-weight: bold; text-align: left; border-top: 1px solid #ededed;">${trustedTotal} ${CURRENCY}</td>
              </tr>
            </table>
          </td></tr>

          <tr><td style="padding: 0 20px 18px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #fafafa; border-radius: 6px; border: 1px solid #f0f0f0;">
              <tr><td style="padding: 14px;">
                <span style="color: #999999; font-size: 9px; letter-spacing: 1px; display: block; margin-bottom: 6px;">عنوان الشحن</span>
                <span style="color: #444444; font-size: 12px; line-height: 1.6;">${escapeHtml(formData.firstName)} ${escapeHtml(formData.lastName)}<br>${escapeHtml(formData.address)}${formData.landmark ? ' - ' + escapeHtml(formData.landmark) : ''}<br>${escapeHtml(formData.city)}, ${escapeHtml(formData.governorate)}</span>
              </td></tr>
            </table>
          </td></tr>

          <tr><td style="padding: 0 20px 24px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              <tr><td style="background: #111111; border-radius: 6px; text-align: center; padding: 12px;">
                <a href="https://windeg.com" style="color: #ffffff; font-size: 12px; font-weight: bold; text-decoration: none;">تتبع طلبك</a>
              </td></tr>
            </table>
          </td></tr>

          <tr><td style="padding: 16px 24px; border-top: 1px solid #ededed; text-align: center;">
            <span style="color: #aaaaaa; font-size: 10px;">محتاج مساعدة؟ <a href="https://wa.me/201055351494" style="color:#111; font-weight:bold; text-decoration:none;">تواصل معنا عبر واتساب</a></span><br>
            <span style="color: #cccccc; font-size: 9px;">© 2026 ${SITE_NAME}</span>
          </td></tr>

        </table>
      </div>
    `;


    // --- إيميل الأدمن: بنفس ترتيب إيميل Shopify (عنوان، زر عرض الطلب، ملخص الطلب، الدفع، الشحن) ---
    const adminOrderId = String(orderId || orderNumber);
    const rowTd = 'padding: 4px 0; font-size: 15px; color: #202223;';
    const adminItem = (item) => {
      const title = item.productTitle || item.title || item.name || "منتج";
      const quantity = Number(item.quantity ?? item.qty) || 1;
      const price = Number(item.price) || 0;
      const imgUrl = safeHttpUrl(item.image || (Array.isArray(item.images) ? item.images[0] : '') || '');
      const meta = [item.selectedSize && `المقاس: ${item.selectedSize}`, item.selectedColor && `اللون: ${item.selectedColor}`].filter(Boolean).map(escapeHtml).join(' &nbsp;|&nbsp; ');
      const note = item.isOfferBenefit === true ? (item.isFree ? "هدية مجانية من العرض" : "خصم العرض") : item.isCustomerChoiceGiftSelection ? "اختيار ضمن العرض" : "";
      return `<tr>
        <td width="64" style="padding: 8px 0; vertical-align: top;"><img src="${escapeHtml(emailImageUrl(imgUrl, 112))}" alt="" width="56" height="56" style="width: 56px; height: 56px; object-fit: cover; border-radius: 6px; border: 1px solid #e1e3e5; display: block; background: #f6f6f7;" /></td>
        <td style="padding: 8px 10px; vertical-align: top; font-size: 15px; color: #202223;">${escapeHtml(title)}<br><span style="font-size: 14px; color: #6d7175;">${price === 0 ? 'مجاني' : `${price} ${CURRENCY}`} × ${quantity}</span>${meta ? `<br><span style="font-size: 12px; color: #6d7175;">${meta}</span>` : ''}${note ? `<br><span style="font-size: 12px; color: #16835f;">${note}</span>` : ''}</td>
        <td style="padding: 8px 0; vertical-align: top; text-align: left; font-size: 15px; color: #202223; white-space: nowrap;">${price === 0 ? 'مجاني' : `${price * quantity} ${CURRENCY}`}</td>
      </tr>`;
    };
    const moneyRow = (label, value, color = '#202223') => `<tr><td style="${rowTd} color: ${color};">${label}</td><td style="${rowTd} color: ${color}; text-align: left;">${value}</td></tr>`;
    const logoBlock = `<tr><td style="padding: 8px 28px 28px; text-align: center; border-top: 1px solid #e1e3e5;"><img src="${emailImageUrl(`https://${SITE_DOMAIN}/logo.png`, 240)}" alt="${escapeHtml(SITE_NAME)}" width="120" style="width: 120px; max-width: 50%; height: auto; display: inline-block; margin-top: 24px;" /></td></tr>`;
    const detailsBlocks = `
          <tr><td style="padding: 0 28px;"><div style="border-top: 1px solid #e1e3e5;"></div></td></tr>
          <tr><td style="padding: 20px 28px 0; font-size: 15px; line-height: 1.7; color: #202223;">
            <strong>طريقة الدفع</strong><br>${escapeHtml(displayPaymentMethod)}
          </td></tr>
          <tr><td style="padding: 16px 28px 0; font-size: 15px; line-height: 1.7; color: #202223;">
            <strong>طريقة الشحن</strong><br>${isFreeShipping ? 'شحن مجاني' : 'شحن قياسي'}
          </td></tr>
          <tr><td style="padding: 16px 28px 28px; font-size: 15px; line-height: 1.7; color: #202223;">
            <strong>عنوان الشحن</strong><br>
            ${escapeHtml(formData.firstName)} ${escapeHtml(formData.lastName)}<br>
            ${escapeHtml(formData.address)}${formData.landmark ? ' - ' + escapeHtml(formData.landmark) : ''}<br>
            ${escapeHtml(formData.city)}, ${escapeHtml(formData.governorate)}${formData.postalCode ? ' ' + escapeHtml(formData.postalCode) : ''}<br>
            ${escapeHtml(formData.phone)}${formData.altPhone ? `<br>هاتف بديل: ${escapeHtml(formData.altPhone)}` : ''}${formData.email ? `<br>${escapeHtml(formData.email)}` : ''}
          </td></tr>`;
    const summaryBlocks = `
          <tr><td style="padding: 20px 28px 4px; font-size: 18px; font-weight: bold; color: #202223;">ملخص الطلب</td></tr>
          <tr><td style="padding: 4px 28px 12px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${trustedLineItems.map(adminItem).join('')}</table>
          </td></tr>
          <tr><td style="padding: 4px 28px 16px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              ${moneyRow('المجموع الفرعي', `${breakdown.subtotal} ${CURRENCY}`)}
              ${breakdown.discountRows.map(row => moneyRow(escapeHtml(row.label), `- ${row.amount} ${CURRENCY}`, '#16835f')).join('')}
              ${moneyRow('الشحن', isFreeShipping ? 'مجاني' : `${actualShipping} ${CURRENCY}`)}
              <tr><td style="padding: 8px 0 0; font-size: 16px; font-weight: bold; color: #202223;">الإجمالي</td><td style="padding: 8px 0 0; font-size: 16px; font-weight: bold; color: #202223; text-align: left;">${breakdown.total} ${CURRENCY}</td></tr>
              ${breakdown.saved > 0 ? moneyRow('إجمالي التوفير', `${breakdown.saved} ${CURRENCY}`, '#16835f') : ''}
            </table>
          </td></tr>`;
    const wrap = (inner) => `
      <div dir="rtl" style="background: #ffffff; padding: 32px 12px; font-family: Arial, Helvetica, sans-serif; color: #202223;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 560px; margin: 0 auto; border: 1px solid #e1e3e5; border-radius: 8px; border-collapse: separate;">${inner}
          ${logoBlock}
        </table>
      </div>
    `;
    const adminHtml = wrap(`
          <tr><td style="padding: 24px 28px 8px; font-size: 18px; line-height: 1.6; color: #202223;">
            ${escapeHtml(formData.firstName)} ${escapeHtml(formData.lastName)} سجّل الطلب #${escapeHtml(orderNumber)}
          </td></tr>
          <tr><td style="padding: 8px 28px 20px;">
            <a href="https://${SITE_DOMAIN}/admin/orders/${encodeURIComponent(adminOrderId)}" target="_blank" rel="noopener noreferrer" style="display: inline-block; background: #008060; color: #ffffff; font-size: 15px; text-decoration: none; padding: 12px 20px; border-radius: 6px;">عرض الطلب</a>
          </td></tr>
          <tr><td style="padding: 0 28px;"><div style="border-top: 1px solid #e1e3e5;"></div></td></tr>
          ${summaryBlocks}${detailsBlocks}`);

    // --- إيميل العميل: مطابق لتصميم «تجريبي حساب 2» المعتمد (2026-12-18) ---
    const trackPhone = String(formData.phone || '').replace(/[^0-9+]/g, '').slice(0, 20);
    const trackUrl = `https://${SITE_DOMAIN}/track-order?order=${encodeURIComponent(String(orderNumber))}${trackPhone ? `#p=${encodeURIComponent(trackPhone)}` : ''}`;
    const agg = [];
    for (const item of trustedLineItems) {
      const key = [item.productTitle || item.title || item.name, item.selectedSize, item.selectedColor, item.price].join('|');
      const found = agg.find(a => a.key === key);
      if (found) found.quantity += Number(item.quantity ?? item.qty) || 1;
      else agg.push({ key, ...item, quantity: Number(item.quantity ?? item.qty) || 1 });
    }
    // نافذة التسليم بتتحسب من وقت الطلب (orderDate) اللي بيحدده المستدعي من
    // الطلب المحفوظ؛ الافتراضي «دلوقتي» للطلبات الجديدة بس.
    const baseOrderDate = orderDate instanceof Date && Number.isFinite(orderDate.getTime()) ? orderDate : new Date();
    const cairo = new Date(baseOrderDate.toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
    // «٢ - ٥ أيام عمل» المنشورة للعميل بتبدأ من تأكيد الطلب، فبنعدّ من يوم
    // الطلب نفسه: أول يوم عمل بعد التأكيد هو اليوم ١ (الجمعة مستثناة).
    const addBusiness = (n) => { const d = new Date(cairo); let c = 0;
      while (c < n) { d.setDate(d.getDate() + 1); if (d.getDay() !== 5) c++; } return d; };
    const fmtDay = d => d.toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' });
    const dFrom = addBusiness(2), dTo = addBusiness(5);
    const deliveryText = `من ${fmtDay(dFrom)} إلى ${fmtDay(dTo)}`;
    const deliveryShort = `${dFrom.toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric' })} إلى ${fmtDay(dTo)}`;
    const money = n => `${Number(n).toLocaleString('en-US')} ج.م`;
    const imgOf = i => escapeHtml(safeHttpUrl(i.image || (Array.isArray(i.images) ? i.images[0] : '') || i.mainImageUrl || ''));
    const titleOf = i => escapeHtml(i.productTitle || i.title || i.name || 'منتج');
    const rowsOf3 = (cells) => { const rows = [];
      for (let i = 0; i < cells.length; i += 3) rows.push(`<tr>${cells.slice(i, i + 3).join('')}${'<td width="33%"></td>'.repeat(3 - Math.min(3, cells.length - i))}</tr>`);
      return rows.join(''); };
    const gridCell = (inner, pad='0 5px') => `<td width="33%" valign="top" style="padding:${pad};text-align:center;box-sizing:border-box">${inner}</td>`;
    const topRows = rowsOf3(agg.map(i => gridCell(
      `<img src="${emailImageUrl(imgOf(i), 360)}" alt="${titleOf(i)}" width="100%" height="170" style="width:100%;height:auto;border-radius:14px;display:block;border:1px solid #e8e8e8;box-sizing:border-box"><div style="font-size:11px;padding:7px 0">${titleOf(i)}</div>`)));
    const itemRow = (i) => `<tr><td style="padding:12px 0;border-bottom:1px solid #f1ece2"><img src="${emailImageUrl(imgOf(i), 104)}" alt="" width="52" height="52" style="border-radius:9px;display:block"></td><td style="padding:12px 10px;border-bottom:1px solid #f1ece2;font-size:13px;font-weight:bold">${titleOf(i)}<div style="font-size:11px;color:#8a8378;font-weight:normal">المقاس: ${escapeHtml(i.selectedSize || '-')} &nbsp;|&nbsp; اللون: ${escapeHtml(i.selectedColor || '-')} &nbsp;|&nbsp; الكمية: ${i.quantity}</div></td><td align="left" style="padding:12px 0;border-bottom:1px solid #f1ece2;font-size:13px;font-weight:bold;white-space:nowrap">${money((Number(i.price) || 0) * i.quantity)}</td></tr>`;
    const isCod = String(paymentMethod).toLowerCase().includes('cod');
    const totalsRows = `
<tr><td style="padding:8px 0;text-align:right">المجموع الفرعي</td><td align="left">${money(breakdown.subtotal)}</td></tr>
${breakdown.discountRows.map(r => `<tr><td style="padding:8px 0;text-align:right">${escapeHtml(r.label)}</td><td align="left" style="color:#2e7d4f;font-weight:bold">−${money(r.amount)}</td></tr>`).join('')}
<tr><td style="padding:8px 0;text-align:right">الشحن</td><td align="left" ${isFreeShipping ? 'style="color:#2e7d4f;font-weight:bold"' : ''}>${isFreeShipping ? 'مجاني' : money(actualShipping)}</td></tr>
<tr><td style="padding:14px 0 8px;border-top:1px solid #e7e1d4;font-size:16px;font-weight:bold;text-align:right">الإجمالي</td><td align="left" style="padding-top:14px;border-top:1px solid #e7e1d4;font-size:16px;font-weight:bold">${money(trustedTotal)}</td></tr>
<tr><td style="padding:8px 0;text-align:right">${isCod ? 'الدفع عند الاستلام' : 'تم الدفع'}</td><td align="left"><b>${money(trustedTotal)}</b></td></tr>`;
    const heading = t => `<div style="font-size:14px;font-weight:bold;padding-bottom:10px;padding-right:2px;text-align:right">${t}</div>`;
    const recRows = rowsOf3((recommendations || []).slice(0, 6).map(p => {
      const handle = p.handle || p.slug || p.seo?.handle || p.id;
      return gridCell(`<a href="https://${SITE_DOMAIN}/products/${encodeURIComponent(String(handle))}" style="text-decoration:none;color:#161513"><img src="${emailImageUrl(imgOf(p), 300)}" alt="${titleOf(p)}" width="100%" height="150" style="width:100%;height:150px;object-fit:cover;border-radius:14px;display:block;border:1px solid #e8e8e8;box-sizing:border-box"><div style="font-size:11px;line-height:18px;height:18px;padding:7px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${titleOf(p)}</div><div style="background:#161513;color:#ffffff;border-radius:999px;font-size:10px;font-weight:bold;line-height:16px;height:16px;padding:7px 0">تسوق الآن</div></a>`, '6px 5px'); }));
    const steps = [['01','تم التأكيد',true],['02','قيد التجهيز'],['03','في الطريق'],['04','تم التسليم']]
      .map(([n,t,on]) => `<td width="25%" valign="top" style="border-top:2px solid ${on ? '#161513' : '#e5e0d5'};padding:7px 4px 0;font-size:10px;box-sizing:border-box;color:${on ? '#161513' : '#a49c8f'}"><b>${n}</b><br>${t}</td>`).join('');
    // الرابط الخام هنا (من غير escape): التحويل بيشتغل على الرابط الأصلي،
    // والتهريب بيحصل مرة واحدة بعد التحويل — تهريب قبل التحويل بيخلّي
    // & تتحوّل &amp; مرتين في الـquery string.
    const heroImg = safeHttpUrl(heroImage) || 'https://media.windeg.com/site-media/turtleneck-desktop-1920x700.jpg';
    const customerHtmlContent = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"></head>
<body dir="rtl" style="margin:0;background:#f2f2f2;font-family:Arial,Tahoma,sans-serif;color:#161513">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="ltr" style="width:100%;margin:0 auto;background:#f2f2f2"><tr><td align="center" style="padding:0 12px;text-align:center;background:#f2f2f2">
<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="width:100%;max-width:600px;margin:0 auto;background:#f2f2f2;box-sizing:border-box">
<tr><td align="center" style="background:#f7f7f7;padding:22px 0 14px"><img src="${emailImageUrl(`https://${SITE_DOMAIN}/logo.png`, 100)}" alt="WIND Shopping" width="100" height="50" style="margin-bottom:10px"><div style="font-size:16px;font-weight:bold;letter-spacing:2px" dir="ltr">WIND Shopping</div></td></tr>
${heroImg ? `<tr><td><img alt="" src="${escapeHtml(emailImageUrl(heroImg, 1200))}" width="1200" height="437" style="max-width:100%;width:100%;height:auto;display:block"></td></tr>` : ''}
<tr><td style="padding:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="background:#ffffff;border-radius:24px;border:1px solid #ececec"><tr><td style="padding:20px">
<table role="presentation" width="100%" dir="rtl"><tr><td><span style="display:inline-block;margin-right:-20px;border:1px solid #e3ded4;border-radius:999px;padding:5px 12px;font-size:10px;font-weight:bold">● تم تأكيد الطلب</span></td><td align="left"><span style="border:1px solid #e3ded4;border-radius:999px;padding:5px 12px;font-size:10px;font-weight:bold">طلب رقم ${escapeHtml(orderNumber)}</span></td></tr></table>
<div style="font-size:34px;font-weight:bold;line-height:1.3;padding-top:16px;text-align:right">شكراً،<br><span style="color:#c9c9c9">${escapeHtml(formData.firstName || '')}.</span></div>
<div style="font-size:13px;color:#55504a;padding:10px 0 18px;text-align:right">سيتم إرسال تحديث فور شحن الطلب.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="table-layout:fixed;width:100%">${topRows}</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="margin:20px 0"><tr>${steps}</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl"><tr>
<td width="50%" style="padding-left:5px;box-sizing:border-box"><a href="${trackUrl}" style="display:block;background:#161513;color:#fff;text-align:center;border-radius:999px;padding:9px 0;font-size:12px;font-weight:bold;text-decoration:none">عرض الطلب ←</a></td>
<td width="50%" style="padding-right:5px;box-sizing:border-box"><a href="${trackUrl}" style="display:block;border:1px solid #d8d2c6;color:#161513;text-align:center;border-radius:999px;padding:9px 0;font-size:12px;font-weight:bold;text-decoration:none">تتبع الطلب</a></td></tr></table>
<div style="text-align:center;font-size:11px;color:#777065;padding-top:14px">أو <a href="https://${SITE_DOMAIN}/collections/shop-all" style="color:#777065">متابعة التسوق</a></div>
</td></tr></table></td></tr>
<tr><td style="padding:26px 0 0">${heading('ملخص الطلب')}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="background:#fff;border-radius:20px;border:1px solid #ececec"><tr><td style="padding:18px">
<div style="font-size:12px;font-weight:bold;text-align:right">التسليم المتوقع</div><a name="products"></a>
<div style="font-size:12px;color:#8a8378;padding:6px 0 12px;border-bottom:1px solid #eee8dd;text-align:right">${deliveryText}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl">${agg.map(itemRow).join('')}</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="font-size:13px;color:#45403a;background:#f7f7f7;border-radius:14px;padding:16px 20px;box-sizing:border-box">${totalsRows}</table>
</td></tr></table></td></tr>
<tr><td style="padding:26px 0 0">${heading('معلومات العميل')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="background:#fff;border-radius:20px;border:1px solid #ececec"><tr><td style="padding:18px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="font-size:12px;color:#55504a;line-height:1.9">
<tr><td width="50%" valign="top" style="text-align:right"><b style="color:#161513">عنوان الشحن</b><br>${escapeHtml(formData.address || '')}${formData.landmark ? ' - ' + escapeHtml(formData.landmark) : ''}<br>${escapeHtml(formData.city || '')}، ${escapeHtml(formData.governorate || '')}</td><td width="50%" valign="top" style="text-align:right"><b style="color:#161513">طريقة الدفع</b><br>${escapeHtml(displayPaymentMethod)}</td></tr>
<tr><td valign="top" style="padding-top:14px;text-align:right"><b style="color:#161513">طريقة التوصيل</b><br>توصيل لباب المنزل</td><td valign="top" style="padding-top:14px;text-align:right"><b style="color:#161513">موعد التسليم</b><br>${deliveryShort}</td></tr></table>
</td></tr></table></td></tr>
${nextOrderDiscount ? `<tr><td style="padding:26px 0 0">${heading('خصم الطلب القادم 🎉')}
<div style="background:#f7f7f7;border-radius:16px;padding:18px;text-align:right"><div style="font-size:19px;font-weight:bold">خصم ${Number(nextOrderDiscount.percent)}% على الطلب القادم</div>
<div style="font-size:12px;color:#655d52;padding-top:2px">استخدم الكود التالي في طلبك القادم عند إتمام الطلب للحصول على الخصم.</div>
<div style="padding-top:12px"><span style="display:inline-block;background:#ffffff;color:#161513;border:1px dashed #c9c2b4;border-radius:8px;padding:8px 18px;letter-spacing:2px;font-size:14px;font-weight:bold" dir="ltr">${escapeHtml(nextOrderDiscount.code)}</span></div></div></td></tr>` : ''}
${recRows ? `<tr><td style="padding:26px 0 0">${heading('قد يعجبك أيضاً')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="table-layout:fixed;width:100%">${recRows}</table></td></tr>` : ''}
<tr><td style="padding:26px 0 34px"><div style="background:#161513;color:#fff;border-radius:20px;padding:26px 22px;text-align:center">
<div style="font-size:21px;font-weight:bold">تحتاج أي مساعدة؟</div>
<div style="letter-spacing:4px;font-size:13px;padding:12px 0;color:#cfc8ba" dir="ltr">WIND Shopping</div>
<div style="font-size:12px;color:#d8d2c6">يمكن الرد على هذا الإيميل مباشرة، وسيتواصل الفريق معك.</div>
<a href="https://${SITE_DOMAIN}" style="display:block;background:#fff;color:#161513;border-radius:999px;padding:12px 0;font-weight:bold;font-size:13px;margin-top:18px;text-decoration:none">العودة إلى المتجر ←</a></div>
<div style="text-align:center;font-size:10px;color:#9a9386;padding-top:16px;line-height:1.9">شكراً للتسوق مع WIND Shopping<br>windeg.com</div></td></tr>
</table></td></tr></table></body></html>`;

  return { adminHtml, customerHtml: customerHtmlContent };
}
