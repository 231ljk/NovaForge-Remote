// 连接参数的本地记忆：只存 host/port/token/device，密码默认不落盘。
const KEY = 'crossdesk.gateway';

function load() {
  try {
    return wx.getStorageSync(KEY) || null;
  } catch (error) {
    return null;
  }
}

function save(value) {
  try {
    const copy = {};
    Object.keys(value).forEach(function (key) {
      if (key !== 'pw') copy[key] = value[key];
    });
    wx.setStorageSync(KEY, copy);
  } catch (error) {
    // 存储失败不影响本次连接
  }
}

function wsUrl(host, port, token, path) {
  const route = path || '/ws';
  const query = '?token=' + encodeURIComponent(token);
  return 'ws://' + host + ':' + port + route + query;
}

module.exports = { load: load, save: save, wsUrl: wsUrl };
