// Loaded before cut0 when the Mac app starts it. The app holds the other end of this process's
// standard input: when the app is gone, however it went, the input ends and cut0 stops as it would
// on a plain stop signal. Only on the main thread: worker threads inherit --import and get an empty stdin.
import { isMainThread } from 'node:worker_threads';

if (isMainThread) {
  process.stdin.on('end', () => process.kill(process.pid, 'SIGTERM'));
  process.stdin.on('error', () => process.kill(process.pid, 'SIGTERM'));
  process.stdin.resume();
  process.stdin.unref?.();
}
