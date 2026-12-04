# pta/web

这里同时放 Vite 源码 `src/`、共享规则 `shared/` 和构建产物 `dist/`（dist 部署时生成，已 gitignore）。旧 `pta/web-src` 和旧 demo 已删除，不再保留。

构建：`npm run build`，输出 `pta/web/dist`。线上服务由 `WEB_DIR` 指向这个目录。
