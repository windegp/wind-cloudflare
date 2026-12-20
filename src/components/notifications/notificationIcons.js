"use client";

import {
  Tag,
  ShoppingBag,
  Calendar,
  Gift,
  Ticket,
  Mail,
  Package,
  Info,
  Gamepad,
  Bell,
} from "@/components/icons-extra";

// خريطة نوع الإشعار -> الأيقونة. المفاتيح هي نفسها في lib/notifications.js
// (اختبار الوحدة بيتأكد إن كل نوع له أيقونة هنا).
export const TYPE_ICONS = {
  offer: Tag,
  new_product: ShoppingBag,
  upcoming_product: Calendar,
  gift: Gift,
  discount_code: Ticket,
  subscription: Mail,
  product_reservation: Package,
  news: Info,
  game: Gamepad,
};

export function iconForType(type) {
  return TYPE_ICONS[type] || Bell;
}
