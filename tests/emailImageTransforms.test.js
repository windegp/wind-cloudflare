// صور إيميل التأكيد عبر Cloudflare Image Transformations: JPEG بعرض مناسب
// للخانة بدل الأصل الكامل (WebP تحت امتداد .jpg) اللي جيميل بيعيد ترميزه
// عند أول فتح. والتحويل بيتطبق مرة واحدة بس، وبيتقفل بمفتاح لحد ما يتفعّل.
import { describe, expect, it } from "vitest";
import { emailImageUrl, emailImageTransformsEnabled } from "@/lib/checkoutEmailTemplate";

const ON = { enabled: true };

describe("emailImageUrl", () => {
  it("بيحوّل صور media.windeg.com للصيغة المطلوبة", () => {
    expect(emailImageUrl("https://media.windeg.com/products/a.jpg", 104, ON))
      .toBe("https://media.windeg.com/cdn-cgi/image/width=104,format=jpeg,quality=80/products/a.jpg");
  });

  it("اللوجو ما بيتحوّلش أبدًا (الشفافية تفضل)", () => {
    expect(emailImageUrl("https://windeg.com/logo.png", 240, ON)).toBe("https://windeg.com/logo.png");
    expect(emailImageUrl("https://media.windeg.com/logo.png", 100, ON)).toBe("https://media.windeg.com/logo.png");
    // اللوجو اللي على media في مجلد site-media كمان
    expect(emailImageUrl("https://media.windeg.com/site-media/logo.png", 100, ON))
      .toBe("https://media.windeg.com/site-media/logo.png");
  });

  it("ما بيحوّلش مرتين لو الرابط متحوّل قبل كده", () => {
    const once = emailImageUrl("https://media.windeg.com/products/a.jpg", 104, ON);
    expect(emailImageUrl(once, 200, ON)).toBe(once);
  });

  it("ما بيلعبش في نطاق تاني ولا في رابط نسبي", () => {
    expect(emailImageUrl("https://example.com/a.jpg", 104, ON)).toBe("https://example.com/a.jpg");
    expect(emailImageUrl("/logo.png", 104, ON)).toBe("/logo.png");
    expect(emailImageUrl("", 104, ON)).toBe("");
    expect(emailImageUrl(null, 104, ON)).toBe("");
  });

  it("عرض غير صالح بيرجّع الرابط زي ما هو", () => {
    expect(emailImageUrl("https://media.windeg.com/a.jpg", 0, ON)).toBe("https://media.windeg.com/a.jpg");
    expect(emailImageUrl("https://media.windeg.com/a.jpg", "x", ON)).toBe("https://media.windeg.com/a.jpg");
  });

  it("بيحافظ على الـquery string", () => {
    expect(emailImageUrl("https://media.windeg.com/a.jpg?v=2", 104, ON))
      .toBe("https://media.windeg.com/cdn-cgi/image/width=104,format=jpeg,quality=80/a.jpg?v=2");
  });

  it("المفتاح مقفول افتراضيًا: الرابط الأصلي بالحرف", () => {
    expect(emailImageUrl("https://media.windeg.com/a.jpg", 104, { enabled: false }))
      .toBe("https://media.windeg.com/a.jpg");
    expect(emailImageTransformsEnabled({})).toBe(false);
    expect(emailImageTransformsEnabled({ EMAIL_IMAGE_TRANSFORMS: "true" })).toBe(true);
    expect(emailImageTransformsEnabled({ EMAIL_IMAGE_TRANSFORMS: "no" })).toBe(false);
  });
});

// ---- الشكل النهائي للـHTML ----
import { buildCheckoutEmails } from "@/lib/checkoutEmailTemplate";

const formData = { firstName: "Ali", lastName: "Hassan", phone: "01000000000", address: "12 Nasr St", city: "Cairo", governorate: "Cairo", email: "a@b.com" };
const quote = {
  subtotal: 1000, discount: 0, shipping: 0, total: 1000, productDiscountTotal: 0, originalSubtotal: 1000,
  discountLines: [],
  lineItems: [{ productTitle: "Shirt", price: 500, quantity: 2, selectedSize: "L", image: "https://media.windeg.com/products/shirt.jpg" }],
  cartItems: [],
};

describe("HTML الإيميل بعد التحويل", () => {
  it("مع المفتاح مفتوح: روابط محوّلة + أبعاد محجوزة", () => {
    process.env.EMAIL_IMAGE_TRANSFORMS = "true";
    const { customerHtml, adminHtml } = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "1001", orderId: "WIND-D-abc", signedQuote: quote });
    expect(customerHtml).toContain("https://media.windeg.com/cdn-cgi/image/width=104,format=jpeg,quality=80/products/shirt.jpg");
    // اللوجو في الحالتين بلا تحويل
    expect(customerHtml).toContain('src="https://windeg.com/logo.png"');
    expect(adminHtml).toContain('src="https://windeg.com/logo.png"');
    expect(customerHtml).toContain('height="437"');
    expect(customerHtml).toContain('height="170"');
    expect(customerHtml).not.toContain("loading=\"lazy\"");
    expect(customerHtml).not.toContain("srcset");
    delete process.env.EMAIL_IMAGE_TRANSFORMS;
  });

  it("مع المفتاح مقفول: مفيش أي رابط تحويل (سلوك النشر الآمن)", () => {
    delete process.env.EMAIL_IMAGE_TRANSFORMS;
    const { customerHtml } = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "1001", orderId: "WIND-D-abc", signedQuote: quote });
    expect(customerHtml).not.toContain("/cdn-cgi/image/");
    expect(customerHtml).toContain("https://media.windeg.com/products/shirt.jpg");
  });
});

describe("تهريب رابط الهيرو مرة واحدة", () => {
  it("رابط هيرو فيه query: & واحدة مهرَّبة مرة واحدة في HTML النهائي", () => {
    process.env.EMAIL_IMAGE_TRANSFORMS = "true";
    const hero = "https://media.windeg.com/site-media/hero.jpg?w=1920&v=2";
    const { customerHtml } = buildCheckoutEmails({
      paymentMethod: "cod", formData, orderNumber: "1001", orderId: "WIND-D-abc",
      signedQuote: quote, heroImage: hero,
    });
    // المسار محوَّل، والـquery فيه & مهرَّبة مرة واحدة بس (مش &amp;amp;)
    expect(customerHtml).toContain("hero.jpg?w=1920&amp;v=2");
    expect(customerHtml).not.toContain("&amp;amp;");
    delete process.env.EMAIL_IMAGE_TRANSFORMS;
  });
});
