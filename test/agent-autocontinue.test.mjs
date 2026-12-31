import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Agent } from '../src/agent.mjs';
import { SiteError } from '../src/site.mjs';

function fakeSite(handlers) {
  const queue = [...handlers];
  const seen = [];
  return {
    name: 'Mock', seen,
    async check() { return { ok: true, signedOut: false, hasEditor: true, url: 'mock://', title: 'Mock' }; },
    async ask(payload) {
      seen.push(String(payload));
      const h = queue.length ? queue.shift() : '好了';
      if (typeof h === 'function') return h();
      if (h instanceof Error) throw h;
      return h;
    },
    async stop() {}, async newChat() { return true; }, async focus() { return true; },
  };
}

async function makeAgent(t, site, settings = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-auto-'));
  const workspace = path.join(dir, 'ws');
  await fs.mkdir(workspace);
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}));
  const agent = new Agent({ site, workspace, settings: { autoApprove: true, maxSteps: 10, ...settings } });
  t.after(() => agent.dispose());
  return { agent, workspace };
}

test('AUTO_STOPPED（半截正文）自动发「继续」，拼回完整 tool 调用后执行且不重复执行', async (t) => {
  const site = fakeSite([
    () => { const e = new SiteError('停了', 'AUTO_STOPPED'); e.partial = '先看看。\n```tool\nwrite {"path":"a.txt"}\n半截内容'; throw e; },
    '写完的后半段\n```',
    '搞定了',
  ]);
  const { agent, workspace } = await makeAgent(t, site);
  const r = await agent.send('写文件');
  assert.equal(r.ok, true, r.error);
  assert.equal(await fs.readFile(path.join(workspace, 'a.txt'), 'utf8'), '半截内容写完的后半段');
  assert.equal(site.seen.filter((x) => x === '继续').length, 1);
  const assistant = agent.timeline.filter((x) => x.type === 'assistant');
  assert.equal(assistant.length, 2);
  assert.match(assistant[0].text, /write \{"path":"a\.txt"\}[\s\S]*```$/);
  assert.equal(agent.timeline.filter((x) => x.type === 'tool' && x.name === 'write').length, 1);
});

test('连续 AUTO_STOPPED 3 次后停止，不无限续写', async (t) => {
  const stopErr = () => { const e = new SiteError('停了', 'AUTO_STOPPED'); e.partial = '半截 '; throw e; };
  const site = fakeSite([stopErr, stopErr, stopErr, stopErr, '不该走到这里']);
  const { agent } = await makeAgent(t, site);
  const r = await agent.send('写文件');
  assert.equal(r.ok, true, r.error);
  assert.equal(site.seen.filter((x) => x === '继续').length, 3);
  assert.ok(agent.timeline.some((x) => x.type === 'notice' && /已自动发送“继续”3 次仍未完成/.test(x.text)));
});

test('未闭合的 tool 围栏不执行工具，自动续写后执行', async (t) => {
  const site = fakeSite([
    '```tool\nwrite {"path":"b.txt"}\n内容上半',
    '内容下半\n```',
    '好了',
  ]);
  const { agent, workspace } = await makeAgent(t, site);
  const r = await agent.send('写');
  assert.equal(r.ok, true, r.error);
  assert.equal(await fs.readFile(path.join(workspace, 'b.txt'), 'utf8'), '内容上半内容下半');
  assert.equal(site.seen.filter((x) => x === '继续').length, 1);
});

test('一条命令同时命中多个危险原因：审批一次列出全部原因，拒绝后不执行', async (t) => {
  const cmd = 'Remove-Item -Recurse C:\\Windows; git reset --hard HEAD';
  const site = fakeSite(['```tool\nshell\n' + cmd + '\n```', '好了']);
  const { agent } = await makeAgent(t, site, { autoApprove: false });
  const seenReasons = [];
  let n = 0;
  agent.on('change', () => {
    const p = agent.pending;
    if (!p || seenReasons.includes(p.id)) return;
    seenReasons.push(p.id);
    n += 1;
    assert.ok(Array.isArray(p.reasons) && p.reasons.length === 2, JSON.stringify(p.reasons));
    assert.match(p.title, /递归删除工作区外或系统目录/);
    assert.match(p.title, /丢弃工作区改动/);
    agent.respond({ id: p.id, allow: false });
  });
  const r = await agent.send('跑');
  assert.equal(r.ok, true, r.error);
  assert.equal(n, 1);
  const tool = agent.timeline.find((x) => x.type === 'tool');
  assert.equal(tool.status, 'error');
  assert.match(tool.output, /用户拒绝/);
});

test('SEC-03 工程指令文件符号链接指向工作区外时不加载、不展示内容', async (t) => {
  const site = fakeSite(['好了']);
  const { agent, workspace } = await makeAgent(t, site);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-outside-'));
  t.after(() => fs.rm(outside, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}));
  const secret = path.join(outside, 'secret.txt');
  await fs.writeFile(secret, 'TOP-SECRET-CONTENT', 'utf8');
  await fs.mkdir(path.join(workspace, '.web-agent'), { recursive: true });
  const link = path.join(workspace, '.web-agent', 'instructions.md');
  let linked = true;
  try { await fs.symlink(secret, link, 'file'); } catch { linked = false; }
  if (!linked) {
    // Windows 没有创建符号链接的权限时用目录联接（junction）代替：同样能把读取导出工作区
    const dirLink = path.join(workspace, '.web-agent', 'instructions.md');
    await fs.rm(dirLink, { force: true }).catch(() => {});
    try { await fs.symlink(outside, dirLink, 'junction'); } catch { t.skip('当前环境无法创建符号链接'); return; }
  }
  const r = await agent.send('看看指令');
  assert.equal(r.ok, true, r.error);
  assert.equal(agent.settings.instructions, '');
  assert.ok(!site.seen.join('\n').includes('TOP-SECRET-CONTENT'));
  assert.ok(agent.timeline.some((x) => x.type === 'notice' && /没有加载工程自定义指令/.test(x.text)));
  // setWorkspace 也不能因为指令文件存在就提示“下一条会请你确认”
  const { agent: agent2 } = await makeAgent(t, fakeSite(['好了']));
  await agent2.setWorkspace(workspace);
  assert.ok(!agent2.timeline.some((x) => /带有 \.web-agent\/instructions\.md/.test(x.text || '')));
});

test('BUG-02 resetSession 重置会话引导与放行', async (t) => {
  const site = fakeSite(['好了']);
  const { agent } = await makeAgent(t, site);
  assert.equal((await agent.send('第一条')).ok, true);
  assert.equal(agent.conversationStarted, true);
  agent.resetSession();
  assert.equal(agent.conversationStarted, false);
  assert.equal(agent.sessionApprovals.size, 0);
  const firstPayload = site.seen[0];
  assert.equal((await agent.send('第二条')).ok, true);
  assert.ok(site.seen[1].includes('系统') || site.seen[1].length >= firstPayload.length - 50);
});
