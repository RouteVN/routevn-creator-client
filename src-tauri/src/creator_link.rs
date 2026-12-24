use tauri_plugin_opener::OpenerExt;
use url::Url;

// Creator profiles can link to any HTTPS site. Keep this separate from the
// fixed list of destinations for the rest of the app.
fn creator_url(value: &str) -> Result<Url, String> {
    Url::parse(value)
        .ok()
        .filter(|url| {
            url.scheme() == "https"
                && url.has_host()
                && url.username().is_empty()
                && url.password().is_none()
        })
        .ok_or_else(|| "Invalid creator link".to_string())
}

#[tauri::command]
pub fn open_creator_link(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Creator links require the main window".to_string());
    }
    let link = creator_url(&url)?;
    window
        .opener()
        .open_url(link.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_creator_sites_and_social_profiles() {
        for link in [
            "https://portfolio.example/art?q=one&lang=en#gallery",
            "https://social.example/@creator",
        ] {
            assert_eq!(creator_url(link).unwrap().as_str(), link);
        }
    }

    #[test]
    fn rejects_non_https_and_embedded_credentials() {
        for link in [
            "http://example.org",
            "file:///tmp/example",
            "javascript:alert(1)",
            "https://",
            "https://example.org@other.example/",
        ] {
            assert!(creator_url(link).is_err());
        }
    }
}
