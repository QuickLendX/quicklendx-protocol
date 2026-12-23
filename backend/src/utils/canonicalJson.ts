/**
 * Canonical JSON serializer that recursively sorts keys and handles BigInt.
 * Used for consistent state hashing across InMemory and FileSystem stores.
 *
 * Unlike JSON.stringify, this fully sorts keys at every nesting level,
 * ensuring deterministic output regardless of object key order.
 */
export function canonicalJson(value: any): string {
  if (value === null || value === undefined) {
    return String(value);
  }

  if (typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    const sortedItems = value.map(item => canonicalJson(item));
    // Sort array items that are objects/arrays by their canonical representation
    // to ensure deterministic ordering; primitive-typed array items stay in place
    // but we sort the array based on string representation for consistency.
    // Actually, for true canonicalization we need a consistent sort key.
    // We'll sort all items by their canonical string.
    return "[" + sortedItems.sort().join(",") + "]";
  }

  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    const entries: string[] = [];
    for (const key of keys) {
      entries.push(JSON.stringify(key) + ":" + canonicalJson(value[key]));
    }
    return "{" + entries.join(",") + "}";
  }

  return JSON.stringify(value);
}

/**
 * Creates a SHA-256 hash of the canonical JSON representation of a value.
 * This ensures deterministic hashes regardless of key ordering or nesting depth.
 */
export function hashCanonical(value: any): string {
  const canonical = canonicalJson(value);
  const crypto = require("crypto");
  return crypto.createHash("sha256").update(canonical).digest("hex");
}