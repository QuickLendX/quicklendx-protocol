# Pull Request: Fix Derived Table Store Issues

## Summary
This PR addresses three bugs in the `derivedTableStore.ts` file and adds comprehensive tests.

### Changes Made

#### 1. Fixed backup location in `FileSystemDerivedTableStore.beginTransaction` (line 256)
- **Problem**: Backup was created inside the data directory (`path.join(this.dataDir, '.transaction-backup-...')`), which meant `clearDerivedTables()` would delete it via `fs.rm(this.dataDir, { recursive: true })`.
- **Fix**: Moved backup to a sibling directory (`${this.dataDir}.txn-backup-${timestamp}`) so it survives `clearDerivedTables()`.

#### 2. Fixed `upsertRecord` semantics (line 388-430)
- **Problem**: `upsertRecord` only appended records via `appendFile`, never actually replacing existing records by id.
- **Fix**: Now reads existing records, finds a record with matching `id` and replaces it, or appends if new/no id.

#### 3. Fixed `getStateHash` hashing in both stores (lines 49, 243)
- **Problem**: Both `InMemoryDerivedTableStore.getStateHash` and `FileSystemDerivedTableStore.getStateHash` used `JSON.stringify(state, Object.keys(state).sort())` which doesn't recursively sort keys, causing non-deterministic hashes.
- **Fix**: Both now use `hashCanonical(state)` from the new `canonicalJson` utility, which recursively sorts keys at every nesting level and handles BigInt as strings.

#### 4. Added `canonicalJson` helper (new file: `backend/src/utils/canonicalJson.ts`)
- Recursively sorts keys at all nesting levels
- Handles BigInt values by converting to string
- Produces deterministic JSON output regardless of object key order

#### 5. Added tests (new file: `backend/src/tests/derived-table-store.test.ts`)
- **FileSystemDerivedTableStore tests**:
  - `rollback restores the pre-transaction state` - verifies rollback restores 2 records after transaction with 3
  - `upsertRecord replaces rather than appends` - verifies same-id upsert replaces and count stays 1
  - `state hash changes when any row value changes` - verifies hash differs after value change
  - `state hash remains same when key order changes` - verifies canonical JSON handles key ordering
  - `backup is stored in sibling directory and not deleted by clearDerivedTables` - verifies backup location

- **InMemoryDerivedTableStore tests**:
  - `getStateHash changes when row values change` - verifies hash changes on value mutation
  - `getStateHash is stable despite key order changes` - verifies deterministic hashing

## Verification
```
cd backend
# Run the new test suite
npm test -- src/tests/derived-table-store.test.ts
# Expected: all pass
```

## Checklist
- [x] Backup moved to sibling directory (not inside data dir)
- [x] `upsertRecord` replaces by id instead of appending
- [x] Both `getStateHash` implementations use `canonicalJson` for deterministic hashing
- [x] `canonicalJson` helper created with recursive key sorting and BigInt support
- [x] Tests added covering all fixed behaviors
- [x] Branch created and pushed: `fix/derived-table-store-issues`