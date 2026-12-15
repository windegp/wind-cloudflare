
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ImageKit from "imagekit";
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  getApps as getAdminApps,
  initializeApp as initializeAdminApp,
  cert,
} from "firebase-admin/app";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import { normalizeImageKitPath, replaceImageKitUrlsDeep, STORE_MEDIA_ORIGIN } from "../src/lib/media-utils.js";
import {
  classifyImageUsage,
  assignDestinationKeys,
  FINAL_PREFIX_BY_CATEGORY,
  isFinalMediaKey,
  deserializeFirestoreManifest,
  hasVerifiedCopy,
  haveNoPendingCurrentReferences,
  legacyObjectKey,
  MIGRATION_LAYOUT_VERSION,
  processFileWithCheckpoint,
  refreshReferenceProgress,
  scanFirestoreRecursively,
  selectPendingFiles,
  sha256ForBytes,
  serializeFirestoreManifest,
  sourcePathForFile,
  verifyCopiedBytes,
  buildMigrationPlan,
  describeStateCompatibility,
  digestForSourcePath,
  foldRetiredLayoutReferences,
  loadSourceBytes,
  retiredLayoutDigest,
  retiredLayoutPseudoPath,
  bucketCandidateKeys,
} from "./imagekit-r2-migration-core.mjs";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_STATE_DIR = path.join(PROJECT_ROOT, "work", "imagekit-r2-migration");
// Root-level catalog exports. The live feeds (/api/fb-catalog, /api/google-catalog, /api/tiktok-catalog) are
// generated from Firestore at request time; these static files are never served or imported, so they are
// neither scanned as usage nor rewritten. They are only counted so the report can show what is left in them.
const STATIC_FEED_EXPORTS = ["fb.xml", "google.xml", "tt.xml"];
const SITE_MEDIA_SOURCE_FILES = new Set([
  "src/app/checkout/page.js",
  "src/app/products/[id]/ProductView.js",
  "src/components/layout/CartDrawer.js",
  "src/components/layout/Footer.js",
  "src/app/policies/page.js",
]);
const PAGE_SIZE = 1000;
const FIRESTORE_SCOPE = "https://www.googleapis.com/auth/datastore";


function parseArgs(argv) {
  const result = {
    apply: false,
    rewriteSource: false,
    refreshManifest: false,
    limit: Infinity,
    stateDir: DEFAULT_STATE_DIR,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "--apply") {
      result.apply = true;
    } else if (arg === "--rewrite-source") {
      result.rewriteSource = true;
    } else if (arg === "--refresh-manifest") {
      result.refreshManifest = true;
    } else if (arg === "--limit") {
      result.limit = Number(argv[++i]);
    } else if (arg === "--state-dir") {
      if (!argv[i + 1]) throw new Error("--state-dir requires a path");
      result.stateDir = path.resolve(argv[++i]);
    } else if (arg === "--help" || arg === "-h") {
      result.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!Number.isInteger(result.limit) && result.limit !== Infinity) {
    throw new Error("--limit must be a positive integer");
  }

  if (result.limit < 1) {
    throw new Error("--limit must be a positive integer");
  }

  if (result.apply && result.refreshManifest) {
    throw new Error(
      "--apply and --refresh-manifest cannot be used together. Refresh the manifest first, then run --apply separately.",
    );
  }

  return result;
}


async function loadLocalEnv() {
  const file = path.join(PROJECT_ROOT, ".env.local");
  let content = "";
  try { content = await readFile(file, "utf8"); } catch { return; }
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || match[1] in process.env) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value.replace(/\\n/g, "\n");
  }
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function imageKitClient() {
  return new ImageKit({
    publicKey: process.env.NEXT_PUBLIC_IMAGEKIT_PUBLIC_KEY,
    privateKey: requiredEnv("IMAGEKIT_PRIVATE_KEY"),
    urlEndpoint: process.env.NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT || "https://ik.imagekit.io/windeg",
  });
}

async function listImageLibrary(client) {
  const files = [];
  for (let skip = 0; ; skip += PAGE_SIZE) {
    const page = await client.listFiles({ fileType: "image", type: "file", limit: PAGE_SIZE, skip });
    if (!Array.isArray(page)) throw new Error("ImageKit returned an unexpected file list response");
    files.push(...page.filter((item) => item.type === "file" && item.fileType === "image"));
    if (page.length < PAGE_SIZE) break;
  }
  return files;
}

export function collectImageKitPaths(value, found = new Set()) {
  if (typeof value === "string") {
    for (const candidate of value.match(/https?:\/\/[^\s"'<>]+/g) || []) {
      const sourcePath = normalizeImageKitPath(candidate);
      if (sourcePath) { found.add(sourcePath); continue; }
      try {
        const url = new URL(candidate);
        if (url.origin !== STORE_MEDIA_ORIGIN) continue;
        const key = decodeURIComponent(url.pathname.slice(1));
        if (key.startsWith("legacy/imagekit/")) found.add(`/${key.slice("legacy/imagekit/".length)}`);
        else if (retiredLayoutDigest(key)) found.add(retiredLayoutPseudoPath(retiredLayoutDigest(key)));
      } catch { /* Ignore non-URL text. */ }
    }
  } else if (Array.isArray(value)) {
    for (const item of value) collectImageKitPaths(item, found);
  } else if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    for (const item of Object.values(value)) collectImageKitPaths(item, found);
  }
  return found;
}

function countImageKitLinks(value, wantedPath = null) {
  if (typeof value === "string") {
    let count = 0;
    for (const candidate of value.match(/https?:\/\/[^\s"'<>]+/g) || []) {
      const sourcePath = normalizeImageKitPath(candidate);
      let normalizedPath = sourcePath;
      if (!normalizedPath) {
        try {
          const url = new URL(candidate);
          if (url.origin === STORE_MEDIA_ORIGIN) {
            const key = decodeURIComponent(url.pathname.slice(1));
            if (key.startsWith("legacy/imagekit/")) normalizedPath = `/${key.slice("legacy/imagekit/".length)}`;
            else if (retiredLayoutDigest(key)) normalizedPath = retiredLayoutPseudoPath(retiredLayoutDigest(key));
          }
        } catch { /* Ignore non-URL text. */ }
      }
      if (normalizedPath && (!wantedPath || normalizedPath === wantedPath)) count += 1;
    }
    return count;
  }
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + countImageKitLinks(item, wantedPath), 0);
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.values(value).reduce((sum, item) => sum + countImageKitLinks(item, wantedPath), 0);
  }
  return 0;
}

function getAdminDb() {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  let serviceAccount = null;
  try {
    serviceAccount = JSON.parse(readFileSync(path.join(PROJECT_ROOT, "scripts", "serviceAccountKey.json"), "utf8"));
  } catch { /* Use environment credentials below. */ }
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL || serviceAccount?.client_email;
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || serviceAccount?.private_key || "").replace(/\\n/g, "\n");
  const effectiveProjectId = projectId || serviceAccount?.project_id;
  if (!effectiveProjectId || !clientEmail || !privateKey) {
    throw new Error("Firestore enumeration requires Firebase Admin credentials in FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY or scripts/serviceAccountKey.json");
  }
  const credential = cert({ projectId: effectiveProjectId, clientEmail, privateKey });
  const app = getAdminApps().length ? getAdminApps()[0] : initializeAdminApp({ credential, projectId: effectiveProjectId });
  return getAdminFirestore(app);
}


function getFirebaseProjectId() {
  let serviceAccount = null;

  try {
    serviceAccount = JSON.parse(
      readFileSync(
        path.join(PROJECT_ROOT, "scripts", "serviceAccountKey.json"),
        "utf8",
      ),
    );
  } catch {
    // Environment credentials may provide the project ID.
  }

  const projectId =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    serviceAccount?.project_id;

  if (!projectId) {
    throw new Error(
      "Cannot determine Firebase project ID. Check Firebase environment variables or serviceAccountKey.json.",
    );
  }

  return projectId;
}

async function scanFirestoreAdmin(db) {
  return scanFirestoreRecursively(db, {
    collectPaths: collectImageKitPaths,
    countLinks: countImageKitLinks,
  });
}

function createR2Client() {
  const accountId = requiredEnv("CLOUDFLARE_ACCOUNT_ID");
  const accessKeyId = requiredEnv("R2_ACCESS_KEY_ID");
  const secretAccessKey = requiredEnv("R2_SECRET_ACCESS_KEY");
  return new S3Client({
    region: "auto",
    endpoint: process.env.R2_ENDPOINT || `https://${accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
}

function hashBytes(bytes) {
  return sha256ForBytes(bytes);
}

function stableObjectKey(sourcePath) {
  return legacyObjectKey(sourcePath);
}

function publicUrlForKey(key) {
  return `${STORE_MEDIA_ORIGIN}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

async function responseBytes(response, label) {
  if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function verifyPublicObject(key, expectedBytes) {
  const response = await fetch(publicUrlForKey(key), { cache: "no-store" });
  const bytes = await responseBytes(response, "R2 public URL verification");
  verifyCopiedBytes(expectedBytes, bytes, `Public R2 object ${key}`);
}

async function copyAndVerify(file, { s3, bucket, state, bucketObjects = null }) {
  const sourcePath = file.filePath.startsWith("/") ? file.filePath : `/${file.filePath}`;
  const key = file.targetKey;
  if (!isFinalMediaKey(key)) {
    throw new Error(`Missing or unsafe ${MIGRATION_LAYOUT_VERSION} destination for ${sourcePath}`);
  }
  const pathHash = hashBytes(new TextEncoder().encode(sourcePath));
  const originalUrl = file.url.replace(
    "/windeg/",
    "/windeg/tr:orig-true/"
  );

  // An object already at the final key (earlier run, possibly another machine/state) is adopted
  // after metadata + public-byte verification. No ImageKit pull happens for it.
  let existing = null;
  try {
    existing = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  } catch (error) {
    if (error?.$metadata?.httpStatusCode !== 404 && error?.name !== "NotFound" && error?.name !== "NoSuchKey") throw error;
  }
  if (existing) {
    const metadataSha = existing.Metadata?.sourcebytesha256;
    if (existing.Metadata?.sourcepathhash !== pathHash || (Number(file.size) && existing.ContentLength !== Number(file.size)) || !metadataSha) {
      throw new Error(`Refusing to overwrite a non-matching existing R2 key: ${key}`);
    }
    const publicBytes = await responseBytes(await fetch(publicUrlForKey(key), { cache: "no-store" }), "R2 public URL verification");
    if (publicBytes.byteLength !== existing.ContentLength || sha256ForBytes(publicBytes) !== metadataSha) {
      throw new Error(`Existing R2 object ${key} failed public verification`);
    }
    return {
      sourcePath, sourceFileId: file.fileId, key, url: publicUrlForKey(key),
      size: existing.ContentLength, sha256: metadataSha, sourceOrigin: "bucket-final",
      verifiedAt: new Date().toISOString(),
    };
  }

  // Prefer a verified legacy/retired R2 copy (state record or bucket-discovered); ImageKit last.
  const bucketSource = bucketCandidateKeys(file)
    .filter(({ kind }) => kind !== "final")
    .map(({ key: candidateKey }) => bucketObjects?.get(candidateKey))
    .find((object) => object?.reusable) || null;
  const source = await loadSourceBytes({
    sourcePath: sourcePathForFile(file),
    state,
    expectedSize: file.size,
    bucketSource: bucketSource ? { key: bucketSource.key, size: bucketSource.size, sha256: bucketSource.sha256 || null } : null,
    readLegacyObject: async (legacyKey) => {
      const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: legacyKey }));
      return { bytes: new Uint8Array(await object.Body.transformToByteArray()), contentType: object.ContentType };
    },
    downloadImageKit: async () => {
      const response = await fetch(originalUrl, { cache: "no-store" });
      const bytes = await responseBytes(response, "ImageKit source download");
      if (Number(file.size) && bytes.byteLength !== Number(file.size)) {
        throw new Error(`ImageKit byte count mismatch for ${sourcePath}`);
      }
      return { bytes, contentType: response.headers.get("content-type") };
    },
  });
  const sourceBytes = source.bytes;
  const sourceHash = source.sha256;

  await s3.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: sourceBytes,
    ContentLength: sourceBytes.byteLength,
    ContentType: file.mime || source.contentType || "application/octet-stream",
    CacheControl: "public, max-age=31536000, immutable",
    Metadata: { sourcepathhash: pathHash, sourcefileid: file.fileId, sourcebytesha256: sourceHash, sourceorigin: source.origin },
  }));

  const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  if (head.ContentLength !== sourceBytes.byteLength || head.Metadata?.sourcepathhash !== pathHash) {
    throw new Error(`R2 HEAD verification failed for ${key}`);
  }
  await verifyPublicObject(key, sourceBytes);

  return {
    sourcePath,
    sourceFileId: file.fileId,
    key,
    url: publicUrlForKey(key),
    size: sourceBytes.byteLength,
    sha256: sourceHash,
    sourceOrigin: source.origin,
    ...(source.legacyKey ? { legacySourceKey: source.legacyKey } : {}),
    ...(source.fallbackReason ? { legacyFallbackReason: source.fallbackReason } : {}),
    verifiedAt: new Date().toISOString(),
  };
}

const URL_PATTERN = /https?:\/\/[^\s"'<>]+/g;

function mediaUrlIdentity(candidate) {
  const imagekitPath = normalizeImageKitPath(candidate);
  if (imagekitPath) return `imagekit:${imagekitPath}`;
  try {
    const url = new URL(candidate);
    if (url.origin !== STORE_MEDIA_ORIGIN) return null;
    const key = decodeURIComponent(url.pathname.slice(1));
    if (retiredLayoutDigest(key)) return `retired:${retiredLayoutDigest(key)}`;
    if (!key.startsWith("legacy/imagekit/")) return null;
    return `legacy:${key.slice("legacy/imagekit".length)}`;
  } catch { return null; }
}

function replaceMigrationUrlsDeep(value, sourcePath, oldLegacyKey, newUrl) {
  let count = 0;
  const oldIdentities = new Set([`imagekit:${sourcePath}`, `legacy:${sourcePath}`, `retired:${digestForSourcePath(sourcePath)}`]);
  if (oldLegacyKey) oldIdentities.add(`legacy:${oldLegacyKey.slice("legacy/imagekit".length)}`);
  function visit(item) {
    if (typeof item === "string") return item.replace(URL_PATTERN, (candidate) => {
      const identity = mediaUrlIdentity(candidate);
      if (identity && oldIdentities.has(identity)) { count += 1; return newUrl; }
      return candidate;
    });
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== "object" || Object.getPrototypeOf(item) !== Object.prototype) return item;
    return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, visit(child)]));
  }
  const result = visit(value);
  return { result, count };
}

function migrationUrlCount(value, sourcePath, oldLegacyKey, newUrl) {
  return replaceMigrationUrlsDeep(value, sourcePath, oldLegacyKey, newUrl).count;
}


export async function updateReferencesForPath(db, sourcePath, copied, references, progress, persistProgress, oldLegacyKey) {
  const referenceValues = references instanceof Map
    ? references.values()
    : references || [];

  progress.documentPaths ||= [];
  progress.processedDocumentPaths ||= [];
  progress.pendingDocumentPaths ||= [];

  const processed = new Set(progress.processedDocumentPaths);

  for (const reference of referenceValues) {
    const { collectionName, docId } = reference;
    const documentPath = reference.documentPath || `${collectionName}/${docId}`;

    // Do not read a document already completed in this exact scan.
    if (processed.has(documentPath)) continue;

    const ref = db.doc(documentPath);

    const changed = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);

      if (!snapshot.exists) throw new Error(`Known reference document no longer exists: ${documentPath}`);

      const current = snapshot.data();

      const { result: next, count } = replaceMigrationUrlsDeep(current, sourcePath, oldLegacyKey, copied.url);
      if (!count) {
        const hasTarget = JSON.stringify(current).includes(copied.url);
        if (hasTarget) return 0;
        throw new Error(`Known ImageKit/R2 reference is missing from ${documentPath}; refusing to checkpoint it`);
      }
      transaction.set(ref, next);
      return count;
    });

    if (changed) {
      progress.updatedDocs += 1;
      progress.replacedLinks += changed;

      if (logFile) await appendLog({
        type: "firestore_reference_updated",
        sourcePath,
        collectionName,
        docId,
        documentPath,
        at: new Date().toISOString(),
      });
    }

    if (!progress.documentPaths.includes(documentPath)) {
      progress.documentPaths.push(documentPath);
    }

    if (!progress.processedDocumentPaths.includes(documentPath)) {
      progress.processedDocumentPaths.push(documentPath);
    }

    progress.pendingDocumentPaths = progress.pendingDocumentPaths.filter(
      (pendingPath) => pendingPath !== documentPath,
    );

    progress.status = progress.pendingDocumentPaths.length ? "pending" : "complete";

    // Persist after each document so interruption does not lose completed work.
    await persistProgress();

    processed.add(documentPath);
  }


  return progress;
}

export async function verifyAndReconcileFirestoreReferences(
  db,
  referencesByPath,
  state,
  layoutVersion = MIGRATION_LAYOUT_VERSION,
) {
  const documentPaths = new Set();

  for (const references of referencesByPath.values()) {
    const values = references instanceof Map
      ? references.values()
      : references || [];

    for (const reference of values) {
      const documentPath = reference.documentPath ||
        `${reference.collectionName}/${reference.docId}`;

      if (documentPath && documentPath !== "undefined/undefined") {
        documentPaths.add(documentPath);
      }
    }
  }

  const summary = {
    documentsChecked: 0,
    documentsUpdated: 0,
    replacedLinks: 0,
    remainingOldPaths: [],
  };

  for (const documentPath of documentPaths) {
    const ref = db.doc(documentPath);

    const changed = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);

      if (!snapshot.exists) {
        throw new Error(
          `Final verification failed: document no longer exists: ${documentPath}`,
        );
      }

      let next = snapshot.data();
      const oldPaths = [...collectImageKitPaths(next)];

      if (!oldPaths.length) return 0;

      let replacedInDocument = 0;

      for (const sourcePath of oldPaths) {
        const destination =
          state.copied?.[sourcePath]?.destinations?.[layoutVersion];

        let destinationUrl;
        try {
          destinationUrl = new URL(destination?.url);
        } catch {
          throw new Error(
            `Final verification blocked: missing verified R2 destination for ${sourcePath}`,
          );
        }

        if (
          destination?.status !== "verified" ||
          destination?.layoutVersion !== layoutVersion ||
          !destination?.key ||
          !destination?.sha256 ||
          !isFinalMediaKey(destination.key) ||
          destinationUrl.origin !== STORE_MEDIA_ORIGIN ||
          decodeURIComponent(destinationUrl.pathname.slice(1)) !== destination.key
        ) {
          throw new Error(
            `Final verification blocked: invalid or unverified R2 destination for ${sourcePath}`,
          );
        }

        const replacement = replaceMigrationUrlsDeep(
          next,
          sourcePath,
          null,
          destination.url,
        );

        if (!replacement.count) {
          throw new Error(
            `Final verification could not replace ${sourcePath} in ${documentPath}`,
          );
        }

        next = replacement.result;
        replacedInDocument += replacement.count;
      }

      const remaining = [...collectImageKitPaths(next)];

      if (remaining.length) {
        throw new Error(
          `Final verification found old media references in ${documentPath}: ${remaining.join(", ")}`,
        );
      }

      transaction.set(ref, next);
      return replacedInDocument;
    });

    summary.documentsChecked += 1;

    if (changed) {
      const verifiedSnapshot = await ref.get();

      if (!verifiedSnapshot.exists) {
        throw new Error(
          `Final read-back failed: document disappeared: ${documentPath}`,
        );
      }

      const remainingAfterReadBack = [
        ...collectImageKitPaths(verifiedSnapshot.data()),
      ];

      if (remainingAfterReadBack.length) {
        summary.remainingOldPaths.push({
          documentPath,
          sourcePaths: remainingAfterReadBack,
        });

        throw new Error(
          `Final read-back found old media references in ${documentPath}: ${remainingAfterReadBack.join(", ")}`,
        );
      }

      summary.documentsUpdated += 1;
      summary.replacedLinks += changed;
    }
  }

  return summary;
}



async function listSourceFiles(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".next" || entry.name === ".open-next" || entry.name === ".git") continue;
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) files.push(...await listSourceFiles(fullPath));
    else if (/\.(js|jsx|ts|tsx|css|html|svg|json|md)$/i.test(entry.name)) files.push(fullPath);
  }
  return files;
}

async function rewriteLocalSource(pathToNewUrl) {
  let filesChanged = 0;
  const targets = await listSourceFiles(path.join(PROJECT_ROOT, "src"));
  for (const filePath of targets) {
    try { await readFile(filePath, "utf8"); } catch { continue; }
    const original = await readFile(filePath, "utf8");
    const updated = replaceImageKitUrlsDeep(original, pathToNewUrl);
    if (updated === original) continue;
    const temporaryPath = `${filePath}.r2-migration.tmp`;
    await writeFile(temporaryPath, updated, "utf8");
    await rename(temporaryPath, filePath);
    filesChanged += 1;
  }
  return filesChanged;
}

async function scanLocalSourceReferences() {
  const sourceFiles = await listSourceFiles(path.join(PROJECT_ROOT, "src"));
  const targets = sourceFiles;
  const paths = new Set();
  const usagesByPath = new Map();
  let scannedFiles = 0;
  for (const filePath of targets) {
    let text;
    try { text = await readFile(filePath, "utf8"); } catch { continue; }
    scannedFiles += 1;
    const relativeFile = path.relative(PROJECT_ROOT, filePath).replaceAll("\\", "/");
    const category = SITE_MEDIA_SOURCE_FILES.has(relativeFile) ? "site" : null;
    for (const sourcePath of collectImageKitPaths(text)) {
      paths.add(sourcePath);
      if (!usagesByPath.has(sourcePath)) usagesByPath.set(sourcePath, []);
      usagesByPath.get(sourcePath).push({ file: relativeFile, category, source: "source_code" });
    }
  }
  return { sourceFiles: scannedFiles, paths, usagesByPath };
}

async function countStaticFeedImageKitLinks() {
  let total = 0;
  const perFile = {};
  for (const name of STATIC_FEED_EXPORTS) {
    try {
      const text = await readFile(path.join(PROJECT_ROOT, name), "utf8");
      perFile[name] = (text.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((candidate) => normalizeImageKitPath(candidate)).length;
      total += perFile[name];
    } catch { perFile[name] = 0; }
  }
  return { total, perFile };
}

/** Read-only: list the managed prefixes so the dry run can tell which destinations already exist. */
async function readBucketObjects(eligibleFiles) {
  if (!process.env.R2_ACCESS_KEY_ID || !process.env.R2_SECRET_ACCESS_KEY || !process.env.CLOUDFLARE_ACCOUNT_ID) return null;
  const s3 = createR2Client();
  const bucket = process.env.R2_BUCKET_NAME || "wind-shopping-media";
  try {
    const wanted = new Map();
    for (const file of eligibleFiles) {
      for (const { kind, key } of bucketCandidateKeys(file)) wanted.set(key, { file, kind });
    }
    const found = new Map();
    for (const prefix of ["products/", "uploads/reviews/", "collections/", "site-media/", "legacy/imagekit/"]) {
      let token;
      do {
        const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        for (const object of page.Contents || []) if (wanted.has(object.Key)) found.set(object.Key, { key: object.Key, size: object.Size });
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    }
    for (const [key, info] of found) {
      const { file, kind } = wanted.get(key);
      const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      const pathHash = hashBytes(new TextEncoder().encode(file.filePath.startsWith("/") ? file.filePath : `/${file.filePath}`));
      const sizeMatches = !Number(file.size) || info.size === Number(file.size);
      info.kind = kind;
      info.sha256 = head.Metadata?.sourcebytesha256 || null;
      info.reusable = kind === "final"
        ? head.Metadata?.sourcepathhash === pathHash && sizeMatches && Boolean(info.sha256)
        : sizeMatches && (!head.Metadata?.sourcepathhash || head.Metadata.sourcepathhash === pathHash);
    }
    return found;
  } finally { s3.destroy(); }
}

let logFile = "";
async function appendLog(entry) {
  await appendFile(logFile, `${JSON.stringify(entry)}\n`, "utf8");
}

async function saveState(filePath, state) {
  const temporaryPath = `${filePath}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(state, null, 2), "utf8");
  await rename(temporaryPath, filePath);
}

async function loadOrCreateFirestoreManifest({
  manifestFile,
  projectId,
  refreshManifest,
  apply,
}) {
  let existingText = null;

  if (!refreshManifest) {
    try {
      existingText = await readFile(manifestFile, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
    }
  }

  if (existingText !== null) {
    if (!existingText.trim()) {
      throw new Error(
        "Firestore manifest is empty. Use --refresh-manifest to rebuild it.",
      );
    }

    let manifest;

    try {
      manifest = JSON.parse(existingText);
    } catch {
      throw new Error(
        "Firestore manifest contains invalid JSON. Use --refresh-manifest to rebuild it.",
      );
    }

    if (
      manifest.projectId !== projectId ||
      typeof manifest.scanId !== "string" ||
      !manifest.scanId
    ) {
      throw new Error(
        "Firestore manifest project or scan ID is invalid or does not match the current Firebase project. Use --refresh-manifest to rebuild it.",
      );
    }

    const firestore = deserializeFirestoreManifest(manifest);

    return {
      firestore,
      scanId: manifest.scanId,
      createdAt: manifest.createdAt,
      reused: true,
    };
  }

  if (apply) {
    throw new Error(
      "No Firestore manifest exists. Run once without --apply to create and review the manifest before migration.",
    );
  }

  const scanId = randomUUID();
  console.log("Creating a new Firestore inventory. Scanning image-bearing collections only (products, collections, Reviews, homepage, settings, Policies)...");

  const firestore = await scanFirestoreAdmin(getAdminDb());
  const serialized = serializeFirestoreManifest(firestore);

  const manifest = {
    ...serialized,
    projectId,
    scanId,
  };

  await saveState(manifestFile, manifest);

  return {
    firestore,
    scanId,
    createdAt: manifest.createdAt,
    reused: false,
  };
}


async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node scripts/migrate-imagekit-to-r2.mjs [--apply] [--refresh-manifest] [--limit N] [--state-dir PATH] [--rewrite-source]");
console.log("Default creates or reuses a local Firestore manifest without changing Firestore. --apply copies/verifies R2 files and updates matching Firestore URLs. --refresh-manifest rescans only image-bearing collections (a few hundred reads, never Orders/Customers). ImageKit objects are never deleted.");
    return;
  }

  await loadLocalEnv();
  await mkdir(options.stateDir, { recursive: true });
  logFile = path.join(options.stateDir, "events.jsonl");
  const stateFile = path.join(options.stateDir, "state.json");
  let state = { copied: {}, startedAt: new Date().toISOString() };
  try { state = JSON.parse(await readFile(stateFile, "utf8")); } catch { /* First run. */ }
  if (!state.copied || typeof state.copied !== "object") state.copied = {};


  const projectId = getFirebaseProjectId();
  const manifestFile = path.join(options.stateDir, "firestore-manifest.json");

  const manifestResult = await loadOrCreateFirestoreManifest({
    manifestFile,
    projectId,
    refreshManifest: options.refreshManifest,
    apply: options.apply,
  });

  const firestore = manifestResult.firestore;
  const scanId = manifestResult.scanId;

  const imagekit = imageKitClient();

  const [files, localSource] = await Promise.all([
    listImageLibrary(imagekit),
    scanLocalSourceReferences(),
  ]);

  const distinctPaths = new Map();
  const duplicateLibraryPaths = new Set();
  for (const file of files) {
    const sourcePath = sourcePathForFile(file);
    if (!distinctPaths.has(sourcePath)) distinctPaths.set(sourcePath, file);
    else if (distinctPaths.get(sourcePath).fileId !== file.fileId) duplicateLibraryPaths.add(sourcePath);
  }
  const listedPaths = new Set(distinctPaths.keys());
  // References written under the retired "migrated" layout are mapped back to their real source path.
  const foldedRetiredReferences = foldRetiredLayoutReferences(firestore.referencesByPath, listedPaths);
  refreshReferenceProgress(firestore.referencesByPath, state, scanId, MIGRATION_LAYOUT_VERSION);
  const missingFirestorePaths = [...firestore.referencesByPath.keys()].filter((sourcePath) => !listedPaths.has(sourcePath));
  const missingSourcePaths = [...localSource.paths].filter((sourcePath) => !listedPaths.has(sourcePath));
  const unresolvedReasons = new Map([...missingFirestorePaths, ...missingSourcePaths].map((sourcePath) => [sourcePath, "not_found_in_imagekit_library"]));
  for (const sourcePath of duplicateLibraryPaths) unresolvedReasons.set(sourcePath, "duplicate_imagekit_path_with_different_file_ids");
  const eligibleFiles = [];
  const classified = [];
  for (const [sourcePath, file] of distinctPaths) {
    if (duplicateLibraryPaths.has(sourcePath)) continue;
    const references = [...(firestore.referencesByPath.get(sourcePath)?.values() || [])];
    const localUsages = localSource.usagesByPath.get(sourcePath) || [];
    const classification = classifyImageUsage(sourcePath, references, localUsages);
    if (!classification.category) {
      unresolvedReasons.set(sourcePath, classification.reason);
      continue;
    }
    classified.push({ sourcePath, file, category: classification.category });
  }
  // Keys are assigned for the whole library at once so name collisions are resolved deterministically.
  const { keys: finalKeys, errors: keyErrors, disambiguated } = assignDestinationKeys(
    classified.map(({ sourcePath, file, category }) => ({ sourcePath, category, filePath: file.filePath })),
  );
  for (const { sourcePath, file, category } of classified) {
    if (!finalKeys.has(sourcePath)) {
      unresolvedReasons.set(sourcePath, keyErrors.get(sourcePath) || "unsupported_destination");
      continue;
    }
    file.migrationCategory = category;
    file.targetKey = finalKeys.get(sourcePath);
    eligibleFiles.push(file);
  }
  const unresolvedPaths = [...unresolvedReasons.keys()];
  const selectedFiles = selectPendingFiles(eligibleFiles, firestore.referencesByPath, state, options.limit, MIGRATION_LAYOUT_VERSION);
  const remainingFiles = eligibleFiles.filter((file) => !hasVerifiedCopy(state, sourcePathForFile(file), file.targetKey, MIGRATION_LAYOUT_VERSION)).map(sourcePathForFile);
  const newLayoutVerifiedCount = eligibleFiles.length - remainingFiles.length;
  const unresolvedReasonCounts = [...unresolvedReasons.values()].reduce((counts, reason) => {
    counts[reason] = (counts[reason] || 0) + 1;
    return counts;
  }, {});
  const previousLegacyCopyCount = Object.values(state.copied).filter((copy) =>
    copy?.key?.startsWith("legacy/imagekit/") || copy?.legacy?.key?.startsWith("legacy/imagekit/"),
  ).length;
  const selectedPaths = new Set(selectedFiles.map(sourcePathForFile));
  const skippedVerifiedFiles = eligibleFiles.filter((file) =>
    hasVerifiedCopy(state, sourcePathForFile(file), file.targetKey, MIGRATION_LAYOUT_VERSION) && !selectedPaths.has(sourcePathForFile(file)),
  ).length;

  const staticFeeds = await countStaticFeedImageKitLinks();
  let bucketObjects = null;
  let bucketReadError = null;
  try { bucketObjects = await readBucketObjects(eligibleFiles); } catch (error) { bucketReadError = error?.message || String(error); }
  const localSourceLinks = new Map([...localSource.usagesByPath].map(([sourcePath, usages]) => [sourcePath, usages.length]));
  const plan = buildMigrationPlan({
    eligibleFiles,
    state,
    referencesByPath: firestore.referencesByPath,
    layoutVersion: MIGRATION_LAYOUT_VERSION,
    bucketObjects,
    unresolvedReasons,
    keyErrors,
    disambiguatedKeys: disambiguated,
    localSourceLinks,
    staticFeedLinkCount: staticFeeds.total,
  });
  const stateCompatibility = describeStateCompatibility(state, MIGRATION_LAYOUT_VERSION);
  const dryRunReport = {
    plan,
    stateCompatibility,
    retiredLayoutReferencesFolded: foldedRetiredReferences.length,
    staticFeedExports: { ...staticFeeds, note: "Static root exports; not served or imported, so not rewritten." },
    r2Check: bucketObjects ? "read_only_listing_done" : bucketReadError ? `failed: ${bucketReadError}` : "skipped_no_r2_credentials",
    legacyCopiesDeleted: 0,
    imageKitOriginalsDeleted: 0,
  };
  if (!options.apply) {
    await writeFile(path.join(options.stateDir, "final-dry-run-report.json"), JSON.stringify(dryRunReport, null, 2), "utf8");
  }

  console.log(JSON.stringify({
    mode: options.apply ? "apply" : "dry-run",
    project: projectId,
    firestoreManifest: {
      file: manifestFile,
      reused: manifestResult.reused,
      scanId,
      createdAt: manifestResult.createdAt,
    },
    imageKitLibraryFiles: files.length,
    uniqueImageKitPaths: distinctPaths.size,
    duplicateImageKitLibraryRows: files.length - distinctPaths.size,
    pathsWithConflictingImageKitFileIds: duplicateLibraryPaths.size,
    migrationLayoutVersion: MIGRATION_LAYOUT_VERSION,
    destinationByCategory: Object.fromEntries(Object.entries(FINAL_PREFIX_BY_CATEGORY).map(([category, prefix]) => [category, `${prefix}/`])),
    eligibleByUsageCategory: Object.fromEntries(["product", "review", "collection", "site"].map((category) => [category, eligibleFiles.filter((file) => file.migrationCategory === category).length])),
    unresolvedReasonCounts,
    firestoreCollections: firestore.counts,
    firestoreDistinctImageKitPaths: firestore.referencesByPath.size,
    firestoreDocumentPathPairs: [...firestore.referencesByPath.values()].reduce((sum, refs) => sum + refs.size, 0),
    firestoreDocumentsScanned: firestore.documentsScanned,
    firestoreImageKitLinkOccurrences: firestore.counts.reduce((sum, row) => sum + (row.imageKitLinkOccurrences || 0), 0),
    projectMediaFilesScanned: localSource.sourceFiles,
    projectImageKitPaths: localSource.paths.size,
    firestorePathsMissingFromImageKitLibrary: missingFirestorePaths,
    sourceCodePathsMissingFromImageKitLibrary: missingSourcePaths,
    unresolvedImageKitPaths: [...unresolvedReasons.entries()].map(([sourcePath, reason]) => ({ sourcePath, reason })),
    filesSelectedThisRun: selectedFiles.length,
    selectedFilesNeedingCopy: selectedFiles.filter((file) => !hasVerifiedCopy(state, sourcePathForFile(file), file.targetKey, MIGRATION_LAYOUT_VERSION)).length,
    filesRemainingToCopy: remainingFiles.length,
    filesVerifiedInNewLayout: newLayoutVerifiedCount,
    legacyCopiesPreservedButNotCountedForNewLayout: previousLegacyCopyCount,
    filesSkippedAsAlreadyCopiedAndReconciled: skippedVerifiedFiles,
    r2Bucket: options.apply ? process.env.R2_BUCKET_NAME || "wind-shopping-media" : "read-only listing only when R2 credentials are present",
    finalDryRun: dryRunReport,
    imageKitOriginalsDeleted: 0,
  }, null, 2));

  if (!options.apply) return;

  const s3 = createR2Client();
  const adminDb = getAdminDb();
  const bucket = process.env.R2_BUCKET_NAME || "wind-shopping-media";
  let fileFailures = 0;
  for (const sourcePath of unresolvedPaths) {
    await appendLog({ type: "unresolved_imagekit_reference", sourcePath, reason: unresolvedReasons.get(sourcePath), at: new Date().toISOString() });
  }
  for (const file of selectedFiles) {
    const sourcePath = sourcePathForFile(file);
    try {
      const references = firestore.referencesByPath.get(sourcePath);
      const outcome = await processFileWithCheckpoint({
        file,
        state,
        references,
        copyAndVerify: (candidate) => copyAndVerify(candidate, { s3, bucket, state, bucketObjects }),
        updateReferences: ({ sourcePath: pathToUpdate, copied: verifiedCopy, references: currentReferences, progress, saveState: persist }) =>
          updateReferencesForPath(adminDb, pathToUpdate, verifiedCopy, currentReferences, progress, persist, state.copied[pathToUpdate]?.legacy?.key || (state.copied[pathToUpdate]?.key?.startsWith("legacy/imagekit/") ? state.copied[pathToUpdate].key : stableObjectKey(pathToUpdate))),
        layoutVersion: MIGRATION_LAYOUT_VERSION,
        saveState: () => saveState(stateFile, state),
      });
      await appendLog({ type: "file_reconciled", sourcePath, ...outcome.copied, updatedDocs: outcome.progress.updatedDocs, replacedLinks: outcome.progress.replacedLinks, at: new Date().toISOString() });
      console.log(`VERIFIED ${sourcePath} (${outcome.copied.size} bytes); Firestore references updated: ${outcome.progress.documentPaths.length}`);
    } catch (error) {
      fileFailures += 1;
      await appendLog({ type: "file_failed", sourcePath, fileId: file.fileId, error: error?.message || String(error), at: new Date().toISOString() });
      console.error(`FAILED ${sourcePath}: ${error?.message || error}`);
    }
  }

  const allFilesCopied = eligibleFiles.every((file) => hasVerifiedCopy(state, sourcePathForFile(file), file.targetKey, MIGRATION_LAYOUT_VERSION));
  const noPendingReferences = haveNoPendingCurrentReferences(firestore.referencesByPath, state, scanId, MIGRATION_LAYOUT_VERSION);
  const libraryComplete = fileFailures === 0 && allFilesCopied && noPendingReferences && unresolvedPaths.length === 0;
  if (options.rewriteSource) {
    // Each source-code link is rewritten only once its own destination is verified (size, SHA-256, public URL),
    // so unrelated unresolved paths elsewhere in the library cannot block or unsafely trigger it.
    const pathToNewUrl = new Map();
    for (const file of eligibleFiles) {
      const sourcePath = sourcePathForFile(file);
      const destination = state.copied[sourcePath]?.destinations?.[MIGRATION_LAYOUT_VERSION];
      if (localSource.paths.has(sourcePath) && destination?.status === "verified" && isFinalMediaKey(destination.key) && destination.sha256) {
        pathToNewUrl.set(sourcePath, destination.url);
      }
    }
    const changedFiles = pathToNewUrl.size ? await rewriteLocalSource(pathToNewUrl) : 0;
    await appendLog({ type: "local_source_rewrite_complete", filesChanged: changedFiles, paths: pathToNewUrl.size, at: new Date().toISOString() });
    console.log(`Updated ${changedFiles} local source files for ${pathToNewUrl.size} verified source-code images.`);
  }

  await saveState(stateFile, state);
  await s3.destroy();
  console.log(JSON.stringify({
    complete: libraryComplete,
    copiedAndVerified: eligibleFiles.filter((file) => hasVerifiedCopy(state, sourcePathForFile(file), file.targetKey, MIGRATION_LAYOUT_VERSION)).length,
    filesRemainingToCopy: eligibleFiles.filter((file) => !hasVerifiedCopy(state, sourcePathForFile(file), file.targetKey, MIGRATION_LAYOUT_VERSION)).length,
    filesSelectedThisRun: selectedFiles.length,
    failures: fileFailures,
    firestoreReferencesReconciled: noPendingReferences,
    unresolvedImageKitPaths: [...unresolvedReasons.entries()].map(([sourcePath, reason]) => ({ sourcePath, reason })),
    imageKitOriginalsDeleted: 0,
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Migration stopped safely: ${error?.message || error}`);
    process.exitCode = 1;
  });
}
