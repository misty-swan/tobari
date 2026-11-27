use std::{fmt, io::Cursor, time::Duration};

use bytes::Bytes;
use image::{
    DynamicImage, ExtendedColorType, ImageFormat, ImageReader, Limits, Rgb, RgbImage,
    codecs::jpeg::JpegEncoder, imageops::FilterType,
};
use tokio::sync::Semaphore;
use zeroize::Zeroizing;

use crate::{
    error::ApiError,
    llm::types::{RelationshipInput, Stance},
};

pub const MAX_UPLOAD_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_IMAGE_EDGE_PX: u32 = 1280;
pub const JPEG_QUALITY: u8 = 82;

const MAX_DECODE_DIM: u32 = 8_192;
const MAX_DECODE_ALLOC_BYTES: u64 = 64 * 1024 * 1024;
const MAX_CONCURRENT_IMAGE_DECODES: usize = 4;
const IMAGE_SEMAPHORE_WAIT: Duration = Duration::from_secs(5);

static IMAGE_DECODE_SEMAPHORE: Semaphore = Semaphore::const_new(MAX_CONCURRENT_IMAGE_DECODES);

/// In-memory preprocessed JPEG image (EXIF-stripped, max 1280px edge, quality 82%).
#[derive(Clone)]
pub struct PreparedImage {
    pub jpeg_bytes: Zeroizing<Vec<u8>>,
    pub width: u32,
    pub height: u32,
}

impl fmt::Debug for PreparedImage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PreparedImage")
            .field("byte_len", &self.jpeg_bytes.len())
            .field("width", &self.width)
            .field("height", &self.height)
            .finish()
    }
}

/// Shared in-memory request input passed via `Arc<PreparedInput>` to parallel LLM tasks.
#[derive(Clone)]
pub struct PreparedInput {
    pub image: Option<PreparedImage>,
    pub text: Option<Zeroizing<String>>,
    pub relationship: RelationshipInput,
    pub stance: Stance,
}

impl fmt::Debug for PreparedInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PreparedInput")
            .field("has_image", &self.image.is_some())
            .field("has_text", &self.text.is_some())
            .field("relationship", &self.relationship)
            .field("stance", &self.stance)
            .finish()
    }
}

/// Validate, decode, resize, flatten alpha, and JPEG-encode an uploaded image in memory.
///
/// Runs CPU-intensive decoding/encoding inside `tokio::task::spawn_blocking` so the async
/// runtime is never stalled, strips all EXIF metadata, and never writes to disk (`/tmp`).
pub async fn prepare_image(
    raw_bytes: Bytes,
    declared_content_type: Option<&str>,
) -> Result<PreparedImage, ApiError> {
    if raw_bytes.is_empty() {
        return Err(ApiError::invalid_image("画像データが空です。"));
    }
    if raw_bytes.len() > MAX_UPLOAD_BYTES {
        return Err(ApiError::payload_too_large(
            "画像サイズが上限（10MB）を超えています。",
        ));
    }

    if let Some(raw_ct) = declared_content_type {
        let mime = raw_ct
            .split(';')
            .next()
            .unwrap_or(raw_ct)
            .trim()
            .to_ascii_lowercase();
        if !mime.is_empty()
            && !matches!(
                mime.as_str(),
                "image/png"
                    | "image/jpeg"
                    | "image/jpg"
                    | "image/webp"
                    | "application/octet-stream"
            )
        {
            return Err(ApiError::invalid_image(
                "対応している画像形式は PNG / JPEG / WebP のみです。",
            ));
        }
    }

    let _permit = tokio::time::timeout(IMAGE_SEMAPHORE_WAIT, IMAGE_DECODE_SEMAPHORE.acquire())
        .await
        .map_err(|_| {
            ApiError::rate_limited(
                "画像処理が混み合っています。少し時間をおいてからお試しください。",
            )
        })?
        .map_err(|_| ApiError::internal_error("画像処理の同時実行制御に失敗しました。"))?;

    tokio::task::spawn_blocking(move || process_image_blocking(raw_bytes))
        .await
        .map_err(|_| ApiError::internal_error("画像処理タスクが異常終了しました。"))?
}

fn process_image_blocking(raw_bytes: Bytes) -> Result<PreparedImage, ApiError> {
    let format = image::guess_format(&raw_bytes).map_err(|_| {
        ApiError::invalid_image("画像形式を判別できませんでした（PNG / JPEG / WebP のみ対応）。")
    })?;

    if !matches!(
        format,
        ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP
    ) {
        return Err(ApiError::invalid_image(
            "対応している画像形式は PNG / JPEG / WebP のみです。",
        ));
    }

    let mut reader = ImageReader::with_format(Cursor::new(raw_bytes.as_ref()), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DECODE_DIM);
    limits.max_image_height = Some(MAX_DECODE_DIM);
    limits.max_alloc = Some(MAX_DECODE_ALLOC_BYTES);
    reader.limits(limits);

    let decoded = reader.decode().map_err(|_| {
        ApiError::invalid_image("画像を読み込めませんでした。別の画像をお試しください。")
    })?;

    let resized = if decoded.width() > MAX_IMAGE_EDGE_PX || decoded.height() > MAX_IMAGE_EDGE_PX {
        decoded.resize(MAX_IMAGE_EDGE_PX, MAX_IMAGE_EDGE_PX, FilterType::Lanczos3)
    } else {
        decoded
    };

    let rgb = flatten_to_white_rgb(&resized);
    let (width, height) = rgb.dimensions();

    let mut encoded = Vec::new();
    JpegEncoder::new_with_quality(&mut encoded, JPEG_QUALITY)
        .encode(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
        .map_err(|_| ApiError::invalid_image("画像の変換に失敗しました。"))?;

    Ok(PreparedImage {
        jpeg_bytes: Zeroizing::new(encoded),
        width,
        height,
    })
}

fn flatten_to_white_rgb(img: &DynamicImage) -> RgbImage {
    if !img.color().has_alpha() {
        return img.to_rgb8();
    }

    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut rgb = RgbImage::new(w, h);
    for (x, y, px) in rgba.enumerate_pixels() {
        let [r, g, b, a] = px.0;
        let alpha = u16::from(a);
        let inv = 255u16 - alpha;
        let out_r = ((u16::from(r) * alpha + 255u16 * inv + 127) / 255) as u8;
        let out_g = ((u16::from(g) * alpha + 255u16 * inv + 127) / 255) as u8;
        let out_b = ((u16::from(b) * alpha + 255u16 * inv + 127) / 255) as u8;
        rgb.put_pixel(x, y, Rgb([out_r, out_g, out_b]));
    }
    rgb
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};

    #[tokio::test]
    async fn resizes_large_rgba_png_to_1280px_jpeg_without_exif() {
        let img = ImageBuffer::from_fn(2560, 1600, |x, _y| {
            if x < 1280 {
                Rgba([20, 40, 80, 255])
            } else {
                Rgba([200, 100, 50, 128])
            }
        });
        let dyn_img = DynamicImage::ImageRgba8(img);
        let mut png_bytes = Vec::new();
        dyn_img
            .write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
            .expect("encode png");

        let prepared = prepare_image(Bytes::from(png_bytes), Some("image/png"))
            .await
            .expect("prepare png");
        assert_eq!(prepared.width, 1280);
        assert_eq!(prepared.height, 800);
        assert_eq!(
            image::guess_format(&prepared.jpeg_bytes).expect("jpeg"),
            ImageFormat::Jpeg
        );
        // Ensure no APP1 EXIF marker (FF E1) exists in re-encoded JPEG
        assert!(!prepared.jpeg_bytes.windows(2).any(|w| w == [0xFF, 0xE1]));
    }

    #[tokio::test]
    async fn strips_injected_exif_app1_segment_from_jpeg() {
        let rgb = RgbImage::from_pixel(640, 480, Rgb([100, 150, 200]));
        let mut base_jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut base_jpeg, 90)
            .encode(rgb.as_raw(), 640, 480, ExtendedColorType::Rgb8)
            .expect("encode base jpeg");

        // Inject synthetic EXIF APP1 segment right after SOI (FF D8)
        let mut with_exif = Vec::new();
        with_exif.extend_from_slice(&base_jpeg[..2]);
        let exif_payload = b"Exif\0\0GPSLatitudeSecret";
        let seg_len = (exif_payload.len() + 2) as u16;
        with_exif.extend_from_slice(&[0xFF, 0xE1]);
        with_exif.extend_from_slice(&seg_len.to_be_bytes());
        with_exif.extend_from_slice(exif_payload);
        with_exif.extend_from_slice(&base_jpeg[2..]);

        let prepared = prepare_image(Bytes::from(with_exif), Some("image/jpeg"))
            .await
            .expect("prepare jpeg");
        assert_eq!(prepared.width, 640);
        assert_eq!(prepared.height, 480);
        assert!(!prepared.jpeg_bytes.windows(2).any(|w| w == [0xFF, 0xE1]));
        assert!(
            !prepared
                .jpeg_bytes
                .windows(b"GPSLatitudeSecret".len())
                .any(|w| w == b"GPSLatitudeSecret")
        );
    }

    #[tokio::test]
    async fn rejects_unsupported_image_formats_and_corrupt_bytes() {
        let err = prepare_image(Bytes::from_static(b"not an image"), Some("image/png"))
            .await
            .expect_err("corrupt bytes must fail");
        assert_eq!(err.code(), "INVALID_IMAGE");

        let gif_err = prepare_image(
            Bytes::from_static(b"GIF89a\x01\x00\x01\x00"),
            Some("image/gif"),
        )
        .await
        .expect_err("gif must fail");
        assert_eq!(gif_err.code(), "INVALID_IMAGE");
    }
}
