import os from "os";
import path from "path";
import { promises as fs } from "fs";
import { EventValidator, RawEvent } from "../types/replay";
import { FileRawEventStore } from "../services/rawEventStore";

const validator: EventValidator = {
  validateEvent: async () => [],
  sanitizeEvent: async (event) => event,
};

function makeEvent(ledger: number, id = `event-${ledger}`): RawEvent {
  return {
    id,
    ledger,
    txHash: `tx-${id}`,
    eventIndex: 0,
    type: "InvoiceCreated",
    payload: { invoiceId: id },
    timestamp: ledger,
    complianceHold: false,
    indexedAt: new Date(ledger).toISOString(),
  };
}

describe("FileRawEventStore", () => {
  let dataDir: string;
  let stores: FileRawEventStore[];

  beforeEach(async () => {
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "raw-event-store-"));
    stores = [];
  });

  afterEach(async () => {
    await Promise.all(stores.map((store) => store.close()));
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  function createStore(maxFileSize?: number): FileRawEventStore {
    const store = new FileRawEventStore(validator, dataDir, maxFileSize);
    stores.push(store);
    return store;
  }

  it("appends after replaceEvents and reads the last event", async () => {
    const store = createStore();
    await store.storeEvents([makeEvent(1)]);
    await store.replaceEvents([makeEvent(2)]);
    await store.storeEvents([makeEvent(3)]);

    expect((await store.getAllEvents()).map((event) => event.ledger)).toEqual([2, 3]);
  });

  it("reopens another instance's stale append handle after replacement", async () => {
    const first = createStore();
    const second = createStore();
    await first.storeEvents([makeEvent(1)]);
    await second.storeEvents([makeEvent(2)]);

    await first.replaceEvents([makeEvent(3)]);
    await second.storeEvents([makeEvent(4)]);

    expect((await first.getAllEvents()).map((event) => event.ledger)).toEqual([3, 4]);
  });

  it("reads ranges and ledger bounds across rotated segments", async () => {
    const store = createStore(250);
    await store.storeEvents([makeEvent(1)]);
    await store.storeEvents([makeEvent(2)]);
    await store.storeEvents([makeEvent(3)]);

    expect((await store.getEventsByLedgerRange(2, 3)).map((event) => event.ledger)).toEqual([
      2, 3,
    ]);
    expect(await store.getLedgerBounds()).toEqual({ min: 1, max: 3 });
  });

  it("deletes matching events from all segments and refreshes append state", async () => {
    const store = createStore(250);
    const writer = createStore(250);
    await store.storeEvents([makeEvent(1)]);
    await store.storeEvents([makeEvent(2)]);
    await store.storeEvents([makeEvent(3)]);
    await writer.storeEvents([makeEvent(0)]);

    expect(await store.deleteEventsByLedgerRange(2, 2)).toBe(1);
    await writer.storeEvents([makeEvent(4)]);

    expect((await store.getAllEvents()).map((event) => event.ledger)).toEqual([0, 1, 3, 4]);
    expect(await store.getLedgerBounds()).toEqual({ min: 0, max: 4 });
  });

  it("compacts rotated files on rollback and does not duplicate retained events", async () => {
    const store = createStore(250);
    const writer = createStore(250);
    await store.storeEvents([makeEvent(1)]);
    await store.storeEvents([makeEvent(2)]);
    await store.storeEvents([makeEvent(3)]);
    await writer.storeEvents([makeEvent(4)]);

    await store.rollbackTo(2);
    expect(await fs.readdir(dataDir)).toEqual(
      expect.arrayContaining(["events.jsonl", "replay-cursor.json"]),
    );
    expect((await fs.readdir(dataDir)).filter((file) => file.startsWith("events-"))).toHaveLength(
      0,
    );

    await writer.storeEvents([makeEvent(2, "event-2-after-rollback")]);
    const events = await store.getAllEvents();
    expect(events.map((event) => event.id)).toEqual([
      "event-1",
      "event-2",
      "event-2-after-rollback",
    ]);
  });

  it("sorts range results before applying the limit", async () => {
    const store = createStore();
    await store.storeEvents([makeEvent(9)]);
    await store.storeEvents([makeEvent(1)]);
    await store.storeEvents([makeEvent(5)]);
    await store.storeEvents([makeEvent(3)]);

    expect((await store.getEventsByLedgerRange(0, 10, 2)).map((event) => event.ledger)).toEqual([
      1, 3,
    ]);
  });

  it("bounds its seen-id cache and checks disk after an id is evicted", async () => {
    const store = createStore();
    const events = Array.from({ length: 10_001 }, (_, index) =>
      makeEvent(index, `event-${index}`),
    );
    await store.replaceEvents(events);

    const seenIds = (store as unknown as { seenIds: Map<string, true> }).seenIds;
    expect(seenIds.size).toBeLessThan(events.length);
    expect(await store.hasEventId("event-0")).toBe(true);
    expect(seenIds.size).toBeLessThan(events.length);
  });
});
