# 服务端模型接入

- 通用 Responses API 走 [responses.ts](responses.ts) 的 `createAiResponse`。
- 官方采样从 [official-port.ts](../../features/monitoring/official-port.ts) 进入，配置解析查 [official-sampling.ts](official-sampling.ts) 的 `parseOfficialSamplingConfig`。

[配置与实测边界](../../../docs/references/web-and-service-boundaries.md#external-adapters) · [采样费用与重试](../../features/monitoring/AGENTS.md#执行与账务)
