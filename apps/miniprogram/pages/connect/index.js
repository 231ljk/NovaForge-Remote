const store = require('../../utils/store.js');

Page({
  data: {
    modes: ['control', 'observe'],
    modeIndex: 0,
    host: '',
    port: '',
    token: '',
    device: '',
    password: '',
    error: '',
  },

  onLoad: function () {
    const saved = store.load();
    if (!saved) return;
    this.setData({
      host: saved.host || '',
      port: saved.port ? String(saved.port) : '',
      token: saved.token || '',
      device: saved.device || '',
      modeIndex: saved.mode === 'observe' ? 1 : 0,
    });
  },

  onMode: function (e) {
    this.setData({ modeIndex: Number(e.detail.value) });
  },

  onHost: function (e) { this.setData({ host: e.detail.value }); },
  onPort: function (e) { this.setData({ port: e.detail.value }); },
  onToken: function (e) { this.setData({ token: e.detail.value }); },
  onDevice: function (e) { this.setData({ device: e.detail.value }); },
  onPassword: function (e) { this.setData({ password: e.detail.value }); },

  onStart: function () {
    const d = this.data;
    const host = String(d.host || '').trim();
    const port = Number(String(d.port || '').trim() || 8765);
    const credential = String(d.token || '').trim();
    const device = String(d.device || '').trim();
    const pw = d.password || '';
    if (!host || !credential || !device) {
      this.setData({ error: '请填写网关地址、令牌和设备号' });
      return;
    }
    const mode = this.data.modeIndex === 1 ? 'observe' : 'control';
    getApp().globalData.session = null;
    const cfg = { host: host, port: port, device: device, mode: mode };
    cfg.token = credential;
    cfg.pw = pw;
    getApp().globalData.pending = cfg;
    store.save(cfg);
    wx.navigateTo({ url: '/pages/control/index' });
  },
});
