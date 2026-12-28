// @vitest-environment jsdom
// ربط صفحة العملاء بمسار الحذف الصحيح — الاختبار بيرسم الصفحة الحقيقية
// ويضغط الزراير زي المستخدم.
//
// العطل اللي بيحرسه: اختيار عميل واحد وضغط زر الحذف كان بيروح للحذف العام
// (`bulk-delete`)، فيطلع «لم يتم اختيار عملاء» أو «عنده طلبات سابقة» بدل
// حذف مستند العميل. دلوقتي: اختيار واحد = `POST /api/admin/customers/{id}/delete`
// بكتابة الإيميل/التليفون، وأي عدد طلبات ما بيمنعش الحذف.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const mocks = vi.hoisted(() => ({ adminFetch: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, back: vi.fn() }) }));
vi.mock("@/lib/adminFetch", () => ({ adminFetch: mocks.adminFetch }));
vi.mock("@/components/admin/CustomerOrderLinks", () => ({ default: () => null }));

// نفس الشكل اللي بيرجّعه fetcher الصفحة (SWR مت mocked، فالشرائح هنا جزء
// من البيانات زي ما السيرفر بيسلّمها).
const ROWS = [
  {
    id: "windegp@gmail.com", Email: "windegp@gmail.com", Phone: "01055351494",
    "First Name": "Islam", "Last Name": "A", "Total Orders": 5, "Total Spent": 4200,
    data_source: "WIND_Web", last_active: "2026-12-27 10:00:00",
    segments: ["all", "Email_Subscriber", "VIP_Customer", "Purchased_Once"],
  },
  {
    id: "01011112222", Email: "", Phone: "01011112222",
    "First Name": "Second", "Last Name": "Customer", "Total Orders": 0, "Total Spent": 0,
    data_source: "WIND_Web", last_active: "2026-12-26 10:00:00",
    segments: ["all", "Potential_Customer"],
  },
];

vi.mock("swr", () => ({
  default: () => ({ data: ROWS, isLoading: false }),
}));

import CustomersPage from "@/app/admin/customers/page";

async function renderPage() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(CustomersPage)); });
  await act(async () => { await Promise.resolve(); });
  return container;
}

const buttonByText = (container, text) =>
  [...container.querySelectorAll("button")].find((b) => (b.textContent || "").includes(text));

async function click(element) {
  await act(async () => { element.click(); });
  await act(async () => { await Promise.resolve(); });
}

async function typeInto(input, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

const confirmInput = (container) => container.querySelector('input[type="text"][dir="ltr"]');

beforeEach(() => {
  mocks.adminFetch.mockReset();
  mocks.push.mockReset();
  document.body.innerHTML = "";
  mocks.adminFetch.mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, customerId: "windegp@gmail.com", ordersOnDocument: 5 }),
  });
});

describe("صفحة العملاء — حذف مستند عميل واحد", () => {
  it("زر الحذف في الصف بيفتح تأكيد المستند الواحد، والتنفيذ بيروح للمسار الجديد", async () => {
    const container = await renderPage();

    const rowTrash = container.querySelector('button[aria-label="حذف مستند العميل"]');
    expect(rowTrash).not.toBeNull();
    await click(rowTrash);

    // مودال المستند الواحد: بيسمّي العميل، وفيه خانة كتابة المعرّف
    expect(container.textContent).toContain("حذف مستند العميل");
    expect(container.textContent).toContain("windegp@gmail.com");
    const confirm = buttonByText(container, "نعم، احذف المستند");
    expect(confirm).toBeDefined();
    expect(confirm.disabled).toBe(true);

    await typeInto(confirmInput(container), "windegp@gmail.com");
    expect(buttonByText(container, "نعم، احذف المستند").disabled).toBe(false);
    await click(buttonByText(container, "نعم، احذف المستند"));

    expect(mocks.adminFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.adminFetch.mock.calls[0];
    expect(url).toBe("/api/admin/customers/windegp%40gmail.com/delete");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ identifier: "windegp@gmail.com" });
    expect(container.textContent).not.toContain("طلبات سابقة");
  });

  it("اختيار صف واحد ثم زر الحذف في الأعلى بيستخدم المسار الجديد — مش الحذف العام", async () => {
    const container = await renderPage();

    const rowCheckbox = container.querySelector('tbody input[type="checkbox"]');
    await click(rowCheckbox);

    const headerDelete = buttonByText(container, "حذف (1)");
    expect(headerDelete).toBeDefined();
    await click(headerDelete);

    // مودال المستند الواحد لا مودال الحذف العام
    expect(container.textContent).toContain("نعم، احذف المستند");
    // نص مودال الحذف العام مش موجود: الحركة مش رايحة للمسار العام
    expect(container.textContent).not.toContain("هل أنت متأكد من حذف");

    await typeInto(confirmInput(container), "windegp@gmail.com");
    await click(buttonByText(container, "نعم، احذف المستند"));

    expect(mocks.adminFetch).toHaveBeenCalledTimes(1);
    const [url] = mocks.adminFetch.mock.calls[0];
    expect(url).toBe("/api/admin/customers/windegp%40gmail.com/delete");
    expect(url).not.toContain("bulk-delete");
  });

  it("عميل عنده ٥ طلبات مش بيترفض: الطلب بيتبعت والطلبات بتفضل", async () => {
    const container = await renderPage();
    await click(container.querySelector('button[aria-label="حذف مستند العميل"]'));

    // نص التأكيد بيقول الطلبات هتفضل، ومفيش أي رسالة رفض
    expect(container.textContent).toContain("هتفضل زي ما هي");
    expect(container.textContent).not.toContain("عنده طلبات");

    await typeInto(confirmInput(container), "windegp@gmail.com");
    await click(buttonByText(container, "نعم، احذف المستند"));

    expect(mocks.adminFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.adminFetch.mock.calls[0];
    expect(url).toContain("/delete");
    expect(JSON.parse(init.body).identifier).toBe("windegp@gmail.com");
  });

  it("معرّف غلط في التأكيد بيمنع الطلب تمامًا", async () => {
    const container = await renderPage();
    await click(container.querySelector('button[aria-label="حذف مستند العميل"]'));

    await typeInto(confirmInput(container), "someone-else@x.com");
    expect(buttonByText(container, "نعم، احذف المستند").disabled).toBe(true);
    await click(buttonByText(container, "نعم، احذف المستند"));

    expect(mocks.adminFetch).not.toHaveBeenCalled();
  });

  it("تبويب المشتركين: اختيار مشترك واحد بيروح لـdelete-subscribers، مش لحذف مستند العميل", async () => {
    const container = await renderPage();

    // شريحة «المشتركين» ثم اختيار صف واحد
    await click(buttonByText(container, "المشتركين"));
    const rowCheckbox = container.querySelector('tbody input[type="checkbox"]');
    expect(rowCheckbox).not.toBeNull();
    await click(rowCheckbox);

    const headerDelete = buttonByText(container, "حذف (1)");
    expect(headerDelete).toBeDefined();
    await click(headerDelete);

    // مودال المشتركين (حذف كامل للاشتراك)، ومفيش خانة تأكيد معرّف
    expect(container.textContent).toContain("مشترك");
    expect(confirmInput(container)).toBeNull();
    expect(container.textContent).not.toContain("نعم، احذف المستند");

    mocks.adminFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, deleted: ["windegp@gmail.com"], skipped: [] }),
    });
    await click(buttonByText(container, "نعم، احذف"));

    const urls = mocks.adminFetch.mock.calls.map(([url]) => url);
    expect(urls).toEqual(["/api/admin/customers/delete-subscribers"]);
    expect(urls.some((url) => /\/api\/admin\/customers\/[^/]+\/delete$/.test(url))).toBe(false);
  });

  it("مفيش أي نداء للحذف العام في مسار العميل الواحد", async () => {
    const container = await renderPage();
    await click(container.querySelector('button[aria-label="حذف مستند العميل"]'));
    await typeInto(confirmInput(container), "windegp@gmail.com");
    await click(buttonByText(container, "نعم، احذف المستند"));

    const urls = mocks.adminFetch.mock.calls.map(([url]) => url);
    expect(urls.some((url) => url.includes("bulk-delete"))).toBe(false);
    expect(urls.some((url) => url.includes("delete-subscribers"))).toBe(false);
  });
});
