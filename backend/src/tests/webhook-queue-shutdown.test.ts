import path from "path";
import fs from "fs";
import crypto from "crypto";

const testDbDir = path.resolve(__dirname, "../../.data");
const testDbPath = path.join(testDbDir, `test-webhook-shutdown-${crypto.randomUUID()}.db`);
process.env.DATABASE_PATH = testDbPath;

import { getDatabase, closeDatabase } from "../lib/database";
import { webhookDeliveryRepo } from "../services/webhookDeliveryRepo";
import { WebhookQueueService } from "../services/webhookQueueService";

describe("WebhookQueueService shutdown persistence", () => {
  let webhookQueueService: WebhookQueueService;

  beforeAll(() => {
    closeDatabase();
    fs.mkdirSync(testDbDir, { recursive: true });
    const conn = getDatabase();
    conn.exec(`
      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        payload TEXT NOT NULL,
        subscriber_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        enqueued_at TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 5,
        next_retry_at TEXT,
        last_error TEXT,
        last_attempt_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  });

  afterAll(() => {
    closeDatabase();
    if (fs.existsSync(testDbPath)) {
      fs.unlinkSync(testDbPath);
    }
  });

  beforeEach(() => {
    const db = getDatabase();
    db.exec("DELETE FROM webhook_deliveries");
    webhookQueueService = new WebhookQueueService();
  });

  it("leaves all 3 enqueued rows pending with attempt_count unchanged after flush()", () => {
    webhookQueueService.enqueue("invoice.created", { id: 1 });
    webhookQueueService.enqueue("invoice.settled", { id: 2 });
    webhookQueueService.enqueue("bid.placed", { id: 3 });

    const snapshot = webhookQueueService.flush();
    expect(snapshot).toHaveLength(3);

    const pending = webhookDeliveryRepo.getPending();
    expect(pending).toHaveLength(3);
    for (const row of pending) {
      expect(row.status).toBe("pending");
      expect(row.attemptCount).toBe(0);
    }
  });

  it("requeues processing rows back to pending via requeueInFlight()", () => {
    const evt = webhookQueueService.enqueue("invoice.created", { id: 99 });
    const db = getDatabase();
    db.prepare("UPDATE webhook_deliveries SET status = 'processing' WHERE id = ?").run(evt.id);

    expect(webhookDeliveryRepo.getPending()).toHaveLength(0);

    const requeued = webhookQueueService.requeueInFlight();
    expect(requeued).toBe(1);

    const pending = webhookDeliveryRepo.getPending();
    expect(pending).toHaveLength(1);
    expect(pending[0].id).toBe(evt.id);
    expect(pending[0].status).toBe("pending");
  });
});
