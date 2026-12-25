import { VIM_COMMANDS } from '../../../lib/vimCommandCatalog'

export interface VimCommandItem {
  id: string
  keys: string[]
  name: string
  desc: string
  category: 'moji' | 'motions' | 'editing' | 'visual' | 'search' | 'window' | 'advanced'
  example?: string
  tag?: string
}

export interface VimCategory {
  id: 'all' | 'moji' | 'motions' | 'editing' | 'visual' | 'search' | 'window' | 'advanced'
  label: string
  icon?: string
}

export const VIM_CATEGORIES: VimCategory[] = [
  { id: 'all', label: 'All commands' },
  { id: 'moji', label: 'MOJI-specific' },
  { id: 'motions', label: 'Cursor motions' },
  { id: 'editing', label: 'Editing & text objects' },
  { id: 'visual', label: 'Visual mode' },
  { id: 'search', label: 'Search & replace' },
  { id: 'window', label: 'Splits & tabs' },
  { id: 'advanced', label: 'Advanced techniques' },
]

/** Derive the MOJI-specific colon command list automatically from the vimCommandCatalog single source of truth; a unified registry avoids drift between copies */
const CATALOG_MOJI_COMMANDS: VimCommandItem[] = VIM_COMMANDS.map((cmd) => ({
  id: `moji-${cmd.cmd}`,
  keys: [`:${cmd.cmd}`, ...(cmd.aliases ? cmd.aliases.map((a) => `:${a}`) : [])],
  name: cmd.name ?? cmd.cmd,
  desc: cmd.desc,
  category: 'moji',
  example: cmd.example ?? `:${cmd.cmd}`,
  tag: cmd.tag ?? 'Exclusive',
}))

export const VIM_COMMANDS_DATA: VimCommandItem[] = [
  // --- 1. MOJI-specific commands (auto-derived from the vimCommandCatalog single source of truth) ---
  ...CATALOG_MOJI_COMMANDS,
  {
    id: 'moji-fold-keys',
    keys: ['za', 'zo', 'zc', 'zM', 'zR'],
    name: 'Code and scope folding',
    desc: 'za toggles the current fold; zc folds the current scope, zo unfolds it, zM folds all, zR unfolds all.',
    category: 'moji',
    tag: 'Exclusive',
    example: 'Press za on a function or list',
  },

  // --- 2. Cursor motions and movement (Motions) ---
  {
    id: 'mot-hjkl',
    keys: ['h', 'j', 'k', 'l'],
    name: 'Basic directional movement',
    desc: 'h left, j down, k up, l right. Keep your fingers on the home row for the fastest basic motion.',
    category: 'motions',
    tag: 'Basic',
    example: '3j moves down 3 lines',
  },
  {
    id: 'mot-words',
    keys: ['w', 'b', 'e', 'ge'],
    name: 'Word-wise jumps',
    desc: 'w jumps to the next word start, b to the previous word start, e to the current or next word end, ge to the previous word end.',
    category: 'motions',
    example: '2w skips two words',
  },
  {
    id: 'mot-big-words',
    keys: ['W', 'B', 'E'],
    name: 'WORD jumps by whitespace',
    desc: 'Uppercase moves treat only spaces/newlines as word boundaries, skipping over punctuation across long identifiers.',
    category: 'motions',
    example: 'W jumps to the next space-separated token',
  },
  {
    id: 'mot-line-head-tail',
    keys: ['0', '^', '$'],
    name: 'Line head and tail jumps',
    desc: '0 goes to the first column, ^ to the first non-whitespace character, $ to the last character.',
    category: 'motions',
    example: '^ jumps to the first indented code character',
  },
  {
    id: 'mot-doc-jump',
    keys: ['gg', 'G', ':{num}'],
    name: 'Document ends and a specific line',
    desc: 'gg goes to the first line, G to the last; type :42 or 42G to jump to line 42 directly.',
    category: 'motions',
    example: 'gg to the top, G to the end',
  },
  {
    id: 'mot-find-char',
    keys: ['f{char}', 'F{char}', 't{char}', 'T{char}'],
    name: 'In-line character find',
    desc: 'f finds the character forward and lands on it, F backward; t lands one char before the target; ; repeats the last find, , reverses it.',
    category: 'motions',
    example: 'f" jumps to the next double quote on this line',
  },
  {
    id: 'mot-bracket-jump',
    keys: ['%'],
    name: 'Matching bracket leap',
    desc: 'With the cursor on (), [], or {}, press % to leap to its matching closing or opening bracket.',
    category: 'motions',
    example: 'Press % on a function\'s brace to find its closing brace',
  },
  {
    id: 'mot-scroll',
    keys: ['Ctrl+d', 'Ctrl+u', 'Ctrl+f', 'Ctrl+b'],
    name: 'Paging scroll',
    desc: 'Ctrl+d scrolls half a page down, Ctrl+u half a page up; Ctrl+f a full page down, Ctrl+b a full page up.',
    category: 'motions',
    example: 'Tap Ctrl+d repeatedly to move smoothly through a long document',
  },
  {
    id: 'mot-hml',
    keys: ['H', 'M', 'L'],
    name: 'Viewport anchor jumps',
    desc: 'H (High) moves to the top line, M (Middle) to the center line, L (Low) to the bottom line of the viewport.',
    category: 'motions',
    example: 'Press M to land the cursor at the screen center',
  },

  // --- 3. Editing and text objects (Editing & Text Objects) ---
  {
    id: 'edit-insert',
    keys: ['i', 'a', 'I', 'A', 'o', 'O'],
    name: 'Enter insert mode',
    desc: 'i inserts before the cursor, a after it, I at line start, A at line end, o opens a line below, O above.',
    category: 'editing',
    tag: 'Basic',
    example: 'A appends at the end of the line',
  },
  {
    id: 'edit-text-objects',
    keys: ['ciw', 'diw', 'yiw', 'caw', 'daw'],
    name: 'Word text objects (iw / aw)',
    desc: 'ciw cuts the current word and enters insert mode; diw deletes only; yiw copies the word; aw includes the surrounding space.',
    category: 'editing',
    tag: 'Core skill',
    example: 'Stop on any word and press ciw to rewrite it',
  },
  {
    id: 'edit-quotes-brackets',
    keys: ['ci"', 'ca"', "ci'", 'ci(', 'ci[', 'ci{'],
    name: 'Quote and bracket text objects',
    desc: 'ci" edits inside the double quotes, ca" includes the quotes themselves; ci( edits all arguments inside the parentheses.',
    category: 'editing',
    tag: 'High-frequency',
    example: 'Inside "hello world", press ci" to retype the string',
  },
  {
    id: 'edit-line-ops',
    keys: ['dd', 'yy', 'cc', 'D', 'C'],
    name: 'Line operations',
    desc: 'dd cuts the whole line, yy copies it, cc clears it and enters insert mode, D deletes to line end, C changes to line end.',
    category: 'editing',
    example: 'Type 3dd to delete the next 3 lines',
  },
  {
    id: 'edit-paste',
    keys: ['p', 'P'],
    name: 'Paste clipboard',
    desc: 'p pastes after the cursor (or below the line), P before the cursor (or above the line).',
    category: 'editing',
    example: 'yy copies a line, then p pastes it after moving',
  },
  {
    id: 'edit-char',
    keys: ['x', 's', 'r{char}', 'R'],
    name: 'Character ops and overwrite',
    desc: 'x deletes the current character, s deletes it and enters insert, r replaces one char without leaving normal mode, R enters continuous overwrite.',
    category: 'editing',
    example: 'r; replaces the typo under the cursor with a semicolon',
  },
  {
    id: 'edit-undo-redo',
    keys: ['u', 'Ctrl+r'],
    name: 'Undo and redo',
    desc: 'u undoes the last step (persisted to local disk); Ctrl+r reapplies the redone history.',
    category: 'editing',
    tag: 'Common',
    example: 'Press u to recover after a typo',
  },
  {
    id: 'edit-dot',
    keys: ['.'],
    name: 'Dot (repeat last edit)',
    desc: 'Vim\'s most powerful move: repeats the last edit action (e.g. pair with ciw or dd to repeat across targets).',
    category: 'editing',
    tag: 'Pro tip',
    example: 'After one edit, jump to the next spot and press . to repeat',
  },
  {
    id: 'edit-indent',
    keys: ['>>', '<<', '>i{', '<i{'],
    name: 'Indent and outdent',
    desc: '>> indents the current line one step right, << one step left; >i{ indents the whole brace block right.',
    category: 'editing',
    example: 'Press >> on a selection or line to adjust indentation',
  },
  {
    id: 'edit-case',
    keys: ['~', 'gU', 'gu'],
    name: 'Toggle case',
    desc: '~ toggles the case of the current char and advances; gUiw uppercases the word, guiw lowercases it.',
    category: 'editing',
    example: 'gUiw uppercases the variable name quickly',
  },

  // --- 4. Visual mode (Visual Mode) ---
  {
    id: 'vis-char',
    keys: ['v'],
    name: 'Character visual mode',
    desc: 'Select freely character by character, combined with hjkl or word motions.',
    category: 'visual',
    example: 'With v and e, select from the current word to its end',
  },
  {
    id: 'vis-line',
    keys: ['V'],
    name: 'Line visual mode',
    desc: 'Select whole lines; moving up or down picks one or more lines.',
    category: 'visual',
    example: 'V selects a line, 2j adds the next two, d cuts them',
  },
  {
    id: 'vis-block',
    keys: ['Ctrl+v'],
    name: 'Block visual mode',
    desc: 'Rectangular block selection; press I or A to insert a comment symbol or prefix on every selected line at once.',
    category: 'visual',
    tag: 'Advanced',
    example: 'Ctrl+v selects three leading columns, I// + Esc comments in bulk',
  },
  {
    id: 'vis-reselect',
    keys: ['gv'],
    name: 'Reactivate last selection',
    desc: 'Quickly re-select the range highlighted last time in visual mode.',
    category: 'visual',
    example: 'After copying a selection, press gv to keep operating on it',
  },
  {
    id: 'vis-swap-head',
    keys: ['o'],
    name: 'Swap selection ends',
    desc: 'In visual mode, press o to swap the cursor between the selection\'s head and tail, to extend the other end.',
    category: 'visual',
    example: 'Press o to jump to the selection top and adjust its start',
  },

  // --- 5. Search and replace (Search & Replace) ---
  {
    id: 'sch-find',
    keys: ['/{pattern}', '?{pattern}'],
    name: 'Regex search',
    desc: '/ searches forward for a keyword or regex, ? backward; supports typed highlight and precise word boundaries.',
    category: 'search',
    tag: 'Common',
    example: '/export finds every export declaration in this file',
  },
  {
    id: 'sch-next-prev',
    keys: ['n', 'N'],
    name: 'Next / previous match',
    desc: 'n jumps to the next match in the search direction, N to the previous.',
    category: 'search',
    example: 'After searching, press n to walk through matches',
  },
  {
    id: 'sch-current-word',
    keys: ['*', '#'],
    name: 'Instant search for the word under cursor',
    desc: '* searches the whole current word under the cursor instantly, # backward, without typing the word.',
    category: 'search',
    tag: 'High-frequency',
    example: 'On a function name, press * to find every call site in this file',
  },
  {
    id: 'sch-replace-all',
    keys: [':%s/{old}/{new}/g'],
    name: 'Global regex replace',
    desc: 'Search and replace across the whole file, replacing every old with new.',
    category: 'search',
    tag: 'Common',
    example: ':%s/foo/bar/g',
  },
  {
    id: 'sch-replace-confirm',
    keys: [':%s/{old}/{new}/gc'],
    name: 'Interactive confirm replace',
    desc: 'Replace everywhere but ask at each match (y confirm, n skip, a replace all, q quit).',
    category: 'search',
    example: ':%s/var/const/gc',
  },

  // --- 6. Split panes and tab scheduling (Window & Tab) ---
  {
    id: 'win-sp-vs',
    keys: [':sp', ':vs'],
    name: 'Horizontal and vertical splits',
    desc: ':sp splits the current view horizontally, :vs vertically side by side.',
    category: 'window',
    example: ':vs',
  },
  {
    id: 'win-close',
    keys: [':q', ':q!'],
    name: 'Close split / close current tab',
    desc: 'Close the focused pane or tab.',
    category: 'window',
    example: ':q',
  },
  {
    id: 'win-tabo',
    keys: [':tabo'],
    name: 'Keep only current tab',
    desc: 'Quickly close every other open pinned-free tab to keep the desktop clean; tabs with unsaved changes are skipped automatically (:tabo! forces all closed).',
    category: 'window',
    example: ':tabo',
  },
  {
    id: 'win-tabnew',
    keys: [':tabnew'],
    name: 'New blank tab',
    desc: 'Open a blank text tab for notes.',
    category: 'window',
    example: ':tabnew',
  },

  // --- 7. Advanced techniques (Advanced) ---
  {
    id: 'adv-marks',
    keys: ['m{a-z}', "'{a-z}", '`{a-z}'],
    name: 'Line marks and precise bookmarks',
    desc: "ma plants a mark named a on the current line; 'a jumps to its line start, `a to its exact row and column.",
    category: 'advanced',
    example: "ma marks the spot; after editing elsewhere, press 'a to return",
  },
  {
    id: 'adv-jump-back',
    keys: ["''", '``', 'Ctrl+o', 'Ctrl+i'],
    name: 'Jump history backtracking',
    desc: "'' or `` returns to the coordinate before the last big jump; Ctrl+o goes back, Ctrl+i forward.",
    category: 'advanced',
    tag: 'Advanced',
    example: "After G to the end, press '' to fly back to where you were reading",
  },
  {
    id: 'adv-join',
    keys: ['J'],
    name: 'Join next line',
    desc: 'Join the next line to the current line\'s end, adding a space as needed.',
    category: 'advanced',
    example: 'Press J to merge a wrapped line in one move',
  },
  {
    id: 'adv-number',
    keys: ['Ctrl+a', 'Ctrl+x'],
    name: 'Increment / decrement number',
    desc: 'Ctrl+a adds 1 to the number at or beside the cursor, Ctrl+x subtracts 1.',
    category: 'advanced',
    example: 'On 100, Ctrl+a turns it into 101',
  },
]
