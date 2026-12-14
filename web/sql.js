/**
 * MyBatis 控制台记录解析器。不执行 SQL，不进行任何外部读写。
 * @author houjinbao
 */
"use strict";

const MyBatis = (() => {
  const numbers = /^(?:Byte|Short|Integer|Long|Float|Double|BigDecimal|BigInteger|Number|int)$/i;
  const digits = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const keywords = new Set(("select distinct as from where join inner outer left right full cross on and or not " +
    "group by order limit offset asc desc having union all exists in is null true false like between " +
    "insert into values update set delete case when then else end with recursive returning count sum max min avg " +
    "over partition cast coalesce truncate replace merge call create alter drop rename comment").split(" "));
  const statements = new Set(["SELECT", "INSERT", "UPDATE", "DELETE", "REPLACE", "MERGE", "CALL"]);
  const ddl = new Set(["CREATE", "ALTER", "DROP", "TRUNCATE", "RENAME", "COMMENT"]);

  /** 以日志中的 Java 类型决定是否加引号，避免将长整数转为 JS 浮点数。 */
  function literal(value, type) {
    if (numbers.test(type) && digits.test(value)) return value;
    if (/^Boolean$/i.test(type) && /^(true|false)$/i.test(value)) return value.toUpperCase();
    return "'" + value.replace(/'/g, "''") + "'";
  }

  /** 按类型后缀切分参数，字符串中的普通逗号、括号和空格保持原样。 */
  function parameters(text) {
    if (!text.trim()) return [];
    const result = [];
    const suffix = /\(([A-Za-z_$][\w.$]*(?:\[\])?)\)(?=,\s|$)/g;
    let pos = 0;
    while (pos < text.length) {
      if (text.startsWith("null", pos) && (pos + 4 === text.length || text.startsWith(", ", pos + 4))) {
        result.push("NULL");
        pos += 4;
      } else {
        suffix.lastIndex = pos;
        const match = suffix.exec(text);
        if (!match) return null;
        const value = text.slice(pos, match.index);
        // 数组对象地址、二进制流等不含实际值，不能伪造字面量。
        if (/^(?:byte\[\]|InputStream|Blob|Clob)$/i.test(match[1]) || /^\[B@[a-f0-9]+$/i.test(value)) return null;
        result.push(literal(value, match[1]));
        pos = suffix.lastIndex;
      }
      if (pos < text.length) pos += 2; // MyBatis 使用逗号和一个空格作为分隔符。
    }
    return result;
  }

  /** 扫描一个带引号的 SQL 片段，处理双写引号和反斜杠转义。 */
  function quotedEnd(sql, start) {
    const quote = sql[start];
    let i = start + 1;
    while (i < sql.length) {
      if (sql[i] === "\\") i += 2;
      else if (sql[i] !== quote) i++;
      else if (sql[i + 1] === quote) i += 2;
      else return i + 1;
    }
    return sql.length;
  }

  /** 提取真实的 JDBC 占位符、标识符、关键字和受引号或注释保护的片段。 */
  function scan(sql) {
    const tokens = [];
    const word = /[A-Za-z_][\w$]*/y;
    const dollar = /\$(?:[A-Za-z_]\w*)?\$/y;
    let plain = 0;
    let index = 0;
    while (index < sql.length) {
      const start = index;
      const c = sql[index];
      let type = "";
      dollar.lastIndex = word.lastIndex = index;
      if (c === "'" || c === '"' || c === "`") {
        index = quotedEnd(sql, start);
        type = c === "'" ? "str" : "ident";
      } else if (sql.startsWith("/*", start)) {
        const close = sql.indexOf("*/", start + 2);
        index = close === -1 ? sql.length : close + 2;
        type = "comment";
      } else if (sql.startsWith("--", start) || (c === "#" && sql[start + 1] !== ">" && sql[start + 1] !== "-")) {
        const close = sql.indexOf("\n", start);
        index = close === -1 ? sql.length : close;
        type = "comment";
      } else if (c === "$" && dollar.test(sql)) {
        const tag = sql.slice(start, dollar.lastIndex);
        const close = sql.indexOf(tag, dollar.lastIndex);
        index = close === -1 ? sql.length : close + tag.length;
        type = "str";
      } else if (c === "?" && /[?|&]/.test(sql[index + 1] || "")) {
        index += 2;
      } else if (c === "?") {
        index++;
        type = "slot";
      } else if (word.test(sql)) {
        index = word.lastIndex;
        if (keywords.has(sql.slice(start, index).toLowerCase())) type = "kw";
      } else index++;
      if (type) {
        if (start > plain) tokens.push(["", sql.slice(plain, start)]);
        tokens.push([type, sql.slice(start, index)]);
        plain = index;
      }
    }
    if (plain < sql.length) tokens.push(["", sql.slice(plain)]);
    return tokens;
  }

  /** 识别主语句类型。WITH 内部的子查询、注释和字符串不能决定整条 SQL 的类型。 */
  function statementKind(parts) {
    let cte = false;
    let depth = 0;
    for (const [type, text] of parts) {
      if (type === "comment") continue;
      if (!cte) {
        if (!type && /^[\s;({]*$/.test(text)) continue;
        if (type !== "kw") return "SQL";
        const first = text.toUpperCase();
        if (first !== "WITH") return statements.has(first) || ddl.has(first) ? first : "SQL";
        cte = true;
      } else if (!type) {
        // 只有未被引号或注释保护的括号才改变嵌套深度。
        for (const ch of text) {
          if (ch === "(") depth++;
          if (ch === ")") depth = Math.max(0, depth - 1);
        }
      } else if (type === "kw" && !depth && statements.has(text.toUpperCase())) {
        return text.toUpperCase();
      }
    }
    return cte ? "WITH" : "SQL";
  }

  /** 将具体语句归入工具栏的类型选项，未知类型统一放到其他。 */
  function category(kind) {
    if (ddl.has(kind)) return "DDL";
    return statements.has(kind) ? kind : "OTHER";
  }

  /** 一次性按顺序回填。参数数量不符时完整保留模板，不展示部分替换的语句。 */
  function restore(sql, raw) {
    const values = parameters(raw.trimEnd());
    const parts = scan(sql);
    const slots = parts.reduce((n, part) => n + (part[0] === "slot"), 0);
    const error = !values ? "日志中的参数值不完整或类型不支持" :
      slots !== values.length ? `${slots} 个占位符，收到 ${values.length} 个参数` : "";
    let next = 0;
    const tokens = error ? parts : parts.map(part => part[0] === "slot" ? ["value", values[next++]] : part);
    const kind = statementKind(parts);
    return {sql: tokens.map(part => part[1]).join(""), tokens, kind, error, count: slots};
  }

  /** 从 Spring Boot、Logback、StdOutImpl 等日志中提取线程、Mapper 和正文。 */
  function identify(text) {
    const match = /(?:={1,64}>\s*|^\s*)(Preparing|Parameters): ?/.exec(text);
    if (!match) return null;
    const prefix = text.slice(0, match.index).trim();
    const labels = Array.from(prefix.matchAll(/\[([^\]]{1,160})\]/g), item => item[1].trim())
      .filter(value => value && !/^(?:TRACE|DEBUG|INFO|WARN|ERROR|(?:\d{4}-\d\d-\d\d[ T])?\d\d:\d\d:\d\d.*)$/i.test(value));
    const end = prefix.replace(/[\s:\-]+$/, "").split(/\s+/).pop() || "";
    const mapper = /^[\w$]+(?:\.[\w$]+)+$/.test(end) && !/^\d/.test(end) ? end : "";
    const time = /\b(\d\d:\d\d:\d\d(?:[.,]\d{1,3})?)/.exec(prefix)?.[1];
    return {name: match[1], body: text.slice(match.index + match[0].length), thread: labels.join(" / "), mapper, time};
  }

  /** 构造当前工具窗口独享的配对缓存，同一运行中的交错线程按前缀区分。 */
  function createParser() {
    const pending = new Map();
    /** 处理新行，返回完整语句或可供面板解释的缺失原因。 */
    function accept(id, stream, text, at) {
      const source = id + "\0" + stream + "\0";
      if (!text) {
        for (const key of pending.keys()) if (key.startsWith(source)) pending.delete(key);
        return {issue: "overflow"};
      }
      const line = identify(text);
      if (!line) return null;
      const key = source + line.thread + "\0" + line.mapper;
      for (const [name, old] of pending) if (at - old.at > 30000) pending.delete(name);
      const before = pending.get(key);
      if (line.name === "Preparing") {
        // 缺失参数时不能让下一组连续日志永久陷入歧义。已收到参数后，新模板重新起组。
        pending.delete(key);
        const unresolved = before && !before.consumed && !line.thread;
        pending.set(key, {line, at, ambiguous: unresolved ? (before.ambiguous || 1) + 1 : 0});
        if (pending.size > 128) pending.delete(pending.keys().next().value);
        return {issue: "waiting"};
      }
      if (!before) return {issue: "missing"};
      pending.delete(key);
      if (before.ambiguous) {
        before.consumed = true;
        if (--before.ambiguous > 0) pending.set(key, before);
        return {issue: "ambiguous"};
      }
      const template = before.line.body.trim();
      if (!template) return {issue: "missing"};
      // 历史只保存文本和必要字段。右侧选中时再生成高亮片段，避免长期持有大量分词数组。
      const {sql, kind, error, count} = restore(template, line.body);
      return {sql, kind, error, count, template, raw: line.body, id, stream,
        thread: line.thread, mapper: line.mapper, time: before.line.time || new Date(before.at).toTimeString().slice(0, 8)};
    }
    return {accept, clear: () => pending.clear(), size: () => pending.size};
  }
  return {createParser, restore, scan, category};
})();

if (typeof module !== "undefined") module.exports = MyBatis;
