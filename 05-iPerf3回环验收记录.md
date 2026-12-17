# 05 · iPerf3 吞吐量模块验收

**结论　四种模式均通过 Windows 本机回环验收。** 当前授权清单只有本机，尚未验证两台物理主机间的吞吐量。跨网络 Traceroute 结果见 [另一份记录](04-跨网络多跳验收记录.md)。

2026 年 12 月 16 日，在 Windows 上以正式构建、无头 Chrome 和 iPerf3 3.22.1 进行测试。每次执行一个真实客户端和一个仅绑定 127.0.0.1 的一次性服务端。测试使用独立端口 19561 和临时 SQLite 库，避免污染正常实验历史。验收脚本确认默认时长 10 秒后，主动改为 5 秒。单流，每秒一次报告。

| 实验 | 目标速率 (Mbit/s) | 接收平均 (Mbit/s) | 抖动 (ms) | 丢包 / 总包 |
| --- | ---: | ---: | ---: | ---: |
| [TCP 正向](test-results/iperf-GO0sVJ/tcp-forward.png) | 100 | 100.008 | — | — |
| [TCP 反向](test-results/iperf-GO0sVJ/tcp-reverse.png) | 100 | 99.692 | — | — |
| [UDP 正向](test-results/iperf-GO0sVJ/udp-forward.png) | 5 | 4.984 | 0.037 | 0 / 2603 |
| [UDP 反向](test-results/iperf-GO0sVJ/udp-reverse.png) | 5 | 4.986 | 0.024 | 0 / 2600 |
| [TCP 正向复测](test-results/iperf-GO0sVJ/compare.png) | 100 | 100.098 | — | — |

以上速率采用接收端汇总。已将 5 次完整实验的数据库值逐项与原始事件中的 `sum_received.bits_per_second` 核对，全部一致。目标为限速参数，结果不代表 Wi-Fi、互联网或主机最大带宽。

## 已验证

- [新建页](test-results/iperf-GO0sVJ/create.png) 提交参数，结束前已有分段与曲线，结束后可核对分段、原始输出和 CSV。正向曲线对应本机发送，反向对应本机接收。
- [移动端](test-results/iperf-GO0sVJ/mobile.png) 390 像素宽页面无整体横向溢出。刷新后可再次测量，原协议和方向保留。
- 记录按工具筛选，总览跳转，匹配条件的实验对比及交换顺序，拒绝正反向混合对比。
- 第 6 次测量中途停止，没有生成虚假均值。关闭应用后重新打开数据库，已完成结果与取消状态均保留。回环端口可重新绑定。
- 正式构建、启动自检、14 项自动化测试、Ping 和 Traceroute 浏览器回归均通过。授权、失败与越界场景使用受控测试数据验证。

[验收脚本](tests/iperf-browser.mjs) · [本机测试数据库](test-results/iperf-GO0sVJ/iperf.sqlite) · [使用与双机配置](README.md#iperf3-吞吐量测量)

项目根目录执行 `npm.cmd run test:iperf` 可重新验收。每次生成独立的 `test-results/iperf-*` 目录。上述证据保留在本机，不随代码提交。
