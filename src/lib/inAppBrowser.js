/** فيسبوك وماسنجر وانستجرام وتيك توك وأي Android WebView. */
export function isInAppBrowser(userAgent) {
  return /FBAN|FBAV|FB_IAB|Instagram|musical_ly|BytedanceWebview|TikTok|; wv\)/i.test(String(userAgent || ""));
}
