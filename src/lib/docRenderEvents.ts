/**
 * The body is not mounted into the DOM all at once (see MarkdownView's chunked mounting).
 * Side components that depend on DOM structure — outline, note layer — learn to re-measure via
 * this event.
 *
 * A DOM event rather than lifting state up: the body DOM is owned exclusively by MarkdownView, with
 * no React data flow between them; the event fires locally only and carries no cross-component value.
 */
export const DOC_CONTENT_MOUNTED = 'moji:doc-content-mounted'
