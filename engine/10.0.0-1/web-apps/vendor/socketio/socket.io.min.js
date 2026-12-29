/*!
 * 取代 socket.io 用戶端的本機版本（AGPL-3.0）。
 *
 * 編輯器原本用 socket.io 連到文件伺服器。這個檔提供它用到的那一小部分介面，
 * 但不連網路：訊息經由 BroadcastChannel 送到開著這份文件的頁面（app/server.js），
 * 由頁面自己扮演伺服器。
 *
 * 作法參考 JmiCast/officelocal 的 socket.io-shim.js（AGPL-3.0）。
 */
(function (root, factory) {
  if (typeof exports === 'object' && typeof module !== 'undefined') module.exports = factory();
  else if (typeof define === 'function' && define.amd) define(factory);
  else (typeof globalThis !== 'undefined' ? globalThis : root || self).io = factory();
})(this, function () {
  'use strict';

  var CONNECT_TIMEOUT = 8000;

  // 編輯器給的 path 長這樣：<引擎網址>/doc/<文件代號>/c
  function endpointOf(path) {
    var url = new URL(path || '', location.href);
    var match = /^(.*\/)doc\/([^/]+)\/c\/?$/.exec(url.pathname);
    return match && { base: url.origin + match[1], key: decodeURIComponent(match[2]) };
  }

  function Socket(options) {
    var self = this;
    this.auth = options.auth || {};
    this.connected = false;
    this.id = null;
    this._events = {};
    this._endpoint = endpointOf(options.path);
    this._socketId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    this._timer = null;
    var chain = function () { return this; };
    // 編輯器會透過 socket.io 的 manager 調整重連；本機頻道不會斷，只要有這些函式就好。
    this.io = { opts: { transports: options.transports || [] }, on: chain, off: chain, reconnectionAttempts: chain, reconnectionDelay: chain, reconnectionDelayMax: chain };
    if (this._endpoint) {
      this._channel = new BroadcastChannel('wenfang:' + this._endpoint.key);
      this._channel.onmessage = function (event) { self._receive(event.data); };
    }
    setTimeout(function () { self.connect(); }, 0);
  }

  Socket.prototype = {
    on: function (name, fn) {
      (this._events[name] = this._events[name] || []).push(fn);
      return this;
    },
    off: function (name, fn) {
      this._events[name] = fn ? (this._events[name] || []).filter(function (f) { return f !== fn; }) : [];
      return this;
    },
    _fire: function (name, value) {
      (this._events[name] || []).slice().forEach(function (fn) { fn(value); });
    },
    _post: function (type, data) {
      this._channel.postMessage({ to: 'server', kind: 'socket', socket: this._socketId, type: type, data: data, base: this._endpoint.base });
    },
    _receive: function (message) {
      if (!message || message.to !== 'socket' || message.socket !== this._socketId) return;
      if (message.type === 'connect') {
        clearTimeout(this._timer);
        this.connected = true;
        this.id = this._socketId;
        this._fire('connect');
      } else if (message.type === 'message') {
        this._fire('message', message.data);
      } else if (message.type === 'disconnect') {
        this.connected = false;
        this._fire('disconnect', 'io server disconnect');
      }
    },
    connect: function () {
      var self = this;
      if (this.connected) return this;
      if (!this._endpoint) {
        this._fire('connect_error', new Error('unexpected socket path'));
        return this;
      }
      clearTimeout(this._timer);
      this._timer = setTimeout(function () { self._fire('connect_error', new Error('the page did not answer')); }, CONNECT_TIMEOUT);
      this._post('connect');
      return this;
    },
    emit: function (name, data) {
      if (name === 'message' && this._endpoint) this._post('message', data);
      return this;
    },
    send: function (data) { return this.emit('message', data); },
    disconnect: function () {
      clearTimeout(this._timer);
      if (this.connected) {
        this.connected = false;
        this._post('disconnect');
        this._fire('disconnect', 'io client disconnect');
      }
      return this;
    },
  };
  Socket.prototype.open = Socket.prototype.connect;
  Socket.prototype.close = Socket.prototype.disconnect;

  function io(first, second) {
    return new Socket((typeof first === 'object' && first) || second || {});
  }
  io.io = io;
  io.connect = io;
  io.Socket = Socket;
  return io;
});
