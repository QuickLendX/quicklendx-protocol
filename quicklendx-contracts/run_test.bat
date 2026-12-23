@echo off
cd C:\Users\HP\drips\work\quicklendx-protocol\quicklendx-contracts
cargo test --lib --features legacy-tests test_default 2>&1 | findstr /r /c:"^test .* ok\|^test .* FAILED\|^running\|^error\[