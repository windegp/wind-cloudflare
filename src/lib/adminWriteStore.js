// ============================================
// 🗄️ ADMIN WRITE STORE — كتابات الأدمن بحساب الخدمة
// ============================================
//
// صفحات الأدمن كانت تكتب في Orders وCustomers من المتصفح عبر الـ Client
// SDK، فكانت تعمل فقط لأن القواعد تسمح بأي كتابة (create/update if true).
// بعد إغلاق الكتابة العامة، كل كتابة إدارية لازم تمر من السيرفر.
//
// هذا الملف هو الواجهة الوحيدة التي تستخدمها منطقية `adminWrites`:
//   get(collection, id)   -> { data, version } | null
//   query(collection, …)  -> [{ id, data }]
//   listAll(collection)   -> { documents: [{ id, data }], truncated }
//   commit(writes)        -> تنفيذ دفعي واحد (تحديث/حذف/transform)
//
// الحقن (injectable) حتى تُختبر المنطقية بمخزن وهمي بدون شبكة.

import { decodeOrderFields, serverOrderStore } from "@/lib/serverOrderStore";
import {
  firestoreAdminCommit,
  firestoreAdminGet,
  firestoreAdminListAll,
  parseFirestoreDoc,
} from "@/lib/firestoreAdmin";

export const adminWriteStore = {
  // قراءة بحساب الخدمة. لا نستخدم serverOrderStore.get هنا لأن معرّفات
  // طلبات Shopify تبدأ بـ "#" وregex المخزن يرفضها؛ والنسخة (updateTime)
  // تُعاد كما هي حتى تُستخدم كشرط تفاؤلي عند الحاجة.
  async get(collection, id) {
    const restDoc = await firestoreAdminGet(collection, id);
    if (!restDoc) return null;
    return { data: decodeOrderFields(restDoc.fields || {}), version: restDoc.updateTime || null };
  },
  query(collection, options) {
    return serverOrderStore.query(collection, options);
  },
  async listAll(collection, { maxPages = 20 } = {}) {
    const { documents, truncated } = await firestoreAdminListAll(collection, { maxPages });
    return {
      documents: documents
        .map((doc) => ({ id: parseFirestoreDoc(doc)?._id || "", data: parseFirestoreDoc(doc) || {} }))
        .filter((row) => row.id),
      truncated,
    };
  },
  commit(writes) {
    return firestoreAdminCommit(writes);
  },
};
