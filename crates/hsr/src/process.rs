use crate::Result;
use serde_json::Value;
use std::{
    io::Read,
    path::Path,
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

const MAX_OUTPUT: u64 = 64 * 1024 * 1024;

struct ProcessGroup(Child);

impl ProcessGroup {
    fn stop_descendants(&self) {
        #[cfg(unix)]
        unsafe {
            libc::kill(-(self.0.id() as libc::pid_t), libc::SIGKILL);
        }
    }
}

impl Drop for ProcessGroup {
    fn drop(&mut self) {
        self.stop_descendants();
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub fn provider(root: &Path, check: &Value) -> Result<String> {
    let (text, code) = self::check(root, check)?;
    if code != 0 {
        return Err(format!("command exited {code}").into());
    }
    Ok(text)
}

pub fn check(root: &Path, check: &Value) -> Result<(String, i32)> {
    let mut command = match &check["command"] {
        Value::String(script) => {
            let mut command = Command::new("sh");
            command.args(["-c", script, "hs"]);
            command
        }
        Value::Array(argv) => {
            let mut argv = argv
                .iter()
                .map(|arg| arg.as_str().ok_or("invalid argv entry"));
            let executable = argv.next().transpose()?.ok_or("empty command")?;
            let path = Path::new(executable);
            let executable = if path.is_relative() && executable.contains('/') {
                root.join(path)
            } else {
                path.to_owned()
            };
            let mut command = Command::new(executable);
            for arg in argv {
                command.arg(arg?);
            }
            command
        }
        _ => return Err("no declared command".into()),
    };
    let timeout = check
        .get("timeout")
        .map(|timeout| timeout.as_f64().ok_or("timeout must be in seconds"))
        .transpose()?
        .unwrap_or(1200.0);
    let limit = Duration::try_from_secs_f64(timeout)?;
    let start = Instant::now();
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = ProcessGroup(
        command
            .current_dir(root)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?,
    );
    let output = child.0.stdout.take().unwrap();
    let (sender, receiver) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = output
            .take(MAX_OUTPUT + 1)
            .read_to_end(&mut bytes)
            .map(|_| bytes);
        let _ = sender.send(result);
    });
    let timed_out = || format!("timed out after {timeout}s");
    let mut output = None;
    let status = loop {
        if let Some(status) = child.0.try_wait()? {
            child.stop_descendants();
            break status;
        }
        if start.elapsed() >= limit {
            return Err(timed_out().into());
        }
        if output.is_none()
            && let Ok(bytes) = receiver.try_recv()
        {
            output = Some(bounded_output(bytes?)?);
        }
        thread::sleep(Duration::from_millis(1));
    };
    let bytes = match output {
        Some(bytes) => bytes,
        None => bounded_output(
            receiver
                .recv_timeout(limit.saturating_sub(start.elapsed()))
                .map_err(|_| timed_out())??,
        )?,
    };
    let code = status
        .code()
        .ok_or_else(|| format!("command killed by {status}"))?;
    Ok((String::from_utf8_lossy(&bytes).into_owned(), code))
}

fn bounded_output(bytes: Vec<u8>) -> Result<Vec<u8>> {
    if bytes.len() as u64 > MAX_OUTPUT {
        Err("command output exceeds 64 MiB".into())
    } else {
        Ok(bytes)
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::check;
    use serde_json::json;
    use std::{
        env,
        time::{Duration, Instant},
    };

    #[test]
    fn declared_shell_uses_pipeline_and_fallback_status() {
        let result = check(
            &env::temp_dir(),
            &json!({
                "command": "printf one | grep absent || printf fallback",
            }),
        )
        .unwrap();
        assert_eq!(result, ("fallback".to_owned(), 0));
    }

    #[test]
    fn timeout_and_shell_exit_stop_descendants_holding_stdout() {
        let start = Instant::now();
        assert_eq!(
            check(
                &env::temp_dir(),
                &json!({
                    "command": "sleep 5 & printf done",
                })
            )
            .unwrap(),
            ("done".to_owned(), 0)
        );
        assert!(start.elapsed() < Duration::from_secs(4));

        let error = check(
            &env::temp_dir(),
            &json!({
                "command": "sleep 5 & wait",
                "timeout": 0.05,
            }),
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "timed out after 0.05s");
        assert!(start.elapsed() < Duration::from_secs(4));
    }
}
