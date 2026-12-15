/**
 * Syntax guide for the teaching Agent's quote block.
 *
 * Responsibility: holds only the QUOTE_SYNTAX_GUIDE constant (used in system prompts and usage
 * guidance); it is decoupled from parsing / rendering / mounting logic. The discipline on when
 * and how often to quote (cite freely when material is local) lives in the system prompt's
 * opening section — this file keeps only the syntax itself, not writing the same thing twice.
 */

/**
 * Syntax guide for the teaching Agent's quote block (used in system prompts and onboarding guidance).
 */
export const QUOTE_SYNTAX_GUIDE = `原文引用块：用三个反引号 + quote 精准引用源文件内容与高亮关键代码，按文件后缀自适应语法高亮。
语法格式：
\`\`\`quote
这是一段前置说明普通文本
@文件路径(起始行-结束行){
  mark(起始行:起始列, 结束行:结束列)
  comment(起始行:起始列, 结束行:结束列, 注解说明内容)
}
以上代码片段来自xxx
\`\`\`
- 块内普通文本：非 @ 开头的行作为普通文本展示，用于解释说明、段落过渡或背景交待。
- 原文引用行：以 @ 开头，格式为 \`@<文件路径>(<起始行>-<结束行>)\`，可选 \`{ ... }\` 包裹标记规则。
  · 文件路径：绝对路径（如 \`E:/demo/index.html\`）或工作区 / 项目相对路径（如 \`src/index.ts\`）；按扩展名自动语法高亮。
  · 行号范围：1 起始闭区间，支持 \`(10-34)\`、\`(10~34)\`、\`(10至34)\`、单行 \`(10)\`。
  · 标记规则（在 \`{ ... }\` 内）：\`mark(起始行:起始列, 结束行:结束列)\` 给指定文字加背景高亮（支持单行 \`mark(行:起始列, 结束列)\` 与全行 \`mark(行号)\`）；\`comment(起始行:起始列, 结束行:结束列, 注解内容)\` 加悬停批注（支持全行 \`comment(行号, 注解内容)\`）。
- 同一个 quote 块内可含多段普通文本与多个 @ 引用，形成图文对照的精读笔记；相邻的同文件不同行引用自动合并为一个带行号的文件片段组件，点行号直接跳转源文件。`
