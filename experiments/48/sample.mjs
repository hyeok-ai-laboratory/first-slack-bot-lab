export const pages = [
  { id: 'A', revision: 2, confirmed: true, decision: 'A → 진행' },
  { id: 'B', revision: 1, confirmed: true, decision: 'B → 완료' },
];
export const withdrawn = [{ ...pages[0], revision: 3, confirmed: false }, pages[1]];
export const index = [
  { ...pages[0], scope: 'other', embedding: [1, 0] },
  { ...pages[0], scope: 'lab', revision: 1, embedding: [1, 0] },
  { ...pages[0], scope: 'lab', embedding: [0.95, 0.05] },
  { ...pages[1], scope: 'lab', embedding: [0.05, 0.95] },
];
