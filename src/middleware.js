import { NextResponse } from 'next/server';
import { isKashierFailureStatus } from '@/lib/kashierReturnStatus';

export function middleware(request) {
  // رجوع دفع لم ينجح: لا تُفتح صفحة الشكر أصلًا، التحويل من السيرفر. القاعدة
  // واحدة ومشتركة مع صفحة الشكر (kashierReturnStatus)، لا نسختان تتباعدان.
  if (request.nextUrl.pathname.replace(/\/+$/, '') === '/thank-you' &&
      isKashierFailureStatus(request.nextUrl.searchParams.get('paymentStatus'))) {
    const url = request.nextUrl.clone();
    url.pathname = '/failure';
    return NextResponse.redirect(url, 307);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/thank-you', '/thank-you/'],
};
