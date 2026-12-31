// 与本地服务通信的小封装：令牌只放在请求头（EventSource 除外，它只能带 query）。

export const TOKEN = document.querySelector('meta[name="web-agent-token"]')?.content || '';
const authHeaders = { 'x-web-agent': '1', 'x-web-agent-token': TOKEN };

export async function fetchState() {
  const res = await fetch('/api/state', { cache: 'no-store', headers: authHeaders });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

export async function api(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || (res.ok ? '操作没成功' : 'HTTP ' + res.status));
  }
  return data;
}

export function baseName(p) {
  if (!p) return '';
  const parts = String(p).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

export function timeText(ts) {
  try {
    return new Date(ts).toLocaleTimeString('zh-CN', {
      hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch { return ''; }
}
