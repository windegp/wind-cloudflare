import { getGoogleAccessToken } from "@/lib/googleServiceAccount";

const SCOPE = "https://www.googleapis.com/auth/datastore";
export class OrderStoreError extends Error {
  constructor(code, status = 503) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

// Kept separate from the legacy helper: orders need nested maps, arrays and atomic writes.
export function encodeOrderValue(value) {
  if (value == null) return { nullValue: null };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isSafeInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeOrderValue) } };
  if (typeof value === "object") return { mapValue: { fields: encodeOrderFields(value) } };
  throw new OrderStoreError("INVALID_ORDER_VALUE", 400);
}
export function encodeOrderFields(data) {
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)
    .map(([key, value]) => [key, encodeOrderValue(value)]));
}
export function decodeOrderValue(value) {
  if ("stringValue" in value) return value.stringValue;
  if ("timestampValue" in value) return value.timestampValue;
  if ("referenceValue" in value) return value.referenceValue;
  if ("bytesValue" in value) return value.bytesValue;
  if ("geoPointValue" in value) return { ...value.geoPointValue };
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("booleanValue" in value) return value.booleanValue;
  if ("arrayValue" in value) return (value.arrayValue.values || []).map(decodeOrderValue);
  if ("mapValue" in value) return decodeOrderFields(value.mapValue.fields || {});
  if ("nullValue" in value) return null;
  throw new OrderStoreError("UNSUPPORTED_ORDER_VALUE");
}
export function decodeOrderFields(fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeOrderValue(value)]));
}

export function assertOrderStoreConfiguration() {
  if (!["FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY"]
    .every(key => typeof process.env[key] === "string" && process.env[key].trim())) {
    throw new OrderStoreError("ORDER_STORAGE_NOT_CONFIGURED");
  }
  const project = process.env.FIREBASE_PROJECT_ID;
  if (!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(project)) throw new OrderStoreError("INVALID_FIREBASE_PROJECT_ID");
}
function documentName(collection, id) {
  if (![collection, id].every(segment => typeof segment === "string" && segment.length <= 200 && /^[A-Za-z0-9_.@+-]+$/.test(segment))) {
    throw new OrderStoreError("INVALID_ORDER_DOCUMENT_ID", 400);
  }
  return `projects/${process.env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${collection}/${id}`;
}
async function request(path, { method = "GET", body } = {}) {
  assertOrderStoreConfiguration();
  let accessToken;
  try { accessToken = await getGoogleAccessToken(SCOPE); }
  catch (_) { throw new OrderStoreError("ORDER_STORAGE_AUTH_FAILED"); }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`https://firestore.googleapis.com/v1/${path}`, {
      method, signal: controller.signal,
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.status === 404 && method === "GET") return null;
    if (!response.ok) {
      // Never log provider error bodies, credentials, customer data, or tokens.
      const payload = await response.json().catch(() => ({}));
      const conflict = [409, 412].includes(response.status) || ["ALREADY_EXISTS", "FAILED_PRECONDITION", "ABORTED"].includes(payload.error?.status);
      throw new OrderStoreError(conflict ? "ORDER_WRITE_CONFLICT" : "ORDER_STORAGE_UNAVAILABLE", conflict ? 409 : 503);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof OrderStoreError) throw error;
    throw new OrderStoreError("ORDER_STORAGE_UNAVAILABLE");
  } finally { clearTimeout(timeout); }
}

const QUERY_OPS = new Set(["EQUAL", "LESS_THAN", "LESS_THAN_OR_EQUAL", "GREATER_THAN", "GREATER_THAN_OR_EQUAL"]);

// REST field paths with anything beyond a simple identifier (e.g. "Created at")
// must be backtick-quoted; the client SDK did this escaping internally.
function fieldPathForApi(field) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(field)
    ? field
    : `\`${field.replace(/\\/g, "\\\\").replace(/`/g, "\\`")}\``;
}

// Field paths allow dots for map fields (e.g. "counters.visitors"), which the
// Firestore REST API accepts in fieldTransforms/updateMask dot notation.
const TRANSFORM_FIELD = /^[A-Za-z][A-Za-z0-9_.]{0,99}$/;

/**
 * Pure encoder for commit() bodies — exported for unit tests.
 * Each write is either:
 *   { collection, id, data, create | version, merge? }  → an update with precondition, or
 *   { collection, id, transform: [{ fieldPath, increment }] } → an atomic FieldTransform.
 * A transform on a missing document creates it, which is what visitor_days relies on.
 */
export function encodeCommitWrites(writes) {
  if (!Array.isArray(writes) || !writes.length || writes.length > 50) throw new OrderStoreError("INVALID_ORDER_BATCH", 400);
  return writes.map(write => {
    if (write.transform !== undefined) {
      if (!Array.isArray(write.transform) || !write.transform.length || write.transform.length > 20 ||
          !write.transform.every(t => t && TRANSFORM_FIELD.test(t.fieldPath) &&
            Number.isSafeInteger(t.increment) && t.increment > 0 && t.increment <= 1000000)) {
        throw new OrderStoreError("INVALID_ORDER_TRANSFORM", 400);
      }
      return {
        transform: {
          document: documentName(write.collection, write.id),
          fieldTransforms: write.transform.map(t => ({
            fieldPath: t.fieldPath,
            increment: { integerValue: String(t.increment) },
          })),
        },
      };
    }
    const result = { update: { name: documentName(write.collection, write.id), fields: encodeOrderFields(write.data) } };
    if (write.create) result.currentDocument = { exists: false };
    else if (write.version) result.currentDocument = { updateTime: write.version };
    else throw new OrderStoreError("ORDER_PRECONDITION_REQUIRED", 400);
    if (write.merge) result.updateMask = { fieldPaths: Object.keys(write.data).map(key => `\`${key.replace(/\\/g, "\\\\").replace(/`/g, "\\`")}\``) };
    return result;
  });
}

export const serverOrderStore = {
  async get(collection, id) {
    assertOrderStoreConfiguration();
    const result = await request(documentName(collection, id));
    return result ? { data: decodeOrderFields(result.fields || {}), version: result.updateTime } : null;
  },
  // Mirror of client-SDK getDoc().data(): document fields, or null when the
  // document does not exist. An id the client SDK would simply report as
  // missing is null here too.
  async getData(collection, id) {
    try {
      const record = await this.get(collection, id);
      return record ? record.data : null;
    } catch (error) {
      if (error instanceof OrderStoreError && error.code === "INVALID_ORDER_DOCUMENT_ID") return null;
      throw error;
    }
  },
  // Small generic structured-query read for server code that used to rely on
  // the public-read security rule through the client SDK. ANDs field filters.
  // `filters` may be omitted to list a whole collection (bounded by `limit`).
  // `orderBy` / `offset` mirror the client SDK's orderBy/startAfter paging:
  // the admin list pages page with limit+offset instead of document cursors.
  async query(collection, { filters, limit, orderBy, offset, startAfter } = {}) {
    assertOrderStoreConfiguration();
    documentName(collection, "validate");
    if ((filters !== undefined && (!Array.isArray(filters) || !filters.length || filters.length > 4 ||
        !filters.every(f => f && typeof f.field === "string" && /^[A-Za-z][A-Za-z0-9_ ]{0,49}$/.test(f.field) &&
          QUERY_OPS.has(f.op) && ["string", "number", "boolean"].includes(typeof f.value)))) ||
        (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) ||
        (orderBy !== undefined && (!orderBy || typeof orderBy.field !== "string" ||
          !/^[A-Za-z][A-Za-z0-9_ ]{0,49}$/.test(orderBy.field) ||
          !["ASCENDING", "DESCENDING"].includes(orderBy.direction))) ||
        (offset !== undefined && (!Number.isInteger(offset) || offset < 0 || offset > 10000)) ||
        (startAfter !== undefined && (!orderBy || offset !== undefined || !startAfter ||
          typeof startAfter.value !== "string" || startAfter.value.length > 200 ||
          typeof startAfter.id !== "string"))) {
      throw new OrderStoreError("INVALID_ORDER_QUERY", 400);
    }
    // Cursor paging: `startAfter` = { value, id } is the last row's orderBy value
    // plus its document id. Rows are ordered by (orderBy field, __name__) in the
    // same direction, so ties on the field never repeat or skip a row, and the
    // skipped rows are NOT billed (unlike `offset`). The implicit __name__
    // ordering needs no extra index beyond the one the orderBy already uses.
    const startAt = startAfter ? { values: [
      encodeOrderValue(startAfter.value),
      { referenceValue: documentName(collection, startAfter.id) },
    ], before: false } : undefined;
    const fieldFilters = (filters || []).map(f => ({ fieldFilter: {
      field: { fieldPath: fieldPathForApi(f.field) }, op: f.op, value: encodeOrderValue(f.value),
    } }));
    const structuredQuery = {
      from: [{ collectionId: collection }],
      ...(fieldFilters.length ? { where: fieldFilters.length === 1
        ? fieldFilters[0]
        : { compositeFilter: { op: "AND", filters: fieldFilters } } } : {}),
      ...(orderBy ? { orderBy: [
        { field: { fieldPath: fieldPathForApi(orderBy.field) }, direction: orderBy.direction },
        ...(startAfter ? [{ field: { fieldPath: "__name__" }, direction: orderBy.direction }] : []),
      ] } : {}),
      ...(startAt ? { startAt } : {}),
      ...(offset !== undefined ? { offset } : {}),
      ...(limit !== undefined ? { limit } : {}),
    };
    const result = await request(`projects/${process.env.FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`, {
      method: "POST", body: { structuredQuery },
    });
    return result.filter(row => row.document).map(row => ({
      id: row.document.name.split("/").pop(), data: decodeOrderFields(row.document.fields || {}), version: row.document.updateTime,
    }));
  },
  async listDue(collection, { states, before, limit = 20 } = {}) {
    assertOrderStoreConfiguration();
    documentName(collection, "validate");
    if (!Array.isArray(states) || !states.length || states.length > 10 ||
        !states.every(v => typeof v === "string" && /^[a-z_]+$/.test(v)) ||
        !Number.isFinite(Date.parse(before)) || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new OrderStoreError("INVALID_ORDER_QUERY", 400);
    }
    const result = await request(`projects/${process.env.FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`, {
      method: "POST", body: { structuredQuery: {
        from: [{ collectionId: collection }],
        where: { compositeFilter: { op: "AND", filters: [
          { fieldFilter: { field: { fieldPath: "state" }, op: "IN", value: encodeOrderValue(states) } },
          { fieldFilter: { field: { fieldPath: "nextAttemptAt" }, op: "LESS_THAN_OR_EQUAL", value: encodeOrderValue(before) } },
        ] } },
        orderBy: [{ field: { fieldPath: "nextAttemptAt" }, direction: "ASCENDING" }], limit,
      } },
    });
    return result.filter(row => row.document).map(row => ({
      id: row.document.name.split("/").pop(), data: decodeOrderFields(row.document.fields || {}), version: row.document.updateTime,
    }));
  },
  async commit(writes) {
    assertOrderStoreConfiguration();
    const body = { writes: encodeCommitWrites(writes) };
    return request(`projects/${process.env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`, { method: "POST", body });
  },
};
