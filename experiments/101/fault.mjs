import assert from 'node:assert/strict';

// Only the disposable loopback fixture is modified. Keep the post visible
// before tearing down its HTTP response. Never drop a second urgent post.
export function loseFirstUrgent(source) {
  const anchor = 'posts.push(body);';
  assert.equal(source.split(anchor).length, 2, 'expected one mock post recorder');
  return source.replace(
    anchor,
    anchor +
      `
    if (body.text.startsWith('긴급 ·') &&
        posts.filter(p=>p.text.startsWith('긴급 ·')).length===1) return res.destroy();`,
  );
}
