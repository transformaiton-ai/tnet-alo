//! alo-agent: the long-lived Windows agent behind Alo.
//!
//! The Alo app (Electron) starts this program and talks to it over stdin and
//! stdout, one JSON object per line. The agent keeps a Freefall session with
//! the brain open, runs tasks, and hands every confirmation to the person
//! (the app shows Alo's Yes and No sign) instead of denying it.
//!
//! In (stdin):
//!   {"cmd":"apps","apps":[{"name":"Outlook","id":"<AppUserModelID>"}]}
//!   {"cmd":"task","text":"...","mode":"dry-run|drive|background","app":"notepad"|null}
//!   {"cmd":"confirm","id":"...","approved":true}
//!   {"cmd":"stop"}          the red Stop, "Alo, stop" or the menu
//!   {"cmd":"ping"} | {"cmd":"quit"}
//! Out (stdout):
//!   {"ev":"ready"} {"ev":"session",...} {"ev":"label",...} {"ev":"say",...}
//!   {"ev":"task",...} {"ev":"confirm",...} {"ev":"result",...}
//!   {"ev":"stopped",...} {"ev":"error",...} {"ev":"log",...} {"ev":"pong"}
//!
//! `--fake` runs the fake backends on any OS: nothing is captured or touched.

use std::cell::RefCell;
use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::rc::Rc;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use freefall_client_core::backend::Backends;
use freefall_client_core::fakes;
use freefall_client_core::privacy::{CaptureScope, TargetBinding, private_display};
use freefall_client_core::protocol::{BrainEvent, DEFAULT_BRAIN_URL, Mode};
use freefall_client_core::safety::{ConfirmPolicy, UserEvent};
use freefall_client_core::session::{Client, ClientConfig};
use freefall_client_core::transport::WsTransport;
use serde_json::{Value, json};

type Apps = Rc<RefCell<HashMap<String, String>>>;
type Events = Rc<RefCell<Vec<UserEvent>>>;

fn emit(v: Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{v}");
    let _ = out.flush();
}

fn mode_of(s: &str) -> Option<Mode> {
    match s {
        "dry-run" | "watch" => Some(Mode::DryRun),
        "drive" | "do-it" => Some(Mode::Drive),
        "background" | "quiet" => Some(Mode::Background),
        "guide" | "show-me" => Some(Mode::Guide),
        _ => None,
    }
}

/// Normalise an app name the way the brain writes it: "Outlook", "outlook.exe".
fn key(name: &str) -> String {
    name.trim().trim_matches('"').trim_end_matches(".exe").to_lowercase()
}

fn is_link(name: &str) -> bool {
    let n = name.trim().to_lowercase();
    n.starts_with("https://") || n.starts_with("http://") || n.starts_with("mailto:")
}

/// What `open "..."` does outside dry-run: a web page or mail draft in the
/// default app, or an app Alo found in the Start menu. Nothing else runs:
/// no paths, no commands.
fn opener(apps: Apps, fake: bool) -> impl FnMut(&str) -> Result<Value, String> {
    move |name: &str| {
        let target = if is_link(name) {
            name.trim().to_string()
        } else {
            let apps = apps.borrow();
            let id = apps
                .get(&key(name))
                .or_else(|| apps.iter().find(|(k, _)| k.contains(&key(name))).map(|(_, v)| v))
                .ok_or_else(|| format!("unknown_app: {name} is not in the Start menu"))?;
            format!("shell:AppsFolder\\{id}")
        };
        if target.chars().any(|c| c.is_control()) {
            return Err("bad_command: bad open target".into());
        }
        if !fake {
            std::process::Command::new("explorer.exe")
                .arg(&target)
                .spawn()
                .map_err(|e| format!("open failed: {e}"))?;
        }
        Ok(json!({ "via": "alo-open", "opened": name }))
    }
}

struct Wanted {
    mode: Mode,
    app: Option<String>,
}

struct Agent {
    brain: String,
    fake: bool,
    apps: Apps,
    events: Events,
    client: Option<Client<WsTransport>>,
    key: Option<(Mode, Option<String>)>,
    active: bool,
    last_frame: Instant,
    seen_results: usize,
    /// A fresh (nonce, proof) from the app, used once for the next session.
    owner: Option<(String, String)>,
}

impl Agent {
    fn backends(&self, target: Option<TargetBinding>, mode: Mode) -> Result<Backends, String> {
        if self.fake {
            return Ok(fakes::backends(target).0);
        }
        real_backends(target, mode)
    }

    fn target(&self, app: &str) -> Result<TargetBinding, String> {
        if self.fake {
            return Ok(freefall_client_core::runner::FAKE_TARGET);
        }
        find_target(app)
    }

    /// A session for this mode and app, reusing the open one when it fits.
    fn session(&mut self, w: &Wanted) -> Result<(), String> {
        let k = (w.mode, w.app.clone());
        let fits = self.key.as_ref() == Some(&k) && self.client.as_ref().is_some_and(|c| !c.stopped());
        if fits {
            return Ok(());
        }
        self.client = None;
        let target = w.app.as_deref().map(|a| self.target(a)).transpose()?;
        let backends = self.backends(target, w.mode)?;
        let mut cfg = ClientConfig::new(freefall_windows::CLIENT_NAME);
        cfg.platform = Some("windows".into());
        cfg.mode = w.mode;
        cfg.confirm = ConfirmPolicy::Ask;
        // The person allowed Alo to use the mouse and keyboard in onboarding;
        // the app sends drive only after that.
        cfg.drive_consent = w.mode == Mode::Drive;
        cfg.owner = self.owner.take();
        if let (Some(name), Some(binding)) = (&w.app, target) {
            let displays = backends.capture.displays();
            let display = match displays.as_slice() {
                [] => return Err("no display".into()),
                [only] => only.id,
                _ => private_display(binding, &displays, &backends.capture.windows())
                    .ok_or_else(|| format!("no visible window of {name} on any display"))?,
            };
            cfg.scope = CaptureScope::Private {
                display,
                binding,
                name: name.clone(),
            };
        }
        let t = WsTransport::connect(&self.brain, Duration::from_secs(5))?;
        let mut c = Client::new(cfg, t, backends);
        let events = self.events.clone();
        c.set_user_monitor(Box::new(move || std::mem::take(&mut *events.borrow_mut())));
        c.set_opener(Box::new(opener(self.apps.clone(), self.fake)));
        let created = c.start(Duration::from_secs(10))?;
        emit(json!({"ev":"session","session":created.session,"brain":created.brain,
            "provider":created.provider,"mode":w.mode.as_str(),"app":w.app}));
        self.client = Some(c);
        self.key = Some(k);
        self.seen_results = 0;
        Ok(())
    }

    fn task(&mut self, text: &str, w: Wanted) -> Result<(), String> {
        if text.trim().is_empty() {
            return Err("empty task".into());
        }
        self.session(&w)?;
        let c = self.client.as_mut().ok_or("no session")?;
        c.capture_once()?;
        c.send_text(text)?;
        self.active = true;
        self.last_frame = Instant::now();
        Ok(())
    }

    fn stop(&mut self) {
        if let Some(c) = self.client.as_mut() {
            let _ = c.stop_now();
        }
        self.active = false;
        emit(json!({"ev":"stopped","why":"stop"}));
    }

    fn flush(&mut self) {
        let Some(c) = self.client.as_mut() else { return };
        for r in c.take_confirms() {
            emit(json!({"ev":"confirm","id":r.confirm_id,"summary":r.summary,"countdown_s":r.countdown_s}));
        }
        for r in c.results.iter().skip(self.seen_results) {
            emit(json!({"ev":"result","cmd":r.cmd_id,"ok":r.ok,"error":r.error}));
        }
        self.seen_results = c.results.len();
        for line in c.log.drain(..) {
            emit(json!({"ev":"log","line":line}));
        }
        c.said.clear();
        c.labels.clear();
    }

    fn tick(&mut self) -> Result<(), String> {
        let Some(c) = self.client.as_mut() else {
            std::thread::sleep(Duration::from_millis(100));
            return Ok(());
        };
        c.poll_user()?;
        if c.stopped() {
            self.flush();
            self.client = None;
            self.active = false;
            emit(json!({"ev":"stopped","why":"esc"}));
            return Ok(());
        }
        let event = c.pump(Duration::from_millis(100))?;
        match &event {
            Some(BrainEvent::Label(l)) => emit(json!({"ev":"label","label":l.label,"detail":l.detail})),
            Some(BrainEvent::Say(s)) => emit(json!({"ev":"say","text":s.text})),
            Some(BrainEvent::Error(e)) => emit(json!({"ev":"error","code":e.code,"message":e.message})),
            Some(BrainEvent::TaskUpdated(t)) => {
                emit(json!({"ev":"task","state":t.state,"title":t.title}));
                if matches!(t.state.as_str(), "done" | "stopped") {
                    self.active = false;
                }
            }
            _ => {}
        }
        self.flush();
        if self.active && self.last_frame.elapsed() >= Duration::from_secs(1) {
            if let Some(c) = self.client.as_mut() {
                c.capture_once()?;
            }
            self.last_frame = Instant::now();
        }
        Ok(())
    }

    fn handle(&mut self, v: Value) -> Result<bool, String> {
        let cmd = v.get("cmd").and_then(Value::as_str).unwrap_or_default();
        match cmd {
            "ping" => emit(json!({"ev":"pong"})),
            "quit" => return Ok(false),
            "apps" => {
                let mut map = self.apps.borrow_mut();
                map.clear();
                for a in v.get("apps").and_then(Value::as_array).into_iter().flatten() {
                    if let (Some(n), Some(id)) = (a.get("name").and_then(Value::as_str), a.get("id").and_then(Value::as_str)) {
                        map.insert(key(n), id.to_string());
                    }
                }
                emit(json!({"ev":"apps","count":map.len()}));
            }
            "task" => {
                if let Some(o) = v.get("owner") {
                    let nonce = o.get("nonce").and_then(Value::as_str);
                    let proof = o.get("proof").and_then(Value::as_str);
                    if let (Some(n), Some(p)) = (nonce, proof) {
                        self.owner = Some((n.to_string(), p.to_string()));
                    }
                }
                let text = v.get("text").and_then(Value::as_str).unwrap_or_default().to_string();
                let mode = v.get("mode").and_then(Value::as_str).and_then(mode_of).unwrap_or(Mode::DryRun);
                let app = v.get("app").and_then(Value::as_str).map(str::to_string).filter(|a| !a.is_empty());
                if mode == Mode::Background && app.is_none() {
                    return Err("background mode needs an app".into());
                }
                self.task(&text, Wanted { mode, app })?;
                emit(json!({"ev":"accepted","text":text}));
            }
            "confirm" => {
                let id = v.get("id").and_then(Value::as_str).unwrap_or_default();
                let approved = v.get("approved").and_then(Value::as_bool).unwrap_or(false);
                if let Some(c) = self.client.as_mut() {
                    c.answer_confirm(id, approved)?;
                }
            }
            "stop" => self.stop(),
            other => return Err(format!("unknown cmd {other}")),
        }
        Ok(true)
    }
}

#[cfg(windows)]
fn real_backends(target: Option<TargetBinding>, mode: Mode) -> Result<Backends, String> {
    freefall_windows::win::backends(target, mode == Mode::Background)
}
#[cfg(not(windows))]
fn real_backends(_: Option<TargetBinding>, _: Mode) -> Result<Backends, String> {
    Err("the real Windows backends run on Windows only; use --fake here".into())
}
#[cfg(windows)]
fn find_target(app: &str) -> Result<TargetBinding, String> {
    freefall_windows::win::find_target(app)
}
#[cfg(not(windows))]
fn find_target(_: &str) -> Result<TargetBinding, String> {
    Err("Windows only".into())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let fake = args.iter().any(|a| a == "--fake");
    let brain = args
        .windows(2)
        .find(|w| w[0] == "--brain")
        .map(|w| w[1].clone())
        .unwrap_or_else(|| DEFAULT_BRAIN_URL.to_string());

    let events: Events = Rc::new(RefCell::new(Vec::new()));
    // The hooks live for the whole agent: Esc twice works in every session.
    #[cfg(windows)]
    let _monitor = if fake {
        None
    } else {
        if let Err(e) = freefall_windows::win::init() {
            emit(json!({"ev":"fatal","message":e}));
            return;
        }
        match freefall_windows::win::monitor::Monitor::start() {
            Ok(m) => Some(m),
            Err(e) => {
                emit(json!({"ev":"fatal","message":format!("input hooks: {e}")}));
                return;
            }
        }
    };

    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(l) = line else { break };
            if tx.send(l).is_err() {
                break;
            }
        }
    });

    let mut agent = Agent {
        brain,
        fake,
        apps: Rc::new(RefCell::new(HashMap::new())),
        events: events.clone(),
        client: None,
        key: None,
        active: false,
        last_frame: Instant::now(),
        seen_results: 0,
        owner: None,
    };
    emit(json!({"ev":"ready","fake":fake,"version":env!("CARGO_PKG_VERSION")}));
    loop {
        #[cfg(windows)]
        if let Some(m) = &_monitor {
            events.borrow_mut().extend(m.drain());
        }
        loop {
            match rx.try_recv() {
                Ok(line) => {
                    if line.trim().is_empty() {
                        continue;
                    }
                    match serde_json::from_str::<Value>(&line) {
                        Ok(v) => match agent.handle(v) {
                            Ok(true) => {}
                            Ok(false) => return,
                            Err(e) => emit(json!({"ev":"error","code":"agent","message":e})),
                        },
                        Err(e) => emit(json!({"ev":"error","code":"bad_json","message":e.to_string()})),
                    }
                }
                Err(mpsc::TryRecvError::Empty) => break,
                Err(mpsc::TryRecvError::Disconnected) => return, // the app closed
            }
        }
        if let Err(e) = agent.tick() {
            emit(json!({"ev":"error","code":"session","message":e}));
            agent.client = None;
            agent.active = false;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_and_keys() {
        assert_eq!(mode_of("watch"), Some(Mode::DryRun));
        assert_eq!(mode_of("drive"), Some(Mode::Drive));
        assert_eq!(mode_of("nonsense"), None);
        assert_eq!(key(" \"Outlook.exe\" "), "outlook");
        assert!(is_link("https://example.com"));
        assert!(!is_link("C:\\Windows\\system32\\cmd.exe"));
    }

    #[test]
    fn open_only_runs_known_apps_and_links() {
        let apps: Apps = Rc::new(RefCell::new(HashMap::new()));
        apps.borrow_mut().insert("blender".into(), "BlenderFoundation.Blender".into());
        let mut open = opener(apps, true);
        assert!(open("Blender").is_ok());
        assert!(open("https://transformaiton.net").is_ok());
        assert!(open("C:\\Windows\\System32\\cmd.exe").is_err());
        assert!(open("powershell").is_err());
    }
}
