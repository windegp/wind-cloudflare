// ============================================
// حارس: كل مجموعة يكتبها المتصفح لا بد أن يملك المالك الكتابة عليها
// ============================================
//
// سبب وجود هذا الملف: v2 أغلق الشبكة العامة وأعطى `products` و`collections`
// و`homepage` و`offers` و`Policies` قراءة عامة فقط، بلا أي كتابة. النتيجة أن
// المالك نفسه لم يستطع إضافة منتج أو قسم أو عنصر منيو — عيب لا يظهر في أي
// اختبار محاكي، لأن المحاكي كان يسأل «هل المجهول ممنوع؟» لا «هل المالك قادر؟».
//
// هذا الاختبار يقرأ **الكود** لا ملف القواعد: يجمع كل مجموعة يكتبها المتصفح
// (صفحات الأدمن والواجهة)، ثم يطالب بأن يجد لها في `firestore.rules` كتلة
// تمنح المالك كتابة كاملة. أي مجموعة جديدة يكتبها المتصفح بلا قاعدة = فشل.
//
// ملاحظة منهجية: القائمة تُشتق من الكود في كل تشغيل، لا من قائمة مكتوبة هنا،
// فلا يصح أن يُوسَّع الاختبار بتوسيع قائمة: يُوسَّع بإضافة القاعدة.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SRC = join(ROOT, "src");
const RULES = readFileSync(join(ROOT, "firestore.rules"), "utf8");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(js|jsx|mjs)$/.test(entry)) out.push(full);
  }
  return out;
}

const CONST_RE = /(?:export\s+)?const\s+([A-Za-z0-9_]+)\s*=\s*['"]([A-Za-z0-9_]+)['"]/g;
const WRITE_RE = /(?:setDoc|addDoc|updateDoc|deleteDoc|writeBatch)\s*\(/;
const COLLECTION_IN_CALL = /(collection|doc)\(\s*(?:db|getDb\(\)|firestore)\s*,\s*([^)]*)/g;

/** كل أسماء المجموعات التي يستخدمها ملف، محلولة من الثوابت. */
function collectionsOf(source, consts) {
  const found = new Map(); // name -> hasSubcollectionArg
  for (const match of source.matchAll(COLLECTION_IN_CALL)) {
    const kind = match[1];
    const args = match[2].split(",").map((part) => part.trim());
    let name = args[0].replace(/^['"]|['"]$/g, "");
    if (consts.has(name)) name = consts.get(name);
    if (!/^[A-Za-z0-9_]+$/.test(name)) continue;
    // المسار أعمق من مجموعة واحدة فقط لو جاء بعد اسم المجموعة معرّف أب
    // ثم اسم مجموعة فرعية: collection(db, "products", id, "inventoryHistory").
    // أما doc(db, "products", id) فمستند عادي داخل نفس المجموعة، لا فرع.
    // collection(db, "products", parentId, "inventoryHistory") ⇒ عمق ٣
    // doc(db, "products", parentId, "inventoryHistory", id) ⇒ عمق ٤
    const nested = kind === "collection" ? args.length >= 3 : args.length >= 4;
    found.set(name, found.get(name) || nested);
  }
  return found;
}

const files = walk(SRC).filter((file) => !file.includes("/api/"));
const consts = new Map();
for (const file of files) {
  const source = readFileSync(file, "utf8");
  for (const match of source.matchAll(CONST_RE)) consts.set(match[1], match[2]);
}

// المجموعات التي يكتبها المتصفح: ملف يستورد عميل Firestore ويستدعي كتابة.
const browserWrites = new Map(); // collection -> { nested, files:Set }
for (const file of files) {
  const source = readFileSync(file, "utf8");
  if (!source.includes("firebase/firestore")) continue;
  if (!WRITE_RE.test(source)) continue;
  for (const [name, nested] of collectionsOf(source, consts)) {
    const entry = browserWrites.get(name) || { nested: false, files: new Set() };
    entry.nested = entry.nested || nested;
    entry.files.add(file.replace(`${ROOT}`, ""));
    browserWrites.set(name, entry);
  }
}

/** كتل `match /path/...` في ملف القواعد، بمسارها ونصّها. */
function rulesBlocks(text) {
  const blocks = [];
  const re = /match\s+(\/[^\s]*)\s*\{/g;
  let match;
  while ((match = re.exec(text))) {
    let depth = 1;
    let index = re.lastIndex;
    while (index < text.length && depth > 0) {
      if (text[index] === "{") depth += 1;
      else if (text[index] === "}") depth -= 1;
      index += 1;
    }
    blocks.push({ path: match[1], body: text.slice(re.lastIndex, index - 1) });
    // لا نقفز فوق الكتل المتداخلة: كل `match` يُقرأ بنفسه، وإلا ابتلع أول
    // تطابق (match /databases/...) بقية الملف ولم يظهر أي مسار داخله.
    re.lastIndex = match.index + 1;
  }
  return blocks;
}

const ADMIN_UID = /ADMIN_UID\s*=\s*['"]([^'"]+)['"]/.exec(readFileSync(join(SRC, "lib/constants.js"), "utf8"))?.[1] || "";
const blocks = rulesBlocks(RULES);
const WRITE_METHODS = ["create", "update", "delete"];

/** طرق الكتابة التي تمنحها كتلة ما للمالك (أو للجميع). */
function writeMethodsForOwner(body) {
  const granted = new Set();
  for (const line of body.matchAll(/allow\s+([a-z,\s]+?)\s*:\s*if\s+([^;]+);/g)) {
    const methods = line[1].split(",").map((part) => part.trim());
    const condition = line[2];
    // المالك يُكتب في هذا الملف بصيغتين: isOwner()، أو مقارنة صريحة بمعرّفه.
    const forOwner = /isOwner\(\)/.test(condition) || /^\s*true\s*$/.test(condition) ||
      (ADMIN_UID && condition.includes(ADMIN_UID));
    if (!forOwner) continue;
    for (const method of methods) {
      if (method === "write") WRITE_METHODS.forEach((item) => granted.add(item));
      else if (WRITE_METHODS.includes(method)) granted.add(method);
    }
  }
  return granted;
}

/**
 * هل يوجد مسار يطابق المجموعة (وبعمق فرعي إن طُلب) تمنح كتلته — مجتمعةً —
 * المالك create وupdate وdelete؟ Firestore يجمع كل allow مطابق بـOR، فالجمع
 * بين كتلتين لنفس المسار صحيح: Orders يأخذ create/update من `if true`
 * والحذف من `isOwner()`.
 */
function ownerWriteFor(name, { nested = false } = {}) {
  const paths = new Set(
    blocks
      .filter((block) => new RegExp(`^/${name}/`).test(block.path))
      .filter((block) => {
        const segments = block.path.split("/").filter(Boolean).length;
        // المستند المباشر يحتاج كتلة بعمق ٢ بالضبط، والمسار الفرعي كتلة أعمق.
        // كتلة أعمق لا تُغطّي المستند المباشر: match /products/{id}/{sub=**}
        // لا تمنح كتابة على /products/{id} نفسه.
        return nested ? segments >= 3 : segments === 2;
      })
      .map((block) => block.path),
  );
  const covering = [];
  for (const path of paths) {
    const granted = new Set();
    blocks.filter((block) => block.path === path).forEach((block) => {
      writeMethodsForOwner(block.body).forEach((method) => granted.add(method));
    });
    if (WRITE_METHODS.every((method) => granted.has(method))) covering.push(path);
  }
  return covering;
}

describe("كل مجموعة يكتبها المتصفح: المالك يملك الكتابة", () => {
  it("اشتقّ قائمة المجموعات من الكود، وليست فارغة", () => {
    expect(browserWrites.size).toBeGreaterThan(8);
    expect([...browserWrites.keys()]).toEqual(
      expect.arrayContaining(["products", "Orders", "Customers", "settings"]),
    );
  });

  it.each([...browserWrites.entries()].map(([name, info]) => [name, info]))(
    "%s: كتلة قاعدة تمنح المالك create/update/delete",
    (name, info) => {
      // المستند المباشر دائمًا: الكتابة على /products/{id} نفسها، لا على فرعها.
      const found = ownerWriteFor(name, { nested: false });
      expect(found.length, `لا كتلة في firestore.rules تمنح المالك كتابة على ${name} (مكتوبة من ${[...info.files].join(", ")})`).toBeGreaterThan(0);
    },
  );

  it("كل كتابة على مسار أعمق لها كتلة فرعية تمنح المالك", () => {
    const nestedCollections = [...browserWrites.entries()].filter(([, info]) => info.nested).map(([name]) => name);
    expect(nestedCollections.length).toBeGreaterThan(0);
    for (const name of nestedCollections) {
      expect(ownerWriteFor(name, { nested: true }).length, `لا كتلة فرعية للمالك تحت ${name}`).toBeGreaterThan(0);
    }
  });

  it("المنع الافتراضي موجود، فلا مجموعة غير مذكورة تُفلت", () => {
    const deny = blocks.find((block) => block.path === "/{document=**}");
    expect(deny).toBeTruthy();
    expect(deny.body).toMatch(/allow\s+read,\s*write:\s*if\s+false/);
  });
});

describe("Orders وCustomers: لا كتابة عامة", () => {
  it.each(["Orders", "Customers"])("%s: القراءة والكتابة للمالك فقط", (name) => {
    const block = RULES.match(new RegExp(`match /${name}/\\{\\w+\\} \\{([^}]*)\\}`))?.[1] ?? "";
    expect(block).toContain("allow write: if isOwner();");
    expect(block).not.toMatch(/if true/);
  });
});
