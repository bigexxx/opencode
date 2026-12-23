//! Path attachments use the server's file reader and the same bounded cache as Markdown.
//! A path is literal: in particular, `#`, `?` and `%` are part of the filename.
use std::sync::Arc;

use super::{MdStore, Slot, Source, SourceKey, local_image_source};
use crate::images::{MediaStore, PreparedImage, THUMB_MAX_PT};

pub(crate) enum Picture {
    Loading,
    Ready(Arc<[u8]>),
    Failed,
}

fn source(directory: Option<&str>, path: &str) -> Option<Source> {
    if path.chars().any(char::is_control) { return None; }
    if let Some(path) = opencode_kit::machine_path::canonical(path) {
        return Some(Source::File { directory: String::new(), path });
    }
    let path = path.replace('\\', "/");
    Some(local_image_source(directory, &path)?.as_key().to_source())
}

impl MediaStore {
    pub(crate) fn attachment(&self, directory: Option<&str>, path: &str) -> Picture {
        let Some(source) = source(directory, path) else { return Picture::Failed };
        let key = source.as_key();
        let thumb = self.markdown.get(key, THUMB_MAX_PT);
        let prepared = match (thumb, self.markdown.slots.borrow().get(&key as &dyn SourceKey)) {
            (Some(image), Some(Slot::Decoding { bytes, size, thumb, .. })) if image.error().is_none() => {
                PreparedImage { bytes: bytes.clone(), size: *size, thumb: thumb.clone(), image }
            }
            (None, Some(Slot::Fetching)) => return Picture::Loading,
            _ => return Picture::Failed,
        };
        // Arrow navigation looks up the decoded attachment synchronously.
        self.adopt(std::slice::from_ref(&prepared));
        Picture::Ready(prepared.bytes)
    }
}

impl MdStore {
    pub(crate) fn retry_attachment(&self, directory: Option<&str>, path: &str) {
        let Some(source) = source(directory, path) else { return };
        let key = source.as_key();
        if self.failure(key).is_some() {
            self.slots.borrow_mut().remove(&key as &dyn SourceKey);
            self.changed();
        }
    }
}
