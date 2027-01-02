/**
 * Placeholder-title detection shared by the file-node synchronizers.
 *
 * Shells are created through `t(...)`, so their node titles are localized: with the
 * Chinese UI an exam starts as 「未命名试卷」/「未命名开卷考试」, a super document as
 * 「新超级文档(.html)」, and a classroom as 「新课堂(.lesson.xml)」. Matching only
 * the English copy made the post-generation auto-rename silently skip every
 * localized shell, leaving the node and the real file on placeholder names.
 */
export function isPlaceholderFileTitle(title: string): boolean {
  const value = title.trim()
  if (!value) return false
  return (
    /^(untitled(?:\s|$)|new document|new classroom|new super\s*(?:document|doc)?)/i.test(value) ||
    /^(未命名(?:试卷|开卷考试|课堂)|新课堂|新超级文档)/.test(value)
  )
}
