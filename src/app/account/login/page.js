// صفحة الدخول القديمة اتشالت: الحساب بقى صفحة واحدة فيها الفورم وزر جوجل،
// والكود تأكيد داخلي في الفورم. المسار بيفضل موجودًا كتحويل عشان الروابط
// القديمة ما تديش 404.
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function AccountLoginPage() {
  redirect("/account");
}
