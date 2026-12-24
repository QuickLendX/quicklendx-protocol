use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, Bytes, BytesN, Env, Symbol,
    Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum MultisigError {
    InvalidThreshold = 1,
    NotEnoughSignatures = 2,
    DuplicateSignature = 3,
    InvalidOwnerIndex = 4,
    // Appended at the end: contracterror discriminants must stay stable.
    DuplicateOwner = 5,
    AlreadyInitialized = 6,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnerSignature {
    pub owner_index: u32,
    pub signature: BytesN<64>,
}

const OWNERS_KEY: Symbol = symbol_short!("owners");
const THRESHOLD_KEY: Symbol = symbol_short!("thresh");
const INIT_KEY: Symbol = symbol_short!("init");
const NONCE_KEY: Symbol = symbol_short!("nonce");

/// Domain separator for owner operation payloads. Binding every signature to
/// this constant plus the instance nonce keeps a signature set valid for at
/// most one `verify_op` call of this contract, and prevents signatures over
/// raw caller-supplied hashes from being replayed across calls.
const OP_DOMAIN: [u8; 32] = *b"QLX-MULTISIG-OP-V1\0\0\0\0\0\0\0\0\0\0\0\0\0\0";

/// Signed operation payload layout (72 bytes):
///   [0..32]   OP_DOMAIN
///   [32..40]  current nonce, little-endian u64
///   [40..72]  caller-supplied message hash
///
/// Owners Ed25519-sign these exact bytes. Because the nonce segment changes
/// after every successful `verify_op`, a captured signature set can never be
/// reused, and the domain segment prevents cross-protocol signature reuse.
fn build_op_payload(env: &Env, nonce: u64, message_hash: &BytesN<32>) -> BytesN<72> {
    let mut payload = [0u8; 72];
    payload[..32].copy_from_slice(&OP_DOMAIN);
    payload[32..40].copy_from_slice(&nonce.to_le_bytes());
    let hash_bytes = message_hash.to_array(env);
    payload[40..72].copy_from_slice(&hash_bytes);
    BytesN::from_array(env, &payload)
}

#[cfg(not(target_arch = "wasm32"))]
#[contract]
pub struct MultisigContract;

#[cfg(not(target_arch = "wasm32"))]
#[contractimpl]
impl MultisigContract {
    /// One-time initialization. A second call fails with `AlreadyInitialized`
    /// so the owner set and threshold can never be replaced after deployment.
    pub fn initialize(
        env: Env,
        owners: Vec<BytesN<32>>,
        threshold: u32,
    ) -> Result<(), MultisigError> {
        if env.storage().instance().has(&INIT_KEY) {
            return Err(MultisigError::AlreadyInitialized);
        }

        let n = owners.len();
        // Quorum threshold must satisfy 1 <= threshold <= N. This accepts
        // N-of-N (the usual setup for small key sets) and 1-of-1, and rejects
        // an empty owner set because no threshold can satisfy the rule.
        if threshold < 1 || threshold > n {
            return Err(MultisigError::InvalidThreshold);
        }

        // Owner keys must be distinct: duplicate entries would let one key
        // satisfy multiple quorum slots.
        for i in 0..n {
            let left = owners.get(i).ok_or(MultisigError::InvalidOwnerIndex)?;
            for j in (i + 1)..n {
                let right = owners.get(j).ok_or(MultisigError::InvalidOwnerIndex)?;
                if left == right {
                    return Err(MultisigError::DuplicateOwner);
                }
            }
        }

        env.storage().instance().set(&OWNERS_KEY, &owners);
        env.storage().instance().set(&THRESHOLD_KEY, &threshold);
        env.storage().instance().set(&NONCE_KEY, &0u64);
        // Mark initialized only after every validation passed, so a rejected
        // first attempt can still be retried with corrected inputs.
        env.storage().instance().set(&INIT_KEY, &true);

        Ok(())
    }

    /// Current operation nonce. Owners must embed this value in the payload
    /// they sign; it advances by one after every successful `verify_op`.
    pub fn get_nonce(env: Env) -> u64 {
        env.storage().instance().get(&NONCE_KEY).unwrap_or(0u64)
    }

    /// Verifies an owner signature set against the current nonce and, on
    /// success, consumes the nonce so the same signature set can never be
    /// replayed.
    pub fn verify_op(
        env: Env,
        message_hash: BytesN<32>,
        signatures: Vec<OwnerSignature>,
    ) -> Result<(), MultisigError> {
        let threshold: u32 = env
            .storage()
            .instance()
            .get(&THRESHOLD_KEY)
            .ok_or(MultisigError::InvalidThreshold)?;

        if signatures.len() < threshold {
            return Err(MultisigError::NotEnoughSignatures);
        }

        let owners: Vec<BytesN<32>> = env
            .storage()
            .instance()
            .get(&OWNERS_KEY)
            .ok_or(MultisigError::InvalidOwnerIndex)?;

        // Uninitialized contracts have no owners/threshold at all.
        if !env.storage().instance().has(&INIT_KEY) {
            return Err(MultisigError::AlreadyInitialized);
        }

        let nonce: u64 = env.storage().instance().get(&NONCE_KEY).unwrap_or(0u64);

        let payload: Bytes = build_op_payload(&env, nonce, &message_hash).into();

        let mut seen_owners = Vec::new(&env);

        for sig in signatures.iter() {
            let index = sig.owner_index;
            if index >= owners.len() {
                return Err(MultisigError::InvalidOwnerIndex);
            }
            if seen_owners.contains(index) {
                return Err(MultisigError::DuplicateSignature);
            }
            seen_owners.push_back(index);

            let public_key = owners.get(index).ok_or(MultisigError::InvalidOwnerIndex)?;
            // Cryptographically verify the signature over the nonce-bound
            // payload. A replayed set signs a stale nonce and fails here.
            env.crypto()
                .ed25519_verify(&public_key, &payload.clone(), &sig.signature);
        }

        // Consume the nonce only after every signature verified, so failed
        // attempts never burn an operation slot.
        env.storage().instance().set(&NONCE_KEY, &(nonce + 1));

        Ok(())
    }
}
