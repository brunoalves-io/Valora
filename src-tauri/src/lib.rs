use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::path::Path;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::UpdaterExt;
use url::Url;

#[cfg(target_os = "windows")]
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateCheckResult {
    enabled: bool,
    current_version: String,
    available: bool,
    version: Option<String>,
}

fn updater_config() -> Option<(&'static str, &'static str)> {
    let pubkey = option_env!("VALORA_UPDATER_PUBLIC_KEY")
        .unwrap_or("")
        .trim();
    let endpoint = option_env!("VALORA_UPDATER_ENDPOINT").unwrap_or("").trim();

    valid_updater_config(pubkey, endpoint).then_some((pubkey, endpoint))
}

fn valid_updater_config(pubkey: &str, endpoint: &str) -> bool {
    // Match the updater's public-key format; never enable a malformed trust key.
    let valid_key = STANDARD
        .decode(pubkey)
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .and_then(|text| minisign_verify::PublicKey::decode(&text).ok())
        .is_some();
    valid_key && updater_endpoint(endpoint).is_ok()
}

fn updater_endpoint(value: &str) -> Result<Url, String> {
    let url = value
        .parse::<Url>()
        .map_err(|_| "O endereço de atualização do Valora é inválido.".to_string())?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(
            "O endereço de atualização do Valora exige HTTPS sem credenciais na URL.".to_string(),
        );
    }
    Ok(url)
}

#[cfg(test)]
mod updater_tests {
    use super::*;

    // Public test vector from minisign-verify/Tauri, never a production trust key.
    fn test_public_key() -> String {
        STANDARD.encode("untrusted comment: minisign public key E7620F1842B4E81F\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3")
    }

    #[test]
    fn missing_or_malformed_configuration_is_disabled() {
        assert!(!valid_updater_config("", ""));
        assert!(!valid_updater_config(
            "invalid",
            "https://example.com/latest.json"
        ));
        assert!(!valid_updater_config(
            &STANDARD.encode("invalid"),
            "https://example.com/latest.json"
        ));
        assert!(!valid_updater_config(&test_public_key(), ""));
    }

    #[test]
    fn insecure_or_malformed_endpoints_are_disabled() {
        for endpoint in [
            "not a URL",
            "http://example.com/latest.json",
            "file:///latest.json",
            "https://user:password@example.com/latest.json",
        ] {
            assert!(!valid_updater_config(&test_public_key(), endpoint));
        }
    }

    #[test]
    fn valid_signed_update_configuration_is_enabled() {
        assert!(valid_updater_config(
            &test_public_key(),
            "https://example.com/latest.json"
        ));
    }
}

#[tauri::command]
async fn check_for_update(app: tauri::AppHandle) -> Result<UpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();

    let Some((pubkey, endpoint)) = updater_config() else {
        return Ok(UpdateCheckResult {
            enabled: false,
            current_version,
            available: false,
            version: None,
        });
    };

    let updater = app
        .updater_builder()
        .pubkey(pubkey)
        .endpoints(vec![updater_endpoint(endpoint)?])
        .map_err(|error| format!("Não foi possível configurar as atualizações: {error}"))?
        .build()
        .map_err(|error| format!("Não foi possível iniciar o atualizador: {error}"))?;

    let update = updater
        .check()
        .await
        .map_err(|error| format!("Não foi possível verificar atualizações: {error}"))?;

    Ok(UpdateCheckResult {
        enabled: true,
        current_version,
        available: update.is_some(),
        version: update.map(|item| item.version.to_string()),
    })
}

#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
    let Some((pubkey, endpoint)) = updater_config() else {
        return Err(
            "As atualizações automáticas ainda não estão ativadas nesta versão.".to_string(),
        );
    };

    let updater = app
        .updater_builder()
        .pubkey(pubkey)
        .endpoints(vec![updater_endpoint(endpoint)?])
        .map_err(|error| format!("Não foi possível configurar as atualizações: {error}"))?
        .build()
        .map_err(|error| format!("Não foi possível iniciar o atualizador: {error}"))?;

    let Some(update) = updater
        .check()
        .await
        .map_err(|error| format!("Não foi possível verificar a atualização: {error}"))?
    else {
        return Err("Nenhuma atualização está disponível agora.".to_string());
    };

    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|error| format!("Não foi possível instalar a atualização: {error}"))?;

    Ok(())
}

#[tauri::command]
async fn save_attachment_file(
    app: tauri::AppHandle,
    url: String,
    file_name: String,
) -> Result<Option<String>, String> {
    let parsed_url =
        Url::parse(&url).map_err(|_| "O endereço temporário do anexo é inválido.".to_string())?;

    let host = parsed_url.host_str().unwrap_or_default();
    let is_local = matches!(host, "localhost" | "127.0.0.1");

    if parsed_url.scheme() != "https" && !(parsed_url.scheme() == "http" && is_local) {
        return Err("O download do anexo exige uma conexão segura.".to_string());
    }

    if !parsed_url
        .path()
        .contains("/storage/v1/object/sign/transaction-attachments/")
    {
        return Err(
            "O endereço recebido não pertence ao armazenamento de anexos do Valora.".to_string(),
        );
    }

    let safe_name = Path::new(&file_name)
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.trim().is_empty())
        .unwrap_or("anexo")
        .to_string();

    let mut dialog = app
        .dialog()
        .file()
        .set_title("Salvar anexo")
        .set_file_name(safe_name);

    if let Ok(download_dir) = app.path().download_dir() {
        dialog = dialog.set_directory(download_dir);
    }

    let Some(file_path) = dialog.blocking_save_file() else {
        return Ok(None);
    };

    let path = file_path
        .into_path()
        .map_err(|_| "Não foi possível acessar o local escolhido.".to_string())?;

    let response = reqwest::get(parsed_url)
        .await
        .map_err(|error| format!("Não foi possível baixar o anexo: {error}"))?
        .error_for_status()
        .map_err(|error| format!("O servidor recusou o download do anexo: {error}"))?;

    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("Não foi possível ler o anexo baixado: {error}"))?;

    std::fs::write(&path, &bytes)
        .map_err(|error| format!("Não foi possível salvar o arquivo no Windows: {error}"))?;

    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let parsed = Url::parse(&url)
        .map_err(|_| "O endereço de autorização bancária é inválido.".to_string())?;

    if parsed.scheme() != "https" {
        return Err("A autorização bancária só pode abrir endereços HTTPS.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32.exe")
            .arg("url.dll,FileProtocolHandler")
            .arg(parsed.as_str())
            .spawn()
            .map_err(|error| format!("Não foi possível abrir o navegador padrão: {error}"))?;

        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = parsed;
        Err("A abertura externa está disponível somente no aplicativo Windows.".to_string())
    }
}

/// The title bar follows Windows; `None` gives it back after a light or dark choice in the app.
#[tauri::command]
fn set_window_theme(
    window: tauri::WebviewWindow,
    theme: Option<tauri::Theme>,
) -> Result<(), String> {
    window.set_theme(theme).map_err(|error| error.to_string())
}

/// Whether Windows is using the dark theme for its programs.
#[cfg(target_os = "windows")]
fn windows_is_dark() -> bool {
    windows_registry::CURRENT_USER
        .open(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
        .and_then(|key| key.get_u32("AppsUseLightTheme"))
        .is_ok_and(|light| light == 0)
}

#[cfg(not(target_os = "windows"))]
fn windows_is_dark() -> bool {
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    if windows_is_dark() {
        // The dark page background of design-system.css. Without it the window is white until the page appears.
        for window in &mut context.config_mut().app.windows {
            window.background_color = Some(tauri::window::Color(15, 24, 37, 255));
        }
    }
    let mut builder = tauri::Builder::default();
    if let Some((pubkey, endpoint)) = updater_config() {
        // Supply the plugin's required Config before it is deserialized at startup.
        // Preserve any release-specific updater options supplied by the workflow.
        let config = context
            .config_mut()
            .plugins
            .0
            .entry("updater".into())
            .or_insert_with(|| serde_json::json!({}));
        if !config.is_object() {
            *config = serde_json::json!({});
        }
        config["pubkey"] = serde_json::json!(pubkey);
        config["endpoints"] = serde_json::json!([endpoint]);
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    } else {
        context.config_mut().plugins.0.remove("updater");
        eprintln!("Valora: atualizações automáticas desabilitadas; chave pública ou endpoint HTTPS ausente/inválido.");
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            check_for_update,
            install_update,
            save_attachment_file,
            open_external_url,
            set_window_theme
        ])
        .run(context)
        .expect("error while running Valora");
}
