import supertest from "supertest";
import app from "../app";

describe("Cursor pagination endpoints", () => {
  it.each(["0", "101"])(
    "returns VALIDATION_ERROR for limit=%s on all list endpoints",
    async (limit) => {
      const endpoints = [
        "/api/v1/invoices",
        "/api/v1/bids?invoice_id=0xdead",
        "/api/v1/settlements",
      ];

      for (const endpoint of endpoints) {
        const separator = endpoint.includes("?") ? "&" : "?";
        const res = await supertest(app).get(`${endpoint}${separator}limit=${limit}`);
        expect(res.status).toBe(400);
        expect(res.body).toHaveProperty("error");
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
      }
    }
  );

  it("returns 400 for tampered cursor on invoices", async () => {
    const res = await supertest(app).get("/api/v1/invoices?cursor=not-a-valid-cursor!@#");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_PAGINATION");
  });

  it("returns has_more=false on last page for bids when small dataset", async () => {
    const res = await supertest(app).get("/api/v1/bids?invoice_id=0xdead&limit=50");
    expect(res.status).toBe(200);
    expect(res.body.has_more).toBe(false);
  });
});
