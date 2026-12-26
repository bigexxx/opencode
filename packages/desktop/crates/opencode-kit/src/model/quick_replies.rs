use super::{Message, NoticeKind, Part, ToolPart, ToolStatus, Transcript};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QuickReply {
    pub id: String,
    pub label: String,
    pub prompt: String,
}

impl QuickReply {
    // Relay uses the same admission ID, including on retries after a lost response.
    const PREFIX: &str = "msg_reply_";

    pub fn is_reply_id(id: &str) -> bool {
        id.starts_with(Self::PREFIX)
    }
}

impl ToolPart {
    /// Failed calls remain visible as ordinary tool errors.
    pub fn is_quick_replies(&self) -> bool {
        self.name == "quick_replies" && self.status != ToolStatus::Error
    }
}

impl Transcript {
    /// The final prose usually arrives in a separate step. Only the last tool
    /// before the latest idle marker can supply choices for the finished run.
    pub fn quick_replies(&self) -> Vec<QuickReply> {
        let mut messages = self.messages.iter().rev().filter(|m| {
            !matches!(m, Message::Notice(n) if matches!(n.kind, NoticeKind::Agent { .. } | NoticeKind::Model { .. }))
        });
        let Some(Message::Notice(marker)) = messages.next() else { return Vec::new() };
        if !matches!(marker.kind, NoticeKind::Idle(None)) || marker.id.is_empty() {
            return Vec::new();
        }
        for message in messages {
            let step = match message {
                Message::Notice(n) if matches!(n.kind, NoticeKind::Instructions { .. } | NoticeKind::Text(_)) => continue,
                Message::Assistant(step) if !step.has_error() => step,
                _ => break,
            };
            let Some(Part::Tool(call)) = step.parts.iter().rfind(|part| matches!(part, Part::Tool(_))) else { continue };
            if !call.is_quick_replies() || call.status != ToolStatus::Completed {
                break;
            }
            // The input can precede server-side repair. Only the result metadata
            // contains the choices the tool actually accepted.
            let metadata = call.payload.metadata();
            let Some(choices) = metadata["replies"].as_array().filter(|items| (1..=3).contains(&items.len())) else { break };
            return choices.iter().enumerate().filter_map(|(index, choice)| {
                let label = choice["label"].as_str()?;
                let prompt = choice.get("prompt").map_or(Some(label), |v| v.as_str())?;
                if label.trim().is_empty() || label.encode_utf16().count() > 32
                    || prompt.trim().is_empty() || prompt.encode_utf16().count() > 120
                {
                    return None;
                }
                Some(QuickReply {
                    id: format!("{}{}_{index}", QuickReply::PREFIX, marker.id),
                    label: label.to_owned(),
                    prompt: prompt.to_owned(),
                })
            }).collect();
        }
        Vec::new()
    }
}
