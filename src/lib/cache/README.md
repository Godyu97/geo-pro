# 读缓存

[store.ts](store.ts) 的 `openCache` 选择驱动，进程内容量与 TTL 见 `memoryCache`。Redis 故障按用例回源，不自动切换到 memory。
[支持定位](../../features/support/read.ts) 与 [证据概览](../../features/evidence/overview-cache.ts) 共用接口，各自决定可见字段、键和失效范围。
查[缓存合同](../../../docs/references/data-platform.md#cache-contract)核对授权、提交后失效和恢复。
