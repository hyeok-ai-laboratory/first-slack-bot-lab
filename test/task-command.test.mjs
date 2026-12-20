import test from 'node:test';
import assert from 'node:assert/strict';
import { taskCommand } from '../team/task-command.mjs';
test('업무 등록과 상태 변경을 구분하고 제목 끝 글자를 보존한다', () => {
  for (const input of ['업무 등록 API 점검', 'API 점검 업무 등록해줘', '할 일 추가 API 점검']) {
    assert.deepEqual(taskCommand(input), { op: 'create', name: 'API 점검', status: '대기' });
  }
  assert.deepEqual(taskCommand('업무 가을 진행으로 변경해줘'), {
    op: 'change',
    name: '가을',
    status: '진행',
  });
  assert.deepEqual(taskCommand('가상 연동 점검 업무 완료로 변경'), {
    op: 'change',
    name: '가상 연동 점검',
    status: '완료',
  });
  assert.deepEqual(taskCommand('업무 조회 API 점검'), { op: 'get', name: 'API 점검' });
  assert.equal(taskCommand('업무 목록').op, 'list');
});
test('일정, 승인, 잘못된 업무 명령은 새 업무를 만들지 않는다', () => {
  for (const input of ['내일 오후 3시 회의 등록해줘', '승인', '5분뒤 알림줘'])
    assert.equal(taskCommand(input), undefined);
  for (const input of [
    '업무 등록',
    '업무 A 삭제',
    '업무 등록 <!channel>',
    '업무 등록 ' + '가'.repeat(61),
  ])
    assert.equal(taskCommand(input).op, 'help');
});
