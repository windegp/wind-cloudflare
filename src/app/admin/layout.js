import React from "react";
import AdminLayoutClient from "./AdminLayoutClient";
import { Rubik } from "next/font/google";

const adminFont = Rubik({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-admin",
});

export const metadata = {
  // Resolve to /admin or the actual nested admin route.
  alternates: { canonical: "./" },
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }) {
  return (
    <div className={`${adminFont.variable} ${adminFont.className} admin-typography`}>
      <AdminLayoutClient>{children}</AdminLayoutClient>
    </div>
  );
}
