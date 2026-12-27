# GeoPro 功能地图

已知路径、组件或 API 时直接搜目标分表的匹配行。用反引号包住路由可排除子路径。

```bash
rg -F '`/dashboard/monitoring/new`' docs/feature-map/monitoring-optimization.md
```

## 模块分表索引

只查目标域。每行从产品名称对应到页面、弹窗或交互、API 及领域代码。

| 路由或领域 | 分表 |
| --- | --- |
| 首页、登录、账号找回、工作台、品牌、助理 | [brands-assistant](brands-assistant.md) |
| monitoring、optimization | [monitoring-optimization](monitoring-optimization.md) |
| content | [content](content.md) |
| reports、commercial | [reports-commercial](reports-commercial.md) |
| settings、admin、maintenance | [settings-maintenance](settings-maintenance.md) |

## 维护与防腐烂校验

页面、路由、模块目录或重要弹窗、API 变化时更新对应行。执行 `pnpm check:feature-map`，由 `scripts/check-feature-map.mjs` 统计页面和路径。保持全覆盖、无重复、无失效引用，单文件不超过 120 行。
