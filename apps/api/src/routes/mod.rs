pub mod health;

use crate::error::ApiError;

/// Fallback handler returning structured 404 JSON without echoing the unmatched path.
pub async fn not_found() -> ApiError {
    ApiError::not_found()
}
