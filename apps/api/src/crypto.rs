use std::fmt::Write as _;

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, KeyInit, Mac};
use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::error::ApiError;

type HmacSha256 = Hmac<Sha256>;

const ENCRYPTED_PREFIX: &str = "v1:";
const AES_KEY_DOMAIN: &[u8] = b"tobari:aes256gcm:apple-refresh-token:v1";
const EMAIL_HASH_DOMAIN: &[u8] = b"tobari:email-hash:v1";

/// Generate `byte_len` cryptographically secure random bytes encoded as URL-safe Base64 (no pad).
pub fn generate_random_token(byte_len: usize) -> Result<String, ApiError> {
    let rng = SystemRandom::new();
    let mut bytes = vec![0u8; byte_len];
    rng.fill(&mut bytes)
        .map_err(|_| ApiError::internal_error("乱数生成に失敗しました。"))?;
    Ok(URL_SAFE_NO_PAD.encode(&bytes))
}

/// Compute lowercase hex-encoded SHA-256 digest (used for `token_hash`).
pub fn sha256_hex(input: &str) -> String {
    let digest = Sha256::digest(input.as_bytes());
    bytes_to_hex(&digest)
}

/// Compute stable server-salted HMAC-SHA256 digest of a normalized email address.
pub fn hmac_email_hash(secret: &str, normalized_email: &str) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC-SHA256 accepts any key length");
    mac.update(EMAIL_HASH_DOMAIN);
    mac.update(normalized_email.trim().to_ascii_lowercase().as_bytes());
    let digest = mac.finalize().into_bytes();
    bytes_to_hex(&digest)
}

/// Encrypt a sensitive secret (e.g. Apple refresh token) using AES-256-GCM.
pub fn encrypt_secret(key_material: &str, plaintext: &str) -> Result<String, ApiError> {
    let key_bytes = derive_aes256_key(key_material);
    let unbound = UnboundKey::new(&AES_256_GCM, &key_bytes)
        .map_err(|_| ApiError::internal_error("暗号化鍵の初期化に失敗しました。"))?;
    let key = LessSafeKey::new(unbound);

    let rng = SystemRandom::new();
    let mut nonce_bytes = [0u8; NONCE_LEN];
    rng.fill(&mut nonce_bytes)
        .map_err(|_| ApiError::internal_error("暗号化ノンスの生成に失敗しました。"))?;

    let nonce = Nonce::assume_unique_for_key(nonce_bytes);
    let mut in_out = plaintext.as_bytes().to_vec();
    key.seal_in_place_append_tag(nonce, Aad::empty(), &mut in_out)
        .map_err(|_| ApiError::internal_error("データの暗号化に失敗しました。"))?;

    let mut combined = Vec::with_capacity(NONCE_LEN + in_out.len());
    combined.extend_from_slice(&nonce_bytes);
    combined.extend_from_slice(&in_out);

    Ok(format!(
        "{ENCRYPTED_PREFIX}{}",
        URL_SAFE_NO_PAD.encode(&combined)
    ))
}

/// Decrypt an AES-256-GCM secret produced by [`encrypt_secret`].
pub fn decrypt_secret(key_material: &str, encoded: &str) -> Result<Zeroizing<String>, ApiError> {
    let payload_b64 = encoded
        .strip_prefix(ENCRYPTED_PREFIX)
        .ok_or_else(|| ApiError::internal_error("暗号化データの形式が不正です。"))?;
    let mut combined = URL_SAFE_NO_PAD
        .decode(payload_b64)
        .map_err(|_| ApiError::internal_error("暗号化データの復号に失敗しました。"))?;
    if combined.len() <= NONCE_LEN {
        return Err(ApiError::internal_error("暗号化データが破損しています。"));
    }

    let (nonce_slice, ciphertext) = combined.split_at_mut(NONCE_LEN);
    let mut nonce_bytes = [0u8; NONCE_LEN];
    nonce_bytes.copy_from_slice(nonce_slice);

    let key_bytes = derive_aes256_key(key_material);
    let unbound = UnboundKey::new(&AES_256_GCM, &key_bytes)
        .map_err(|_| ApiError::internal_error("復号鍵の初期化に失敗しました。"))?;
    let key = LessSafeKey::new(unbound);

    let plaintext = key
        .open_in_place(
            Nonce::assume_unique_for_key(nonce_bytes),
            Aad::empty(),
            ciphertext,
        )
        .map_err(|_| ApiError::internal_error("暗号化トークンの検証・復号に失敗しました。"))?;

    let text = String::from_utf8(plaintext.to_vec())
        .map_err(|_| ApiError::internal_error("復号データの文字コードが不正です。"))?;
    Ok(Zeroizing::new(text))
}

fn derive_aes256_key(key_material: &str) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(key_material.as_bytes())
        .expect("HMAC-SHA256 accepts any key length");
    mac.update(AES_KEY_DOMAIN);
    let digest = mac.finalize().into_bytes();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

fn bytes_to_hex(bytes: &[u8]) -> String {
    let mut hex = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aes256_gcm_round_trip_and_tamper_detection() {
        let key = "test-secret-material-32-bytes-long!!";
        let secret = "rt_apple_sensitive_refresh_token_12345";

        let encrypted = encrypt_secret(key, secret).expect("encrypt");
        assert!(encrypted.starts_with("v1:"));
        assert!(!encrypted.contains(secret));

        let decrypted = decrypt_secret(key, &encrypted).expect("decrypt");
        assert_eq!(decrypted.as_str(), secret);

        // Wrong key fails
        assert!(decrypt_secret("wrong-key-material", &encrypted).is_err());

        // Tampered payload fails
        let mut tampered = encrypted.clone();
        let last = tampered.pop().unwrap();
        tampered.push(if last == 'A' { 'B' } else { 'A' });
        assert!(decrypt_secret(key, &tampered).is_err());
    }

    #[test]
    fn random_token_and_email_hash_properties() {
        let slug = generate_random_token(18).expect("slug");
        assert_eq!(slug.len(), 24);
        assert!(
            slug.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        );

        let h1 = hmac_email_hash("secret", "User@Example.COM");
        let h2 = hmac_email_hash("secret", " user@example.com ");
        assert_eq!(h1, h2);
        assert_eq!(h1.len(), 64);
        assert!(!h1.contains("example"));
    }
}
