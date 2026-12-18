# P6F 图片与联网核实

- 依据 [DeepSeek 图像理解](https://api-docs.deepseek.com/zh-cn/guides/vision/) 为官方地址的附图轮指定 deepseek-flash。文字模型配置保留。可在主 PDF 框选、预览、移除后决定是否发送。PNG 与 JPEG 经过 Pillow 解码、方向校正和元数据清理。仅接受 5 MiB、1600 万像素以内的输入。图片不进入会话存储或后续轮次。
- 正式入口使用 [MediaWiki Action API](https://www.mediawiki.org/wiki/API:Search) 查询中文维基百科，仅本轮授权且本地证据不足时使用问题关键词，不自动提交课程名、书名、图片、选区或历史。网络受限、来源为空时继续明确提示。结果为百科摘要，不能替代教材或全面检索。
- 实测公开问题“什么是银行家算法？”返回同名条目。原先命中同词无关页面，增加标题优先和过滤后复测只剩精确结果。图片请求验证使用本地替身，没有消耗付费 API 或订阅。后端 39、前端 29 项通过，TypeScript 编译通过。
