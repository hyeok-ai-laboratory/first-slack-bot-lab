export const a = { id: 'A', revision: 1, confirmed: true, decision: 'A → 진행' };
export const b = { id: 'B', revision: 1, confirmed: true, decision: 'A → 완료' };
export const agreement = { ...b, revision: 2, decision: a.decision };

export async function link(pool) {
  await pool.query(
    "select lab16.begin_read('manual'); update lab16.target set task='A' where source='B'",
  );
}
