//! Makes the CLI shipped with the installed macOS app available in the user's terminal.
//! A drag-and-drop DMG has no postinstall hook, so this runs on the first normal app launch.

use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

pub fn install() -> std::io::Result<()> {
    let exe = std::env::current_exe()?;
    let Some(contents) = exe.parent().and_then(Path::parent) else {
        return Ok(());
    };
    let Some(app) = contents.parent() else {
        return Ok(());
    };
    if app
        .file_name()
        .is_none_or(|name| name != "OpenCode RSH.app")
    {
        return Ok(());
    }
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return Ok(());
    };
    if app.parent() != Some(Path::new("/Applications"))
        && app.parent() != Some(home.join("Applications").as_path())
    {
        return Ok(());
    }
    let cli = contents.join("Resources/opencode-rsh-cli");
    if !cli.is_file() {
        return Ok(());
    }
    ensure_link(&cli, &home)
}

pub(super) fn ensure_link(cli: &Path, home: &Path) -> std::io::Result<()> {
    let bin = home.join(".local/bin");
    let link = bin.join("opencode-rsh");
    match fs::symlink_metadata(&link) {
        Ok(_) => {
            let Ok(existing) = fs::read_link(&link) else {
                return Ok(());
            };
            if existing == cli {
                return Ok(());
            }
            if !existing.ends_with("OpenCode RSH.app/Contents/Resources/opencode-rsh-cli") {
                return Ok(());
            }
            let temp = bin.join(format!(".opencode-rsh-{}.tmp", std::process::id()));
            symlink(cli, &temp)?;
            if let Err(error) = fs::rename(&temp, &link) {
                let _ = fs::remove_file(temp);
                return Err(error);
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir_all(bin)?;
            symlink(cli, link)?;
        }
        Err(error) => return Err(error),
    }
    Ok(())
}
