// CrossDesk gateway 的 WebSocket JSON-RPC 客户端。
// 请求 {"id":int,"method":string,"params":object}
// 响应 {"id":int,"ok":true,"result":object} 或 {"id":int,"ok":false,"error":{"code":string}}

const TIMEOUT = 10000;
const CONNECT_TIMEOUT = 6000;

class Rpc {
  constructor(options) {
    this.url = options.url;
    this.onClose = options.onClose || function () {};
    this.onError = options.onError || function () {};
    this.seq = 0;
    this.pending = {};
    this.task = null;
    this.closed = false;
  }

  connect(limit) {
    const ms = limit || CONNECT_TIMEOUT;
    const self = this;
    return new Promise(function (resolve, reject) {
      const task = wx.connectSocket({ url: self.url });
      self.task = task;
      let settled = false;
      const timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        self.close();
        reject(new Error('CONNECT_TIMEOUT'));
      }, ms);
      task.onOpen(function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });
      task.onMessage(function (event) {
        self.receive(event.data);
      });
      task.onError(function () {
        if (settled) {
          self.onError(new Error('SOCKET_ERROR'));
          return;
        }
        settled = true;
        clearTimeout(timer);
        reject(new Error('CONNECT_FAILED'));
      });
      task.onClose(function () {
        if (settled) self.shutdown();
      });
    });
  }

  receive(raw) {
    if (typeof raw !== 'string') return;
    let message = null;
    try {
      message = JSON.parse(raw);
    } catch (error) {
      return;
    }
    const entry = this.pending[message.id];
    if (!entry) return;
    delete this.pending[message.id];
    clearTimeout(entry.timer);
    if (message.ok) {
      entry.resolve(message.result || {});
      return;
    }
    const failure = new Error((message.error && message.error.code) || 'GATEWAY_ERROR');
    failure.code = failure.message;
    entry.reject(failure);
  }

  request(method, params, limit) {
    const ms = limit || TIMEOUT;
    if (this.closed || !this.task) return Promise.reject(new Error('SESSION_CLOSED'));
    const self = this;
    const id = ++this.seq;
    const body = JSON.stringify({ id: id, method: method, params: params || {} });
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        delete self.pending[id];
        const expired = new Error('TIMEOUT');
        expired.code = 'TIMEOUT';
        reject(expired);
      }, ms);
      self.pending[id] = { resolve: resolve, reject: reject, timer: timer };
      self.task.send(body);
      });
  }

  shutdown() {
    if (this.closed) return;
    this.closed = true;
    const pending = this.pending;
    this.pending = {};
    Object.keys(pending).forEach(function (key) {
      clearTimeout(pending[key].timer);
      const gone = new Error('SESSION_CLOSED');
      gone.code = 'SESSION_CLOSED';
      pending[key].reject(gone);
    });
    this.onClose();
  }

  close() {
    const task = this.task;
    this.task = null;
    this.shutdown();
    if (!task) return;
    try {
      task.close({ code: 1000 });
    } catch (error) {
      // 已经关闭时忽略
    }
  }
}

module.exports = { Rpc: Rpc };
