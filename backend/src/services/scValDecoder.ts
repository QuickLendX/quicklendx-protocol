/**
 * Minimal, dependency-free decoder for the Soroban `ScVal` XDR union.
 *
 * Soroban RPC `getEvents` returns each event topic and the event value as a
 * base64-encoded `ScVal`. The backend does not depend on the Stellar SDK, so
 * this module decodes the subset of XDR needed to turn contract events into
 * JSON payloads for the indexer:
 *
 *  - integers up to 32 bits become numbers; 64-bit integers become numbers
 *    when they fit in `Number.MAX_SAFE_INTEGER`, otherwise decimal strings;
 *    128/256-bit integers always become decimal strings (amounts are i128);
 *  - `Bytes` become lowercase hex (so `BytesN<32>` invoice ids are stable
 *    string keys), `String`/`Symbol` become strings;
 *  - `Address` becomes its strkey (`G...` account, `C...` contract, ...);
 *  - `Vec` becomes an array and `Map` an object keyed by the string form of
 *    each key (symbol keys are the field names of `#[contractevent]` structs).
 *
 * Anything malformed or unsupported throws `ScValDecodeError`; callers decide
 * whether that drops a single event or the whole page.
 */

export class ScValDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScValDecodeError";
  }
}

export type DecodedScVal =
  | null
  | boolean
  | number
  | string
  | DecodedScVal[]
  | { [key: string]: DecodedScVal };

/** Guard against hostile or corrupt input building enormous structures. */
const MAX_DEPTH = 32;
const MAX_COLLECTION_ITEMS = 10_000;

const TWO_64 = BigInt(1) << BigInt(64);

class XdrReader {
  private offset = 0;

  constructor(private readonly buf: Buffer) {}

  get remaining(): number {
    return this.buf.length - this.offset;
  }

  private need(bytes: number): void {
    if (this.offset + bytes > this.buf.length) {
      throw new ScValDecodeError("Unexpected end of XDR input");
    }
  }

  readInt32(): number {
    this.need(4);
    const v = this.buf.readInt32BE(this.offset);
    this.offset += 4;
    return v;
  }

  readUint32(): number {
    this.need(4);
    const v = this.buf.readUInt32BE(this.offset);
    this.offset += 4;
    return v;
  }

  readUint64(): bigint {
    this.need(8);
    const v = this.buf.readBigUInt64BE(this.offset);
    this.offset += 8;
    return v;
  }

  readInt64(): bigint {
    this.need(8);
    const v = this.buf.readBigInt64BE(this.offset);
    this.offset += 8;
    return v;
  }

  readFixed(len: number): Buffer {
    this.need(len);
    const out = this.buf.subarray(this.offset, this.offset + len);
    this.offset += len;
    return out;
  }

  /** Variable-length opaque / string: uint32 length, data, zero padding to 4. */
  readVarOpaque(): Buffer {
    const len = this.readUint32();
    if (len > this.remaining) {
      throw new ScValDecodeError("Declared XDR length exceeds input");
    }
    const data = this.readFixed(len);
    const pad = (4 - (len % 4)) % 4;
    if (pad > 0) this.readFixed(pad);
    return data;
  }

  readBool(): boolean {
    const v = this.readInt32();
    if (v !== 0 && v !== 1)
      throw new ScValDecodeError(`Invalid XDR bool: ${v}`);
    return v === 1;
  }
}

// ---------------------------------------------------------------------------
// Strkey (SEP-0023) encoding for addresses
// ---------------------------------------------------------------------------

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const STRKEY_VERSION = {
  account: 6 << 3, // G
  contract: 2 << 3, // C
  muxedAccount: 12 << 3, // M
  claimableBalance: 1 << 3, // B
  liquidityPool: 11 << 3, // L
} as const;

function crc16Xmodem(data: Buffer): number {
  let crc = 0x0000;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function base32Encode(data: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function encodeStrkey(versionByte: number, payload: Buffer): string {
  const body = Buffer.concat([Buffer.from([versionByte]), payload]);
  const checksum = Buffer.alloc(2);
  checksum.writeUInt16LE(crc16Xmodem(body), 0);
  return base32Encode(Buffer.concat([body, checksum]));
}

function decodeAddress(r: XdrReader): string {
  const kind = r.readInt32();
  switch (kind) {
    case 0: {
      // SC_ADDRESS_TYPE_ACCOUNT → PublicKey union (only ed25519 = 0 exists)
      const keyType = r.readInt32();
      if (keyType !== 0)
        throw new ScValDecodeError(`Unsupported public key type: ${keyType}`);
      return encodeStrkey(STRKEY_VERSION.account, r.readFixed(32));
    }
    case 1:
      // SC_ADDRESS_TYPE_CONTRACT → Hash
      return encodeStrkey(STRKEY_VERSION.contract, r.readFixed(32));
    case 2: {
      // SC_ADDRESS_TYPE_MUXED_ACCOUNT → { uint64 id; uint256 ed25519 }
      const id = r.readFixed(8);
      const key = r.readFixed(32);
      return encodeStrkey(
        STRKEY_VERSION.muxedAccount,
        Buffer.concat([key, id])
      );
    }
    case 3: {
      // SC_ADDRESS_TYPE_CLAIMABLE_BALANCE → ClaimableBalanceID union (v0 = 0)
      const idType = r.readInt32();
      if (idType !== 0)
        throw new ScValDecodeError(
          `Unsupported claimable balance id: ${idType}`
        );
      return encodeStrkey(
        STRKEY_VERSION.claimableBalance,
        Buffer.concat([Buffer.from([0]), r.readFixed(32)])
      );
    }
    case 4:
      // SC_ADDRESS_TYPE_LIQUIDITY_POOL → PoolID (Hash)
      return encodeStrkey(STRKEY_VERSION.liquidityPool, r.readFixed(32));
    default:
      throw new ScValDecodeError(`Unsupported ScAddress type: ${kind}`);
  }
}

// ---------------------------------------------------------------------------
// ScVal
// ---------------------------------------------------------------------------

function int64ToJson(v: bigint): number | string {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  return v <= max && v >= -max ? Number(v) : v.toString();
}

function readU128(r: XdrReader): bigint {
  const hi = r.readUint64();
  const lo = r.readUint64();
  return (hi << BigInt(64)) + lo;
}

function readI128(r: XdrReader): bigint {
  const hi = r.readInt64();
  const lo = r.readUint64();
  return hi * TWO_64 + lo;
}

function readU256(r: XdrReader): bigint {
  let v = BigInt(0);
  for (let i = 0; i < 4; i++) v = (v << BigInt(64)) + r.readUint64();
  return v;
}

function readI256(r: XdrReader): bigint {
  const hiHi = r.readInt64();
  let v = hiHi;
  for (let i = 0; i < 3; i++) v = v * TWO_64 + r.readUint64();
  return v;
}

function readCount(r: XdrReader): number {
  const n = r.readUint32();
  if (n > MAX_COLLECTION_ITEMS) {
    throw new ScValDecodeError(`XDR collection too large: ${n}`);
  }
  return n;
}

function keyToString(key: DecodedScVal): string {
  if (typeof key === "string") return key;
  return JSON.stringify(key);
}

function readScVal(r: XdrReader, depth: number): DecodedScVal {
  if (depth > MAX_DEPTH) throw new ScValDecodeError("ScVal nesting too deep");
  const type = r.readInt32();
  switch (type) {
    case 0: // SCV_BOOL
      return r.readBool();
    case 1: // SCV_VOID
      return null;
    case 2: {
      // SCV_ERROR: { type, code } — both arms are a 4-byte value
      const errType = r.readInt32();
      const code = r.readUint32();
      return { error_type: errType, code };
    }
    case 3: // SCV_U32
      return r.readUint32();
    case 4: // SCV_I32
      return r.readInt32();
    case 5: // SCV_U64
    case 7: // SCV_TIMEPOINT
    case 8: // SCV_DURATION
      return int64ToJson(r.readUint64());
    case 6: // SCV_I64
      return int64ToJson(r.readInt64());
    case 9: // SCV_U128
      return readU128(r).toString();
    case 10: // SCV_I128
      return readI128(r).toString();
    case 11: // SCV_U256
      return readU256(r).toString();
    case 12: // SCV_I256
      return readI256(r).toString();
    case 13: // SCV_BYTES
      return r.readVarOpaque().toString("hex");
    case 14: // SCV_STRING
    case 15: // SCV_SYMBOL
      return r.readVarOpaque().toString("utf8");
    case 16: {
      // SCV_VEC: optional ScVec
      if (!r.readBool()) return null;
      const n = readCount(r);
      const out: DecodedScVal[] = [];
      for (let i = 0; i < n; i++) out.push(readScVal(r, depth + 1));
      return out;
    }
    case 17: {
      // SCV_MAP: optional ScMap
      if (!r.readBool()) return null;
      const n = readCount(r);
      const out: { [key: string]: DecodedScVal } = {};
      for (let i = 0; i < n; i++) {
        const key = keyToString(readScVal(r, depth + 1));
        out[key] = readScVal(r, depth + 1);
      }
      return out;
    }
    case 18: // SCV_ADDRESS
      return decodeAddress(r);
    case 20: // SCV_LEDGER_KEY_CONTRACT_INSTANCE
      return null;
    case 21: // SCV_LEDGER_KEY_NONCE
      return int64ToJson(r.readInt64());
    default:
      throw new ScValDecodeError(`Unsupported ScVal type: ${type}`);
  }
}

/** Decode one base64-encoded `ScVal`. Trailing bytes are rejected. */
export function decodeScValBase64(input: string): DecodedScVal {
  if (typeof input !== "string" || input.length === 0) {
    throw new ScValDecodeError("ScVal input must be a non-empty base64 string");
  }
  const buf = Buffer.from(input, "base64");
  const reader = new XdrReader(buf);
  const value = readScVal(reader, 0);
  if (reader.remaining !== 0) {
    throw new ScValDecodeError("Trailing bytes after ScVal");
  }
  return value;
}
