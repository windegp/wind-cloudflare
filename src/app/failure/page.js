"use client";

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { usePageReady, useGlobalLoader } from '@/context/GlobalLoaderContext';

// صفحة فشل الدفع: تُعرض بعد رجوع كاشير موقَّع بحالة FAILURE (رفض البطاقة،
// رصيد غير كافٍ، إلغاء من صفحة البنك). النص هنا لا يدّعي أي دفع ولا يترك
// العميل في حيرة: ماذا حدث، وهل خُصم مبلغ، وما الخطوة التالية.
export default function FailedPage() {
    const pathname = usePathname();
    const { signalPageReady } = usePageReady();
    const { isVisible: loaderActive } = useGlobalLoader();

    // Signal readiness for GlobalLoader (failure page is ready immediately)
    useEffect(() => {
        signalPageReady();
    }, [pathname, signalPageReady]);

    return (
        <div className="w-full max-w-md mx-auto my-10 rounded-2xl border border-[#d9d9d9] bg-white p-6 text-right" dir="rtl">
            <h1 className="text-xl font-bold text-[#333] mb-3">لم تكتمل عملية الدفع</h1>
            <p className="text-sm leading-7 text-[#545454] mb-2">
                لم يتم خصم أي مبلغ من بطاقتك، ولم يُعتمد طلبك.
            </p>
            <p className="text-sm leading-7 text-[#545454] mb-2">
                يمكنك إعادة المحاولة ببطاقة أخرى، أو اختيار الدفع عند الاستلام.
            </p>
            <p className="text-xs leading-6 text-[#737373] mb-6">
                إذا ظهر مبلغ محجوز أو مخصوم في كشف حسابك، تواصل معنا وسنراجعه.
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
