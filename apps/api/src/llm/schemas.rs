use std::sync::OnceLock;

use serde_json::Value;

const FILTER_SCHEMA_RAW: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tobari-docs/schemas/gemini_filter_response.schema.json"
));
const REPLY_SCHEMA_RAW: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tobari-docs/schemas/gemini_reply_response.schema.json"
));
const COMBINED_SCHEMA_RAW: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tobari-docs/schemas/gemini_combined_response.schema.json"
));
const REFINE_SCHEMA_RAW: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tobari-docs/schemas/gemini_refine_response.schema.json"
));

static FILTER_SCHEMA: OnceLock<Value> = OnceLock::new();
static REPLY_SCHEMA: OnceLock<Value> = OnceLock::new();
static COMBINED_SCHEMA: OnceLock<Value> = OnceLock::new();
static REFINE_SCHEMA: OnceLock<Value> = OnceLock::new();

fn parse_gemini_json_schema(raw: &str, name: &str) -> Value {
    let mut val: Value = serde_json::from_str(raw)
        .unwrap_or_else(|err| panic!("embedded schema {name} must be valid JSON: {err}"));
    if let Some(obj) = val.as_object_mut() {
        obj.remove("$schema");
    }
    val
}

pub fn filter_response_schema() -> &'static Value {
    FILTER_SCHEMA
        .get_or_init(|| parse_gemini_json_schema(FILTER_SCHEMA_RAW, "gemini_filter_response"))
}

pub fn reply_response_schema() -> &'static Value {
    REPLY_SCHEMA.get_or_init(|| parse_gemini_json_schema(REPLY_SCHEMA_RAW, "gemini_reply_response"))
}

pub fn combined_response_schema() -> &'static Value {
    COMBINED_SCHEMA
        .get_or_init(|| parse_gemini_json_schema(COMBINED_SCHEMA_RAW, "gemini_combined_response"))
}

pub fn refine_response_schema() -> &'static Value {
    REFINE_SCHEMA
        .get_or_init(|| parse_gemini_json_schema(REFINE_SCHEMA_RAW, "gemini_refine_response"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embeds_all_four_schemas_without_top_level_dollar_schema() {
        for schema in [
            filter_response_schema(),
            reply_response_schema(),
            combined_response_schema(),
            refine_response_schema(),
        ] {
            let obj = schema.as_object().expect("schema must be a JSON object");
            assert!(!obj.contains_key("$schema"));
            assert!(obj.contains_key("properties"));
            assert!(obj.contains_key("required"));
        }
    }
}
