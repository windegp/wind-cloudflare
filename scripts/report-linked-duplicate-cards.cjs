// تقرير بطاقات مكرّرة للحسابات المربوطة (Google + رقم مؤكد). قراءة فقط:
// لا يكتب ولا يدمج ولا يحذف شيئًا — القرار لإسلام بعد مراجعة التقرير.
//
//   node scripts/report-linked-duplicate-cards.cjs
//
// يحتاج ../serviceAccountKey.json (مثل export-firestore.cjs).
// البطاقة المرجعية هي بطاقة الإيميل (Customers/{email})؛ بطاقة الرقم تبقى كما
// هي، والعدّادات لا تُجمع ولا تُنقل. التقرير يبيّن ما سيبقى ظاهرًا في الأدمن.
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

initializeApp({ credential: cert(require("../serviceAccountKey.json")) });
const db = getFirestore();

const variants = (phone) => {
  const digits = String(phone || "").replace(/[^0-9]/g, "");
  const list = new Set([String(phone || "").trim()]);
  if (/^01[0-9]{9}$/.test(digits)) {
    const rest = digits.slice(1);
    list.add(`+20${rest}`); list.add(`20${rest}`); list.add(`0020${rest}`);
  }
  list.delete("");
  return [...list];
};

(async () => {
  const profiles = await db.collection("WindAccountGoogle").get();
  const linked = profiles.docs
    .map((doc) => ({ sub: doc.id, email: String(doc.data().email || ""), phone: String(doc.data().verifiedPhone || "") }))
    .filter((row) => row.phone && row.email);

  console.log(`linked accounts: ${linked.length}`);
  let duplicates = 0;
  for (const account of linked) {
    const emailCard = await db.collection("Customers").doc(account.email).get();
    const phoneCards = [];
    for (const value of variants(account.phone)) {
      const snap = await db.collection("Customers").where("Phone", "==", value).get();
      for (const doc of snap.docs) if (doc.id !== account.email && !phoneCards.some((row) => row.id === doc.id)) {
        phoneCards.push({ id: doc.id, data: doc.data() });
      }
    }
    if (!phoneCards.length) continue;
    duplicates += 1;
    console.log(`\n${account.email} | sub ${account.sub} | phone ${account.phone}`);
    console.log(`  email card: ${emailCard.exists ? `${emailCard.id} (orders ${Number(emailCard.data()["Total Orders"] || 0)}, spent ${Number(emailCard.data()["Total Spent"] || 0)})` : "missing"}`);
    for (const card of phoneCards) {
      console.log(`  phone card: ${card.id} (orders ${Number(card.data["Total Orders"] || 0)}, spent ${Number(card.data["Total Spent"] || 0)}, source ${card.data.data_source || "-"})`);
    }
    console.log("  action: none — review only");
  }
  console.log(`\naccounts with a second card: ${duplicates} (no writes performed)`);
})().catch((error) => { console.error(error); process.exit(1); });
