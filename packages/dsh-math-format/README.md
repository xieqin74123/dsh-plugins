# @local/dsh-math-format

DSH Web 的数学公式排版提示插件。它在 profile 级系统提示词中加入一条
`output:math-format` 规则，让模型用 TeX 书写公式；页面随附的 Markdown
渲染器已经集成 KaTeX，因此上下标、分数、根号、希腊字母和求和号可以正常排版。

## 为什么需要它

DSH Web 的 Markdown 渲染器只把以下内容当作公式交给 KaTeX：

- 行内 `$...$` 或 `\(...\)`
- 块级 `$$...$$` 或 `\[...\]`
- 语言标记为 `math` 的围栏代码块

普通（无语言标记）的代码块会按原样显示，里面的 `_`、`^`、`²` 等字符不会
变成上下标。模型有时会在无语言标记的代码块里用 Unicode 或 ASCII 伪公式
作答，于是出现「`S_BA5(q)`、`μ_j` 原样显示」的现象。本插件不修改渲染器，
而是要求模型输出渲染器支持的 TeX。

## 模型应当输出的格式

```markdown
行内：$x_i$、$\theta_j$、$\|g(q)\|^2$

块级：
$$
\begin{aligned}
L(q;\nu,\mu,\rho) &= -S_{\mathrm{BA5}}(q) \\
&\quad + \nu^{\mathsf T} g(q) + \frac{\rho}{2}\|g(q)\|^2
\end{aligned}
$$
```

也可以用语言标记为 `math` 的围栏代码块：

````markdown
```math
\sum_{j \in A} \left(\frac{\theta_j - \theta_j^{\mathrm{pred}}}{5^\circ}\right)^2
```
````

## 安装

在 DSH Web 侧边栏打开 **Plugins → 添加插件**，粘贴：

```text
https://github.com/xieqin74123/dsh-plugins#path:/packages/dsh-math-format
```

或粘贴本目录的绝对路径进行本地安装。安装后无需重启，下一条模型请求的系统
提示词就会包含这条规则（新会话与已有会话后续的请求都会生效）。

## 行为与限制

- 不增加或替换任何工具、客户端插槽或渲染组件；只注册一条系统提示词 section。
- 只影响安装后发出的模型请求；历史消息按会话日志原样显示，已存的伪公式不会
  被自动改写。需要重新生成那一轮回答，或让模型重新输出一遍。
- 不改变代码块的定义：普通代码块仍然按原样显示，以免把真正的代码误渲染成公式。
- 渲染用 KaTeX 已随 DSH Web 提供（`dsh-client-ui-primitives`），无需另装编译器、
  字体或外部 CDN。
