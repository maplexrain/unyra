/**
 * English dictionary: the open-book exam surface (intro rules, question card, preview guidance,
 * material-pick notices). Split from shell-ui so that file stays under the repository's 1000-line
 * hard limit; both are merged by the `en` index.
 */
const dict: Record<string, string> = {
  '开卷考试须知': 'Open-book Exam Instructions',
  '开卷考试': 'Open-book exam',
  '未命名开卷考试': 'Untitled open-book exam',
  '开卷填空题试卷（.open.exam.xml）。答案必须来自学习资料原文；开考后资料中的答案会高亮，先点题中空再点原文即可填入，不黑屏、不检测切屏。':
    'Open-book fill-in paper (.open.exam.xml). Answers must be verbatim text from the learning materials; after starting, matching text in the materials is highlighted — click a blank first, then the highlighted text. No black shield and no screen-switch tracking.',
  '已创建开卷试卷「{0}」：打开它让 AI 从资料里出填空题':
    'Open-book paper "{0}" created: open it and let the AI write fill-in questions from your materials',
  '开卷考试不会全屏、不盖黑遮罩，也不记录切屏；你可以正常打开和翻阅资料。':
    'The open-book exam does not go fullscreen, does not black out the main window, and does not record tab switches, so you can open and browse materials normally.',
  '开考后，所有文件预览里命中的答案原文会高亮呼吸；先点题中的空，再点资料里的高亮文字填入。':
    'After starting, matching answer text in every file preview breathes with a highlight; click a blank in the question first, then click the highlighted text in the material.',
  '找不到时可以双击空处手动填写；匹配错误会当场提示并清空。':
    'If you cannot find it, double-click the blank to type; a mismatch is reported immediately and clears the blank.',
  '同一处错超过 3 次会给出参考答案；错误次数会记入本次作答记录。':
    'After more than 3 misses on the same blank the reference answer appears; miss counts are recorded in this attempt.',
  '点击选空': 'Click to fill',
  '单击选中这个空，再点资料里的高亮原文；双击手动输入':
    'Click to select this blank, then click highlighted text in the material; double-click to type',
  '已填入': 'Filled',
  '待填空': 'Empty',
  '输入资料里的原文，按 Enter 判定': 'Type the exact text from the material, press Enter to check',
  '判定': 'Check',
  '同一处已经错超过 3 次，参考答案：': 'More than 3 misses on this blank; reference answer: ',
  '匹配错误': 'Matching mistakes',
  '先点空，再点资料里的高亮原文；找不到时双击空处手动填写。':
    'Click the blank, then click the highlighted text in the material; double-click the blank to type if you cannot find it.',
  '「{0}」和这道题的空不匹配，已清空。再点资料里的高亮原文，或双击空手动填写。':
    '"{0}" does not match this blank and was cleared. Click the highlighted text again, or double-click the blank to type.',
  '先点题目里的空，再点资料里的高亮原文。': 'Click a blank in the question first, then click the highlighted text in the material.',
  '开卷：点空 → 点资料高亮原文': 'Open book: click a blank → click highlighted text',
  '先点题中的空，再点主窗口资料里的高亮原文；双击空可手动输入':
    'Click a blank first, then click highlighted text in the main window; double-click a blank to type',
  '开卷考试：开考后主窗口资料里对应的原文会高亮呼吸；先点题中空位，再点资料高亮文字填入':
    'Open-book exam: after starting, matching text in the main window breathes with a highlight; click a blank first, then click the highlighted text.',
  '点击这里选空': 'Click here to choose this blank',
  '开考后再到资料里点高亮原文填入': 'After starting, click the highlighted text in the material',
  '开卷考试只能出填空题，答案必须是资料中真实存在的连续原文；开考后资料里对应的文字会高亮呼吸，先点题中的空，再点资料里的高亮文字即可填入。':
    'Open-book papers contain only fill-in questions; answers must be continuous text that actually appears in the material. After starting, matching text breathes with a highlight: click a blank first, then click the highlighted text.',
}

export default dict