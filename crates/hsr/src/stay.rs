//! Asks the process that stays (NS-1095), before anything of the repository is read, as apps/haystack/src/stay-ask.ts does for bin/hs: the same socket,
//! the same checks, the same question, and the same rule for when a process is started. Whatever is doubtful is no answer, and the command is then
//! answered or handed over as if nothing had been asked. No rule of hs is here: the process says what it answers and what it leaves.

#[cfg(not(unix))]
pub fn answered(_args: &[String]) -> Option<u8> {
    None
}

#[cfg(unix)]
pub use unix::answered;

#[cfg(unix)]
mod unix {
    use serde_json::{Map, Value, json};
    use sha2::{Digest, Sha256};
    use std::{
        env, fs,
        io::{IsTerminal, Read, Write},
        os::unix::{
            fs::{DirBuilderExt, MetadataExt},
            net::UnixStream,
            process::CommandExt,
        },
        path::{Component, Path, PathBuf},
        process::{Command, Stdio},
        time::{Duration, SystemTime},
    };

    /// Without a first byte this soon the process is at work for somebody else, and the work is sooner done here (stay-ask.ts `TAKEN_MS`).
    const TAKEN: Duration = Duration::from_millis(50);
    /// How long to wait for an answer to a question that was taken, before doing the work here.
    const PATIENCE: Duration = Duration::from_secs(1);
    /// A process is for whoever asks again within this long.
    const AGAIN: Duration = Duration::from_secs(10 * 60);
    /// The longest a socket's path may be on macOS. Past it there is nothing to connect to, and nothing to start.
    const LONGEST_PATH: usize = 103;

    fn set(name: &str) -> Option<std::ffi::OsString> {
        env::var_os(name).filter(|value| !value.is_empty())
    }

    /// stay-ask.ts `stays`. The hs-ts of a release is installed, as what bun puts in a node_modules is.
    fn stays(program: &Path) -> bool {
        match set("HAYSTACK_STAYS") {
            Some(said) => said == "1",
            None => {
                set("CI").is_none()
                    && set("GITHUB_ACTIONS").is_none()
                    && (program.file_name().is_some_and(|name| name == "hs-ts") || program.components().any(|part| part.as_os_str() == "node_modules"))
            }
        }
    }

    /// os.tmpdir() as bun says it, which is not what env::temp_dir says on a Mac. None for one that is not a plain absolute path.
    fn temporary() -> Option<PathBuf> {
        let said = ["TMPDIR", "TMP", "TEMP"].iter().find_map(|name| set(name)).unwrap_or_else(|| "/tmp".into());
        let path = PathBuf::from(said);
        (path.is_absolute() && !path.components().any(|part| part == Component::ParentDir)).then_some(path)
    }

    /// stay-ask.ts `socketOf`: named by the program that would answer, in a folder that is this user's alone.
    fn socket_of(program: &Path) -> Option<PathBuf> {
        let file = fs::metadata(program).ok()?;
        let changed = i128::from(file.mtime()) * 1_000_000_000 + i128::from(file.mtime_nsec());
        // SAFETY: geteuid has no preconditions and cannot fail.
        let uid = unsafe { libc::geteuid() };
        let folder = temporary()?.join(format!("hs-{uid}"));
        fs::DirBuilder::new().recursive(true).mode(0o700).create(&folder).ok()?;
        let held = fs::metadata(&folder).ok()?;
        if held.uid() != uid || held.mode() & 0o077 != 0 {
            return None;
        }
        let of = format!("{}\0{}\0{changed}\0{}", program.to_str()?, file.size(), file.ino());
        let name: String = Sha256::digest(of.as_bytes()).iter().take(8).map(|byte| format!("{byte:02x}")).collect();
        let socket = folder.join(format!("{name}.sock"));
        (socket.as_os_str().len() <= LONGEST_PATH).then_some(socket)
    }

    fn columns() -> Option<u16> {
        // SAFETY: winsize is plain numbers, and the call only writes into it.
        let mut size: libc::winsize = unsafe { std::mem::zeroed() };
        let asked = unsafe { libc::ioctl(libc::STDOUT_FILENO, libc::TIOCGWINSZ as _, &mut size) };
        (asked == 0 && size.ws_col > 0).then_some(size.ws_col)
    }

    /// What is sent: where it was asked, with what, and what the output goes to. None where one of these is not text.
    fn question(args: &[String]) -> Option<String> {
        let mut environment = Map::new();
        for (name, value) in env::vars_os() {
            environment.insert(name.into_string().ok()?, Value::String(value.into_string().ok()?));
        }
        let out = std::io::stdout().is_terminal();
        let mut tty = json!({"out": out, "err": std::io::stderr().is_terminal()});
        if let Some(columns) = out.then(columns).flatten() {
            tty["columns"] = columns.into();
        }
        let cwd = env::current_dir().ok()?;
        Some(format!("{}\n", json!({"cwd": cwd.to_str()?, "argv": args, "env": environment, "tty": tty})))
    }

    enum Reply {
        Said { code: u8, out: String, err: String },
        /// Not one for a process that stays, or it is at work for somebody else.
        Left,
    }

    /// None for no process, one that is too slow, and anything but a whole answer.
    fn ask(socket: &Path, question: &str) -> Option<Reply> {
        let mut stream = UnixStream::connect(socket).ok()?;
        stream.set_read_timeout(Some(TAKEN)).ok()?;
        stream.set_write_timeout(Some(PATIENCE)).ok()?;
        stream.write_all(question.as_bytes()).ok()?;
        let mut first = [0u8; 1];
        match stream.read(&mut first) {
            Ok(1) => {}
            Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => return Some(Reply::Left),
            _ => return None,
        }
        stream.set_read_timeout(Some(PATIENCE)).ok()?;
        let mut got = first.to_vec();
        stream.read_to_end(&mut got).ok()?;
        let reply: Value = serde_json::from_slice(&got).ok()?;
        if reply.get("self").is_some() {
            return Some(Reply::Left);
        }
        Some(Reply::Said {
            code: u8::try_from(reply.get("code")?.as_u64()?).ok()?,
            out: reply.get("out")?.as_str()?.to_owned(),
            err: reply.get("err")?.as_str()?.to_owned(),
        })
    }

    /// Whether hs was asked lately and found no process, as the time of a file beside the socket says; from now on it was.
    fn asked_lately(socket: &Path) -> bool {
        let mark = socket.with_extension("asked");
        let lately = fs::metadata(&mark)
            .and_then(|held| held.modified())
            .is_ok_and(|at| SystemTime::now().duration_since(at).map_or(true, |ago| ago < AGAIN));
        if !lately {
            let _ = fs::write(&mark, "");
        }
        lately
    }

    /// Whether this user is still to be told that a process stays (stay-ask.ts `toTell`).
    fn to_tell(socket: &Path) -> bool {
        fs::OpenOptions::new().write(true).create_new(true).open(socket.with_file_name("told")).is_ok()
    }

    /// Starts one for next time; nobody waits for it.
    fn start(program: &Path, socket: &Path) {
        let asked_for = set("HAYSTACK_STAYS").is_some();
        if !asked_for && !asked_lately(socket) {
            return;
        }
        if !asked_for && to_tell(socket) {
            eprintln!("hs: a process stays from here on, to answer sooner; hs stay stop ends it, and hs help stays says what it is (said once)");
        }
        let mut command = Command::new(program);
        command.arg("stay").arg(socket).current_dir("/").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        // SAFETY: setsid is safe to call between fork and exec. It keeps the terminal's signals from the process.
        unsafe {
            command.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        let _ = command.spawn();
    }

    /// The exit code where a process answered, which has then been printed; None where the command is still to be answered.
    pub fn answered(args: &[String]) -> Option<u8> {
        // What reads its input, or writes, is not even asked (stay-ask.ts `mayAsk`).
        if args.iter().any(|arg| matches!(arg.as_str(), "-" | "--apply" | "--pure" | "--fresh" | "stay")) {
            return None;
        }
        let program = crate::front::fallback()?.canonicalize().ok()?;
        if !stays(&program) {
            return None;
        }
        let socket = socket_of(&program)?;
        match ask(&socket, &question(args)?) {
            Some(Reply::Said { code, out, err }) => {
                // A reader that stops early (head) is not an error.
                let mut stdout = std::io::stdout().lock();
                let _ = stdout.write_all(out.as_bytes()).and_then(|()| stdout.flush());
                let _ = std::io::stderr().lock().write_all(err.as_bytes());
                Some(code)
            }
            Some(Reply::Left) => None,
            None => {
                start(&program, &socket);
                None
            }
        }
    }
}
