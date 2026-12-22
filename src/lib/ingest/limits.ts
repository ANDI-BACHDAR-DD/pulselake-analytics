/** One token per event. Bursts up to the capacity are fine; sustained traffic is held to the refill rate. */
export const BUCKET_CAPACITY = 5_000;
export const REFILL_PER_SECOND = 100;
/** Per project and UTC day. */
export const DAILY_EVENTS = 25_000;
/** All projects together. The free database is 500 MB and shared with other apps. */
export const STORAGE_LIMIT_BYTES = 150 * 1024 * 1024;
/** Buffered events are written at once when this many are waiting, without waiting for the timer. */
export const FLUSH_AT_EVENTS = 500;
