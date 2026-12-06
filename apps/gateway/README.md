---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 698792bbe4e82ee6ccb56d3c5baba08b_9e83888bf11d11f1ba5f525400ffa3eb
    ReservedCode1: AxoyWwY2DoJWk2Qoc44RXuvIlKnMJn8kkl2YmBrBzzUXARcuAKJD8KV5W2zxkaGCAfaK33K9dcjx3vzO4edWOVUn9n7HHGiZGW7EOh3ZUMd1Rma1sTmWmg52Yz6uho40y/m999ipbTKQ/WgPMo2sPu0PE8iAconllOgi6WdnnDUDTrODDROHnQczaoI=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 698792bbe4e82ee6ccb56d3c5baba08b_9e83888bf11d11f1ba5f525400ffa3eb
    ReservedCode2: AxoyWwY2DoJWk2Qoc44RXuvIlKnMJn8kkl2YmBrBzzUXARcuAKJD8KV5W2zxkaGCAfaK33K9dcjx3vzO4edWOVUn9n7HHGiZGW7EOh3ZUMd1Rma1sTmWmg52Yz6uho40y/m999ipbTKQ/WgPMo2sPu0PE8iAconllOgi6WdnnDUDTrODDROHnQczaoI=
---

# `@crossdesk/gateway`

把 `crossdesk-cli agent --stdio` 的 native automation 协议转成 WebSocket JSON-RPC，供微信小程序等端侧调用。

```
端侧 <-> WebSocket(JSON-RPC, 带 token) <-> 本进程 <-> child_process(crossdesk-cli agent)
```

## 安装与启动

```
cd apps/gateway
npm install
node src/main.js --port 8765 --token <自定令牌>
```

启动后打印：

```
crossdesk-gateway listening on ws://0.0.0.0:8765/ws
token: <令牌>
```

## 参数

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--host` | `0.0.0.0` | 监听地址 |
| `--port` | `8765` | 监听端口 |
| `--path` | `/ws` | WebSocket 路径 |
| `--token` | 随机生成 | 访问令牌，放 query：`?token=` |
| `--native-binary` / `--cli` | `crossdesk-cli` | native agent 可执行文件 |
| `--native-args` | 空 | 给脚本宿主补前置参数，仅供联调测试 |
| `--server` | `crossdesk.app` | CrossDesk 服务端 |
| `--server-port` | `9099` | 服务端端口 |
| `--mode` | `observe` | `observe` / `control` |
| `--log-dir` | 空 | 透传给 native agent |
| `--idle-close-ms` | `300000` | 无观看端时关闭设备会话 |

环境变量：`CROSSDESK_CLI`、`CROSSDESK_SERVER`。

## 消息格式

请求：`{"id":1,"method":"tap","params":{"x":0.5,"y":0.5}}`

成功：`{"id":1,"ok":true,"result":{...}}`

失败：`{"id":1,"ok":false,"error":{"code":"NOT_READY"}}`

坐标一律用 0..1 归一化，网关转成设备像素并带上 `observation_id`。

## 方法

`status` `connect` `disconnect` `frame` `screenshot` `tap` `double_tap` `right_click`
`long_press` `scroll` `drag` `text` `key` `hotkey` `release_inputs`

`frame` 返回 `{png, width, height, frameId}`，`png` 是可直接喂给 `<image src>` 的 data URL；画面静止时返回 `{unchanged:true}`。

## 自测

```
node temp/test-gateway.mjs   # native 层：hello / fd3 密码 / 帧 / 坐标
node temp/test-ws.mjs        # WebSocket 层：鉴权 / 状态机 / 方法
```

两个脚本都用 `temp/mock-agent.mjs` 冒充 native agent，无需编译 C++ 端。
*（内容由AI生成，仅供参考）*
