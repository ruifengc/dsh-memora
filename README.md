# dsh-memora

给 DSH 接入 [Memora](https://github.com/ruifengc/memora) 的 Cordis 插件。多个 Agent 连接同一个服务，即可共享个人偏好和项目知识。个人记忆的 project 是空字符串，项目 ID 用于归类，检索默认跨项目。

## 本地使用

验证版本为 DSH 0.3.0-rc.4 和 Memora 5c6bb5a。建议使用 Node 24.24。请先启动 Memora 或连接现有实例，插件不会接管服务进程。构建 Memora 需要 Go 1.26 以上。在 Memora 源码目录执行以下命令即可启动本地服务。

```sh
CGO_ENABLED=0 go build -o memora ./cmd/memora
./memora
```

在插件目录安装依赖，生成包含本机绝对路径的补丁。移动目录后需要重新生成。

```sh
npm ci --ignore-scripts
node patch.js > memora.patch.yml
export MEMORA_URL=http://127.0.0.1:8787
node_modules/.bin/dsh headless --patch "$PWD/memora.patch.yml" '请调用 memora_status 检查记忆服务'
```

也可用现有的 DSH 启动命令，在 profile 名之后追加同样的 --patch 参数。长期使用时把补丁中的 insert 项合并到对应 profile 的 cordis.patch.yml，保留原有配置，避免重复加载。移除该项即可卸载，服务数据保留。DSH 聊天模型需在所用 profile 中单独配置。

| 环境变量 | 默认与用途 |
| --- | --- |
| MEMORA_URL | 默认 http://127.0.0.1:8787 ，填写服务根地址。非本机地址要求 HTTPS 和令牌 |
| MEMORA_TOKEN | 可选服务令牌，仅通过受保护的运行环境提供 |
| MEMORA_PROJECT | 可选的共享项目 ID，用于获取启动上下文。省略时读取项目目录 |
| MEMORA_AUTO_SEARCH | 默认开启。设为 0 停止自动发送用户输入进行搜索，仍读取启动摘要 |
| MEMORA_AUTO_SAVE | 默认开启。设为 0 提示 DSH 仅按用户要求写入，工具仍可用 |

## 记忆行为

每批新用户文本进入模型前，插件并行读取状态、启动摘要和最多四条跨项目匹配。总等待预算为 1.5 秒。查询最多发送输入的前 512 个 UTF-8 字节。跳过常见凭据和部分拒绝保存的表达。检测是启发式的，不能保证识别所有隐私内容。记忆片段会进入 DSH 会话记录和聊天模型。只在可信环境启用，勿向会话粘贴秘密。

插件向 DSH 提供自动整理指引，由当前聊天模型判断哪些偏好、纠正和决定值得长期保存并调用工具。模型可能漏记。没有后台扫描聊天记录的进程。重要信息可以明确要求保存，并在另一个新会话核对。

- memora_status 检查服务。memora_context、memora_query、memora_topic 和 memora_read 分别提供目录、全文搜索、主题与原文笔记。搜索可以省略 query 浏览最近记录。
- Memora 配置共享模型时，memora_remember 提交精简观察，由服务判断新增、更新、保留或跳过。主题整理与上下文刷新由服务管理。模型配置请参阅 Memora README。
- 无共享模型时 DSH 可用 memora_put 直接创建或替换。创建禁止覆盖。更新或 memora_delete 必须提交读取返回的带引号 etag，冲突时重新读取。直接替换会清除直接附带的原件，删除会移除历史和关联观察。删除授权由 DSH 权限策略和模型遵循指令来控制，插件没有独立的确认弹窗。
- 跨会话重试 memora_remember 时使用稳定的显式 id 和完全相同的输入。此时省略当前 session，保留 agent 和 source。修改内容应使用新事件 ID。

## 用 DSH 整理已有记忆

可以在有读取权限的工作区给 DSH 这样的任务。

> 只读检查我指定的 Hermes 记忆目录，先汇报数量、重复和冲突，不写入。确认后逐条提炼长期事实，去除隐私，用来源标签和稳定 ID 保存。先搜索已有记忆，遇到冲突列出差异。最后汇报新增、更新、跳过和失败数量，抽样回读，保留原文件。

插件不识别 Hermes 路径或格式。读取、判断和分批执行由 DSH 负责。

## 验证

```sh
npm test
npm run integration -- /path/to/memora
```

第一条命令运行离线测试，跳过两个集成用例。第二条命令用指定的可执行文件启动临时数据库，运行全部测试后清理。端到端用例用本地脚本模拟模型响应，启动两个真实 DSH headless 进程，验证第一次写入的随机标记进入第二次模型请求。它不评价模型的记忆判断，也不验证远程模型服务。
