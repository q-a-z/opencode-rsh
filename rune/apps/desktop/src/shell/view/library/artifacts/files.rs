use std::ffi::OsString;
use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Folder {
    pub project: PathBuf,
    pub relative: PathBuf,
}

#[derive(Clone, Debug)]
pub(super) struct Entry {
    pub name: OsString,
    pub folder: bool,
    pub size: u64,
}

pub(super) enum PreviewData {
    Text(String),
    Image { width: u32, height: u32, rgba: Vec<u8> },
    Unsupported,
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

impl Folder {
    pub fn path(&self, create: bool) -> io::Result<PathBuf> {
        let mut path = self.project.canonicalize()?;
        for part in self.relative.iter() {
            if !matches!(Path::new(part).components().next(), Some(Component::Normal(_))) {
                return Err(invalid("Invalid folder path"));
            }
            path.push(part);
            match fs::symlink_metadata(&path) {
                Ok(meta) if !meta.file_type().is_dir() => return Err(invalid("Expected a regular directory")),
                Ok(_) => {}
                Err(err) if err.kind() == io::ErrorKind::NotFound && create => fs::create_dir(&path)?,
                Err(err) => return Err(err),
            }
        }
        Ok(path)
    }

    pub fn list(&self) -> io::Result<Vec<Entry>> {
        let root = self.path(false)?;
        let mut rows = Vec::new();
        for entry in fs::read_dir(root)? {
            let entry = entry?;
            let ty = entry.file_type()?;
            if ty.is_file() || ty.is_dir() {
                rows.push(Entry { name: entry.file_name(), folder: ty.is_dir(), size: entry.metadata()?.len() });
            }
        }
        rows.sort_by(|a, b| b.folder.cmp(&a.folder).then_with(|| rune::text::compare_names(&a.name.to_string_lossy(), &b.name.to_string_lossy())));
        Ok(rows)
    }
}

pub(super) fn child(parent: &Path, name: &std::ffi::OsStr) -> io::Result<PathBuf> {
    let literal = Path::new(name);
    let mut parts = literal.components();
    if !matches!(parts.next(), Some(Component::Normal(part)) if part == name) || parts.next().is_some() {
        return Err(invalid("Enter a single file or folder name"));
    }
    Ok(parent.join(literal))
}

pub(super) fn existing(path: &Path) -> io::Result<fs::FileType> {
    let ty = fs::symlink_metadata(path)?.file_type();
    if ty.is_file() || ty.is_dir() { Ok(ty) } else { Err(invalid("Only regular files and folders are supported")) }
}

pub(super) fn rename(from: &Path, to: &Path) -> io::Result<()> {
    if from == to { return Ok(()) }
    match fs::symlink_metadata(to) {
        Ok(_) => return Err(io::Error::new(io::ErrorKind::AlreadyExists, "A file or folder with that name already exists")),
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err),
    }
    fs::rename(from, to)
}

pub(super) fn copy(from: &Path, to: &Path) -> io::Result<()> {
    let ty = existing(from)?;
    if ty.is_dir() {
        if to.starts_with(from) { return Err(invalid("A folder cannot be copied into itself")); }
        fs::create_dir(to)?;
        let result = (|| {
            for item in fs::read_dir(from)? {
                let item = item?;
                copy(&item.path(), &to.join(item.file_name()))?;
            }
            Ok(())
        })();
        if result.is_err() { let _ = fs::remove_dir_all(to); }
        return result;
    }
    let mut input = fs::File::open(from)?;
    let mut output = fs::OpenOptions::new().write(true).create_new(true).open(to)?;
    let result = io::copy(&mut input, &mut output).and_then(|_| output.set_permissions(input.metadata()?.permissions()));
    if result.is_err() {
        drop(output);
        let _ = fs::remove_file(to);
    }
    result
}

pub(super) fn preview(path: &Path) -> io::Result<PreviewData> {
    if !existing(path)?.is_file() { return Ok(PreviewData::Unsupported); }
    let image = path.extension().and_then(|extension| extension.to_str())
        .is_some_and(|extension| matches!(extension.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg"));
    if image {
        const MAX_FILE: u64 = 24 * 1024 * 1024;
        const MAX_PIXELS: u64 = 32_000_000;
        if fs::metadata(path)?.len() > MAX_FILE { return Ok(PreviewData::Unsupported); }
        let (width, height) = image::image_dimensions(path).map_err(io::Error::other)?;
        if u64::from(width) * u64::from(height) > MAX_PIXELS { return Ok(PreviewData::Unsupported); }
        let thumbnail = image::open(path).map_err(io::Error::other)?.thumbnail(900, 900).to_rgba8();
        return Ok(PreviewData::Image { width: thumbnail.width(), height: thumbnail.height(), rgba: thumbnail.into_raw() });
    }
    const LIMIT: usize = 64 * 1024;
    let mut bytes = Vec::new();
    fs::File::open(path)?.take((LIMIT + 1) as u64).read_to_end(&mut bytes)?;
    if bytes.contains(&0) { return Ok(PreviewData::Unsupported); }
    let truncated = bytes.len() > LIMIT;
    bytes.truncate(LIMIT);
    match std::str::from_utf8(&bytes) {
        Ok(text) => Ok(PreviewData::Text(if truncated { format!("{text}\n…") } else { text.to_owned() })),
        Err(err) if truncated && err.error_len().is_none() => {
            bytes.truncate(err.valid_up_to());
            Ok(PreviewData::Text(format!("{}\n…", String::from_utf8_lossy(&bytes))))
        }
        Err(_) => Ok(PreviewData::Unsupported),
    }
}
