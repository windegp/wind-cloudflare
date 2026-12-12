import React from "react";
import AdminLayoutClient from "./AdminLayoutClient";

export const metadata = {
  // Resolve to /admin or the actual nested admin route.
  alternates: { canonical: "./" },
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }) {
  return <AdminLayoutClient>{children}</AdminLayoutClient>;
}
