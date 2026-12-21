class Lookup {
  description = {
    displayName: '가상 질문 검색',
    name: 'lookup',
    group: ['transform'],
    version: 1,
    description: '격리된 로컬 수신기에서 후속 질문 근거 확인',
    defaults: { name: '가상 질문 검색' },
    inputs: ['main'],
    outputs: ['main'],
    properties: [],
  };
  async execute() {
    const { pool } = require('/opt/team/api.mjs');
    const { lookup } = require('/opt/experiments/156/search.mjs');
    const [{ json }] = this.getInputData();
    return (await lookup(pool, json.id)) ? [[{ json }]] : [[]];
  }
}
module.exports = { Lookup };
