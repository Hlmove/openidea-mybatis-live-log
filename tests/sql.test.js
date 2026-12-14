/**
 * 不依赖项目或数据库的 SQL 还原回归用例。运行 node tests/sql.test.js。
 * @author houjinbao
 */
"use strict";
const assert = require("node:assert/strict");
const {restore, createParser} = require("../web/sql.js");

/** 检查字符串、数值精度、时间、空值和 SQL 的词法边界。 */
function checkValues() {
  assert.equal(restore("select ?, ?, ?, ?, ?, ?", "O'Reilly, 济南?(String), null, 9876543210987654321(Long), -1.2300(BigDecimal), true(Boolean), 2026-12-14 10:00:01.123(Timestamp)").sql,
    "select 'O''Reilly, 济南?', NULL, 9876543210987654321, -1.2300, TRUE, '2026-12-14 10:00:01.123'");
  assert.equal(restore("SELECT '?' AS `?`, \"?\", $$?$$, ? /* ? */ -- ?", "x?y(String)").sql,
    "SELECT '?' AS `?`, \"?\", $$?$$, 'x?y' /* ? */ -- ?");
  assert.equal(restore("SELECT ? FROM t WHERE k = ?", "(String), null(String)").sql, "SELECT '' FROM t WHERE k = 'null'");
  assert.equal(restore("SELECT 1", "").sql, "SELECT 1");
  assert.equal(restore("SELECT ?", "  内容  (String)   ").sql, "SELECT '  内容  '");
  assert.equal(restore("SELECT '?''?' AS q, ?", "2(Integer)").sql, "SELECT '?''?' AS q, 2");
  assert.equal(restore("SELECT ? # ?", "OK(String)").sql, "SELECT 'OK' # ?");
  assert.equal(restore("SELECT ? FROM t WHERE k = ?", "1(Long)").sql, "SELECT ? FROM t WHERE k = ?");
  assert.ok(restore("SELECT ?", "[B@1234(byte[])").error);
  assert.ok(restore("SELECT ?", "not-complete").error);
  assert.ok(restore("SELECT ?", "").error);
}

/** 不同线程、运行实例及流交错时，参数必须与对应的模板配对。 */
function checkPairing() {
  const parser = createParser();
  const a = "2026-12-14 09:18:36.100 DEBUG 7 --- [ worker-1] c.demo.UserMapper.find : ==> ";
  const b = "2026-12-14 09:18:36.111 DEBUG 7 --- [ worker-2] c.demo.UserMapper.find : ==> ";
  parser.accept("r1", "stdout", a + " Preparing: SELECT ? AS a", 1);
  parser.accept("r1", "stdout", b + " Preparing: SELECT ? AS b", 2);
  parser.accept("r1", "stderr", b + " Preparing: SELECT ? AS c", 3);
  parser.accept("r2", "stdout", a + " Preparing: SELECT ? AS d", 4);
  assert.equal(parser.accept("r1", "stdout", b + "Parameters: 11(Integer)", 5).sql, "SELECT 11 AS b");
  assert.equal(parser.accept("r2", "stdout", a + "Parameters: 33(Integer)", 6).sql, "SELECT 33 AS d");
  assert.equal(parser.accept("r1", "stderr", b + "Parameters: 44(Integer)", 7).sql, "SELECT 44 AS c");
  const row = parser.accept("r1", "stdout", a + "Parameters: 22(Integer)", 8);
  assert.equal(row.sql, "SELECT 22 AS a");
  assert.equal(row.thread, "worker-1");
  assert.equal(row.mapper, "c.demo.UserMapper.find");
  assert.equal(parser.size(), 0);
  assert.equal(parser.accept("r1", "stdout", "==> Parameters: 5(Integer)", 9).issue, "missing");
  parser.accept("r1", "stdout", "==> Preparing: SELECT ? AS a", 10);
  parser.accept("r1", "stdout", "==> Preparing: SELECT ? AS b", 11);
  assert.equal(parser.accept("r1", "stdout", "==> Parameters: 1(Long)", 12).issue, "ambiguous");
  assert.equal(parser.accept("r1", "stdout", "==> Parameters: 2(Long)", 13).issue, "ambiguous");
  parser.accept("r1", "stdout", "Preparing: SELECT 1", 14);
  assert.equal(parser.accept("r1", "stdout", "Parameters: ", 15).sql, "SELECT 1");
  parser.accept("r1", "stdout", "Preparing: SELECT ?", 16);
  assert.equal(parser.accept("r1", "stdout", "Parameters: 2(Long)", 31017).issue, "missing");
  parser.accept("r1", "stdout", "Preparing: SELECT ?", 32001);
  parser.clear();
  assert.equal(parser.accept("r1", "stdout", "Parameters: 1(Long)", 32002).issue, "missing");
  // 缺少一条 Parameters 后应保守跳过歧义组，并从下一条完整语句恢复。
  parser.accept("r1", "stdout", "Preparing: SELECT ? AS old", 32003);
  parser.accept("r1", "stdout", "Preparing: SELECT ? AS uncertain", 32004);
  assert.equal(parser.accept("r1", "stdout", "Parameters: 3(Long)", 32005).issue, "ambiguous");
  parser.accept("r1", "stdout", "Preparing: SELECT ? AS fresh", 32006);
  assert.equal(parser.accept("r1", "stdout", "Parameters: 4(Long)", 32007).sql, "SELECT 4 AS fresh");
  parser.accept("r1", "stdout", "[2026-12-14 10:11:23.000] [worker] ==> Preparing: SELECT ?", 32008);
  assert.equal(parser.accept("r1", "stdout", "[2026-12-14 10:11:23.004] [worker] ==> Parameters: 9(Long)", 32009).sql, "SELECT 9");
}

checkValues();
checkPairing();
console.log("SQL value and stream pairing checks passed");
