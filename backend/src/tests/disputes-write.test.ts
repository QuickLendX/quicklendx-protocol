jest.mock("../lib/database", () => {
  const rows: any[] = [];
  const stmt = { run: jest.fn(() => ({ changes: 1 })), get: jest.fn(() => undefined), all: jest.fn(() => []) };
  return {
    getDatabase: () => ({ prepare: () => stmt }),
    getPreparedStatement: () => stmt,
  };
});

import { createDispute, createDisputeResponse, uploadDisputeEvidence, getDisputeById } from "../controllers/v1/disputes";
import { disputeStore } from "../services/disputeStore";
import { invoiceStore } from "../services/invoiceStore";

function mockRes() {
  const res: any = {};
  res.statusCode = 200;
  res.status = jest.fn((c: number) => { res.statusCode = c; return res; });
  res.json = jest.fn((b: any) => { res.body = b; return res; });
  res.setHeader = jest.fn();
  res.getHeader = jest.fn();
  return res;
}

describe("disputes write API", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  test("a stranger cannot open a dispute", async () => {
    jest.spyOn(invoiceStore, "findInvoiceById").mockReturnValue({ id: "inv1", business: "GBIZ", investor: "GINV" } as any);
    jest.spyOn(disputeStore, "getByInvoiceId").mockReturnValue(undefined);
    const req: any = { params: { id: "inv1" }, body: { reason: "late" }, header: (n: string) => n.toLowerCase() === "authorization" ? "Bearer GSTRANGER" : undefined, headers: {} };
    const res = mockRes();
    await createDispute(req, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(403);
  });

  test("a spoofed extension is rejected (magic bytes checked)", async () => {
    jest.spyOn(disputeStore, "getById").mockReturnValue({ id: "d1", invoice_id: "inv1", initiator: "GINV", response_deadline: Math.floor(Date.now()/1000)+1000 } as any);
    jest.spyOn(invoiceStore, "findInvoiceById").mockReturnValue({ id: "inv1", business: "GBIZ", investor: "GINV" } as any);
    jest.spyOn(disputeStore, "countEvidence").mockReturnValue(0);
    // fake "png" extension but actually plain text bytes
    const boundary = "----testboundary";
    const body = Buffer.from(
      `------testboundary\r\nContent-Disposition: form-data; name="file"; filename="proof.png"\r\nContent-Type: image/png\r\n\r\nNOT_A_REAL_PNG\r\n------testboundary--\r\n`
    );
    const { PassThrough } = await import("stream");
    const req: any = new PassThrough();
    req.headers = { "content-type": `multipart/form-data; boundary=----testboundary` };
    req.params = { id: "d1" };
    req.header = (n: string) => n.toLowerCase() === "authorization" ? "Bearer GBIZ" : undefined;
    process.nextTick(() => { req.end(body); });
    const res = mockRes();
    await uploadDisputeEvidence(req, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.body.error.code).toBe("INVALID_EVIDENCE_TYPE");
  });

  test("an oversized file is rejected", async () => {
    jest.spyOn(disputeStore, "getById").mockReturnValue({ id: "d1", invoice_id: "inv1", initiator: "GINV", response_deadline: Math.floor(Date.now()/1000)+1000 } as any);
    jest.spyOn(invoiceStore, "findInvoiceById").mockReturnValue({ id: "inv1", business: "GBIZ", investor: "GINV" } as any);
    jest.spyOn(disputeStore, "countEvidence").mockReturnValue(0);
    const big = Buffer.alloc(5 * 1024 * 1024 + 10, 0xff); // over 5MB and bad type
    const boundary = "----testboundary";
    const prefix = Buffer.from(`------testboundary\r\nContent-Disposition: form-data; name="file"; filename="big.pdf"\r\nContent-Type: application/pdf\r\n\r\n`);
    const suffix = Buffer.from(`\r\n------testboundary--\r\n`);
    const body = Buffer.concat([prefix, big, suffix]);
    const { PassThrough } = await import("stream");
    const req: any = new PassThrough();
    req.headers = { "content-type": `multipart/form-data; boundary=----testboundary` };
    req.params = { id: "d1" };
    req.header = (n: string) => n.toLowerCase() === "authorization" ? "Bearer GBIZ" : undefined;
    process.nextTick(() => { req.end(body); });
    const res = mockRes();
    await uploadDisputeEvidence(req, res, jest.fn());
    expect([400,413]).toContain(res.statusCode);
  });

  test("a late response gets 409", async () => {
    jest.spyOn(disputeStore, "getById").mockReturnValue({ id: "d1", invoice_id: "inv1", initiator: "GINV", response_deadline: Math.floor(Date.now()/1000) - 10 } as any);
    jest.spyOn(invoiceStore, "findInvoiceById").mockReturnValue({ id: "inv1", business: "GBIZ", investor: "GINV" } as any);
    const req: any = { params: { id: "d1" }, body: { message: "too late" }, header: (n: string) => n.toLowerCase() === "authorization" ? "Bearer GBIZ" : undefined, headers: {} };
    const res = mockRes();
    await createDisputeResponse(req, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(409);
  });

  test("GET timeline order is correct", async () => {
    jest.spyOn(disputeStore, "getById").mockReturnValue({ id: "d1", invoice_id: "inv1", initiator: "GINV", reason: "r", status: "pending", response_deadline: 200, created_at: 100, updated_at: 100 } as any);
    jest.spyOn(disputeStore, "listEvidence").mockReturnValue([{ id: "e1", dispute_id: "d1", uploader: "GBIZ", sha256: "abc", mime_type: "application/pdf", size_bytes: 10, created_at: 120 } as any]);
    jest.spyOn(disputeStore, "listResponses").mockReturnValue([{ id: "r1", dispute_id: "d1", responder: "GBIZ", message: "ok", created_at: 110 } as any]);
    const req: any = { params: { id: "d1" }, headers: {}, get: () => undefined };
    const res = mockRes();
    await getDisputeById(req, res, jest.fn());
    expect(res.statusCode).toBe(200);
    const timeline = res.body.data.timeline;
    expect(timeline.map((t: any) => t.type)).toEqual(["dispute.created", "response.posted", "evidence.uploaded"]);
  });
});
