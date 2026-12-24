#![cfg(test)]

use super::multisig::{MultisigContract, MultisigContractClient, MultisigError, OwnerSignature};
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{BytesN, Env, Vec};

/// Mirrors `OP_DOMAIN` in `src/multisig.rs`. Both sides must agree byte for
/// byte or signatures fail cryptographically.
const OP_DOMAIN: [u8; 32] = *b"QLX-MULTISIG-OP-V1\0\0\0\0\0\0\0\0\0\0\0\0\0\0";

fn generate_keypair(env: &Env, seed_byte: u8) -> (BytesN<32>, SigningKey) {
    let mut seed = [0u8; 32];
    seed[0] = seed_byte;
    let signing_key = SigningKey::from_bytes(&seed);
    let verifying_key = signing_key.verifying_key();
    let pubkey = BytesN::from_array(env, &verifying_key.to_bytes());
    (pubkey, signing_key)
}

/// Rebuilds the exact payload bytes the contract verifies against:
/// OP_DOMAIN || nonce (LE u64) || message hash.
fn op_payload_bytes(nonce: u64, message_hash: &BytesN<32>) -> [u8; 72] {
    let mut payload = [0u8; 72];
    payload[..32].copy_from_slice(&OP_DOMAIN);
    payload[32..40].copy_from_slice(&nonce.to_le_bytes());
    let hash_bytes: [u8; 32] = message_hash.to_array();
    payload[40..72].copy_from_slice(&hash_bytes);
    payload
}

#[test]
fn test_initialize_boundary_checks() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    // Create 3 owners (N = 3)
    let (owner0, _) = generate_keypair(&env, 1);
    let (owner1, _) = generate_keypair(&env, 2);
    let (owner2, _) = generate_keypair(&env, 3);

    let mut owners = Vec::new(&env);
    owners.push_back(owner0.clone());
    owners.push_back(owner1);
    owners.push_back(owner2);

    // Threshold range is now [1, N] inclusive, so N-of-N is accepted.

    // Lower bound: 1 (succeeds)
    let res = client.try_initialize(&owners, &1);
    assert!(res.is_ok());

    // Upper bound: N = 3 (succeeds — 3-of-3)
    let res = client.try_initialize(&owners, &3);
    assert!(res.is_ok());

    // Beyond upper bound: N + 1 = 4 (fails)
    let res = client.try_initialize(&owners, &4);
    assert_eq!(res.unwrap_err().ok(), Some(MultisigError::InvalidThreshold));

    // Below lower bound: 0 (fails)
    let res = client.try_initialize(&owners, &0);
    assert_eq!(res.unwrap_err().ok(), Some(MultisigError::InvalidThreshold));

    // Empty owner set (fails: no threshold can satisfy 1 <= t <= 0)
    let empty = Vec::new(&env);
    let res = client.try_initialize(&empty, &1);
    assert_eq!(res.unwrap_err().ok(), Some(MultisigError::InvalidThreshold));

    // Corner case: N = 1 owner with threshold = 1 (1-of-1 succeeds)
    let mut single_owner = Vec::new(&env);
    let (owner_single, _) = generate_keypair(&env, 4);
    single_owner.push_back(owner_single);

    let res = client.try_initialize(&single_owner, &1);
    assert!(res.is_ok());
}

#[test]
fn test_initialize_allows_two_of_two() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    let (pub0, _) = generate_keypair(&env, 1);
    let (pub1, _) = generate_keypair(&env, 2);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);

    // 2-of-2 is the usual small-key-set quorum and must initialize.
    let res = client.try_initialize(&owners, &2);
    assert!(res.is_ok());
}

#[test]
fn test_initialize_allows_three_of_three() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    let (pub0, _) = generate_keypair(&env, 1);
    let (pub1, _) = generate_keypair(&env, 2);
    let (pub2, _) = generate_keypair(&env, 3);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);
    owners.push_back(pub2);

    let res = client.try_initialize(&owners, &3);
    assert!(res.is_ok());
}

#[test]
fn test_initialize_rejects_duplicate_owners() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    let (pub0, _) = generate_keypair(&env, 1);
    let (pub1, _) = generate_keypair(&env, 2);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0.clone());
    owners.push_back(pub1);
    // Same key occupying two owner slots.
    owners.push_back(pub0);

    let res = client.try_initialize(&owners, &2);
    assert_eq!(res.unwrap_err().ok(), Some(MultisigError::DuplicateOwner));
}

#[test]
fn test_initialize_twice_fails_already_initialized() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    let (pub0, _) = generate_keypair(&env, 1);
    let (pub1, _) = generate_keypair(&env, 2);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);

    assert!(client.try_initialize(&owners, &2).is_ok());

    // A second initialize — even with a different owner set and threshold —
    // must not be able to replace the deployed configuration.
    let (other0, _) = generate_keypair(&env, 9);
    let (other1, _) = generate_keypair(&env, 10);
    let mut replacement = Vec::new(&env);
    replacement.push_back(other0);
    replacement.push_back(other1);

    let res = client.try_initialize(&replacement, &1);
    assert_eq!(
        res.unwrap_err().ok(),
        Some(MultisigError::AlreadyInitialized)
    );
}

#[test]
fn test_verify_op_success_and_nonce_advances() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    // Generate keys for N = 3 owners
    let (pub0, priv0) = generate_keypair(&env, 1);
    let (pub1, _priv1) = generate_keypair(&env, 2);
    let (pub2, priv2) = generate_keypair(&env, 3);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);
    owners.push_back(pub2);

    // Initialize with threshold = 2
    client.initialize(&owners, &2);

    // Fresh contract starts at nonce 0.
    assert_eq!(client.get_nonce(), 0);

    let message_hash = BytesN::from_array(&env, &[9u8; 32]);

    // Owners 0 and 2 sign the nonce-0 payload for this message hash.
    let payload0 = op_payload_bytes(0, &message_hash);
    let sig0_bytes = priv0.sign(&payload0).to_bytes();
    let sig2_bytes = priv2.sign(&payload0).to_bytes();

    let sig0 = BytesN::from_array(&env, &sig0_bytes);
    let sig2 = BytesN::from_array(&env, &sig2_bytes);

    let mut signatures = Vec::new(&env);
    signatures.push_back(OwnerSignature {
        owner_index: 0,
        signature: sig0,
    });
    signatures.push_back(OwnerSignature {
        owner_index: 2,
        signature: sig2,
    });

    // Verification should succeed and consume nonce 0.
    let res = client.try_verify_op(&message_hash, &signatures);
    assert!(res.is_ok());
    assert_eq!(client.get_nonce(), 1);

    // A different message signed for nonce 1 verifies and advances again.
    let message_hash2 = BytesN::from_array(&env, &[7u8; 32]);
    let payload1 = op_payload_bytes(1, &message_hash2);
    let sig0b_bytes = priv0.sign(&payload1).to_bytes();
    let sig2b_bytes = priv2.sign(&payload1).to_bytes();

    let mut signatures2 = Vec::new(&env);
    signatures2.push_back(OwnerSignature {
        owner_index: 0,
        signature: BytesN::from_array(&env, &sig0b_bytes),
    });
    signatures2.push_back(OwnerSignature {
        owner_index: 2,
        signature: BytesN::from_array(&env, &sig2b_bytes),
    });

    let res = client.try_verify_op(&message_hash2, &signatures2);
    assert!(res.is_ok());
    assert_eq!(client.get_nonce(), 2);
}

#[test]
#[should_panic(expected = "HostError: Error(Crypto, InvalidInput)")]
fn test_verify_op_replay_rejected() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    let (pub0, priv0) = generate_keypair(&env, 1);
    let (pub1, priv1) = generate_keypair(&env, 2);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);

    client.initialize(&owners, &2);

    let message_hash = BytesN::from_array(&env, &[9u8; 32]);

    // Both owners sign the nonce-0 payload.
    let payload = op_payload_bytes(0, &message_hash);
    let sig0_bytes = priv0.sign(&payload).to_bytes();
    let sig1_bytes = priv1.sign(&payload).to_bytes();

    let mut signatures = Vec::new(&env);
    signatures.push_back(OwnerSignature {
        owner_index: 0,
        signature: BytesN::from_array(&env, &sig0_bytes),
    });
    signatures.push_back(OwnerSignature {
        owner_index: 1,
        signature: BytesN::from_array(&env, &sig1_bytes),
    });

    // First submission succeeds and consumes nonce 0.
    assert!(client.try_verify_op(&message_hash, &signatures).is_ok());
    assert_eq!(client.get_nonce(), 1);

    // Replaying the exact same signature set now signs a stale nonce: the
    // contract verifies against nonce 1, so the payload differs and the
    // Ed25519 check fails (host crypto error).
    client.verify_op(&message_hash, &signatures);
}

#[test]
fn test_verify_op_insufficient_signatures() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    let (pub0, _priv0) = generate_keypair(&env, 1);
    let (pub1, _priv1) = generate_keypair(&env, 2);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);

    client.initialize(&owners, &1); // threshold = 1

    let message_hash = BytesN::from_array(&env, &[9u8; 32]);

    // Send 0 signatures (threshold is 1)
    let signatures = Vec::new(&env);
    let res = client.try_verify_op(&message_hash, &signatures);
    assert_eq!(
        res.unwrap_err().ok(),
        Some(MultisigError::NotEnoughSignatures)
    );

    // A failed attempt must not consume the nonce.
    assert_eq!(client.get_nonce(), 0);
}

#[test]
fn test_verify_op_duplicate_signatures() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    let (pub0, priv0) = generate_keypair(&env, 1);
    let (pub1, _priv1) = generate_keypair(&env, 2);
    let (pub2, _priv2) = generate_keypair(&env, 3);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);
    owners.push_back(pub2);

    client.initialize(&owners, &2); // threshold = 2

    let message_hash = BytesN::from_array(&env, &[9u8; 32]);

    // Owner 0 signs the nonce-0 payload twice
    let payload = op_payload_bytes(0, &message_hash);
    let sig0_bytes = priv0.sign(&payload).to_bytes();
    let sig0 = BytesN::from_array(&env, &sig0_bytes);

    let mut signatures = Vec::new(&env);
    signatures.push_back(OwnerSignature {
        owner_index: 0,
        signature: sig0.clone(),
    });
    signatures.push_back(OwnerSignature {
        owner_index: 0,
        signature: sig0,
    });

    let res = client.try_verify_op(&message_hash, &signatures);
    assert_eq!(
        res.unwrap_err().ok(),
        Some(MultisigError::DuplicateSignature)
    );
}

#[test]
fn test_verify_op_invalid_owner_index() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    let (pub0, priv0) = generate_keypair(&env, 1);
    let (pub1, _priv1) = generate_keypair(&env, 2);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);

    client.initialize(&owners, &1);

    let message_hash = BytesN::from_array(&env, &[9u8; 32]);

    let payload = op_payload_bytes(0, &message_hash);
    let sig0_bytes = priv0.sign(&payload).to_bytes();
    let sig0 = BytesN::from_array(&env, &sig0_bytes);

    // Use out-of-bounds owner index 2 (N = 2 owners)
    let mut signatures = Vec::new(&env);
    signatures.push_back(OwnerSignature {
        owner_index: 2,
        signature: sig0,
    });

    let res = client.try_verify_op(&message_hash, &signatures);
    assert_eq!(
        res.unwrap_err().ok(),
        Some(MultisigError::InvalidOwnerIndex)
    );
}

#[test]
#[should_panic(expected = "HostError: Error(Crypto, InvalidInput)")]
fn test_verify_op_invalid_signature() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    let (pub0, priv0) = generate_keypair(&env, 1);
    let (pub1, _priv1) = generate_keypair(&env, 2);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);

    client.initialize(&owners, &1);

    let message_hash = BytesN::from_array(&env, &[9u8; 32]);

    // Sign a different payload (wrong nonce segment) than the one the
    // contract will verify against.
    let wrong_payload = op_payload_bytes(5, &message_hash);
    let sig0_bytes = priv0.sign(&wrong_payload).to_bytes();
    let sig0 = BytesN::from_array(&env, &sig0_bytes);

    let mut signatures = Vec::new(&env);
    signatures.push_back(OwnerSignature {
        owner_index: 0,
        signature: sig0,
    });

    // Verification must fail cryptographically (panics with HostError)
    client.verify_op(&message_hash, &signatures);
}

#[test]
fn test_verify_op_over_quorum() {
    let env = Env::default();
    let contract_id = env.register(MultisigContract, ());
    let client = MultisigContractClient::new(&env, &contract_id);

    // Generate keys for N = 3 owners
    let (pub0, priv0) = generate_keypair(&env, 1);
    let (pub1, priv1) = generate_keypair(&env, 2);
    let (pub2, priv2) = generate_keypair(&env, 3);

    let mut owners = Vec::new(&env);
    owners.push_back(pub0);
    owners.push_back(pub1);
    owners.push_back(pub2);

    // Initialize with threshold = 2
    client.initialize(&owners, &2);

    let message_hash = BytesN::from_array(&env, &[9u8; 32]);

    // All 3 owners sign the nonce-0 payload (over quorum: 3 > threshold 2)
    let payload = op_payload_bytes(0, &message_hash);
    let sig0_bytes = priv0.sign(&payload).to_bytes();
    let sig1_bytes = priv1.sign(&payload).to_bytes();
    let sig2_bytes = priv2.sign(&payload).to_bytes();

    let mut signatures = Vec::new(&env);
    signatures.push_back(OwnerSignature {
        owner_index: 0,
        signature: BytesN::from_array(&env, &sig0_bytes),
    });
    signatures.push_back(OwnerSignature {
        owner_index: 1,
        signature: BytesN::from_array(&env, &sig1_bytes),
    });
    signatures.push_back(OwnerSignature {
        owner_index: 2,
        signature: BytesN::from_array(&env, &sig2_bytes),
    });

    // Verification should succeed even with more signatures than threshold
    let res = client.try_verify_op(&message_hash, &signatures);
    assert!(res.is_ok());
}
