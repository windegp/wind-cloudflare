import { describe, expect, it } from "vitest";
import { buildHandleChangePayload, loadProductFlags } from "@/lib/productSavePayload";

describe("loadProductFlags", () => {
  it("uses the page defaults when the document has no flags", () => {
    expect(loadProductFlags({})).toEqual({
      chargeTax: false,
      inventoryTracked: true,
      physicalProduct: true,
    });
    expect(loadProductFlags(null)).toEqual({
      chargeTax: false,
      inventoryTracked: true,
      physicalProduct: true,
    });
  });

  it("keeps the stored value even when it differs from the default", () => {
    // منتج مفروض عليه ضريبة ومش متتبع المخزون ومش منتج مادي.
    expect(loadProductFlags({ chargeTax: true, inventoryTracked: false, physicalProduct: false }))
      .toEqual({ chargeTax: true, inventoryTracked: false, physicalProduct: false });
    // والعكس: القيم اللي بتساوي الافتراضي تفضل زي ما هي.
    expect(loadProductFlags({ chargeTax: false, inventoryTracked: true, physicalProduct: true }))
      .toEqual({ chargeTax: false, inventoryTracked: true, physicalProduct: true });
  });

  it("ignores a non-boolean stored value instead of flipping the flag", () => {
    expect(loadProductFlags({ chargeTax: "true", inventoryTracked: "no", physicalProduct: 0 }))
      .toEqual({ chargeTax: false, inventoryTracked: true, physicalProduct: true });
  });
});

describe("buildHandleChangePayload", () => {
  const previousDoc = {
    id: "old-handle",
    title: "Old title",
    images: ["https://media.windeg.com/products/old.webp"],
    price: "795",
    showInOrderEmail: true,
    bostaTrackingNumber: "B-123",
    bostaUpdated: true,
    redirectedTo: "somewhere-else",
    Price: 795,
    type: "legacy",
    metafields: { fabric: "cotton", emailRecommendationHandles: "" },
  };

  const finalProduct = {
    title: "New title",
    images: ["https://media.windeg.com/products/new.webp"],
    price: "845",
    Price: null,
    type: null,
    metafields: { fabric: "wool", emailRecommendationHandles: "cloudy-melton-hoodie" },
    updatedAt: "serverTimestamp",
  };

  it("carries fields the admin form does not write", () => {
    const payload = buildHandleChangePayload(previousDoc, finalProduct);
    expect(payload.showInOrderEmail).toBe(true);
    expect(payload.bostaTrackingNumber).toBe("B-123");
    expect(payload.bostaUpdated).toBe(true);
  });

  it("lets the form win on every field it does write, including explicit nulls", () => {
    const payload = buildHandleChangePayload(previousDoc, finalProduct);
    expect(payload.title).toBe("New title");
    expect(payload.price).toBe("845");
    expect(payload.Price).toBeNull();
    expect(payload.type).toBeNull();
    expect(payload.metafields).toEqual({ fabric: "wool", emailRecommendationHandles: "cloudy-melton-hoodie" });
    expect(payload.images).toEqual(["https://media.windeg.com/products/new.webp"]);
  });

  it("never carries a redirect marker or the old document id into the new product", () => {
    const payload = buildHandleChangePayload(previousDoc, finalProduct);
    expect(payload.redirectedTo).toBeUndefined();
    expect(payload.id).toBeUndefined();
  });

  it("works with an empty previous document and does not mutate its inputs", () => {
    const empty = buildHandleChangePayload({}, finalProduct);
    expect(empty).toEqual(finalProduct);

    const previousCopy = JSON.parse(JSON.stringify(previousDoc));
    const finalCopy = JSON.parse(JSON.stringify(finalProduct));
    buildHandleChangePayload(previousDoc, finalProduct);
    expect(previousDoc).toEqual(previousCopy);
    expect(finalProduct).toEqual(finalCopy);
  });
});
