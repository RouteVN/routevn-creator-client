//! The JSON interface of the Windows exporter for hosts that reach it through
//! a foreign-function bridge: the Android and iOS Creator apps. Responses
//! have the Android exporter's shape, `{"ok":true,"result":...}` or
//! `{"ok":false,"error":{"code":string,"message":string}}`, and no call
//! panics across the bridge.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;

use routevn_android_export::host::error_response;
use routevn_exporter::ZipExportProgressCallback;
use serde::Serialize;

use crate::{ErrorCode, ExportError, WindowsExportRequest};

#[derive(Serialize)]
struct Success<T: Serialize> {
    ok: bool,
    result: T,
}

/// Whether the template at `template_path` can be exported from, as
/// `{available, reason?}`.
pub fn capabilities(template_path: &str) -> String {
    let capabilities = catch_unwind(|| crate::host_capabilities(Path::new(template_path)));
    match capabilities {
        Ok(capabilities) => serde_json::to_string(&capabilities).ok(),
        Err(_) => None,
    }
    .unwrap_or_else(|| {
        r#"{"available":false,"reason":"The Windows exporter is unavailable."}"#.to_string()
    })
}

/// Exports a portable executable from the `WindowsExportRequest` fields.
pub fn export_portable_executable(
    request_json: &str,
    on_progress: Option<&ZipExportProgressCallback<'_>>,
) -> String {
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let request: WindowsExportRequest = serde_json::from_str(request_json)
            .map_err(|error| ExportError::invalid_request(format!("Invalid request: {error}")))?;
        crate::export_portable_executable(&request, on_progress)
    }));
    match outcome {
        Ok(Ok(result)) => {
            serde_json::to_string(&Success { ok: true, result }).unwrap_or_else(|error| {
                error_response(
                    ErrorCode::WriteFailed,
                    &format!("Failed to encode the result: {error}"),
                )
            })
        }
        Ok(Err(error)) => error_response(error.code, &error.message),
        Err(_) => error_response(
            ErrorCode::WriteFailed,
            "The Windows exporter failed unexpectedly.",
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn value(json: String) -> serde_json::Value {
        serde_json::from_str(&json).unwrap()
    }

    #[test]
    fn reports_bad_requests_with_codes() {
        let response = value(export_portable_executable("{not json", None));
        assert_eq!(response["ok"], false);
        assert_eq!(response["error"]["code"], "invalid-request");

        let response = value(export_portable_executable("{}", None));
        assert_eq!(response["error"]["code"], "invalid-request");
    }

    #[test]
    fn reports_a_missing_template_as_unavailable() {
        let temp = tempfile::tempdir().unwrap();
        let missing = temp.path().join("RouteVNPlayerTemplate.exe");
        let response = value(capabilities(missing.to_str().unwrap()));
        assert_eq!(response["available"], false);
        assert!(
            response["reason"]
                .as_str()
                .unwrap()
                .contains("Windows player template")
        );
    }
}
