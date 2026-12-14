//! OpenIDEA 的 MyBatis 实时日志工具窗口。仅订阅 run.output。
//! @author houjinbao

mod capture;
mod lines;

use capture::Capture;
use openidea_plugin::views::{View, ViewEvent, Viewport, Views};
use openidea_plugin::{Error, Event, Invocation, Plugin, RunOutputEvent, host, register_plugin};
use std::collections::{BTreeSet, VecDeque};

const VIEW: &str = "live-sql";
const MAX_RUNS: usize = 12;

#[derive(Default)]
pub struct MyBatisLive {
    runs: VecDeque<Capture>,
}

impl MyBatisLive {
    /// 最近活动的运行实例排在队尾。淘汰时同时撤销其定时器。
    fn accept(&mut self, event: RunOutputEvent) {
        let mut run = self
            .runs
            .iter()
            .position(|item| item.id == event.run_id)
            .and_then(|index| self.runs.remove(index))
            .unwrap_or_else(|| Capture::new(&event.run_id));
        run.append(event);
        self.runs.push_back(run);
        if self.runs.len() > MAX_RUNS
            && let Some(old) = self.runs.pop_front()
        {
            host::cancel_schedule(&old.token);
        }
    }
}

impl Plugin for MyBatisLive {
    /// 从工具菜单或查找操作打开当前窗口的实时 SQL 面板。
    fn run_command(
        &mut self,
        id: &str,
        _: &Invocation,
        _: Option<&str>,
    ) -> Result<Option<String>, Error> {
        if id != "open" {
            return Err(Error::NotFound(id.into()));
        }
        host::reveal_view(VIEW)?;
        Ok(None)
    }

    /// 按宿主提供的窗口批次转发，只处理 Run / Debug 的实际输出流。
    fn handle_events(&mut self, events: &[Event], _: &Invocation) {
        let mut changed = BTreeSet::new();
        for event in events {
            match event {
                Event::Other { kind, data } if kind == "run-output" => {
                    let Ok(chunk) = serde_json::from_str::<RunOutputEvent>(data) else {
                        continue;
                    };
                    if chunk.run_id.is_empty()
                        || !matches!(chunk.stream.as_str(), "stdout" | "stderr" | "console")
                    {
                        continue;
                    }
                    changed.insert(chunk.run_id.clone());
                    self.accept(chunk);
                }
                Event::Timer(token) => {
                    if let Some(run) = self.runs.iter_mut().find(|run| &run.token == token) {
                        run.retry();
                    }
                }
                _ => {}
            }
        }
        // 只推送本批次关联的运行实例。其他窗口的内容不能随本窗口刷新。
        for run in &mut self.runs {
            if changed.contains(&run.id) {
                run.deliver();
            }
        }
    }
}

impl Views for MyBatisLive {
    /// 为宿主提供文本回退，正常界面由包内 Web 视图绘制。
    fn render(&mut self, _: &str, _: Option<Viewport>, _: &Invocation) -> Result<View, Error> {
        Ok(View::message("MyBatis Live Log"))
    }

    /// 面板只发送就绪信号和收件回执，不传编辑器内容或文件路径。
    fn handle(&mut self, view: &str, event: ViewEvent, _: &Invocation) -> Result<(), Error> {
        let ViewEvent::Message(text) = event else {
            return Ok(());
        };
        if view != VIEW {
            return Ok(());
        }
        if text == "ready" {
            return host::post_view_message(VIEW, r#"{"ready":true}"#);
        }
        if let Ok((token, last)) = serde_json::from_str::<(String, u64)>(&text)
            && let Some(run) = self.runs.iter_mut().find(|run| run.token == token)
        {
            run.acknowledge(last);
        }
        Ok(())
    }
}

register_plugin!(MyBatisLive, views);
