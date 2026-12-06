---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 698792bbe4e82ee6ccb56d3c5baba08b_9fe36aaff11d11f1ba5f525400ffa3eb
    ReservedCode1: gajwFNVaAnS4wxfNMC9kxahySUXxYxVNLfShvEtw8EW8CvICBbrncCHwHYEtLsgIsKA6TfpQS0OuYzO6n7twN51rZhl0k9vQn2N+SbkZIfecHm5rc4+j7W++OUFFVNVJIdPF9j/Lhg6WL/qB5mCM+errxm1+U6hh9L/mIR7Y3pj+WfiVTn5c0arw9bU=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 698792bbe4e82ee6ccb56d3c5baba08b_9fe36aaff11d11f1ba5f525400ffa3eb
    ReservedCode2: gajwFNVaAnS4wxfNMC9kxahySUXxYxVNLfShvEtw8EW8CvICBbrncCHwHYEtLsgIsKA6TfpQS0OuYzO6n7twN51rZhl0k9vQn2N+SbkZIfecHm5rc4+j7W++OUFFVNVJIdPF9j/Lhg6WL/qB5mCM+errxm1+U6hh9L/mIR7Y3pj+WfiVTn5c0arw9bU=
---

# CrossDesk 微信小程序控制端

用微信小程序远程控制已登录 CrossDesk 的电脑，链路：

小程序 <-> WebSocket (JSON-RPC) <-> `apps/gateway` <-> `crossdesk-cli agent --stdio` <-> 被控设备

## 1. 启动网关

```
cd apps/gateway
npm install
node src/main.js --port 8765 --token <自定令牌>
```

不传 `--token` 时网关会随机生成并打印。"crossdesk-cli" 不在 PATH 时用 `--native-binary` 指定完整路径。

## 2. 小程序连接

1. 微信开发者工具导入 `apps/miniprogram`，AppID 用测试号即可。
2. 详情 → 本地设置：勾选「不校验合法域名、web-view、TLS 版本以及 HTTPS 证书」。
3. 填写电脑局域网 IP、端口 `8765`、网关打印的令牌、被控设备 9 位号、设备密码，点「进入控制」。

## 3. 控制页手势

- 画面：每 180ms 拉一帧，服务端返回 PNG，可暂停/继续刷新。
- 轻点 = 单击，按住 380ms = 右键，按住 600ms = 长按，上下滑动 = 滚轮。
- 底部输入框发送文本，另有回车、退格、右键按钮。

## 4. 网关方法

`status` `connect` `disconnect` `frame` `screenshot` `tap` `double_tap` `right_click`
`long_press` `scroll` `drag` `text` `key` `hotkey` `release_inputs`

## 5. 限制

- 局域网调试依赖开发者工具关闭域名校验；真机需 `wss://` + 已备案域名。
- 设备密码不落盘，仅保存在内存，返回连接页需重新输入。
*（内容由AI生成，仅供参考）*
