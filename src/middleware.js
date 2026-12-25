import { NextResponse } from 'next/server';
import { isKashierFailureStatus } from '@/lib/kashierReturnStatus';

export function middleware(request) {
  // رجوع دفع لم ينجح: العميل يعود للشيك آوت مباشرة (والشيك آوت يفحص الحالة). القاعدة
  // واحدة ومشتركة مع صفحة الشكر (kashierReturnStatus)، لا نسختان تتباعدان.
  if (request.nextUrl.pathname.replace(/\/+$/, '') === '/thank-you' &&
      isKashierFailureStatus(request.nextUrl.searchParams.get('paymentStatus'))) {
    const url = request.nextUrl.clone();
    url.pathname = '/checkout';
    const orderId = url.searchParams.get('merchantOrderId') || url.searchParams.get('orderId') || '';
    url.search = '';
    url.searchParams.set('payment', 'failed');
    if (orderId) url.searchParams.set('merchantOrderId', orderId);
    return NextResponse.redirect(url, 307);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/thank-you', '/thank-you/'],
};
