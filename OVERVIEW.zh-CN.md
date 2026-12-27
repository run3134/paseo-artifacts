Artifact 编辑器会把 agent 写的文档显示在对话旁边的面板里，你可以在面板里预览、编辑这些文档，并把它们导出成文件。

一个 artifact 就是普通的 Markdown 或 HTML 文件，放在你为每个 workspace 选定的目录里。agent 用自己的文件工具写好文件后，调用 `show_artifact`，面板就会打开这个文件，对话里也会留下一张卡片，点击卡片可以重新打开。你打开过的 artifact 会以标签的形式留在面板里；点 Open 按钮可以看到目录里的所有 artifact。

目录里的 PDF 文件也能在同一个面板里打开，只读。agent 可以把它生成的 PDF 打开给你看，也可以把别处的 PDF 复制进目录再打开。插件还给 Files 注册了一个 PDF 查看器：从 Files 打开任何 `.pdf`，都会直接显示内容，而不是被当成二进制文件。

在桌面版和 web 版里，Markdown artifact 的 Preview 可以直接编辑：在任何位置输入文字、勾选待办，也可以用 Markdown 快捷输入。Source 和 Split 视图用来编辑文件源码。编辑会自动保存，而且只改动你编辑过的文字，文件其余部分保持 agent 原来的格式。如果在你有未保存修改时文件在磁盘上被改动了，面板会让你选择重新加载或覆盖。

## 准备工作

- Paseo 0.18.2 或更高版本，并在 Paseo 设置里开启 agent tools。
- 安装时会在 daemon 所在的机器上运行 `npm ci`，按锁定的版本安装依赖（Milkdown、CodeMirror 和 marked），所以那台机器需要装有 Node.js，并且 npm 在 daemon 的 PATH 里。
- 某个 workspace 里的 agent 第一次要创建 artifact 时，会先问你用哪个目录，并记下你的回答。你也可以在面板里设置目录，或者关闭这个 workspace 的 artifact 功能。

## 导出和分享

- Export 把文件导出到导出目录（默认是 `~/Downloads`，可以在插件设置里修改）：可以导出成 `.md` 文件，也可以导出成样式和本地图片都内嵌的单个 `.html` 文件。已有的文件不会被覆盖。
- Copy file 把文件放到剪贴板，可以直接粘贴到聊天软件或邮件里。Open in browser 用浏览器打开 HTML 版本。
- Copy text 复制源码文本。
- PDF artifact 导出和复制时保持原文件不变；Open in default app 用你默认的 PDF 应用打开。

## 数据和权限

- 在开启了 artifact 或者还没设置目录的 workspace 里，agent 会多收到一段说明和两个工具：`show_artifact` 和 `set_artifact_folder`。说明里包含 artifact 目录的路径，工具的返回结果包含 artifact 的标题和路径。和对话的其他内容一样，这些信息会发送给 agent 所用的模型服务商。只有当 agent 用自己的文件工具读写 artifact 时，artifact 的内容才会发送给服务商。
- 目录设置保存在 workspace 的元数据里。
- 插件只读写每个 workspace 的 artifact 目录里的 `.md` 和 `.html` 文件，以及只读其中的 `.pdf` 文件，把导出的文件写到导出目录；Copy file 和 Open in browser 会在系统临时目录里写一份临时副本。
- 所有路径都在解析符号链接之后再检查，所以 artifact 目录里的链接无法指向目录外的文件。导出或复制的 HTML 只会内嵌 artifact 目录里的图片；指向其他位置的引用保持原样，那些文件不会被读取。导出时不会覆盖已有文件，也不会通过链接写到别处。
- 在 macOS 上，插件会运行 `open` 来在 Finder 里显示导出的文件、在浏览器里打开页面，并运行 `osascript` 把文件放到剪贴板。这两项都需要 daemon 运行在 macOS 上。
- Files 里的 PDF 查看器通过 Paseo 自己的文件访问读取文件，不经过插件。
- 插件本身不发起任何网络请求。

## 限制

- 编辑需要 Paseo 桌面版或 web 版。在 iOS 和 Android 上面板只能查看，但可以勾选待办。
- PDF 只能查看。在 Artifacts 面板里，PDF 只能在 Paseo 桌面版和 web 版里显示；从 Files 打开时 iOS 也能显示，Android 不支持直接显示 PDF。超过 90 MB 的 PDF 只能用默认应用打开。
- HTML artifact 只能编辑源码。它的预览不运行脚本；有交互的页面请用 Open in browser 打开。
- 手写格式不统一的列表（比如混用 `*` 和 `-`），编辑其中一项时整个列表会被改写成统一格式，内容不会丢失。
