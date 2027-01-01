/// A single parsed Server-Sent Event.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SseEvent {
    pub event: Option<String>,
    pub data: String,
    pub id: Option<String>,
    pub retry: Option<u64>,
}

impl SseEvent {
    /// Returns `true` if this event is the OpenAI-style `[DONE]` stream sentinel.
    pub fn is_done(&self) -> bool {
        self.data.trim() == "[DONE]"
    }
}

/// Incremental, byte-safe Server-Sent Events (SSE) parser.
///
/// Handles:
/// - Arbitrary chunk boundaries (including byte-by-byte splits and split UTF-8 sequences)
/// - `\n`, `\r\n`, and `\r` line endings (including `\r\n` split across chunks)
/// - Multi-line `data:` fields joined with `\n`
/// - `event:`, `id:`, `retry:` fields
/// - Comment lines starting with `:`
/// - Optional leading UTF-8 BOM
/// - `[DONE]` sentinel (emitted as a normal `SseEvent` with `is_done() == true`)
#[derive(Debug, Default)]
pub struct SseParser {
    line_buf: Vec<u8>,
    pending_cr: bool,
    started: bool,

    // Current event accumulator
    event_type: Option<String>,
    data_buf: String,
    has_data: bool,
    last_event_id: Option<String>,
    retry: Option<u64>,
}

impl SseParser {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed a raw byte chunk into the parser and return any complete SSE events.
    pub fn feed(&mut self, chunk: &[u8]) -> Vec<SseEvent> {
        let mut events = Vec::new();
        for &byte in chunk {
            if self.pending_cr {
                self.pending_cr = false;
                if byte == b'\n' {
                    continue;
                }
            }

            match byte {
                b'\r' => {
                    self.process_buffered_line(&mut events);
                    self.pending_cr = true;
                }
                b'\n' => {
                    self.process_buffered_line(&mut events);
                }
                _ => {
                    self.line_buf.push(byte);
                }
            }
        }
        events
    }

    /// Convenience wrapper for feeding UTF-8 string chunks.
    pub fn feed_str(&mut self, chunk: &str) -> Vec<SseEvent> {
        self.feed(chunk.as_bytes())
    }

    /// Flush any trailing line without a newline terminator and dispatch any
    /// buffered event that already received at least one `data:` field.
    pub fn finish(&mut self) -> Vec<SseEvent> {
        let mut events = Vec::new();
        self.pending_cr = false;
        if !self.line_buf.is_empty() {
            self.process_buffered_line(&mut events);
        }
        if let Some(ev) = self.dispatch_event() {
            events.push(ev);
        }
        events
    }

    fn process_buffered_line(&mut self, events: &mut Vec<SseEvent>) {
        let raw = std::mem::take(&mut self.line_buf);
        let decoded = String::from_utf8_lossy(&raw);
        let mut line = decoded.as_ref();

        // Strip optional UTF-8 BOM at stream start per the WHATWG EventSource spec.
        if !self.started {
            self.started = true;
            if let Some(stripped) = line.strip_prefix('\u{FEFF}') {
                line = stripped;
            }
        }

        if line.is_empty() {
            if let Some(ev) = self.dispatch_event() {
                events.push(ev);
            }
            return;
        }

        // Ignore comment lines.
        if line.starts_with(':') {
            return;
        }

        let (field, value) = match line.split_once(':') {
            Some((f, rest)) => {
                // Strip at most one leading ASCII space after the colon.
                let v = rest.strip_prefix(' ').unwrap_or(rest);
                (f, v)
            }
            None => (line, ""),
        };

        match field {
            "data" => {
                if self.has_data {
                    self.data_buf.push('\n');
                }
                self.data_buf.push_str(value);
                self.has_data = true;
            }
            "event" => {
                self.event_type = if value.is_empty() {
                    None
                } else {
                    Some(value.to_string())
                };
            }
            "id" => {
                if !value.contains('\0') {
                    self.last_event_id = Some(value.to_string());
                }
            }
            "retry" => {
                if !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()) {
                    if let Ok(ms) = value.parse::<u64>() {
                        self.retry = Some(ms);
                    }
                }
            }
            _ => {
                // Unknown fields are ignored per SSE spec.
            }
        }
    }

    fn dispatch_event(&mut self) -> Option<SseEvent> {
        if !self.has_data {
            // Reset event type even if no data line was present.
            self.event_type = None;
            return None;
        }

        let ev = SseEvent {
            event: self.event_type.take(),
            data: std::mem::take(&mut self.data_buf),
            id: self.last_event_id.clone(),
            retry: self.retry.take(),
        };
        self.has_data = false;
        Some(ev)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_basic_events_and_comments() {
        let input = "\u{FEFF}: keep-alive\n\nevent: message_start\ndata: {\"ok\":true}\n\ndata: [DONE]\n\n";
        let mut parser = SseParser::new();
        let mut events = parser.feed_str(input);
        events.extend(parser.finish());

        assert_eq!(events.len(), 2);
        assert_eq!(events[0].event.as_deref(), Some("message_start"));
        assert_eq!(events[0].data, "{\"ok\":true}");
        assert!(!events[0].is_done());

        assert_eq!(events[1].event, None);
        assert_eq!(events[1].data, "[DONE]");
        assert!(events[1].is_done());
    }

    #[test]
    fn handles_multiline_data_and_id_retry() {
        let input = "id: 42\nretry: 1500\nevent: update\ndata: line 1\ndata:line 2\ndata:  line 3\n\n";
        let mut parser = SseParser::new();
        let events = parser.feed_str(input);

        assert_eq!(events.len(), 1);
        assert_eq!(events[0].id.as_deref(), Some("42"));
        assert_eq!(events[0].retry, Some(1500));
        assert_eq!(events[0].event.as_deref(), Some("update"));
        assert_eq!(events[0].data, "line 1\nline 2\n line 3");
    }

    #[test]
    fn handles_crlf_cr_and_lf_byte_by_byte() {
        let payload = "event: a\r\ndata: hello\r\n\r\nevent: b\rdata: world\r\rdata: 你好\n\n".as_bytes();
        let mut parser = SseParser::new();
        let mut events = Vec::new();
        for b in payload {
            events.extend(parser.feed(&[*b]));
        }
        events.extend(parser.finish());

        assert_eq!(events.len(), 3);
        assert_eq!(events[0].event.as_deref(), Some("a"));
        assert_eq!(events[0].data, "hello");
        assert_eq!(events[1].event.as_deref(), Some("b"));
        assert_eq!(events[1].data, "world");
        assert_eq!(events[2].event, None);
        assert_eq!(events[2].data, "你好");
    }

    #[test]
    fn handles_arbitrary_half_line_and_crlf_boundary_splits() {
        let chunks: &[&[u8]] = &[
            b"ev",
            b"ent: ping\r",
            b"\nda",
            b"ta: {\"a\":",
            b"1}\r",
            b"\n\r",
            b"\nda",
            b"ta: {\"b\":2}\r\n",
            b"data: {\"c\":3}",
        ];
        let mut parser = SseParser::new();
        let mut events = Vec::new();
        for c in chunks {
            events.extend(parser.feed(c));
        }
        events.extend(parser.finish());

        assert_eq!(events.len(), 2);
        assert_eq!(events[0].event.as_deref(), Some("ping"));
        assert_eq!(events[0].data, "{\"a\":1}");
        assert_eq!(events[1].event, None);
        assert_eq!(events[1].data, "{\"b\":2}\n{\"c\":3}");
    }

    #[test]
    fn ignores_event_without_data_and_resets_event_name() {
        let input = "event: orphan\n\ndata: actual\n\n";
        let mut parser = SseParser::new();
        let mut events = parser.feed_str(input);
        events.extend(parser.finish());

        assert_eq!(events.len(), 1);
        assert_eq!(events[0].event, None);
        assert_eq!(events[0].data, "actual");
    }
}
