import PinyinModule from 'pinyin-match'

/**
 * The **master catalog** of Vim colon commands: both the autocomplete candidate list of
 * GlobalVimCommandBar and any future 'what commands exist' display draw from here. executeVimCommand
 * remains the only execution entry — here it only manages 'what exists, what it says', not 'how to run'.
 *
 * When adding a command, register its behavior in executeVimCommand (and registerVimExCommands) first,
 * then add a catalog line here; an entry changed only in the catalog but not execution becomes a dead
 * entry that 'lies in autocomplete'.
 */
export interface VimCommandInfo {
  /** Primary command name: autocomplete completes to it */
  cmd: string
  /** Alias (also participates in prefix matching; an alias match still completes to the primary name) */
  aliases?: string[]
  /** Display name (shown in the cheat-sheet) */
  name?: string
  /** One-line feature description (shown in the candidate list and cheat-sheet) */
  desc: string
  /** Example */
  example?: string
  /** Tags */
  tag?: string
  /** Category (default 'moji') */
  category?: 'moji' | 'motions' | 'editing' | 'visual' | 'search' | 'window' | 'advanced'
}

export const VIM_COMMANDS: readonly VimCommandInfo[] = [
  {
    cmd: 'w',
    name: 'Save document',
    desc: 'Save the current document / source (:w! forces save)',
    category: 'moji',
    tag: 'Common',
    example: ':w',
  },
  {
    cmd: 'sync',
    name: 'Reload file from disk',
    desc: 'Re-read the current file from disk (:sync! discards unsaved changes and forces sync)',
    category: 'moji',
    tag: 'Common',
    example: ':sync',
  },
  {
    cmd: 'q',
    name: 'Close tab',
    desc: 'Close the current tab (:q! closes without confirmation)',
    category: 'moji',
    tag: 'Common',
    example: ':q',
  },
  {
    cmd: 'wq',
    name: 'Save and close',
    desc: 'Save and close the current tab',
    category: 'moji',
    tag: 'Common',
    example: ':wq',
  },
  {
    cmd: 'x',
    aliases: ['xit'],
    name: 'Save and exit',
    desc: 'Save and close the current tab',
    category: 'moji',
    example: ':x',
  },
  {
    cmd: 'tabnew',
    aliases: ['tabe', 'tabedit', 'new'],
    name: 'New blank tab',
    desc: 'Open a blank file tab',
    category: 'moji',
    tag: 'Exclusive',
    example: ':tabnew',
  },
  {
    cmd: 'terminal',
    aliases: ['term'],
    name: 'Terminal console',
    desc: 'Open a terminal console tab (:terminal powershell/cmd/bash)',
    category: 'moji',
    tag: 'Exclusive',
    example: ':terminal powershell',
  },
  {
    cmd: 'focus',
    aliases: ['termfocus', 'tf'],
    name: 'Focus terminal',
    desc: 'Give the terminal input focus inside the terminal tab',
    category: 'moji',
    tag: 'Exclusive',
    example: ':focus',
  },
  {
    cmd: 'tabclose',
    aliases: ['tabc'],
    name: 'Close tab',
    desc: 'Close the current tab (:tabc! forces)',
    category: 'moji',
    example: ':tabclose',
  },
  {
    cmd: 'tabonly',
    aliases: ['tabo'],
    name: 'Close other tabs',
    desc: 'Close other tabs; unsaved ones are skipped automatically, :tabo! forces',
    category: 'moji',
    tag: 'Exclusive',
    example: ':tabo',
  },
  {
    cmd: 'tabnext',
    aliases: ['tabn', 'bnext', 'bn'],
    name: 'Next tab',
    desc: 'Switch to the next tab',
    category: 'moji',
    example: ':tabn',
  },
  {
    cmd: 'tabprevious',
    aliases: ['tabp', 'bprev', 'bp'],
    name: 'Previous tab',
    desc: 'Switch to the previous tab',
    category: 'moji',
    example: ':tabp',
  },
  {
    cmd: 'bdelete',
    aliases: ['bd'],
    name: 'Close buffer tab',
    desc: 'Close the current buffer tab (:bd! forces)',
    category: 'moji',
    example: ':bd',
  },
  {
    cmd: 'split',
    aliases: ['sp'],
    name: 'Horizontal split preview',
    desc: 'Open the side-by-side live preview (horizontal split, same as :preview)',
    category: 'moji',
    tag: 'Exclusive',
    example: ':sp',
  },
  {
    cmd: 'vsplit',
    aliases: ['vs'],
    name: 'Vertical split preview',
    desc: 'Open the side-by-side live preview (vertical split, same as :preview)',
    category: 'moji',
    tag: 'Exclusive',
    example: ':vs',
  },
  {
    cmd: 'only',
    aliases: ['on'],
    name: 'Editor pane only',
    desc: 'Collapse the split preview, keeping only the editor pane',
    category: 'moji',
    example: ':only',
  },
  {
    cmd: 'preview',
    name: 'Toggle split preview',
    desc: 'Toggle the split live preview; the switch argument swaps the editor and preview panes',
    category: 'moji',
    tag: 'Exclusive',
    example: ':preview switch',
  },
  {
    cmd: 'resources',
    aliases: ['res'],
    name: 'Toggle explorer',
    desc: 'Switch the left explorer between slim rail and full panel',
    category: 'moji',
    tag: 'Exclusive',
    example: ':resources',
  },
  {
    cmd: 'focus',
    aliases: ['fo'],
    name: 'Focus editor',
    desc: 'Return focus to the editor (editor pages; other pages have no editor to focus)',
    category: 'moji',
    example: ':focus',
  },
  {
    cmd: 'agent',
    aliases: ['ag'],
    name: 'Call tutor / ask',
    desc: 'Toggle the tutor pane; with text, send the message straight to the tutor',
    category: 'moji',
    tag: 'Exclusive',
    example: ':agent help me outline this',
  },
  {
    cmd: 'center',
    aliases: ['ce', 'zz'],
    name: 'Center cursor line',
    desc: 'Vertically center the current line (smooth scroll correction)',
    category: 'moji',
    example: ':center',
  },
  {
    cmd: 'fold',
    name: 'Fold current code block',
    desc: 'Fold the current code block (shortcut Ctrl-)',
    category: 'moji',
    example: ':fold',
  },
  {
    cmd: 'unfold',
    name: 'Unfold current code block',
    desc: 'Unfold the current code block (shortcut Ctrl=)',
    category: 'moji',
    example: ':unfold',
  },
  {
    cmd: 'foldall',
    name: 'Fold all code blocks',
    desc: 'Fold all code blocks',
    category: 'moji',
    example: ':foldall',
  },
  {
    cmd: 'unfoldall',
    name: 'Unfold all code blocks',
    desc: 'Unfold all code blocks',
    category: 'moji',
    example: ':unfoldall',
  },
  {
    cmd: 'find',
    name: 'Find panel',
    desc: 'Open the find panel',
    category: 'moji',
    example: ':find',
  },
  {
    cmd: 'replace',
    name: 'Replace panel',
    desc: 'Open the replace panel',
    category: 'moji',
    example: ':replace',
  },
  {
    cmd: 'cheat',
    aliases: ['ch', 'vim'],
    name: 'Vim command reference',
    desc: 'Open the Vim command reference tab',
    category: 'moji',
    tag: 'Exclusive',
    example: ':cheat',
  },
  {
    cmd: 'edit',
    aliases: ['e'],
    name: 'Switch to edit mode',
    desc: 'Switch the current page from browsing to edit mode (if the content is editable)',
    category: 'moji',
    tag: 'Exclusive',
    example: ':edit',
  },
  {
    cmd: 'view',
    aliases: ['read', 'browse', 'noedit'],
    name: 'Switch to view mode',
    desc: 'Switch the current page from edit to browsing mode (if preview is supported)',
    category: 'moji',
    tag: 'Exclusive',
    example: ':view',
  },
  {
    cmd: 'wrap',
    name: 'Enable word wrap',
    desc: 'Enable auto word wrap for code and text in the editor area',
    category: 'moji',
    tag: 'Exclusive',
    example: ':wrap',
  },
  {
    cmd: 'nowrap',
    name: 'Disable word wrap',
    desc: 'Disable auto word wrap in the editor area; long lines extend horizontally',
    category: 'moji',
    tag: 'Exclusive',
    example: ':nowrap',
  },
  {
    cmd: 'browser',
    aliases: ['web'],
    name: 'Open browser tab',
    desc: 'Open a new browser tab, optionally carrying a URL',
    category: 'moji',
    tag: 'Exclusive',
    example: ':browser https://github.com',
  },
  {
    cmd: 'open',
    aliases: ['o'],
    name: 'Open target',
    desc: 'Open the file / tab / window under the current target (pinyin match supported)',
    category: 'moji',
    tag: 'Exclusive',
    example: ':open cx',
  },
  {
    cmd: 'calc',
    aliases: ['calculator'],
    name: 'Calculator',
    desc: 'Toggle the floating calculator (standard / scientific / programmer modes)',
    category: 'moji',
    tag: 'Exclusive',
    example: ':calc scientific',
  },
  {
    cmd: 'mark',
    name: 'Mark selected text',
    desc: 'Highlight the current selection with a highlighter (toggle to remove)',
    category: 'visual',
    tag: 'Selection',
    example: ':mark',
  },
  {
    cmd: 'comment',
    aliases: ['note'],
    name: 'Annotate selected text',
    desc: 'Open the annotation card for the selection; Markdown and style settings supported',
    category: 'visual',
    tag: 'Selection',
    example: ':comment',
  },
  {
    cmd: 'know',
    aliases: ['understand'],
    name: 'Understand selected text',
    desc: 'Have the agent gloss the selection and save it as a goal-level definition, shared across the goal',
    category: 'visual',
    tag: 'Selection',
    example: ':know',
  },
  {
    cmd: 'study',
    aliases: ['learn'],
    name: 'Deep-learn selected text',
    desc: 'Create a new sub-goal under the outline from the selection and start the tutor walkthrough',
    category: 'visual',
    tag: 'Selection',
    example: ':study',
  },
  {
    cmd: 'ask',
    name: 'Ask about selected text',
    desc: 'Ask the agent a question using the selection as context (follow-up question can follow directly)',
    category: 'visual',
    tag: 'Selection',
    example: ':ask how should I read this?',
  },
  {
    cmd: 'help',
    aliases: ['h'],
    name: 'Help tips',
    desc: 'Show common command help',
    category: 'moji',
    example: ':help',
  },
]

/**
 * Prefix and pinyin match against the input's **first token** (command name, may carry `!`, leading
 * colon `:` allowed). Entries matched by alias are deduplicated and still presented under the primary
 * name; empty input or `:` alone shows the full command candidate list.
 */
export function matchVimCommands(input: string): VimCommandInfo[] {
  const raw = input.trim()
  const clean = raw.startsWith(':') ? raw.slice(1).trim() : raw
  const first = clean.split(/\s+/)[0] ?? ''
  if (!first) return [...VIM_COMMANDS]

  const lower = first.toLowerCase()
  const bare = lower.endsWith('!') ? lower.slice(0, -1) : lower
  if (!bare) return [...VIM_COMMANDS]

  const seen = new Set<string>()
  const exactHits: VimCommandInfo[] = []
  const fuzzyHits: VimCommandInfo[] = []

  for (const c of VIM_COMMANDS) {
    if (seen.has(c.cmd)) continue
    const isCmdPrefix = c.cmd.toLowerCase().startsWith(bare)
    const isAliasPrefix = (c.aliases ?? []).some((a) => a.toLowerCase().startsWith(bare))
    if (isCmdPrefix || isAliasPrefix) {
      seen.add(c.cmd)
      exactHits.push(c)
      continue
    }

    const nameMatch = c.name ? PinyinModule.match(c.name, bare) : false
    const descMatch = c.desc ? PinyinModule.match(c.desc, bare) : false
    if (nameMatch || descMatch) {
      seen.add(c.cmd)
      fuzzyHits.push(c)
    }
  }

  exactHits.sort((a, b) => a.cmd.localeCompare(b.cmd))
  fuzzyHits.sort((a, b) => a.cmd.localeCompare(b.cmd))
  return [...exactHits, ...fuzzyHits]
}
