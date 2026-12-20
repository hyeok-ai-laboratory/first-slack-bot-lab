import { pinned, samples as pages } from '../27/boundary.mjs';
import { samples } from '../24/sample.mjs';

export function sample() {
  const { note, task } = pages(pinned())[0];
  note.properties = { 확정: { checkbox: true } };
  const text = (plain_text) => [{ type: 'text', plain_text }];
  task.properties = { 제목: { title: text('A') }, 상태: { rich_text: text('진행') } };
  return { note, task, github: samples()[0].github };
}
