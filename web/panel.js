/**
 * 工具窗口只使用当前页面内存。面板隐藏后继续接收当前窗口的消息。
 * @author houjinbao
 */
"use strict";

/** 按标识获取面板中的已有控件。 */
const el = id => document.getElementById(id);
const parser = MyBatis.createParser();
const historyRows = [];
const list = el("list");
const rows = el("rows");
const received = new Map();
const skipped = {missing: 0, ambiguous: 0, overflow: 0};
let selected = null;
let following = true;
let pendingIndex = null;
let paused = false;
let ready = false;
let connected = false;
let round = 1;
let roundStart = 0;
let filter = "";
let typeFilter = "";
let visibleRows = historyRows;
let matchedThisRound = 0;
let windowStart = -1;
let windowEnd = -1;
let rowHeight = 0;
let redraw = 0;
let rendered = null;
let cutoff = 0;

/** 用纯文本生成节点，SQL 及参数中的 HTML 永远不会被解析。 */
function label(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/** 类型和关键词可分别使用，也可以同时生效。 */
function filtering() {
  return Boolean(typeFilter || filter);
}

/** 始终按捕获时的原始 SQL 筛选。右侧的修改不会改变统计或使当前行消失。 */
function matches(row) {
  if (typeFilter && MyBatis.category(row.kind) !== typeFilter) return false;
  return !filter || [row.sql, row.mapper, row.thread, row.id].some(value => value.toLowerCase().includes(filter));
}

/** 在日志成功配对时编号。同一 SQL 被执行多次时，每次都单独计入本轮。 */
function remember(row) {
  row.round = round;
  row.number = historyRows.length - roundStart + 1;
  historyRows.push(row);
  // 未筛选时可见列表直接引用历史，筛选时只增量匹配刚收到的语句。
  if (filtering() && matches(row)) {
    visibleRows.push(row);
    matchedThisRound++;
  }
}

/** 处理 WASM 送达的增量，重发的行只确认一次，并隔离不同运行的半条 SQL。 */
function receive(raw) {
  const packet = JSON.parse(raw);
  ready = true;
  if (packet.ready) return scheduleRender();
  if (!Array.isArray(packet.lines)) return;
  connected = true;
  let last = received.get(packet.token) || 0;
  for (const [seq, at, stream, body] of packet.lines) {
    if (seq <= last) continue;
    if (seq !== last + 1 && !paused && at >= cutoff) {
      // 有行因容量限制被淘汰，已有模板和新参数可能不再对应。
      parser.clear();
      skipped.overflow += seq - last - 1;
    }
    last = seq;
    if (paused || at < cutoff) continue;
    const result = parser.accept(packet.id, stream, body, at);
    if (result?.sql) remember(result);
    else if (result && result.issue !== "waiting") skipped[result.issue]++;
  }
  received.set(packet.token, last);
  if (received.size > 48) received.delete(received.keys().next().value);
  window.openidea.postMessage(JSON.stringify([packet.token, packet.last]));
  scheduleRender();
}

/** 将同一帧内到达的多次控制台更新合并，避免逐行重绘。 */
function scheduleRender() {
  if (!redraw) redraw = requestAnimationFrame(render);
}

/** 只更新修改标记，避免重建列表打断光标、选区或中文输入。 */
function markDraft(item, modified) {
  if (!item) return;
  item.classList.toggle("modified", modified);
  item.title = modified ? "右侧有修改，列表保留原始 SQL" : "";
}

/** 沿用原插件的 -- 序号 -- 前缀，旧轮次保留原始编号和轮次标记。 */
function listItem(row, index) {
  const item = document.createElement("button");
  item.className = index && visibleRows[index - 1].round !== row.round ? "row start" : "row";
  item.setAttribute("aria-current", String(selected === row));
  item.setAttribute("aria-posinset", String(index + 1));
  item.setAttribute("aria-setsize", String(visibleRows.length));
  markDraft(item, Boolean(row.draft));
  const tags = label("span", "tags", "");
  const sequence = label("span", "sequence", String(row.number));
  sequence.title = `第 ${row.round} 轮 · 第 ${row.number} 条 SQL`;
  tags.append(sequence);
  if (row.round !== round) tags.append(label("span", "round", `第 ${row.round} 轮`));
  const kind = label("span", "kind", row.kind);
  kind.dataset.kind = row.kind;
  const title = row.error ? "未还原" : row.mapper.split(".").slice(-2).join(".") || row.thread || row.id;
  tags.append(kind, label("span", row.error ? "warning" : "mapper", title), label("time", "", row.time));
  item.append(tags, label("span", "preview", row.sql.slice(0, 200)));
  item.onclick = () => {
    selected = row;
    following = !row.draft && selected === visibleRows.at(-1);
    list.querySelector('[aria-current="true"]')?.setAttribute("aria-current", "false");
    item.setAttribute("aria-current", "true");
    renderSql();
  };
  return item;
}

/** 仅渲染可见区域和上下少量预留行，全部历史仍可滚动、搜索和查看。 */
function renderWindow(force = false) {
  if (!rowHeight || !visibleRows.length) return;
  const start = Math.max(0, Math.floor(list.scrollTop / rowHeight) - 6);
  const end = Math.min(visibleRows.length, Math.ceil((list.scrollTop + list.clientHeight) / rowHeight) + 6);
  if (!force && start === windowStart && end === windowEnd) return;
  windowStart = start;
  windowEnd = end;
  const fragment = document.createDocumentFragment();
  for (let i = start; i < end; i++) fragment.append(listItem(visibleRows[i], i));
  rows.style.paddingTop = `${start * rowHeight}px`;
  rows.replaceChildren(fragment);
}

/** 切换面板宽度时保留首条可见记录。列表跟随最新 SQL 时自动滚到底部。 */
function layoutList() {
  if (!visibleRows.length) {
    rows.replaceChildren();
    rows.style.height = rows.style.paddingTop = "0px";
    windowStart = windowEnd = -1;
    return;
  }
  const topIndex = pendingIndex ?? (rowHeight ? list.scrollTop / rowHeight : 0);
  pendingIndex = null;
  rowHeight = parseFloat(getComputedStyle(list).getPropertyValue("--row-height"));
  // 筛选后可能只剩一行，先清除旧列表占位，防止旧滚动位置挤出可见范围。
  rows.style.paddingTop = "0px";
  rows.style.height = `${visibleRows.length * rowHeight}px`;
  const maxTop = Math.max(0, visibleRows.length * rowHeight - list.clientHeight);
  list.scrollTop = following ? maxTop : Math.min(topIndex * rowHeight, maxTop);
  renderWindow(true);
}

/** 仅切换当前记录的元数据和编辑内容，后续日志不会重新加载已固定的记录。 */
function renderSql() {
  const row = selected;
  rendered = row;
  sqlEditor.show(row);
  el("source").textContent = "";
  el("source").title = "";
  el("warning").hidden = true;
  if (!row) return;
  const info = [row.mapper, row.thread, row.id, row.stream, `${row.count} 个${row.error ? "占位符" : "参数"}`].filter(Boolean).join("  ·  ");
  el("source").textContent = info;
  el("source").title = info;
  el("warning").hidden = !row.error;
  el("warning").textContent = row.error ? `${row.error}，可在 SQL 模板中手动补全参数。` : "";
}

/** 统计总次数和本轮命中数，并区分连接、缺少模板和无搜索结果等状态。 */
function renderStatus() {
  el("state").className = paused ? "paused" : ready ? "live" : "";
  el("status").textContent = paused ? "已暂停" : !ready ? "正在连接" : connected ? "监听中" : "等待运行";
  el("count").textContent = String(historyRows.length - roundStart);
  const summary = [`共 ${historyRows.length} 条`];
  if (round > 1) summary.unshift(`第 ${round} 轮`);
  if (filtering()) summary.unshift(`本轮匹配 ${matchedThisRound} 条`, `全部匹配 ${visibleRows.length} 条`);
  el("summary").textContent = summary.join(" · ");
  el("summary").title = el("summary").textContent;
  const notes = [];
  if (parser.size()) notes.push(`${parser.size()} 条等待 Parameters`);
  if (skipped.missing) notes.push(`${skipped.missing} 条缺少 Preparing`);
  if (skipped.ambiguous) notes.push(`${skipped.ambiguous} 条并发归属不明`);
  if (skipped.overflow) notes.push(`${skipped.overflow} 行超过缓存限制`);
  el("note").textContent = notes.join(" · ");
  el("note").title = notes.join("\n");
  el("note").className = notes.length ? "warning" : "";
  let title = "等待 MyBatis 日志";
  let help = "在受信任的项目中，通过 OpenIDEA 的 Run 或 Debug 启动应用并触发查询。";
  if (filtering() && historyRows.length) {
    title = "没有匹配的记录";
    help = "试试其他 SQL 类型或关键词。筛选依据为原始日志。";
  } else if (paused) {
    title = "已暂停记录";
    help = "恢复后只显示新收到的 SQL。";
  } else if (skipped.missing) {
    title = "收到了参数，缺少 Preparing 行";
    help = "请检查控制台是否也打印了同一线程的 Preparing: SQL 模板。仅凭 Parameters: 无法还原语句。";
  } else if (skipped.ambiguous) {
    title = "多条 SQL 无法确定参数归属";
    help = "建议在日志前缀里保留 [线程名] 和 Mapper 方法名。";
  } else if (parser.size()) {
    title = "正在等待对应的 Parameters 行";
    help = "已收到 SQL 模板，参数到达后将自动还原。";
  } else if (connected) {
    title = "已收到控制台输出";
    help = "触发 Mapper 查询后，请确认控制台同时出现 Preparing: 和 Parameters: 两行。";
  } else if (!ready) {
    help = "请确认已允许插件读取运行和调试控制台输出（run.output）。";
  }
  el("emptyTitle").textContent = title;
  el("help").textContent = help;
}

/** 仅在搜索条件改变时重建筛选结果，保留每条 SQL 的原始序号。 */
function updateFilter() {
  filter = el("query").value.trim().toLowerCase();
  typeFilter = el("type").value;
  el("type").parentElement.classList.toggle("active", Boolean(typeFilter));
  visibleRows = filtering() ? historyRows.filter(matches) : historyRows;
  matchedThisRound = filtering() ? visibleRows.reduce((n, row) => n + (row.round === round), 0) : 0;
  const index = visibleRows.indexOf(selected);
  if (index < 0) {
    selected = null;
    following = true;
  }
  pendingIndex = following ? null : index;
  scheduleRender();
}

/** 按执行顺序显示记录。查看旧 SQL 时，新到的 SQL 不覆盖当前文字选区。 */
function render() {
  redraw = 0;
  if (following || !selected) {
    selected = visibleRows.at(-1) || null;
    // 切换类型后如果末条是草稿，先定位到该行，再让后续日志保持当前选区。
    if (selected?.draft) {
      pendingIndex = visibleRows.length - 1;
      following = false;
    }
  }
  el("layout").hidden = !visibleRows.length;
  el("empty").hidden = !!visibleRows.length;
  layoutList();
  if (rendered !== selected) renderSql();
  renderStatus();
}

/** 暂停或恢复时切断未完成的配对，不让暂停期间的值混入后续记录。 */
function togglePause() {
  paused = !paused;
  cutoff = Date.now();
  parser.clear();
  el("toggleText").textContent = paused ? "恢复" : "暂停";
  el("toggleIcon").setAttribute("d", paused ? "M5 3l7 5-7 5z" : "M5 3v10M11 3v10");
  scheduleRender();
}

/** 保留历史和搜索条件，下一条从 1 开始。阻断重置前尚未配对的日志。 */
function resetCount() {
  cutoff = Date.now();
  if (historyRows.length > roundStart) round++;
  roundStart = historyRows.length;
  matchedThisRound = 0;
  following = !selected?.draft;
  parser.clear();
  skipped.missing = skipped.ambiguous = skipped.overflow = 0;
  scheduleRender();
}

/** 清空本窗口全部记录、草稿和查找条件，保留已收消息序号以免宿主重发造成重复计数。 */
function clearHistory() {
  historyRows.length = 0;
  visibleRows = historyRows;
  selected = null;
  round = 1;
  filter = el("query").value = "";
  typeFilter = el("type").value = "";
  el("type").parentElement.classList.remove("active");
  pendingIndex = null;
  resetCount();
}

/** 上翻历史时暂停追随，回到底部或选中末条时恢复自动跟随。 */
function onListScroll() {
  if (redraw || !visibleRows.length || !list.clientHeight) return;
  const bottom = list.scrollHeight - list.scrollTop - list.clientHeight < 2;
  if (!bottom) following = false;
  else if (selected === visibleRows.at(-1) && !selected?.draft && document.activeElement !== el("sql")) following = true;
  renderWindow();
}

/** 开始修改或选择文本时固定当前记录，继续接收和统计后台 SQL。 */
function pinSelection() {
  following = false;
}

/** 同步当前行的草稿标记。移出可见区域的行由 listItem 恢复标记。 */
function onDraftChanged(modified) {
  markDraft(list.querySelector('[aria-current="true"]'), modified);
}

const sqlEditor = createSqlEditor(pinSelection, onDraftChanged);
list.addEventListener("scroll", onListScroll, {passive: true});
new ResizeObserver(layoutList).observe(list);
el("query").oninput = updateFilter;
el("type").onchange = updateFilter;
el("reset").onclick = resetCount;
el("clear").onclick = clearHistory;
el("pause").onclick = togglePause;
if (window.openidea) {
  window.openidea.onMessage(receive);
  window.openidea.postMessage("ready");
}
scheduleRender();
