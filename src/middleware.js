import { NextResponse } from 'next/server';

export function middleware(request) {
  // دفع فاشل راجع من كاشير: لا تُفتح صفحة الشكر أصلًا، التحويل من السيرفر.
  const status = String(request.nextUrl.searchParams.get('paymentStatus') || '').toUpperCase();
  if (request.nextUrl.pathname === '/thank-you' && status === 'FAILURE') {
    const url = request.nextUrl.clone();
    url.pathname = '/failure';
    return NextResponse.redirect(url, 307);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/thank-you'],
};
