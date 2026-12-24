/**
 * In-process pub/sub bus with a bounded ring-buffer for SSE resume.
 *
 * Design:
 *  - Every published event is assigned a monotonically increasing uint64 id
 *    (represented as a number; safe up to 2^53 for JS).
 *  - The last MAX_BUFFER_SIZE events are kept in a fixed-size circular buffer.
 *  - Subscribers provide a topic filter and an optional `lastEventId` for
 *    replay. If `lastEventId` is supplied and is still in the buffer, missed
 *    events are delivered synchronously before live ones.
 *  - The bus is intentionally in-process only (no Redis, no DB). A single
 *    Node process hosts all SSE connections, which is the correct assumption
 *    for this single-process backend.
 */

export type SseEventType =
  | "bid.placed"
  | "bid.withdrawn"
  | "invoice.funded"
  | "invoice.settled"
  | "dispute.updated";

export interface BusEvent {
  /** Monotonically increasing, assigned at publish time. */
  id: number;
  type: SseEventType;
  /** The invoice id (or "*" for marketplace-wide events). */
  topic: string;
  /** The user/address that "owns" this event (for auth filtering). */
  owner: string;
  /** Public payload (PII already stripped by the caller). */
  data: Record<string, unknown>;
  publishedAt: number; // Date.now()
}

export type Subscriber = (event: BusEvent) => void;

/** How many events to keep for Last-Event-ID resume. */
export const MAX_BUFFER_SIZE = 500;

class EventBus {
  private _counter = 0;
  private _buffer: BusEvent[] = [];
  private _subscribers = new Map<symbol, Subscriber>();

  /** Publish a new event. Returns the assigned event id. */
  publish(
    type: SseEventType,
    topic: string,
    owner: string,
    data: Record<string, unknown>,
  ): number {
    const id = ++this._counter;
    const event: BusEvent = { id, type, topic, owner, data, publishedAt: Date.now() };

    // Ring buffer: evict the oldest when full.
    if (this._buffer.length >= MAX_BUFFER_SIZE) {
      this._buffer.shift();
    }
    this._buffer.push(event);

    // Fan-out to live subscribers.
    for (const cb of this._subscribers.values()) {
      try {
        cb(event);
      } catch {
        // A throwing subscriber must not break other subscribers.
      }
    }

    return id;
  }

  /**
   * Subscribe to new events. Returns a cleanup function.
   *
   * If `lastEventId` is supplied, events newer than that id that are still
   * in the buffer are replayed immediately (synchronously) before the
   * subscriber starts receiving live events.
   */
  subscribe(cb: Subscriber, lastEventId?: number): () => void {
    const key = Symbol();
    this._subscribers.set(key, cb);

    // Replay missed events from the buffer.
    if (lastEventId !== undefined) {
      for (const ev of this._buffer) {
        if (ev.id > lastEventId) {
          try {
            cb(ev);
          } catch {
            // Errors in replay delivery must not abort subscription setup.
          }
        }
      }
    }

    return () => {
      this._subscribers.delete(key);
    };
  }

  /**
   * Return buffered events newer than `afterId`, in ascending id order.
   * Used for Last-Event-ID replay on reconnect.
   */
  replayFrom(afterId: number): BusEvent[] {
    return this._buffer.filter((e) => e.id > afterId);
  }

  /** Current high-water mark (last assigned id). */
  get lastId(): number {
    return this._counter;
  }

  /** Number of live subscribers. */
  get subscriberCount(): number {
    return this._subscribers.size;
  }

  /** Number of events in the replay buffer. */
  get bufferSize(): number {
    return this._buffer.length;
  }

  /** Reset for testing only. */
  _reset(): void {
    this._counter = 0;
    this._buffer = [];
    this._subscribers.clear();
  }
}

export const eventBus = new EventBus();
