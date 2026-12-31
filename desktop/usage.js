// 读取 Claude Code 留在本机的记录，算出今天用了多少 token。
// 只取用量数字和“是否在工作”，对话内容读过就丢，不保存、不外传。
const fs = require('fs'), path = require('path'), os = require('os');
const KEYS = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'];
const QUIET = 3 * 60e3; // 这么久没有新记录，就当作停了
const roots = () => [...new Set([process.env.CLAUDE_CONFIG_DIR, path.join(os.homedir(), '.claude'), path.join(os.homedir(), '.config', 'claude')].filter(Boolean))].map(d => path.join(d, 'projects'));
const midnight = now => new Date(now).setHours(0, 0, 0, 0); // 按本机时区算“今天”

function createUsage({ dirs = roots(), now = Date.now } = {}) {
  let day = midnight(now()), files = new Map(), calls = new Map(), turns = 0, last = 0, found = false, sum = blank();
  function blank() { return Object.fromEntries(KEYS.map(k => [k, 0])); }

  async function walk(dir, out) {
    let list; try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of list) { const p = path.join(dir, e.name); if (e.isDirectory()) await walk(p, out); else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p); }
    return out;
  }
  function line(buf, f, first) {
    if (!buf.includes('"type":"assistant"') && !buf.includes('"type":"user"')) return;
    let d; try { d = JSON.parse(buf.toString('utf8')); } catch { return; }
    const at = Date.parse(d.timestamp), m = d.message; if (!m || !(at >= day)) return;
    if (d.type === 'assistant') {
      const u = m.usage, id = m.id || d.uuid;
      if (u) { // 同一次回复会记好几行，按编号只算一次，取较大的数
        const old = calls.get(id) || blank(), next = blank();
        for (const k of KEYS) { next[k] = Math.max(old[k], Number(u[k]) || 0); sum[k] += next[k] - old[k]; }
        calls.set(id, next); last = next.output_tokens;
      }
      if (d.isSidechain) return;
      const end = !!m.stop_reason && m.stop_reason !== 'tool_use' && m.stop_reason !== 'pause_turn';
      if (end && f.busy && !first) turns++;
      f.busy = !end; f.at = at;
    } else if (d.type === 'user' && !d.isSidechain && !d.isMeta && !d.isCompactSummary) {
      const c = m.content, s = typeof c === 'string' ? c : (Array.isArray(c) && c[0] && c[0].text) || '';
      f.busy = !/^\[Request interrupted|^<(local-)?command-/.test(s); f.at = at;
    }
  }
  async function read(p, f, size) {
    const first = !f.seen; f.seen = true;
    if (size < f.pos) f.pos = 0; // 文件被重写
    if (size === f.pos) return;
    await lines(p, f.pos, size, l => { f.pos += l.length + 1; line(l, f, first); });
  }
  async function lines(p, start, size, fn) {
    let rest = [];
    for await (const chunk of fs.createReadStream(p, { start, end: size - 1, highWaterMark: 1 << 20 })) {
      let a = 0, b;
      while ((b = chunk.indexOf(10, a)) >= 0) { rest.push(chunk.subarray(a, b)); const l = Buffer.concat(rest); rest = []; fn(l); a = b + 1; }
      if (a < chunk.length) rest.push(chunk.subarray(a)); // 没写完的一行，下次再读
    }
  }
  // 今天之前 n 天里，每个用过的日子各用了多少
  async function history(n) {
    const end = midnight(now()), from = new Date(end).setDate(new Date(end).getDate() - n), seen = new Map(), list = [];
    for (const d of dirs) await walk(d, list);
    for (const p of list) try {
      const s = await fs.promises.stat(p); if (s.mtimeMs < from || !s.size) continue;
      await lines(p, 0, s.size, buf => {
        if (!buf.includes('"type":"assistant"')) return;
        let d; try { d = JSON.parse(buf.toString('utf8')); } catch { return; }
        const at = Date.parse(d.timestamp), u = d.type === 'assistant' && d.message && d.message.usage; if (!u || !(at >= from && at < end)) return;
        const id = d.message.id || d.uuid, c = seen.get(id) || { day: midnight(at), ...blank() };
        for (const k of KEYS) c[k] = Math.max(c[k], Number(u[k]) || 0); seen.set(id, c);
      });
    } catch {}
    const by = new Map(); for (const c of seen.values()) { const t = by.get(c.day) || blank(); for (const k of KEYS) t[k] += c[k]; by.set(c.day, t); }
    return [...by.values()];
  }
  async function scan(full = true) {
    if (midnight(now()) !== day) { day = midnight(now()); files = new Map(); calls = new Map(); sum = blank(); full = true; }
    let list = [...files.keys()];
    if (full) { list = []; for (const d of dirs) await walk(d, list); if (list.length) found = true; }
    for (const p of list) {
      let s; try { s = await fs.promises.stat(p); } catch { files.delete(p); continue; }
      if (s.mtimeMs < day) continue; // 今天没动过
      let f = files.get(p); if (!f) files.set(p, f = { pos: 0, busy: false, at: 0, seen: false });
      try { await read(p, f, s.size); } catch {}
      f.mtime = s.mtimeMs;
    }
    const busy = [...files.values()].some(f => f.busy && now() - Math.max(f.at, f.mtime || 0) < QUIET);
    return { found, day, usage: { ...sum }, calls: calls.size, turns, busy, last };
  }
  return { scan, history };
}
module.exports = { createUsage };
