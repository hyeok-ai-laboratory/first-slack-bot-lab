const { processEvent, respond, scheduledCollection } = require('/opt/team/approval.mjs');
const { pool } = require('/opt/team/api.mjs');
class Team {
  description = {
    displayName: '팀 업무',
    name: 'team',
    group: ['transform'],
    version: 1,
    description: '확정 근거와 승인 확인 또는 스레드 회신',
    defaults: { name: '팀 업무' },
    inputs: ['main'],
    outputs: ['main'],
    properties: [
      {
        displayName: '단계',
        name: 'step',
        type: 'options',
        options: [
          { name: '회의록 수집', value: 'collect' },
          { name: '검토', value: 'review' },
          { name: '연결과 미확인 처리 기록', value: 'observe' },
          { name: '응답', value: 'reply' },
        ],
        default: 'review',
      },
    ],
  };
  async execute() {
    const step = this.getNodeParameter('step', 0);
    if (step === 'collect') return [[{ json: { confirmed: await scheduledCollection() } }]];
    if (step === 'observe') {
      const { rows } = await pool.query('select record_bot_sample() as recorded');
      return [[{ json: rows[0] }]];
    }
    const [{ json }] = this.getInputData();
    if (step === 'reply') await respond(json.id);
    else if (!(await processEvent(json.id))) return [[]];
    return [[{ json }]];
  }
}
module.exports = { Team };
