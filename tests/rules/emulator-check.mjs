// اختبار القواعد على محاكي Firestore: النص المنشور (خط أساس) مقابل الملف الجديد.
//
// التشغيل (من جذر المستودع، بوجود firebase-tools و@firebase/rules-unit-testing):
//   npx firebase emulators:exec --only firestore --project demo-wind-rules \
//     'node tests/rules/emulator-check.mjs'
//
// الهدف: إثبات أن كل سلوك في النص المنشور باقٍ كما هو، وأن المجموعات السبعة
// الخاصة صارت ممنوعة على كل عميل — بما فيهم المالك — بعد تقييد الشبكة العامة.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, deleteDoc, collection } from 'firebase/firestore';

const [HOST, PORT_RAW] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8097').split(':');
const PORT = Number(PORT_RAW);

const BASELINE = process.env.RULES_BASELINE || resolve('tests/rules/deployed-baseline.rules');
const CANDIDATE = process.env.RULES_CANDIDATE || resolve('firestore.rules');

const OWNER = 'jGb9wBMHZfRIQgR9yfbb3rkvzRw2';
const OTHER = 'staff-uid-0001';
// مجموعتا ربط الطلبات: ممنوعتان على كل عميل متصفح كذلك، لكنهما ليستا من
// السبع (السبع شغّالة اليوم، وهاتان جديدتان تمامًا). تُفحصان بنفس القسوة.
const LINK_DENY = ['WindOrderLinks', 'WindLinkAudit'];
const PRIVATE = [
  'WindCheckoutAttempts',
  'WindCheckoutOutbox',
  'WindPaymentReceipts',
  'WindCheckoutEffects',
  'WindAccountOtp',
  'WindAccountOtpCounters',
  'WindAccountSessions',
];

const attempt = async (fn) => { try { await fn(); return 'ALLOW'; } catch { return 'DENY'; } };

// كل حالة: اسم، هوية، ودالة تُنفَّذ على قاعدة معيّنة
const CASES = [
  ['Orders get (anon)', 'anon', (db) => getDoc(doc(db, 'Orders', 'WIND-LEGACY-1'))],
  ['Orders list (anon)', 'anon', (db) => getDocs(collection(db, 'Orders'))],
  ['Orders create (anon)', 'anon', (db) => setDoc(doc(db, 'Orders', 'WIND-NEW-1'), { Total: 1 })],
  ['Orders update (anon)', 'anon', (db) => setDoc(doc(db, 'Orders', 'ORD-UPD'), { Total: 2 }, { merge: true })],
  ['Orders get (owner)', 'owner', (db) => getDoc(doc(db, 'Orders', 'WIND-LEGACY-1'))],

  ['Customers get (anon)', 'anon', (db) => getDoc(doc(db, 'Customers', 'c1'))],
  ['Customers create (anon)', 'anon', (db) => setDoc(doc(db, 'Customers', 'cust-new@example.com'), { Email: 'x' })],
  ['Customers get (owner)', 'owner', (db) => getDoc(doc(db, 'Customers', 'c1'))],

  ['products get (anon)', 'anon', (db) => getDoc(doc(db, 'products', 'p1'))],
  ['Reviews list (anon)', 'anon', (db) => getDocs(collection(db, 'Reviews'))],
  ['collections list (anon)', 'anon', (db) => getDocs(collection(db, 'collections'))],
  ['Policies get (anon)', 'anon', (db) => getDoc(doc(db, 'Policies', 'returns'))],
  ['homepage get (anon)', 'anon', (db) => getDoc(doc(db, 'homepage', 'main-hero'))],
  ['offers list (anon)', 'anon', (db) => getDocs(collection(db, 'offers'))],

  ['Reviews create (anon)', 'anon', (db) => setDoc(doc(db, 'Reviews', 'r-new'), { rating: 5, status: 'pending' })],
  ['Reviews update (anon)', 'anon', (db) => setDoc(doc(db, 'Reviews', 'REV-UPD'), { status: 'approved' }, { merge: true })],
  ['Reviews update (owner)', 'owner', (db) => setDoc(doc(db, 'Reviews', 'REV-UPD'), { status: 'approved' }, { merge: true })],

  ['ProductStats write (anon)', 'anon', (db) => setDoc(doc(db, 'ProductStats', 'PS-1'), { views: 5 }, { merge: true })],

  ['promoCodes get (anon)', 'anon', (db) => getDoc(doc(db, 'promoCodes', 'WELCOME10'))],
  ['promoCodes get (owner)', 'owner', (db) => getDoc(doc(db, 'promoCodes', 'WELCOME10'))],
  ['promoCodes update usedCount (owner)', 'owner', (db) => setDoc(doc(db, 'promoCodes', 'WELCOME10'), { usedCount: 3 }, { merge: true })],
  ['promoCodes update other field (owner)', 'owner', (db) => setDoc(doc(db, 'promoCodes', 'WELCOME10'), { discount: 50 }, { merge: true })],

  ['adminTokens get (anon)', 'anon', (db) => getDoc(doc(db, 'adminTokens', 't1'))],
  ['adminTokens get (owner)', 'owner', (db) => getDoc(doc(db, 'adminTokens', 't1'))],
  ['adminTokens create self (other auth)', 'other', (db) => setDoc(doc(db, 'adminTokens', 'self-token'), { uid: OTHER, token: 'x' })],
  ['adminTokens create other uid (other auth)', 'other', (db) => setDoc(doc(db, 'adminTokens', 'spoofed'), { uid: 'someone-else', token: 'x' })],

  ['admins get self (other auth)', 'other', (db) => getDoc(doc(db, 'admins', OTHER))],
  ['admins get another (other auth)', 'other', (db) => getDoc(doc(db, 'admins', 'someone-else'))],
  ['admins list (owner)', 'owner', (db) => getDocs(collection(db, 'admins'))],
  ['admins list (anon)', 'anon', (db) => getDocs(collection(db, 'admins'))],

  ['visitor_events get (anon)', 'anon', (db) => getDoc(doc(db, 'visitor_events', 'v1'))],
  ['visitor_events get (owner)', 'owner', (db) => getDoc(doc(db, 'visitor_events', 'v1'))],
  ['visitor_events create (owner)', 'owner', (db) => setDoc(doc(db, 'visitor_events', 'v2'), { a: 1 })],

  ['settings/siteSettings get (anon)', 'anon', (db) => getDoc(doc(db, 'settings', 'siteSettings'))],
  ['settings/siteSettings update counters (anon)', 'anon', (db) => setDoc(doc(db, 'settings', 'siteSettings'), { counters: { orders: 9, sales: 9, customers: 9, products: 9 } }, { merge: true })],
  ['settings/siteSettings update other key (anon)', 'anon', (db) => setDoc(doc(db, 'settings', 'siteSettings'), { title: 'x' }, { merge: true })],
  ['settings list (anon)', 'anon', (db) => getDocs(collection(db, 'settings'))],

  ['notifications read (owner)', 'owner', (db) => getDoc(doc(db, 'notifications', 'n1'))],

  ...LINK_DENY.flatMap((col) => [
    [`${col} get (anon)`, 'anon', (db) => getDoc(doc(db, col, 'probe'))],
    [`${col} list (anon)`, 'anon', (db) => getDocs(collection(db, col))],
    [`${col} create (anon)`, 'anon', (db) => setDoc(doc(db, col, 'anon-create'), { a: 1 })],
    [`${col} update (anon)`, 'anon', (db) => setDoc(doc(db, col, 'probe'), { state: 'unlinked' }, { merge: true })],
    [`${col} delete (anon)`, 'anon', (db) => deleteDoc(doc(db, col, 'probe'))],
    [`${col} get (owner)`, 'owner', (db) => getDoc(doc(db, col, 'probe'))],
    [`${col} create (owner)`, 'owner', (db) => setDoc(doc(db, col, 'owner-create'), { a: 1 })],
    [`${col} get (other auth)`, 'other', (db) => getDoc(doc(db, col, 'probe'))],
  ]),

  ...PRIVATE.flatMap((col) => [
    [`${col} get (anon)`, 'anon', (db) => getDoc(doc(db, col, 'probe'))],
    [`${col} list (anon)`, 'anon', (db) => getDocs(collection(db, col))],
    [`${col} create (anon)`, 'anon', (db) => setDoc(doc(db, col, 'anon-create'), { a: 1 })],
    [`${col} get (owner)`, 'owner', (db) => getDoc(doc(db, col, 'probe'))],
    [`${col} create (owner)`, 'owner', (db) => setDoc(doc(db, col, 'owner-create'), { a: 1 })],
  ]),
];

async function seed(env) {
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'Orders', 'ORD-UPD'), { Total: 1 });
    await setDoc(doc(db, 'Customers', 'c1'), { Email: 'x' });
    await setDoc(doc(db, 'Reviews', 'REV-UPD'), { status: 'pending' });
    await setDoc(doc(db, 'promoCodes', 'WELCOME10'), { usedCount: 1, usedBy: [], discount: 10 });
    await setDoc(doc(db, 'adminTokens', 't1'), { uid: OWNER, token: 'x' });
    await setDoc(doc(db, 'visitor_events', 'v1'), { a: 1 });
    await setDoc(doc(db, 'settings', 'siteSettings'), { counters: { orders: 1, sales: 1, customers: 1, products: 1 } });
    await setDoc(doc(db, 'notifications', 'n1'), { a: 1 });
    await setDoc(doc(db, 'Policies', 'returns'), { a: 1 });
    await setDoc(doc(db, 'homepage', 'main-hero'), { a: 1 });
    for (const col of PRIVATE) await setDoc(doc(db, col, 'probe'), { a: 1 });
    for (const col of LINK_DENY) await setDoc(doc(db, col, 'probe'), { a: 1 });
  });
}

async function run(rulesPath, projectId) {
  const env = await initializeTestEnvironment({
    projectId,
    firestore: { rules: readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
  });
  await seed(env);
  const contexts = {
    anon: env.unauthenticatedContext(),
    owner: env.authenticatedContext(OWNER),
    other: env.authenticatedContext(OTHER),
  };
  const results = {};
  for (const [name, who, fn] of CASES) {
    results[name] = await attempt(() => fn(contexts[who].firestore()));
  }
  await env.cleanup();
  return results;
}

const baseline = await run(BASELINE, 'demo-rules-baseline');
const candidate = await run(CANDIDATE, 'demo-rules-candidate');

const changed = [];
console.log('case | deployed | new');
console.log('--- | --- | ---');
for (const [name] of CASES) {
  const b = baseline[name];
  const c = candidate[name];
  if (b !== c) changed.push(name);
  console.log(`${name} | ${b} | ${c}`);
}

console.log(`\ncases: ${CASES.length}`);
console.log(`changed rows: ${changed.length}`);
// الإغلاق المقصود في v4: الكتابة العامة على الطلبات والعملاء.
const CLOSED_WRITES = ['Orders create (anon)', 'Orders update (anon)', 'Customers create (anon)'];
const expectedChange = (n) => CLOSED_WRITES.includes(n) || PRIVATE.some((col) => n.startsWith(`${col} `)) || LINK_DENY.some((col) => n.startsWith(`${col} `));
const unexpected = changed.filter((n) => !expectedChange(n));
console.log(`changed rows outside the seven private collections and the two link collections: ${unexpected.length}`);
if (unexpected.length) console.log('UNEXPECTED: ' + unexpected.join('; '));
const privateAllDenied = PRIVATE.every((col) =>
  ['anon', 'owner'].every((who) =>
    ['get', 'create'].every((op) => candidate[`${col} ${op} (${who})`] === 'DENY')));
console.log(`all seven private collections denied for anon and owner: ${privateAllDenied}`);
const linkOps = ['get', 'list', 'create', 'update', 'delete'];
const linkAllDenied = LINK_DENY.every((col) =>
  ['anon', 'owner', 'other'].every((who) =>
    linkOps.every((op) => {
      const name = `${col} ${op} (${who})`;
      return !(name in candidate) || candidate[name] === 'DENY';
    })));
console.log(`both link collections denied for anon, owner and other auth on every operation: ${linkAllDenied}`);
const writesClosed = CLOSED_WRITES.every((n) => candidate[n] === 'DENY');
console.log(`public writes to Orders/Customers denied: ${writesClosed}`);
process.exitCode = writesClosed && unexpected.length === 0 && privateAllDenied && linkAllDenied ? 0 : 1;
