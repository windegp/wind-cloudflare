"use client";

// زر «إعادة الطلب»: بيحط سطور الطلب في السلة بنفس المعرّف والمقاس واللون،
// وبيفتح السلة. السعر النهائي بيتحسب في السيرفر وقت الملخص، مش من هنا.

import React from "react";
import { useState } from "react";
import { useCart } from "@/context/CartContext";
import Icon from "./icons";

export default function ReorderButton({ lines = [], className = "", label = "إعادة الطلب" }) {
  const { addToCart } = useCart();
  const [added, setAdded] = useState(false);

  if (!Array.isArray(lines) || lines.length === 0) return null;

  function handleClick() {
    for (const line of lines) addToCart(line);
    setAdded(true);
  }

  return (
    <button type="button" onClick={handleClick} className={className} aria-live="polite">
      {added ? "أُضيفت المنتجات إلى السلة" : label}
      <Icon name="redo" />
    </button>
  );
}
