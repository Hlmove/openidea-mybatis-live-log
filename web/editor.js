/**
 * 工具窗口内的 SQL 编辑器，修改按日志记录分别保存在内存中。
 * @author houjinbao
 */
"use strict";

/** 初始化右侧编辑器。固定当前记录和更新左侧标记由列表负责。 */
function createSqlEditor(pinSelection, onDraftChanged) {
  const input = document.getElementById("sql");
  const highlight = document.getElementById("highlight");
  const editState = document.getElementById("editState");
  const revert = document.getElementById("revert");
  const format = document.getElementById("format");
  const clauses = /^(?:from|where|group|order|having|limit|offset|union|left|right|inner|outer|full|cross|join|set|values|returning|and|or)$/i;
  let current = null;
  let pretty = true;
  let originalTokens = [];
  let originalText = "";

  /** 仅在 SQL 子句边界换行，原有字面量、标识符和注释保留原文。 */
  function layout(tokens, multiline) {
    let previous = "";
    for (let i = 0; i < tokens.length; i++) {
      const [kind, text] = tokens[i];
      if (kind !== "kw") continue;
      const join = /^join$/i.test(text) && /^(?:left|right|inner|outer|full|cross)$/i.test(previous);
      previous = text;
      if (!i || join || !clauses.test(text) || tokens[i - 1][0]) continue;
      const gap = tokens[i - 1];
      if (multiline) {
        gap[1] = gap[1].replace(/\s+$/, /^(and|or)$/i.test(text) ? "\n  " : "\n");
      } else if (tokens[i - 2]?.[0] !== "comment") {
        // 保留行注释之后的换行，避免把下一子句变成注释。
        gap[1] = gap[1].replace(/\n[ \t]*$/, " ");
      }
    }
    return tokens;
  }

  /** 使用输入框的实际可用宽度，使高亮层与有滚动条的输入框保持相同的折行位置。 */
  function syncScroll() {
    highlight.style.width = `${input.clientWidth}px`;
    highlight.scrollTop = input.scrollTop;
    highlight.scrollLeft = input.scrollLeft;
  }

  /** 仅绘制文本。高亮层不改写输入框，保留原生光标、撤销和输入法行为。 */
  function paint(tokens) {
    const fragment = document.createDocumentFragment();
    for (const [kind, text] of tokens) {
      if (!kind) {
        fragment.append(document.createTextNode(text));
        continue;
      }
      const span = document.createElement("span");
      span.className = kind;
      span.textContent = text;
      fragment.append(span);
    }
    // textarea 在末尾换行后仍有空白行，pre 需要占位才能达到相同的滚动高度。
    if (input.value.endsWith("\n")) fragment.append(document.createTextNode("\u200b"));
    highlight.replaceChildren(fragment);
    syncScroll();
  }

  /** 用同一份草稿状态控制编辑提示与恢复按钮。 */
  function updateState() {
    const modified = Boolean(current?.draft);
    editState.textContent = modified ? "已修改" : "可编辑";
    editState.classList.toggle("modified", modified);
    revert.hidden = !modified;
    onDraftChanged(modified);
  }

  /** 切换记录、分行或恢复时重建文本。分行只影响展示，保留用户输入的完整草稿。 */
  function show(row) {
    current = row;
    originalTokens = row ? MyBatis.restore(row.template, row.raw).tokens : [];
    if (pretty) layout(originalTokens, true);
    originalText = originalTokens.map(part => part[1]).join("");
    let tokens = originalTokens;
    if (row?.draft) {
      tokens = MyBatis.scan(row.draft.text);
      if (row.draft.pretty !== pretty) layout(tokens, pretty);
    }
    input.value = row?.draft ? tokens.map(part => part[1]).join("") : originalText;
    input.setSelectionRange(0, 0);
    input.scrollTop = input.scrollLeft = 0;
    updateState();
    paint(tokens);
  }

  /** 编辑不改写原始 SQL、Mapper 或统计。撤销回原文时自动移除草稿。 */
  function edit() {
    if (!current) return;
    pinSelection();
    const text = input.value;
    if (text === originalText) delete current.draft;
    else current.draft = {text, pretty};
    updateState();
    paint(current.draft ? MyBatis.scan(text) : originalTokens);
  }

  /** 只放弃当前记录的修改，其他记录的草稿不受影响。 */
  function restoreOriginal() {
    if (!current) return;
    delete current.draft;
    show(current);
  }

  /** 在原始 SQL 与按子句分行之间切换，已有改动按草稿内容重新排版。 */
  function toggleFormat() {
    pretty = !pretty;
    format.setAttribute("aria-pressed", String(pretty));
    show(current);
  }

  /** 只建立文字选区，让用户自行按 Ctrl+C，不申请剪贴板权限。 */
  function selectSql() {
    input.focus();
    input.select();
  }

  input.addEventListener("focus", pinSelection);
  input.addEventListener("input", edit);
  input.addEventListener("scroll", syncScroll, {passive: true});
  new ResizeObserver(syncScroll).observe(input);
  format.onclick = toggleFormat;
  revert.onclick = restoreOriginal;
  document.getElementById("select").onclick = selectSql;
  return {show};
}
