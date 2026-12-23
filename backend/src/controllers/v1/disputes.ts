import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { pipeline } from "stream/promises";
import { disputeStore } from "../../services/disputeStore";
import { invoiceStore } from "../../services/invoiceStore";
import { applyCacheHeaders, CC_NO_STORE } from "../../middleware/cache-headers";
import { parsePaginationParams, PaginationError, applyPagination } from "../../utils/pagination";
import { getUser } from "../../middleware/userAuth";
import { getAdminContext, RequestWithAdminContext } from "../../middleware/rbac";

const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024; // 5MB per file
const MAX_EVIDENCE_PER_DISPUTE = 10;
const RESPONSE_WINDOW_SECONDS = 7 * 24 * 60 * 60; // default, aligns with dispute deadline
import { Dispute } from "../../types/contract";
import { freshnessService } from "../../services/freshnessService";
import { applyCacheHeaders, CC_NO_STORE } from "../../middleware/cache-headers";
import { parsePaginationParams, PaginationError, applyPagination } from "../../utils/pagination";
import { disputeStore } from "../../services/disputeStore";

const ALLOWED_EVIDENCE_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
};

function sniffMagic(bytes: Buffer): string | null {
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return "application/pdf";
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

function getEvidenceDir(): string {
  const dir = path.resolve(process.cwd(), ".data", "dispute-evidence");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function isAdmin(req: Request): boolean {
  try {
    getAdminContext(req);
    return true;
  } catch {
    return false;
  }
}

function getAuthedUser(req: Request): string | null {
  try {
    return getUser(req);
  } catch {
    return null;
  }
}

function assertPartyOrAdmin(req: Request, disputeInvoiceBusiness: string, disputeInitiator: string): { ok: true; actor: string } | { ok: false; status: number; code: string; message: string } {
  if (isAdmin(req)) {
    const ctx = (req as RequestWithAdminContext).adminContext;
    return { ok: true, actor: `admin:${ctx?.role ?? "admin"}` };
  }
  const user = getAuthedUser(req);
  if (!user) return { ok: false, status: 401, code: "UNAUTHORIZED", message: "Authentication required" };
  if (user === disputeInvoiceBusiness || user === disputeInitiator) return { ok: true, actor: user };
  return { ok: false, status: 403, code: "FORBIDDEN", message: "Only the invoice business, dispute initiator, or an admin may perform this action" };
}

export const getDisputes = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const params = parsePaginationParams(req.query);
    const { id: invoice_id } = req.params as { id?: string };
    const page = disputeStore.listPage({ invoiceId: invoice_id, limit: params.limit, cursor: params.cursor });
    const { id: invoice_id } = req.params;

    const rows: Dispute[] = disputeStore.list(invoice_id);
    const page = applyPagination(rows, "created_at", params);
    const body = { data: page.data, next_cursor: page.next_cursor, has_more: page.has_more };
    applyCacheHeaders(req, res, { cacheControl: CC_NO_STORE, body });
    res.json(body);
  } catch (error) {
    if (error instanceof PaginationError) {
      return res.status(400).json({ error: { message: error.message, code: "INVALID_PAGINATION" } });
    }
    next(error);
  }
};

export const getDisputeById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const dispute = disputeStore.getById(req.params.id);
    if (!dispute) return res.status(404).json({ error: { message: "Dispute not found", code: "NOT_FOUND" } });
    const evidence = disputeStore.listEvidence(dispute.id);
    const responses = disputeStore.listResponses(dispute.id);
    const timeline = [
      { type: "dispute.created", at: dispute.created_at, actor: dispute.initiator, data: { reason: dispute.reason } },
      ...evidence.map((e) => ({ type: "evidence.uploaded", at: e.created_at, actor: e.uploader, data: { evidence_id: e.id, sha256: e.sha256, mime_type: e.mime_type, size_bytes: e.size_bytes } })),
      ...responses.map((r) => ({ type: "response.posted", at: r.created_at, actor: r.responder, data: { response_id: r.id, message: r.message } })),
    ].sort((a, b) => a.at - b.at || a.type.localeCompare(b.type));
    const body = { data: { ...dispute, evidence, responses, timeline } };
    applyCacheHeaders(req, res, { cacheControl: CC_NO_STORE, body });
    res.json(body);
  } catch (error) {
    next(error);
  }
};

export const createDispute = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const invoiceId = req.params.id;
    const invoice = invoiceStore.findInvoiceById(invoiceId);
    if (!invoice) return res.status(404).json({ error: { message: "Invoice not found", code: "NOT_FOUND" } });

    let actor: string;
    if (isAdmin(req)) {
      const ctx = (req as RequestWithAdminContext).adminContext;
      actor = `admin:${ctx?.role ?? "admin"}`;
    } else {
      const user = getAuthedUser(req);
      if (!user) return res.status(401).json({ error: { message: "Authentication required", code: "UNAUTHORIZED" } });
      if (user !== invoice.business && user !== (invoice as any).investor) {
        return res.status(403).json({ error: { message: "Only the invoice business or investor can open a dispute", code: "FORBIDDEN" } });
      }
      actor = user;
    }

    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!reason) return res.status(400).json({ error: { message: "reason is required", code: "INVALID_REQUEST" } });
    if (reason.length > 1000) return res.status(400).json({ error: { message: "reason is too long", code: "INVALID_REQUEST" } });

    const existing = disputeStore.getByInvoiceId(invoiceId);
    if (existing) return res.status(409).json({ error: { message: "A dispute already exists for this invoice", code: "DISPUTE_EXISTS" } });

    const now = Math.floor(Date.now() / 1000);
    const responseDeadline = now + RESPONSE_WINDOW_SECONDS;
    const dispute = disputeStore.create({ invoice_id: invoiceId, initiator: actor, reason, response_deadline: responseDeadline, status: "pending", source: "api" });
    return res.status(201).json({ data: dispute });
  } catch (error) {
    next(error);
  }
};

export const createDisputeResponse = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const dispute = disputeStore.getById(req.params.id);
    if (!dispute) return res.status(404).json({ error: { message: "Dispute not found", code: "NOT_FOUND" } });

    const invoice = invoiceStore.findInvoiceById(dispute.invoice_id);
    const business = invoice?.business ?? "";
    const auth = assertPartyOrAdmin(req, business, dispute.initiator);
    if (!auth.ok) return res.status(auth.status).json({ error: { message: auth.message, code: auth.code } });

    const now = Math.floor(Date.now() / 1000);
    if (now > dispute.response_deadline) {
      return res.status(409).json({ error: { message: "Dispute response deadline has passed", code: "RESPONSE_DEADLINE_PASSED" } });
    }

    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) return res.status(400).json({ error: { message: "message is required", code: "INVALID_REQUEST" } });
    if (message.length > 5000) return res.status(400).json({ error: { message: "message is too long", code: "INVALID_REQUEST" } });

    // Counterparty only (or admin). Initiator cannot respond as "counterparty" response unless admin.
    if (!isAdmin(req)) {
      const user = getAuthedUser(req)!;
      if (user === dispute.initiator) {
        return res.status(403).json({ error: { message: "Only the counterparty or an admin may respond to this dispute", code: "FORBIDDEN" } });
      }
    }

    const responseRecord = disputeStore.addResponse({ dispute_id: dispute.id, responder: auth.actor, message });
    return res.status(201).json({ data: responseRecord });
  } catch (error) {
    next(error);
  }
};

type ParsedFile = { fieldname: string; filename: string; contentType: string; buffer: Buffer };

function parseMultipart(req: Request, maxBytes: number): Promise<ParsedFile[]> {
  return new Promise((resolve, reject) => {
    const ct = String(req.headers["content-type"] || "");
    const m = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!m) return reject(Object.assign(new Error("Invalid multipart content type"), { statusCode: 400, code: "INVALID_MULTIPART" }));
    const boundary = Buffer.from(`--${m[1] || m[2]}`);
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      err ? reject(err) : resolve(extractFiles(Buffer.concat(chunks), boundary, maxBytes));
    };
    req.on("data", (chunk: Buffer) => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes + 1024 * 64) { // allow small overhead
        finish(Object.assign(new Error("Upload too large"), { statusCode: 413, code: "UPLOAD_TOO_LARGE" }));
        req.destroy();
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    req.on("end", () => finish());
    req.on("error", (e) => finish(e));
  });
}

function extractFiles(body: Buffer, boundary: Buffer, maxBytes: number): ParsedFile[] {
  const files: ParsedFile[] = [];
  const parts = splitBuffer(body, boundary);
  for (const part of parts) {
    if (part.length === 0) continue;
    if (part.startsWith(Buffer.from("--"))) continue;
    // trim leading CRLF
    let p = part;
    if (p.startsWith(Buffer.from("\r\n"))) p = p.slice(2);
    if (p.startsWith(Buffer.from("\n"))) p = p.slice(1);
    const headerEnd = p.indexOf(Buffer.from("\r\n\r\n"));
    const sep = headerEnd >= 0 ? Buffer.from("\r\n\r\n") : Buffer.from("\n\n");
    const idx = headerEnd >= 0 ? headerEnd : p.indexOf(sep);
    if (idx < 0) continue;
    const headerText = p.slice(0, idx).toString("utf8");
    let content = p.slice(idx + sep.length);
    // trim trailing CRLF
    if (content.endsWith(Buffer.from("\r\n"))) content = content.slice(0, -2);
    else if (content.endsWith(Buffer.from("\n"))) content = content.slice(0, -1);
    const nameMatch = headerText.match(/name="([^"]+)"/i);
    const filenameMatch = headerText.match(/filename="([^"]*)"/i);
    const ctMatch = headerText.match(/content-type:\s*([^\r\n;]+)/i);
    if (!filenameMatch) continue; // only files
    if (content.length > maxBytes) {
      throw Object.assign(new Error("File exceeds size limit"), { statusCode: 413, code: "UPLOAD_TOO_LARGE" });
    }
    files.push({
      fieldname: nameMatch?.[1] || "file",
      filename: filenameMatch[1] || "upload",
      contentType: (ctMatch?.[1] || "application/octet-stream").trim().toLowerCase(),
      buffer: content,
    });
  }
  return files;
}

function splitBuffer(buffer: Buffer, delimiter: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  let start = 0;
  let idx = buffer.indexOf(delimiter, start);
  while (idx >= 0) {
    parts.push(buffer.slice(start, idx));
    start = idx + delimiter.length;
    idx = buffer.indexOf(delimiter, start);
  }
  parts.push(buffer.slice(start));
  return parts;
}

export const uploadDisputeEvidence = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const dispute = disputeStore.getById(req.params.id);
    if (!dispute) return res.status(404).json({ error: { message: "Dispute not found", code: "NOT_FOUND" } });

    const invoice = invoiceStore.findInvoiceById(dispute.invoice_id);
    const business = invoice?.business ?? "";
    const auth = assertPartyOrAdmin(req, business, dispute.initiator);
    if (!auth.ok) return res.status(auth.status).json({ error: { message: auth.message, code: auth.code } });

    const existingCount = disputeStore.countEvidence(dispute.id);
    if (existingCount >= MAX_EVIDENCE_PER_DISPUTE) {
      return res.status(409).json({ error: { message: "Evidence limit reached for this dispute", code: "EVIDENCE_LIMIT_REACHED" } });
    }

    const files = await parseMultipart(req, MAX_EVIDENCE_BYTES);
    if (files.length === 0) return res.status(400).json({ error: { message: "No file uploaded", code: "INVALID_REQUEST" } });
    if (files.length > 1) return res.status(400).json({ error: { message: "Only one file may be uploaded per request", code: "INVALID_REQUEST" } });

    const file = files[0];
    if (file.buffer.length > MAX_EVIDENCE_BYTES) {
      return res.status(413).json({ error: { message: "Evidence file exceeds size limit", code: "UPLOAD_TOO_LARGE" } });
    }

    const sniffed = sniffMagic(file.buffer);
    if (!sniffed || !ALLOWED_EVIDENCE_TYPES[sniffed]) {
      return res.status(400).json({ error: { message: "Unsupported evidence file type. Allowed: PDF, PNG, JPEG", code: "INVALID_EVIDENCE_TYPE" } });
    }
    // Do not trust extension/content-type header over magic bytes.
    const mimeType = sniffed;
    const sha256 = crypto.createHash("sha256").update(file.buffer).digest("hex");
    const storageKey = `${crypto.randomUUID()}.${ALLOWED_EVIDENCE_TYPES[mimeType]}`;
    const dir = getEvidenceDir();
    const fullPath = path.join(dir, storageKey);
    fs.writeFileSync(fullPath, file.buffer);

    const evidence = disputeStore.addEvidence({
      dispute_id: dispute.id,
      uploader: auth.actor,
      file_name: path.basename(file.filename).slice(0, 255) || `evidence.${ALLOWED_EVIDENCE_TYPES[mimeType]}`,
      mime_type: mimeType,
      size_bytes: file.buffer.length,
      sha256,
      storage_key: storageKey,
    });

    return res.status(201).json({ data: evidence });
  } catch (error: any) {
    if (error?.statusCode) {
      return res.status(error.statusCode).json({ error: { message: error.message, code: error.code || "UPLOAD_ERROR" } });
    }
    next(error);
  }
};
