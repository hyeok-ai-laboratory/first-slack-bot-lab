import { createServer } from 'node:net';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';

export async function availablePort(host) {
  const probe = createServer((socket) => socket.destroy());
  probe.listen({ host, port: 0, exclusive: true });
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve, reject) =>
    probe.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

export function startupCause(file) {
  let log;
  try {
    log = readFileSync(file, 'utf8');
  } catch {
    return 'log_unavailable';
  }
  if (/could not bind IPv4 address "127\.0\.0\.1": Address already in use/.test(log))
    return 'port_busy';
  if (/could not (?:create|resize|map) shared memory segment|could not create semaphores/.test(log))
    return 'shared_memory_or_semaphores';
  if (/No space left on device/.test(log)) return 'no_space';
  return 'unclassified';
}
