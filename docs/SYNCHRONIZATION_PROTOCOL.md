# Synchronization implementation

## Local queue

New sales, purchase invoices, invoice collections, supplier payments and service saves append an event within the same SQLite transaction as the business record. Each event has a UUID, a local sequence, an entity ID, an event type, a schema version, and a JSON payload. A failed transaction leaves neither a business record nor an event. Reads and failed requests never increase the queue.

The desktop assigns a UUID to a save request. The store stores the matching input fingerprint and result in the same transaction. An identical retry returns the original committed result. A different request body with the same ID is rejected. Existing documents are not enqueued retrospectively.

The desktop shows the pending event count in Cloud backup. Snapshot backup pairing is independent. This implementation has no live event transport and does not acknowledge events to the cloud.

## Next implementation phase

Implement branch-scoped device registration, transactional cloud inbox and bounded push/pull with acknowledgements. Serialize currency-affecting changes per branch in an ordered log whose cursor is assigned under a locked branch stream row. Test concurrent transactions, lost acknowledgements, and restore/replay before enabling any history transfer. Reconcile branch stock and payments and define entity-level ownership before accepting remote financial mutations.
