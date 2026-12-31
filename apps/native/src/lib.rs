mod db;
mod key;

use base64::{Engine, prelude::BASE64_STANDARD as STANDARD};
use db::Db;
use std::sync::Mutex;
use tauri::{
    Manager, State,
    ipc::{InvokeBody, Request, Response},
};

type Store<'a> = State<'a, Mutex<Db>>;
type Answer<T> = Result<T, String>;

fn text(error: impl ToString) -> String {
    error.to_string()
}

/// Runs one database call. A panic elsewhere can't have left the connection half changed, because
/// every write is a transaction.
fn with<T, E: ToString>(store: &Store, call: impl FnOnce(&mut Db) -> Result<T, E>) -> Answer<T> {
    let mut db = store
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    call(&mut db).map_err(text)
}

/// Sealed records are never empty, so an empty answer means there is none.
fn found(record: Option<Vec<u8>>) -> Response {
    Response::new(record.unwrap_or_default())
}

#[tauri::command(async)]
fn store_key(store: Store) -> Answer<Response> {
    with(&store, |db| key::load(db)).map(Response::new)
}
#[tauri::command(async)]
fn store_get(store: Store, name: &str) -> Answer<Response> {
    with(&store, |db| db.get(name)).map(found)
}
#[tauri::command(async)]
fn store_names(store: Store, prefix: &str) -> Answer<Vec<String>> {
    with(&store, |db| db.names(prefix))
}
#[tauri::command(async)]
fn store_write(store: Store, request: Request) -> Answer<()> {
    match request.body() {
        InvokeBody::Raw(frame) => with(&store, |db| db.write(frame)),
        // Android can't pass bytes from a page to an app.
        InvokeBody::Json(body) => {
            let encoded = body["frame"].as_str().ok_or("Expected a frame")?;
            let frame = STANDARD.decode(encoded).map_err(text)?;
            with(&store, |db| db.write(&frame))
        }
    }
}
#[tauri::command(async)]
fn store_message(store: Store, id: &str) -> Answer<Response> {
    with(&store, |db| db.message(id)).map(found)
}
#[tauri::command(async)]
fn store_messages(
    store: Store,
    conversation: &str,
    before: Option<f64>,
    limit: Option<i64>,
) -> Answer<Response> {
    with(&store, |db| db.messages(conversation, before, limit)).map(Response::new)
}
#[tauri::command(async)]
fn store_all_messages(store: Store) -> Answer<Response> {
    with(&store, |db| db.all_messages()).map(Response::new)
}
#[tauri::command(async)]
fn store_clear(store: Store) -> Answer<()> {
    with(&store, |db| db.clear())
}
#[tauri::command(async)]
fn store_size(store: Store) -> Answer<i64> {
    with(&store, |db| db.size())
}

#[cfg(desktop)]
fn show(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn show_window(app: tauri::AppHandle) {
    #[cfg(desktop)]
    show(&app);
    #[cfg(mobile)]
    let _ = app;
}

/// Closing the window leaves Whispr in the tray, where it keeps receiving messages.
#[cfg(desktop)]
fn tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::{
        menu::{Menu, MenuItem},
        tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    };
    let open = MenuItem::with_id(app, "open", "Open Whispr", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().expect("bundled").clone())
        .tooltip("Whispr")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => app.exit(0),
            _ => show(app),
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Has to come first. Two copies would advance the same encryption keys.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        });
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let folder = app.path().app_data_dir()?;
            std::fs::create_dir_all(&folder)?;
            app.manage(Mutex::new(Db::open(&folder.join("whispr.db"))?));
            #[cfg(desktop)]
            tray(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            store_key,
            store_get,
            store_names,
            store_write,
            store_message,
            store_messages,
            store_all_messages,
            store_clear,
            store_size,
            show_window
        ])
        .run(tauri::generate_context!())
        .expect("Whispr couldn't start");
}
