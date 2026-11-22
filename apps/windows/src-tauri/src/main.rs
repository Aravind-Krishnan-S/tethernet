// Tethernet for Windows: runs the hub (Node) and Tailscale built in (the tethernet-net sidecar), lives in the tray.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_opener::OpenerExt;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct Hub {
    port: u16,
    net: Mutex<Value>,         // last state line from the sidecar
    problem: Mutex<Option<String>>,
    children: Mutex<Vec<(Child, Option<ChildStdin>)>>, // kept so they can be stopped; their stdin closing also stops them
}

fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn device_name() -> String {
    let raw = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "pc".into()).to_lowercase();
    let clean: String = raw.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    format!("tethernet-{}-a", clean.trim_matches('-'))
}

/// A random secret shared by the sidecar and the hub (and nobody else) so that only the hub can switch Tailscale accounts.
/// `RandomState` is seeded from the operating system's random source for every new instance.
fn control_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    (0..4).map(|_| {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0));
        format!("{:016x}", h.finish())
    }).collect()
}

fn free_port() -> Result<u16, String> {
    std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map(|a| a.port()).map_err(|e| e.to_string())
}

fn start(app: &AppHandle) -> Result<(), String> {
    let hub = app.state::<Hub>();
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let hub_dir: PathBuf = app.path().resource_dir().map_err(|e| e.to_string())?.join("hub");
    let exe_dir = std::env::current_exe().map_err(|e| e.to_string())?.parent().unwrap().to_path_buf();
    // Loopback ports for the sidecar, picked by the OS so nothing else on the PC can be in the way
    // (ASUS Armoury Crate, for one, listens on 7778).
    let (status_port, proxy_port) = (free_port()?, free_port()?);
    std::fs::create_dir_all(data.join("tailscale")).map_err(|e| e.to_string())?;
    let token = control_token();

    // 1. Tailscale, built in.
    let mut net = hidden(&mut Command::new(exe_dir.join("tethernet-net.exe")))
        .env("TETHER_NET_TOKEN", &token)
        .args(["-exit-with-stdin", "-hostname", &device_name(), "-state"])
        .arg(data.join("tailscale"))
        .args(["-target", &format!("http://127.0.0.1:{}", hub.port)])
        .args(["-status", &format!("127.0.0.1:{status_port}"), "-proxy", &format!("127.0.0.1:{proxy_port}")])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Couldn’t start built-in Tailscale: {e}"))?;
    let out = net.stdout.take().unwrap();
    // If the sidecar stops, show its last error line on the start page instead of waiting forever.
    let err = net.stderr.take().unwrap();
    let handle_err = app.clone();
    std::thread::spawn(move || {
        let mut last = String::new();
        for line in BufReader::new(err).lines().map_while(Result::ok) {
            if !line.trim().is_empty() { last = line; }
        }
        let v = json!({ "state": "Stopped", "error": if last.is_empty() { "Built-in Tailscale stopped.".to_string() } else { last } });
        *handle_err.state::<Hub>().net.lock().unwrap() = v.clone();
        let _ = handle_err.emit("net-state", v);
    });
    let stdin = net.stdin.take();
    let handle = app.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                *handle.state::<Hub>().net.lock().unwrap() = v.clone();
                let _ = handle.emit("net-state", v);
            }
        }
    });
    hub.children.lock().unwrap().push((net, stdin));

    // 2. The hub itself, on the Node.js bundled with the app. Its calls to other tailnet devices go through the sidecar.
    let bundled = app.path().resource_dir().map_err(|e| e.to_string())?.join("node").join("node.exe");
    let node_exe: PathBuf = if bundled.exists() { bundled } else { PathBuf::from("node") };
    // Something else on the port (an old `npm start` hub, say) would be mistaken for ours, so refuse up front.
    if std::net::TcpListener::bind(("127.0.0.1", hub.port)).is_err() {
        return Err(format!("Port {} is already in use. Stop the other Tethernet (or npm start) and reopen the app.", hub.port));
    }
    let mut node = hidden(&mut Command::new(&node_exe))
        .args(["--disable-warning=ExperimentalWarning", "server/index.js"])
        .current_dir(&hub_dir)
        .env("TETHER_PORT", hub.port.to_string())
        .env("TETHER_DATA", data.join("data"))
        .env("TETHER_TSNET_STATUS", format!("http://127.0.0.1:{status_port}/status"))
        .env("TETHER_NET_TOKEN", &token)
        .env("TETHER_EXIT_WITH_STDIN", "1")
        .env("NODE_USE_ENV_PROXY", "1")
        .env("HTTPS_PROXY", format!("http://127.0.0.1:{proxy_port}"))
        .env("NO_PROXY", "127.0.0.1,localhost,::1")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Couldn’t start the hub: {e}"))?;
    let stdin = node.stdin.take();
    hub.children.lock().unwrap().push((node, stdin));
    Ok(())
}

fn stop_all(app: &AppHandle) {
    for (mut child, stdin) in app.state::<Hub>().children.lock().unwrap().drain(..) {
        drop(stdin);
        let _ = child.kill();
    }
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[tauri::command]
fn get_state(hub: State<Hub>) -> Value {
    json!({ "net": *hub.net.lock().unwrap(), "port": hub.port, "problem": *hub.problem.lock().unwrap() })
}

/// Opens the Tailscale sign-in page that the sidecar reported (never a URL passed in from the page).
#[tauri::command]
fn open_login(app: AppHandle, hub: State<Hub>) -> Result<(), String> {
    let url = hub.net.lock().unwrap().get("authURL").and_then(|v| v.as_str()).map(String::from);
    match url {
        Some(u) if u.starts_with("https://login.tailscale.com/") => app.opener().open_url(u, None::<&str>).map_err(|e| e.to_string()),
        _ => Err("No sign-in is needed right now.".into()),
    }
}

/// Switches the window from the start page to the hub, once it answers.
#[tauri::command]
fn open_hub(app: AppHandle, hub: State<Hub>) -> Result<(), String> {
    let url = format!("http://localhost:{}/", hub.port);
    let w = app.get_webview_window("main").ok_or("no window")?;
    w.navigate(tauri::Url::parse(&url).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn main() {
    let port: u16 = std::env::var("TETHERNET_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(7781);
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--minimized"])))
        .plugin(tauri_plugin_opener::init())
        .manage(Hub { port, net: Mutex::new(json!({ "state": "Starting" })), problem: Mutex::new(None), children: Mutex::new(vec![]) })
        .invoke_handler(tauri::generate_handler![get_state, open_login, open_hub])
        .setup(|app| {
            let handle = app.handle().clone();
            // First run: start with Windows, like a hub should. The tray's "Start with Windows" turns it off.
            if let Ok(dir) = handle.path().app_data_dir() {
                let marker = dir.join("autostart-set");
                if cfg!(any()) && !marker.exists() { // trial build: never added to Windows startup
                    let _ = handle.autolaunch().enable();
                    let _ = std::fs::create_dir_all(&dir);
                    let _ = std::fs::write(&marker, "1");
                }
            }
            let started = match start(&handle) {
                Ok(()) => true,
                Err(e) => { *handle.state::<Hub>().problem.lock().unwrap() = Some(e); false }
            };

            // Tray: open, sign in, start with Windows, quit.
            let open = MenuItem::with_id(app, "open", "Open Tethernet", true, None::<&str>)?;
            let login = MenuItem::with_id(app, "login", "Sign in to Tailscale…", true, None::<&str>)?;
            let auto = CheckMenuItem::with_id(app, "autostart", "Start with Windows", true, app.autolaunch().is_enabled().unwrap_or(false), None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Tethernet", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &login, &auto, &PredefinedMenuItem::separator(app)?, &quit])?;
            let auto_item = auto.clone();
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Tethernet A Control Room")
                .menu(&menu)
                .on_menu_event(move |app, ev| match ev.id().as_ref() {
                    "open" => show(app),
                    "login" => { let _ = open_login(app.clone(), app.state::<Hub>()); }
                    "autostart" => {
                        let al = app.autolaunch();
                        let on = al.is_enabled().unwrap_or(false);
                        let _ = if on { al.disable() } else { al.enable() };
                        let _ = auto_item.set_checked(al.is_enabled().unwrap_or(false));
                    }
                    "quit" => { stop_all(app); app.exit(0); }
                    _ => {}
                })
                .build(app)?;

            if std::env::args().any(|a| a == "--minimized") {
                if let Some(w) = app.get_webview_window("main") { let _ = w.hide(); }
            }

            // Tell the start page when the hub starts answering (if it started at all; otherwise the page shows why).
            let port = handle.state::<Hub>().port;
            if started { std::thread::spawn(move || {
                for _ in 0..120 {
                    // The hub is the second child; if it has exited, it isn't coming up.
                    let exited = handle.state::<Hub>().children.lock().unwrap().get_mut(1)
                        .map(|(c, _)| matches!(c.try_wait(), Ok(Some(_)))).unwrap_or(true);
                    if exited {
                        let _ = handle.emit("hub-failed", "The hub stopped while starting. Quit Tethernet from the tray and open it again.");
                        return;
                    }
                    if std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(300)).is_ok() {
                        let _ = handle.emit("hub-ready", port);
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(500));
                }
                let _ = handle.emit("hub-failed", format!("The hub didn’t start on port {port}. Is another Tethernet (or npm start) already using it?"));
            }); }
            Ok(())
        })
        .on_window_event(|w, ev| {
            // Closing the window keeps Tethernet running in the tray.
            if let WindowEvent::CloseRequested { api, .. } = ev {
                api.prevent_close();
                let _ = w.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Tethernet");

    app.run(|app, ev| {
        if let RunEvent::Exit = ev {
            stop_all(app);
        }
    });
}
