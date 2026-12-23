import { createHmac } from "crypto";
import { config } from "../config";
import { SnapshotScheduler } from "../services/snapshotService";

describe("SnapshotScheduler HMAC secret", () => {
  const investor = "GABC123";
  const derivedStore = {
    clearDerivedTables: async () => undefined,
    getStateHash: async () => "state-hash",
    beginTransaction: async () => undefined,
    commitTransaction: async () => undefined,
    rollbackTransaction: async () => undefined,
    listInvoices: async () => [{ id: "invoice-1", investor }],
  };

  afterEach(() => {
    SnapshotScheduler.getInstance(derivedStore).clearForTests();
  });

  it("uses the validated config secret when capturing a snapshot", async () => {
    const scheduler = SnapshotScheduler.getInstance(derivedStore);

    const snapshot = await scheduler.captureNow(1);

    expect(snapshot.tables.invoices[0].investor).toBe(
      createHmac("sha256", config.SNAPSHOT_HMAC_SECRET).update(investor).digest("hex"),
    );
  });

  it("produces different PII pseudonyms for a different secret", async () => {
    const firstScheduler = SnapshotScheduler.getInstance(derivedStore, {
      hmacSecret: "first-test-snapshot-hmac-secret-32",
    });
    const firstSnapshot = await firstScheduler.captureNow(1);
    firstScheduler.clearForTests();

    const secondScheduler = SnapshotScheduler.getInstance(derivedStore, {
      hmacSecret: "second-test-snapshot-hmac-secret-32",
    });
    const secondSnapshot = await secondScheduler.captureNow(1);

    expect(secondSnapshot.tables.invoices[0].investor).not.toBe(
      firstSnapshot.tables.invoices[0].investor,
    );
  });
});
