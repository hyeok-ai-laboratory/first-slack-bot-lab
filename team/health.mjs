// Serialize observations separately from event storage and acknowledgement.
// Keep at most one pending refresh, even when PostgreSQL is slow.
export function socketHealth(pool) {
  let current,
    running,
    dirty = false;
  async function flush() {
    while (dirty) {
      dirty = false;
      const session = current;
      try {
        if (session.generation === undefined) {
          const {
            rows: [row],
          } = await pool.query(
            `
            insert into socket_health values(true,statement_timestamp(),pg_postmaster_start_time(),$1,1)
            on conflict(singleton) do update set observed=excluded.observed,boot=excluded.boot,
              connected=excluded.connected,generation=socket_health.generation+1
            returning generation`,
            [session.connected],
          );
          session.generation = row.generation;
        } else {
          await pool.query(
            `update socket_health set observed=statement_timestamp(),
            boot=pg_postmaster_start_time(),connected=$1 where generation=$2`,
            [session.connected, session.generation],
          );
        }
      } catch {
        console.warn('Socket observation unavailable');
      }
    }
  }
  function refresh() {
    dirty = true;
    if (!running)
      running = flush().finally(() => {
        running = undefined;
        if (dirty) return refresh();
      });
    return running;
  }
  return {
    open() {
      const session = { connected: false, closed: false };
      current = session;
      refresh();
      return {
        hello() {
          if (current !== session || session.closed) return;
          session.connected = true;
          return refresh();
        },
        close() {
          if (current !== session || session.closed) return running;
          session.connected = false;
          session.closed = true;
          return refresh();
        },
      };
    },
    refresh,
  };
}
