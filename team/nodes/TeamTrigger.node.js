const { listen } = require('/opt/team/socket.mjs');
class TeamTrigger {
  description = {
    displayName: '팀 멘션 수신',
    name: 'teamTrigger',
    group: ['trigger'],
    version: 1,
    description: 'Socket Mode 수신과 재처리',
    defaults: { name: '팀 멘션 수신' },
    inputs: [],
    outputs: ['main'],
    properties: [],
  };
  async trigger() {
    return { closeFunction: await listen((json) => this.emit([[{ json }]])) };
  }
}
module.exports = { TeamTrigger };
