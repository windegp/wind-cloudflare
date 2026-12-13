export function readCatalogPrice(value) {
  const amount = parseFloat(value?.stringValue ?? value?.integerValue ?? value?.doubleValue ?? value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

// Missing variant prices inherit the product price. An explicit invalid price
// is not replaced: it cannot safely be advertised as a different amount.
export function catalogVariantPrice(variant, basePrice) {
  const value = variant?.price;
  return value == null || value.stringValue?.trim() === "" || value === ""
    ? basePrice
    : readCatalogPrice(value);
}
