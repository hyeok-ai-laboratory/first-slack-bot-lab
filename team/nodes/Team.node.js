const { processEvent, respond } = require('/opt/team/approval.mjs');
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
          { name: '검토', value: 'review' },
          { name: '응답', value: 'reply' },
        ],
        default: 'review',
      },
    ],
  };
  async execute() {
    const [{ json }] = this.getInputData();
    if (this.getNodeParameter('step', 0) === 'reply') await respond(json.id);
    else if (!(await processEvent(json.id))) return [[]];
    return [[{ json }]];
  }
}
module.exports = { Team };
