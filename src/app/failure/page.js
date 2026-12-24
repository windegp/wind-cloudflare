"use client";

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { usePageReady, useGlobalLoader } from '@/context/GlobalLoaderContext';
import { FAILURE_CHECKING_TEXT, FAILURE_UNCONFIRMED_TEXT, failureOrderId, resolveFailureCheck, storedQuoteToken } from '@/lib/failureRecovery';

// صفحة فشل الدفع: تُعرض بعد رجوع كاشير بحالة FAILURE (رفض البطاقة، رصيد غير
// كافٍ، إلغاء من صفحة البنك). لا تجزم بعدم الخصم قبل أن تسأل السيرفر: لو كان
// الطلب مدفوعًا فعلًا تُحوَّل إلى الإيصال، ولو لم نتأكد تقول الصياغة المتحفظة.
export default function FailedPage() {
    const pathname = usePathname();
    const { signalPageReady } = usePageReady();
    const { isVisible: loaderActive } = useGlobalLoader();
    // idle: لا رقم طلب لنا فلا فحص؛ checking: الفحص جارٍ؛ unconfirmed: لم نتأكد.
    const [check, setCheck] = useState({ state: "idle" });

    // Signal readiness for GlobalLoader (failure page is ready immediately)
    useEffect(() => {
        signalPageReady();
    }, [pathname, signalPageReady]);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const orderId = failureOrderId(params);
        if (!orderId) return undefined;
        const quoteToken = storedQuoteToken(window.sessionStorage, orderId) ||
            storedQuoteToken(window.localStorage, orderId);
        // بلا توكن موقَّع لا فحص ممكن: لا نجزم بشيء.
        if (!quoteToken) { setCheck({ state: "unconfirmed" }); return undefined; }
        let cancelled = false;
        setCheck({ state: "checking" });
        (async () => {
            let ok = false;
            let status = "";
            try {
                const response = await fetch("/api/checkout-status", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    signal: AbortSignal.timeout(10000),
                    body: JSON.stringify({ orderId, quoteToken }),
                });
                const result = await response.json().catch(() => ({}));
                ok = response.ok;
                status = result?.status || "";
            } catch (_) { ok = false; }
            if (cancelled) return;
            const outcome = resolveFailureCheck({ ok, status, orderId });
            if (outcome.redirectTo) { window.location.replace(outcome.redirectTo); return; }
            setCheck({ state: "unconfirmed" });
        })();
        return () => { cancelled = true; };
    }, []);

    const checking = check.state === "checking";
    const unconfirmed = check.state === "unconfirmed";

    return (
        <div className="w-full max-w-md mx-auto my-10 rounded-2xl border border-[#d9d9d9] bg-white p-6 text-right" dir="rtl">
            <h1 className="text-xl font-bold text-[#333] mb-3">لم تكتمل عملية الدفع</h1>
            {checking ? (
                <p role="status" className="text-sm leading-7 text-[#545454] mb-2">{FAILURE_CHECKING_TEXT}</p>
            ) : unconfirmed ? (
                <p role="status" className="text-sm leading-7 text-[#545454] mb-2">{FAILURE_UNCONFIRMED_TEXT}</p>
            ) : (
                <>
                    <p className="text-sm leading-7 text-[#545454] mb-2">
                        لم يتم خصم أي مبلغ من بطاقتك، ولم يُعتمد طلبك.
                    </p>
                    <p className="text-xs leading-6 text-[#737373] mb-2">
                        إذا ظهر مبلغ محجوز أو مخصوم في كشف حسابك، تواصل معنا وسنراجعه.
                    </p>
                </>
            )}
            <p className="text-sm leading-7 text-[#545454] mb-6">
                يمكنك إعادة المحاولة ببطاقة أخرى، أو اختيار الدفع عند الاستلام.
            </p>
            <div className="flex flex-wrap items-center gap-3">
                <Link href="/checkout" className="rounded-lg bg-[#333] px-4 py-3 text-sm font-bold text-white">
                    إعادة المحاولة
                </Link>
                <Link href="/contact" className="rounded-lg border border-[#d9d9d9] px-4 py-3 text-sm font-bold text-[#333]">
                    تواصل معنا
                </Link>
                <Link href="/track-order" className="text-sm text-[#545454] underline">
                    تتبّع طلبك
                </Link>
            </div>
        </div>
    );
}
