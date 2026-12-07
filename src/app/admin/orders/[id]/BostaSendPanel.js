"use client";

import React, { useState } from "react";
import { adminFetch } from "@/lib/adminFetch";
import { INSTAPAY_COD_COLLECT, INSTAPAY_COD_PREPAID } from "@/lib/bostaSend";
import { BOSTA_ALL_CITIES, filterBostaDistricts, resolveBostaCity } from "@/lib/bostaZones";
import { profileHasPermission } from "@/lib/adminAccess";
import {
  UNLINK_BLOCKED_DAMAGED,
  UNLINK_BLOCKED_DELIVERED,
  UNLINK_BLOCKED_LOST,
  UNLINK_BLOCKED_RETURNED,
  bostaStateLabel,
  unlinkBlockedReason,
} from "@/lib/bostaWebhook";
import { normalizeFulfillment } from "@/lib/fulfillmentStatus";
import { PERMISSIONS } from "@/lib/rbac";

// شريط إرسال الطلب إلى بوسطة — يظهر تحت رأس صفحة تفاصيل الطلب.
// زر يدوي فقط (الوضع التلقائي لاحقًا سينادي نفس دالة الإرسال في
// السيرفر). إخفاء الواجهة هنا عرض فقط — السيرفر يعيد التحقق من
// كل البوابات عند الإرسال.

const toAmount = (value) => {
  const parsed = Number(String(value ?? 0).replace(/,/g, "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
};

const UNLINK_BLOCKED_LABELS = {
  [UNLINK_BLOCKED_DELIVERED]: "الشحنة اتسلّمت — فك الارتباط مش مسموح لحالة نهائية.",
  [UNLINK_BLOCKED_RETURNED]: "الشحنة رجعت — فك الارتباط مش مسموح لحالة نهائية.",
  [UNLINK_BLOCKED_LOST]: "الشحنة مفقودة — فك الارتباط مش مسموح.",
  [UNLINK_BLOCKED_DAMAGED]: "الشحنة تالفة — فك الارتباط مش مسموح.",
};

const UNLINK_ERRORS = {
  [UNLINK_BLOCKED_DELIVERED]: UNLINK_BLOCKED_LABELS[UNLINK_BLOCKED_DELIVERED],
  [UNLINK_BLOCKED_RETURNED]: UNLINK_BLOCKED_LABELS[UNLINK_BLOCKED_RETURNED],
  [UNLINK_BLOCKED_LOST]: UNLINK_BLOCKED_LABELS[UNLINK_BLOCKED_LOST],
  [UNLINK_BLOCKED_DAMAGED]: UNLINK_BLOCKED_LABELS[UNLINK_BLOCKED_DAMAGED],
  order_has_no_shipment: "الأوردر ده مفيهوش شحنة مرتبطة أصلًا.",
  order_send_in_progress: "فيه محاولة إرسال شغالة دلوقتي — استنى دقيقة وحاول تاني.",
  invalid_bosta_unlink_reason: "اكتب سبب فك الارتباط (٤ حروف على الأقل).",
  order_write_conflict: "الطلب اتغيّر في نفس اللحظة — حدّث الصفحة وحاول تاني.",
  order_not_editable_source: "فك الارتباط متاح لطلبات WIND فقط.",
};

const ERROR_MESSAGES = {
  order_not_ready_to_ship: "الأوردر لازم يبقى جاهز للشحن الأول.",
  order_already_with_shipper: "الأوردر ده اتبعت لشركة شحن قبل كده.",
  order_not_editable_source: "الإرسال لبوسطة متاح لطلبات WIND فقط.",
  bosta_invalid_phone: "رقم موبايل العميل مش صحيح — راجعه قبل الإرسال.",
  bosta_address_too_short: "عنوان الشحن قصير جدًا — راجعه قبل الإرسال.",
  bosta_missing_customer_name: "اسم العميل مش مسجل في الطلب.",
  bosta_no_items: "الطلب مفيهوش منتجات.",
  bosta_cod_over_limit: "مبلغ التحصيل أكبر من 30000 جنيه — بوسطة بترفضه.",
  bosta_not_configured: "مفتاح بوسطة مش مضبوط في السيرفر — كلّم المالك.",
  bosta_auth_failed: "مفتاح بوسطة مرفوض — كلّم المالك.",
  bosta_error_3001: "المدينة مش معروفة عند بوسطة.",
  bosta_error_3002: "المنطقة مش معروفة عند بوسطة.",
  bosta_error_3003: "الحي مش معروف عند بوسطة.",
  bosta_error_3009: "العنوان ناقص المدينة أو المنطقة أو الحي.",
  bosta_error_1073: "مفيش موقع استلام مضبوط في حساب بوسطة.",
  bosta_unavailable: "تعذر الوصول إلى بوسطة — حاول مرة أخرى.",
  bosta_api_error: "بوسطة رفضت الشحنة — حاول مرة أخرى.",
  bosta_bad_response: "رد بوسطة مش مفهوم — اتأكد من الشحنة في لوحة بوسطة قبل إعادة المحاولة.",
  bosta_send_failed: "تعذر الإرسال — حاول مرة أخرى.",
  invalid_bosta_payload: "بيانات غير صالحة.",
  order_write_conflict: "حصل تعارض أثناء الحفظ — الشحنة اتعملت في بوسطة، سجّل رقم التتبع يدويًا.",
  order_send_in_progress: "الأوردر ده بيتسجل عند بوسطة دلوقتي من مكان تاني — استنى شوية وجرب تاني.",
  bosta_instapay_choice_required: "اختر حالة تحويل إنستا باي أولًا: العميل لم يحوّل (تحصيل عند الاستلام) أو حوّل بالفعل (بلا تحصيل).",
  invalid_bosta_tracking: "رقم التتبع لازم يكون أرقام فقط (٣ إلى ٢٠ رقم).",
  bosta_tracking_failed: "تعذر حفظ رقم التتبع — حاول تاني.",
};

function errorMessage(body) {
  if (!body) return ERROR_MESSAGES.bosta_send_failed;
  const base = ERROR_MESSAGES[body.error] || ERROR_MESSAGES.bosta_send_failed;
  if (body.error === "order_write_conflict" && body.trackingNumber) {
    return `${base} رقم التتبع: ${body.trackingNumber}.`;
  }
  return base;
}

export default function BostaSendPanel({ order, profile, onSent }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [picker, setPicker] = useState(null);
  const [districts, setDistricts] = useState([]);
  const [loadingDistricts, setLoadingDistricts] = useState(false);
  const [selectedDistrictId, setSelectedDistrictId] = useState("");
  const [districtQuery, setDistrictQuery] = useState("");
  const [districtsStale, setDistrictsStale] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualTracking, setManualTracking] = useState("");
  const [manualDeliveryId, setManualDeliveryId] = useState("");
  const [savingManual, setSavingManual] = useState(false);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [unlinkReason, setUnlinkReason] = useState("");
  const [unlinkTerminate, setUnlinkTerminate] = useState(true);
  const [unlinking, setUnlinking] = useState(false);
  const [unlinkError, setUnlinkError] = useState("");
  const [instapayChoice, setInstapayChoice] = useState("");

  if (!order) return null;

  const hasShipPermission = profileHasPermission(profile, PERMISSIONS.ORDERS_EDIT);
  if (!hasShipPermission) return null;

  const trackingNumber = order.bostaTrackingNumber || "";
  const isWind = order.data_source === "WIND_Web";
  const fulfillment =
    normalizeFulfillment(order["Fulfillment Status"]) || "unfulfilled";
  const alreadyWithShipper = Boolean(
    order.bostaDeliveryId || order.magexSubmittedAt || order.magexShipmentId,
  );

  // قفل إرسال موجود = محاولة بدأت (فشلت في المنتصف) → مسار الإنقاذ.
  const hasSendAttempt = Number(order.bostaSendLockedAtMs) > 0;

  const instapayUnconfirmed =
    String(order["Payment Method"] || "").trim().toLowerCase() === "instapay" &&
    String(order["Financial Status"] || "").trim().toLowerCase() !== "paid";

  const blockedReason = !isWind
    ? "الإرسال لبوسطة متاح لطلبات WIND فقط."
    : fulfillment !== "prepared" && !(fulfillment === "shipped" && !trackingNumber)
      ? "الإرسال لبوسطة متاح بعد ما يبقى الطلب جاهز للشحن."
      : alreadyWithShipper && !trackingNumber
        ? "الأوردر ده اتبعت لشركة شحن قبل كده."
        : "";

  // نفس قاعدة السيرفر: المدفوع بلا تحصيل، وإنستاباي غير المؤكد بيتبع
  // قرار الموظف، وأي طريقة تانية غير مدفوعة بتتحصّل بالإجمالي.
  const total = toAmount(order.Total);
  const cod =
    String(order["Financial Status"] || "").toLowerCase() === "paid"
      ? 0
      : instapayUnconfirmed && instapayChoice === INSTAPAY_COD_PREPAID
        ? 0
        : total;

  const openPicker = async (cityId, cityName, zoneId, zoneName) => {
    setLoadingDistricts(true);
    setError("");
    setDistrictQuery("");
    try {
      const res = await adminFetch(
        `/api/admin/bosta/districts?cityId=${encodeURIComponent(cityId)}`,
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success || !Array.isArray(body.districts)) {
        setError(ERROR_MESSAGES.bosta_unavailable);
        return;
      }
      const list = body.districts;
      if (!list.length) {
        setError("بوسطة مفيهاش مناطق للمدينة دي.");
        return;
      }
      setDistricts(list);
      setDistrictsStale(body.stale === true);
      const preselect =
        list.find((d) => zoneId && d.zoneId === zoneId) || list[0];
      setSelectedDistrictId(preselect.districtId);
      setPicker({ cityId, cityName, zoneId: zoneId || "", zoneName: zoneName || "" });
    } catch {
      setError(ERROR_MESSAGES.bosta_unavailable);
    } finally {
      setLoadingDistricts(false);
    }
  };

  const send = async (override) => {
    if (sending) return;
    // إنستاباي غير مؤكد: مفيش إرسال من غير قرار صريح — منعًا لتحصيل
    // المبلغ مرتين أو لشحنة بلا تحصيل بالغلط.
    if (instapayUnconfirmed && !instapayChoice) {
      setError(ERROR_MESSAGES.bosta_instapay_choice_required);
      return;
    }
    setSending(true);
    setError("");
    try {
      const res = await adminFetch(
        `/api/admin/orders/${encodeURIComponent(String(order.id))}/send-to-bosta`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(override || {}),
            ...(instapayUnconfirmed ? { instapayChoice } : {}),
          }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        if (body?.error === "bosta_zone_unmapped") {
          // المحافظة مش معروفة: نفتح المنتقي على القاهرة وكل المدن متاحة فيه.
          const fallbackCity = BOSTA_ALL_CITIES[0];
          await openPicker(
            body.cityId || fallbackCity.cityId,
            body.cityName || fallbackCity.name,
            body.zoneId,
            body.zoneName,
          );
          return;
        }
        // بوسطة أنشأت الشحنة والكتابة فشلت: الرقم موجود في الرد —
        // نعرضه جاهزًا لتسجيله بدل إنشاء شحنة تانية.
        if (body?.trackingNumber) {
          setManualTracking(String(body.trackingNumber));
          setManualDeliveryId(String(body.deliveryId || ""));
          setManualOpen(true);
        }
        setError(errorMessage(body));
        return;
      }
      setPicker(null);
      if (onSent) onSent(body.order);
    } catch {
      setError(ERROR_MESSAGES.bosta_unavailable);
    } finally {
      setSending(false);
    }
  };

  const openManualPicker = () => {
    const city = resolveBostaCity(order["Shipping Province"]) || BOSTA_ALL_CITIES[0];
    return openPicker(city.cityId, city.name);
  };

  const filteredDistricts = filterBostaDistricts(districts, districtQuery);

  const confirmPicker = async () => {
    const selected = districts.find((d) => d.districtId === selectedDistrictId);
    if (!selected) return;
    await send({
      cityId: picker.cityId,
      zoneId: selected.zoneId,
      districtId: selected.districtId,
      zoneName: selected.zoneName,
      districtName: selected.districtName,
    });
  };

  const saveManualTracking = async () => {
    if (savingManual) return;
    setSavingManual(true);
    setError("");
    try {
      const res = await adminFetch(
        `/api/admin/orders/${encodeURIComponent(String(order.id))}/bosta-tracking`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            trackingNumber: manualTracking.trim(),
            ...(manualDeliveryId.trim() ? { deliveryId: manualDeliveryId.trim() } : {}),
          }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        setError(errorMessage(body));
        return;
      }
      setManualOpen(false);
      setManualTracking("");
      setManualDeliveryId("");
      if (onSent) onSent(body.order);
    } catch {
      setError(ERROR_MESSAGES.bosta_tracking_failed);
    } finally {
      setSavingManual(false);
    }
  };

  // فك ارتباط شحنة من بوسطة: بيمسح رقم التتبع والحالة من الطلب عشان
  // الإرسال يبقى متاح تاني. الاسم بعدها بياخد R2 و R3 … عند بوسطة.
  const unlink = async () => {
    const reason = unlinkReason.trim();
    if (reason.length < 4) {
      setUnlinkError("اكتب سبب فك الارتباط (٤ حروف على الأقل).");
      return;
    }
    setUnlinking(true);
    setUnlinkError("");
    try {
      const res = await adminFetch(`/api/admin/orders/${encodeURIComponent(String(order.id))}/bosta-unlink`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, terminate: unlinkTerminate }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        setUnlinkError(UNLINK_ERRORS[body?.error] || "تعذر فك الارتباط — حاول تاني.");
        return;
      }
      window.location.reload();
    } catch (_) {
      setUnlinkError("تعذر فك الارتباط — حاول تاني.");
    } finally {
      setUnlinking(false);
    }
  };

  // حالات نهائية (اتسلّم / رجع): مفيش فك ارتباط — بنعرض السبب بدل الزرار.
  const unlinkBlocked = unlinkBlockedReason(order);

  const zones = [];
  for (const district of filteredDistricts) {
    if (!zones.some((zone) => zone.zoneId === district.zoneId)) {
      zones.push({ zoneId: district.zoneId, name: district.zoneOtherName || district.zoneName });
    }
  }

  return (
    <div className="bg-white border border-[#e1e3e5] rounded-xl shadow-sm px-4 py-3 mb-5 print:hidden" dir="rtl">
      {trackingNumber ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-black text-gray-900">تم الإرسال إلى بوسطة</span>
          <span className="text-gray-500">رقم التتبع:</span>
          <span className="font-mono font-bold text-gray-900" dir="ltr">
            {trackingNumber}
          </span>
          {order.bostaSubmittedAt && (
            <span className="text-xs text-gray-500">{order.bostaSubmittedAt}</span>
          )}
          {Number(order.bostaState) > 0 && (
            <span className="w-full text-xs font-bold text-[#7a1f3d]">
              حالة بوسطة: {bostaStateLabel(Number(order.bostaState), order.bostaStateName)}
              {order.bostaStateSyncedAt ? ` · ${order.bostaStateSyncedAt}` : ""}
              {order.bostaExceptionReason ? ` · ${order.bostaExceptionReason}` : ""}
            </span>
          )}
          {unlinkBlocked ? (
            <span className="text-xs font-bold text-gray-500">{UNLINK_BLOCKED_LABELS[unlinkBlocked]}</span>
          ) : (
            <button
              type="button"
              onClick={() => {
                setUnlinkOpen((open) => !open);
                setUnlinkError("");
              }}
              className="text-xs font-bold text-gray-500 underline"
            >
              فك ارتباط الشحنة وإعادة الإرسال
            </button>
          )}
        </div>
      ) : blockedReason ? (
        <p className="text-xs font-bold text-gray-500">{blockedReason}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          {instapayUnconfirmed && (
            <div className="w-full rounded-lg border border-[#e1e3e5] bg-[#fafafa] p-3">
              <p className="text-xs font-bold text-gray-800">
                حالة تحويل إنستا باي: اختر واحدة قبل الإرسال
              </p>
              <div className="mt-2 space-y-2">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="instapayChoice"
                    className="mt-1"
                    checked={instapayChoice === INSTAPAY_COD_COLLECT}
                    onChange={() => setInstapayChoice(INSTAPAY_COD_COLLECT)}
                    disabled={sending}
                  />
                  <span className="text-sm text-gray-800">
                    <span className="font-bold">العميل لم يحوّل — التحصيل عند الاستلام</span>
                    <span className="block text-xs text-gray-600">
                      بوسطة تحصّل {total.toLocaleString("en-EG")} ج.م من العميل، وحالة الدفع تفضل معلّق.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="instapayChoice"
                    className="mt-1"
                    checked={instapayChoice === INSTAPAY_COD_PREPAID}
                    onChange={() => setInstapayChoice(INSTAPAY_COD_PREPAID)}
                    disabled={sending}
                  />
                  <span className="text-sm text-gray-800">
                    <span className="font-bold">العميل حوّل بالفعل</span>
                    <span className="block text-xs text-gray-600">
                      بلا تحصيل (0 ج.م)، وتُسجَّل حالة الدفع: مدفوع.
                    </span>
                  </span>
                </label>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => send()}
            disabled={sending || loadingDistricts || (instapayUnconfirmed && !instapayChoice)}
            className="flex items-center gap-2 px-4 py-2.5 bg-[#7a1f3d] hover:bg-[#641831] disabled:opacity-50 text-white rounded-lg text-sm font-bold transition-colors"
          >
            {sending ? "جارٍ الإرسال إلى بوسطة..." : "إرسال إلى بوسطة"}
          </button>
          <p className="text-xs text-gray-500">
            مبلغ التحصيل:{" "}
            <strong className="text-gray-800">
              {cod === 0 ? "مدفوع — بلا تحصيل" : `${cod.toLocaleString("en-EG")} EGP`}
            </strong>
          </p>
          <button
            type="button"
            onClick={openManualPicker}
            disabled={sending || loadingDistricts}
            className="text-xs font-bold text-gray-500 underline"
          >
            اختيار المدينة والحي يدويًا
          </button>
          {error && <p className="text-xs font-bold text-red-600 w-full">{error}</p>}
          {hasSendAttempt && (
            <button
              type="button"
              onClick={() => setManualOpen((open) => !open)}
              className="text-xs font-bold text-gray-500 underline"
            >
              الشحنة اتعملت في بوسطة ومحتاجة تسجيل رقم التتبع؟
            </button>
          )}
        </div>
      )}

      {manualOpen && !trackingNumber && !blockedReason && (hasSendAttempt || manualTracking) && (
        <div className="mt-4 pt-4 border-t border-gray-100">
          <p className="text-sm font-bold text-gray-800 mb-1">تسجيل رقم تتبع بوسطة يدويًا</p>
          <p className="text-xs text-gray-500 mb-3">
            استخدمه لو الشحنة اتعملت في بوسطة لكن الأوردر ماسجّلش الرقم — عشان ما تتعملش شحنة تانية.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              inputMode="numeric"
              value={manualTracking}
              onChange={(e) => setManualTracking(e.target.value)}
              placeholder="رقم التتبع"
              disabled={savingManual}
              className="w-40 px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm font-bold text-gray-800"
              dir="ltr"
            />
            <input
              type="text"
              value={manualDeliveryId}
              onChange={(e) => setManualDeliveryId(e.target.value)}
              placeholder="معرف الشحنة (اختياري)"
              disabled={savingManual}
              className="w-48 px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm text-gray-700"
              dir="ltr"
            />
            <button
              type="button"
              onClick={saveManualTracking}
              disabled={savingManual || !manualTracking.trim()}
              className="px-4 py-2.5 bg-[#7a1f3d] hover:bg-[#641831] disabled:opacity-50 text-white rounded-lg text-sm font-bold transition-colors"
            >
              {savingManual ? "جارٍ الحفظ..." : "حفظ رقم التتبع"}
            </button>
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              disabled={savingManual}
              className="px-4 py-2.5 bg-white border border-gray-300 rounded-lg text-sm font-bold text-gray-700 hover:bg-gray-50"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {unlinkOpen && trackingNumber && !unlinkBlocked && (
        <div className="mt-3 rounded-lg border border-[#e1e3e5] bg-[#fafafa] p-3 space-y-2">
          <p className="text-xs text-gray-600">
            استخدمها لو الشحنة اتلغت أو اتمسحت من ناحية بوسطة. رقم التتبع والحالة هيتشالوا من الطلب،
            والإرسال هيرجع متاح بمرجع جديد (R2، R3 …) عشان بوسطة ما ترفضهوش كمرجع مكرر.
          </p>
          <label className="block text-xs font-bold text-gray-700">
            سبب فك الارتباط (إجباري)
            <input
              type="text"
              value={unlinkReason}
              onChange={(event) => setUnlinkReason(event.target.value)}
              maxLength={300}
              className="mt-1 w-full rounded-lg border border-[#e1e3e5] px-3 py-2 text-sm font-normal"
              placeholder="مثال: الشحنة اتلغت من لوحة بوسطة"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-bold text-gray-700">
            <input
              type="checkbox"
              checked={unlinkTerminate}
              onChange={(event) => setUnlinkTerminate(event.target.checked)}
            />
            إلغاء الشحنة في بوسطة كمان (لو كانت لسه موجودة)
          </label>
          {unlinkError && <p className="text-xs font-bold text-red-600">{unlinkError}</p>}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={unlink}
              disabled={unlinking}
              className="px-4 py-2 rounded-lg bg-[#7a1f3d] hover:bg-[#641831] disabled:opacity-50 text-white text-sm font-bold"
            >
              {unlinking ? "جارٍ فك الارتباط..." : "تأكيد فك الارتباط"}
            </button>
            <button
              type="button"
              onClick={() => setUnlinkOpen(false)}
              disabled={unlinking}
              className="px-4 py-2 rounded-lg border border-[#e1e3e5] text-sm font-bold text-gray-700"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {picker && !trackingNumber && (
        <div className="mt-4 pt-4 border-t border-gray-100">
          <p className="text-sm font-bold text-gray-800 mb-1">
            اختيار مدينة وحي بوسطة
          </p>
          <p className="text-xs text-gray-500 mb-1">
            العنوان: {order["Shipping City"] || "—"}، {order["Shipping Province"] || "—"}
          </p>
          <p className="text-xs text-gray-500 mb-3">
            اختر أقرب حي لعنوان العميل — بوسطة بترفض العنوان من غير حي صحيح. ابحث
            بالعربي أو بالإنجليزي.
          </p>
          {districtsStale && (
            <p className="text-xs font-bold text-amber-700 mb-2">
              بوسطة مش متاحة دلوقتي — القايمة من آخر نسخة محفوظة وممكن تكون قديمة شوية.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <select
              value={picker.cityId}
              onChange={(e) => {
                const city = BOSTA_ALL_CITIES.find((c) => c.cityId === e.target.value);
                if (city) openPicker(city.cityId, city.name);
              }}
              disabled={sending || loadingDistricts}
              className="min-w-[160px] px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm font-bold text-gray-800"
            >
              {BOSTA_ALL_CITIES.map((city) => (
                <option key={city.cityId} value={city.cityId}>
                  {city.nameAr} ({city.name})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={districtQuery}
              onChange={(e) => {
                const query = e.target.value;
                setDistrictQuery(query);
                const next = filterBostaDistricts(districts, query);
                if (!next.some((d) => d.districtId === selectedDistrictId)) {
                  setSelectedDistrictId(next[0]?.districtId || "");
                }
              }}
              placeholder="ابحث عن الحي أو المنطقة"
              disabled={sending}
              className="flex-1 min-w-[180px] px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedDistrictId}
              onChange={(e) => setSelectedDistrictId(e.target.value)}
              disabled={sending || loadingDistricts}
              className="flex-1 min-w-[220px] px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm font-bold text-gray-800"
            >
              {!filteredDistricts.length && <option value="">مفيش نتائج للبحث</option>}
              {zones.map((zone) => (
                <optgroup key={zone.zoneId} label={zone.name}>
                  {filteredDistricts
                    .filter((d) => d.zoneId === zone.zoneId)
                    .map((d) => (
                      <option key={d.districtId} value={d.districtId}>
                        {d.districtOtherName || d.districtName}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <button
              type="button"
              onClick={confirmPicker}
              disabled={sending || !selectedDistrictId}
              className="px-4 py-2.5 bg-[#7a1f3d] hover:bg-[#641831] disabled:opacity-50 text-white rounded-lg text-sm font-bold transition-colors"
            >
              {sending ? "جارٍ الإرسال..." : "تأكيد المنطقة والإرسال"}
            </button>
            <button
              type="button"
              onClick={() => setPicker(null)}
              disabled={sending}
              className="px-4 py-2.5 bg-white border border-gray-300 rounded-lg text-sm font-bold text-gray-700 hover:bg-gray-50"
            >
              إلغاء
            </button>
          </div>
          {error && <p className="text-xs font-bold text-red-600 mt-2">{error}</p>}
        </div>
      )}
    </div>
  );
}
