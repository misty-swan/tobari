pub mod auth;
pub mod billing;
pub mod health;
pub mod internal;
pub mod status;
pub mod tobari;

use crate::error::ApiError;

/// Fallback handler returning structured 404 JSON without echoing the unmatched path.
pub async fn not_found() -> ApiError {
    ApiError::not_found()
}
