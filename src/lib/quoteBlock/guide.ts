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
export const QUOTE_SYNTAX_GUIDE = `Source quote block: use three backticks + quote to quote source-file content precisely and highlight key code, with syntax highlighting adapted to the file extension.
Syntax:
\`\`\`quote
This is ordinary leading text
@file/path(startLine-endLine){
  mark(startLine:startCol, endLine:endCol)
  comment(startLine:startCol, endLine:endCol, annotation text)
}
The excerpt above comes from xxx
\`\`\`
- Ordinary text in the block: lines not starting with @ are shown as plain text for explanation, transitions, or context.
- Source quote lines: start with @, in the form \`@<file path>(<start line>-<end line>)\`, optionally followed by \`{ ... }\` wrapping mark rules.
  · File path: an absolute path (e.g. \`E:/demo/index.html\`) or a workspace / project relative path (e.g. \`src/index.ts\`); syntax highlighting follows the extension.
  · Line range: 1-based closed interval; supports \`(10-34)\`, \`(10~34)\`, \`(10-34)\` style separators and single line \`(10)\`.
  · Mark rules (inside \`{ ... }\`): \`mark(startLine:startCol, endLine:endCol)\` highlights the specified text (supports single line \`mark(line:startCol, endCol)\` and whole line \`mark(line)\`); \`comment(startLine:startCol, endLine:endCol, annotation)\` adds a hover annotation (supports whole line \`comment(line, annotation)\`).
- One quote block may contain multiple ordinary text paragraphs and multiple @ quotes, forming an annotated close-reading note; adjacent quotes from the same file are automatically merged into one line-numbered file snippet component, and clicking a line number jumps to the source file.`
