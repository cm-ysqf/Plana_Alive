const test = require('node:test');
const assert = require('node:assert/strict');
const { readWindowText, sanitizeWindowText } = require('../ui/window-text.js');
const { sanitizeObservation } = require('../ui/awareness.js');
const signal = () => new AbortController().signal;
const observation = () => sanitizeObservation({ app: 'notepad', title: 'notes', fullscreen: false, handle: '1234', processId: 23 }, 0);
test('window identity stays local and invalid targets never execute a query', async () => {
  const o = observation();
  assert.equal(o.windowTarget.handle, '1234');
  assert.equal(JSON.stringify(o).includes('1234'), false);
  let calls = 0;
  assert.equal((await readWindowText({}, signal(), () => calls++)).status, 'unavailable');
  assert.equal((await readWindowText({ windowTarget: { handle: '1;exit', processId: 23 } }, signal(), () => calls++)).status, 'unavailable');
  assert.equal(calls, 0);
});
// 证件号、卡号、手机号在发出前遮盖；年份、时间戳和逐行排列的数字不受影响。
test('common personal identifiers are masked in window text and titles', () => {
  const text = sanitizeWindowText('电话 138 1234 5678，备用+86 13912345678；身份证 11010519900307123X；卡号 6222 0213 4567 8901 234；订单 2024 共 3 件，时间 1732800000000');
  assert.doesNotMatch(text, /1234 5678|13912345678|11010519900307123X|6222/);
  assert.match(text, /电话 \[手机号\]，备用\[手机号\]；身份证 \[证件号\]；卡号 \[卡号\]；/);
  assert.match(text, /订单 2024 共 3 件，时间 1732800000000/);
  assert.equal(sanitizeWindowText('2021 2022 2023 2024 年度对比'), '2021 2022 2023 2024 年度对比');
  assert.equal(sanitizeWindowText('6222\n0213\n4567\n8901'), '6222\n0213\n4567\n8901');
  assert.equal(sanitizeObservation({ app: 'notepad', title: '联系 13812345678 - 记事本', fullscreen: false }, 0).title, '联系 [手机号] - 记事本');
});
test('accessibility query is bounded, private fields excluded, text sanitized and capped', async () => {
  const o = observation();
  const content = await readWindowText(o, signal(), (_exe, args, options, done) => {
    assert.equal(options.windowsHide, true); assert.equal(options.timeout, 6000);
    const source = Buffer.from(args.at(-1), 'base64').toString('utf16le');
    assert.match(source, /FromHandle\(\[IntPtr\]1234\)/);
    assert.match(source, /IsPassword/); assert.match(source, /IsOffscreen/);
    assert.match(source, /GetVisibleRanges/); assert.doesNotMatch(source, /GetClipboard|CopyFromScreen/);
    done(null, JSON.stringify({ text: '正文 sk-abcdefghij test@example.com token=secret\n' + '字'.repeat(6500), truncated: true }));
  });
  assert.equal(content.status, 'readable'); assert.equal(content.truncated, true);
  assert.equal(content.text.length, 6000); assert.doesNotMatch(content.text, /abcdefghij|test@example|secret/);
  assert.equal(sanitizeWindowText('正文\u0000'), '正文');
});
test('query failures are explicit and cancellation prevents stale content', async () => {
  assert.equal((await readWindowText(observation(), signal(), (_e, _a, _o, done) => done(Error('timeout')))).status, 'unavailable');
  const controller = new AbortController(); controller.abort();
  await assert.rejects(readWindowText(observation(), controller.signal));
});
