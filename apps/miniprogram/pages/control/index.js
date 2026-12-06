const rpcMod = require('../../utils/rpc.js');
const geo = require('../../utils/geometry.js');
const store = require('../../utils/store.js');

const MIN_INTERVAL = 180;

Page({
  data: {
      src: '',
      hint: '正在连接…',
      text: '',
      paused: false,
  },

  onLoad: function () {
    const cfg = getApp().globalData.pending;
    if (!cfg) {
      this.setData({ hint: '缺少连接参数，请返回重新填写' });
      return;
    }
    this.cfg = cfg;
    this.frameId = 0;
    this.paused = false;
    this.start();
  },

  start: function () {
    const self = this;
    const url = store.wsUrl(this.cfg.host, this.cfg.port, this.cfg.token);
    this.rpc = new rpcMod.Rpc({
      url: url,
      onClose: function () { self.setData({ hint: '连接已断开' }); },
    });
    this.rpc.connect().then(function () {
      return self.rpc.request('connect', {
        device: self.cfg.device,
        mode: self.cfg.mode,
        password: self.cfg.pw,
      }, 20000);
    }).then(function (res) {
      self.setData({ hint: '已连接 ' + (res.device || self.cfg.device) });
      self.pump();
    }).catch(function (err) {
      self.setData({ hint: '连接失败：' + (err.code || err.message) });
    });
  },

  pump: function () {
    const self = this;
    if (!this.rpc || this.paused) return;
    this.rpc.request('frame', { max_edge: 1280 }).then(function (res) {
      if (res.unchanged || !res.png) return;
      self.frameId = res.frameId;
      self.frameWidth = res.width;
      self.frameHeight = res.height;
      self.setData({ src: res.png });
    }).catch(function (err) {
      self.setData({ hint: '取帧失败：' + (err.code || err.message) });
    }).then(function () {
      if (self.paused) return;
      setTimeout(function () { self.pump(); }, MIN_INTERVAL);
    });
  },

  onImageLoad: function () {
    if (this.rect) return;
    const self = this;
    wx.createSelectorQuery().in(this).select('.screen').boundingClientRect(function (rect) {
      self.rect = rect;
    }).exec();
  },

  onTouchMove: function (e) {
    this.lastMove = e.touches[0];
  },

  onTouchStart: function (e) {
    const t = e.touches[0];
    this.startAt = { x: t.clientX, y: t.clientY, time: Date.now() };
  },

  region: function () {
    return geo.contain(this.frameWidth, this.frameHeight, this.rect);
  },

  onTouchEnd: function (e) {
    const s = this.startAt;
    this.startAt = null;
    if (!s) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    const hold = Date.now() - s.time;
    const pos = geo.normalize(s.x, s.y, this.region());
    if (!pos || !this.rpc) return;
    const moved = Math.sqrt(dx * dx + dy * dy);
    if (moved < 12) {
      if (hold > 600) return this.call('long_press', { x: pos.x, y: pos.y, holdMs: 500 });
      if (hold > 380) return this.call('right_click', { x: pos.x, y: pos.y });
      return this.call('tap', { x: pos.x, y: pos.y });
    }
    const ticks = geo.scrollTicks(dy);
    if (!ticks) return;
    this.call('scroll', {
      x: pos.x, y: pos.y,
      direction: ticks > 0 ? 'down' : 'up',
      ticks: Math.abs(ticks),
    });
  },

  call: function (method, params) {
    const self = this;
    if (!this.rpc) return Promise.resolve();
    return this.rpc.request(method, params, 8000).catch(function (err) {
      self.setData({ hint: '操作失败：' + (err.code || err.message) });
    });
  },

  onText: function (e) {
    this.setData({ text: e.detail.value });
  },

  send: function () {
    const v = String(this.data.text || '');
    if (!v) return;
    this.call('text', { text: v });
    this.setData({ text: '' });
  },

  enter: function () {
    this.call('key', { key: 'Return' });
  },

  rightClick: function () {
    this.call('right_click', { x: 0.5, y: 0.5 });
  },
  backspace: function () {
    this.call('key', { key: 'BackSpace' });
  },

  toggle: function () {
    const paused = !this.data.paused;
    this.setData({ paused: paused, hint: paused ? '已暂停刷新' : '已恢复刷新' });
    this.paused = paused;
    if (!paused) this.pump();
  },

  onUnload: function () {
    this.paused = true;
    if (!this.rpc) return;
    const rpc = this.rpc;
    this.rpc = null;
    rpc.request('release_inputs', {}, 2000).catch(function () {}).then(function () {
      return rpc.request('disconnect', {}, 2000).catch(function () {});
    }).then(function () {
      rpc.close();
    });
  },
});
