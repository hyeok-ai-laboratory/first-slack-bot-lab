// Attach before the first checkout. Pool.end() can resolve before the last
// client has actually closed its socket.
export function track(pool) {
  const pending = new Set();
  pool.on('connect', (client) => {
    const closed = new Promise((resolve) => client.once('end', resolve));
    pending.add(closed);
    closed.then(() => pending.delete(closed));
  });
  return async () => {
    await pool.end();
    await Promise.all(pending);
  };
}
