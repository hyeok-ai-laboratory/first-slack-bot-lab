const fs = require('node:fs');
const assert = require('node:assert/strict');
const pg = require('pg');
async function run() {
  assert.deepEqual(process.argv.slice(2), [
    'compose',
    '--env-file',
    '.local/toast-private.env',
    '-p',
    'toast-private',
    '-f',
    'compose.yaml',
    'exec',
    '-T',
    'db',
    'psql',
    '-X',
    '-qAt',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'lab',
    '-d',
    'lab',
  ]);
  const config = JSON.parse(fs.readFileSync(__dirname + '/db.json', 'utf8'));
  assert.equal(config.host, '127.0.0.1');
  const db = new pg.Client(config);
  try {
    await db.connect();
    const results = await db.query(fs.readFileSync(0, 'utf8'));
    for (const result of results)
      for (const row of result.rows) console.log(Object.values(row).join('|'));
  } finally {
    await db.end();
  }
}
run().catch(() => {
  process.exitCode = 1;
});
