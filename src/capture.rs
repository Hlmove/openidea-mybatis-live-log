//! 单次启动的内存队列，面板确认收到后即释放。
//! @author houjinbao

use crate::{VIEW, lines::Lines};
use openidea_plugin::{RunOutputEvent, host};
use serde_json::json;
use std::collections::{BTreeMap, VecDeque};
use std::time::{SystemTime, UNIX_EPOCH};

// 分包限制用于控制宿主单次消息大小，不限制已显示的历史或累计次数。
const PACKET_BYTES: usize = 512 * 1024;
// 窗口尚未挂载或停止应答时保护 WASM 内存，超出时面板会根据序号缺口提示。
const MAX_PENDING_BYTES: usize = 8 * 1024 * 1024;
const MAX_RETRIES: u32 = 60;

/// 队列元素依次为行序号、接收时间、输出流和单行日志。
type Row = (u64, u64, String, String);

pub struct Capture {
    pub id: String,
    pub token: String,
    streams: BTreeMap<String, Lines>,
    queue: VecDeque<Row>,
    bytes: usize,
    serial: u64,
    sent: Option<u64>,
    retries: u32,
    connected: bool,
}

impl Capture {
    /// 为每次启动分配独立标识，避免插件空闲回收后旧回执影响新实例。
    pub fn new(id: &str) -> Self {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        Self {
            id: id.to_owned(),
            token: format!("{id}-{now}"),
            streams: BTreeMap::new(),
            queue: VecDeque::new(),
            bytes: 0,
            serial: 0,
            sent: None,
            retries: 0,
            connected: false,
        }
    }

    /// 拼接同一条输出流中的分片，限制面板未打开时的待收数据量。
    pub fn append(&mut self, event: RunOutputEvent) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let stream = event.stream;
        let lines = self
            .streams
            .entry(stream.clone())
            .or_default()
            .feed(&event.text);
        for line in lines {
            self.serial += 1;
            self.bytes += line.len() + std::mem::size_of::<Row>();
            self.queue
                .push_back((self.serial, now, stream.clone(), line));
            while self.bytes > MAX_PENDING_BYTES {
                self.remove_first();
            }
        }
    }

    /// 移除最早一行并同步更新字节预算。
    fn remove_first(&mut self) {
        if let Some((_, _, _, text)) = self.queue.pop_front() {
            self.bytes -= text.len() + std::mem::size_of::<Row>();
        }
    }

    /// 只从当前运行事件、当前窗口回执或其定时器向原窗口发送，避免多项目互串。
    pub fn deliver(&mut self) {
        if self.sent.is_some() || (self.queue.is_empty() && self.connected) {
            return;
        }
        // 一次请求可能带来数千条 SQL。分批确认，后续日志留到下一包再发。
        let mut batch = Vec::new();
        let mut bytes = 0;
        for row in &self.queue {
            bytes += row.3.len() + std::mem::size_of::<Row>();
            if bytes > PACKET_BYTES && !batch.is_empty() {
                break;
            }
            batch.push(row);
        }
        let last = batch.last().map_or(self.serial, |row| row.0);
        let payload = json!({"id":self.id, "token":self.token, "last":last, "lines":batch});
        let _ = host::post_view_message(VIEW, &payload.to_string());
        // 首次打开工具窗口之前，宿主只短暂保留消息。重试由宿主绑定在原窗口上。
        let delay = match self.retries {
            0 => 750,
            1 => 2000,
            _ => 5000,
        };
        if host::schedule(&self.token, delay).is_ok() {
            self.sent = Some(last);
        }
    }

    /// 仅回收已确认的行，发送回执到达期间积累的新数据。
    pub fn acknowledge(&mut self, last: u64) {
        if self.sent != Some(last) {
            return;
        }
        host::cancel_schedule(&self.token);
        self.sent = None;
        self.connected = true;
        self.retries = 0;
        while self.queue.front().is_some_and(|row| row.0 <= last) {
            self.remove_first();
        }
        self.deliver();
    }

    /// 面板尚未挂载时限时重发。超时后释放数据，下次收到日志再开始。
    pub fn retry(&mut self) {
        if self.sent.take().is_none() {
            return;
        }
        self.retries += 1;
        if self.retries >= MAX_RETRIES {
            self.queue.clear();
            self.bytes = 0;
            self.retries = 0;
            self.connected = true;
            return;
        }
        self.deliver();
    }
}
