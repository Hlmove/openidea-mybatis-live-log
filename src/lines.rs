//! 组装控制台分片。每个输出流使用独立的行缓冲区。
//! @author houjinbao

const MAX_LINE: usize = 64 * 1024;

#[derive(Default)]
pub struct Lines {
    tail: String,
    skipping: bool,
}

impl Lines {
    /// 只把完整的 MyBatis 行交给面板。超长行整行跳过，不截断后参与配对。
    pub fn feed(&mut self, text: &str) -> Vec<String> {
        let mut result = Vec::new();
        for part in text.split_inclusive(['\n', '\r']) {
            let end = part.ends_with(['\n', '\r']);
            if self.skipping || self.tail.len() + part.len() > MAX_LINE {
                self.tail.clear();
                if !self.skipping {
                    result.push(String::new());
                }
                self.skipping = !end;
                continue;
            }
            self.tail.push_str(part);
            if !end {
                continue;
            }
            // 颜色控制符和关键字都可能跨分片，因此先拼完一行再过滤。
            let row = self.tail.trim_end_matches(['\n', '\r']);
            if row.contains("Preparing") || row.contains("Parameters") || row.contains("\x1b[") {
                let clean = strip_colors(row);
                if clean.contains("Preparing:") || clean.contains("Parameters:") {
                    result.push(clean);
                }
            }
            self.tail.clear();
        }
        result
    }
}

/// 移除 ANSI CSI 序列，同时保留参数里的中文和普通方括号。
fn strip_colors(line: &str) -> String {
    let mut chars = line.chars().peekable();
    let mut clean = String::with_capacity(line.len());
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            for ch in chars.by_ref() {
                if ('@'..='~').contains(&ch) {
                    break;
                }
            }
        } else {
            clean.push(c);
        }
    }
    clean
}
