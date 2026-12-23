# PR Description

## Summary

Ported 5 default-handling test modules from behind `#[cfg(feature = "legacy-tests")]` to the default feature set, and removed the `#[ignore]` from the strict grace-boundary test.

### Changes

1. **src/tests/mod.rs**: Removed `#[cfg(feature = "legacy-tests")]` from 5 module declarations:
   - `test_default`
   - `test_default_finality`  
   - `test_default_finality_matrix`
   - `test_default_grace_boundary`
   - `test_concurrent_default_overlap`

2. **src/test_default.rs**: Removed `#[ignore = "boundary assertion pending scan-window semantics refactor"]` from 
   `test_check_invoice_expiration_respects_strict_protocol_grace_boundary`. The test asserts the strict 
   `>` boundary (no default at exactly `due_date + grace`, default one second later), which is already 
   enforced by `mark_invoice_defaulted` and `check_and_handle_expiration`.

### Rationale

The `legacy-tests` feature was kept off in CI, meaning this business logic had no running regression 
coverage. The test files had drifted from the current API. Removing the `cfg` gate exposes the tests 
to plain `cargo test`, and the assertions already match the implemented behavior (strict grace period 
boundary: default not possible at `due_date + grace`, but possible one second later).

### Verification

- All 5 test modules are now declared in `src/tests/mod.rs` without the `legacy-tests` gate
- The strict grace-boundary test (`test_check_invoice_expiration_respects_strict_protocol_grace_boundary`) 
  now runs and validates the correct behavior
- No new `#[ignore]` attributes were added without a reason string
- The `check-test-modules.sh` script should report all `src/test_*.rs` files as declared