// grep 的正则匹配跑在独立线程里：主线程可以超时/中止后 terminate() 这个线程，
// 即使正则发生灾难性回溯也不会卡住 HTTP/SSE 服务。
import { parentPort, workerData } from 'node:worker_threads';

let re = null;
try {
  re = new RegExp(workerData.pattern);
} catch (err) {
  parentPort.postMessage({ error: err?.message || String(err) });
}
if (re) {
  parentPort.postMessage({ ready: true });
  parentPort.on('message', ({ id, lines }) => {
    const hits = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (re.test(lines[i])) hits.push(i);
    }
    parentPort.postMessage({ id, hits });
  });
}
