---
id: "classroom"
label: "Classroom"
extensions: [".lesson.xml"]
summary: "Classroom courseware XML: lesson → scene → board + actions, played continuously on a timeline."
agent: "designer"
---

## Schema

The file shape is .lesson.xml, but the full contract must be fetched live via api.classroom.schema():
<lesson version="1" id="course_xxx" title="Classroom title">
  <scene id="s1" title="Opening" sfx="whoosh">
    <board><![CDATA[<div id="stage">Stage HTML</div>]]></board>
    <actions>
      <visual verb="appear" target="stage"/>
      <wait duration="600"/>
      <speak>Narration line</speak>
    </actions>
  </scene>
</lesson>

Hard constraints (same standard as the classroom workflow):
- The action list tag is actions, not beats; actions may only be speak / visual / wait; old checkpoint is deprecated
- Draw before speaking: first use visual to reveal, expand, or highlight what this line explains, then use wait / blocking to let the visual settle, and only then schedule speak; never speak first and then pop up the content being explained
- visual verb must come from api.classroom.verbs(); every controlled element needs a unique id; initial hiding uses data-hidden and is revealed by a wake verb
- Stage is written inside board CDATA; HTML must not contain </board>
- 1920×1080 logical canvas, bottom 120px subtitle safe area (padding 56px 80px 120px), base font size 28px
- Every color must be derived dynamically from host theme tokens (--color-paper / --color-card / --color-sunken / --color-ink / --color-seal / --color-ok / --color-warn / --color-line, etc.) via var() or color-mix(); never hard-code hex/rgb/named colors or pure white / pure black text — both light paper and dark ink themes must stay readable
- Math formulas go only in ui-formula's latex attribute (no $ / $$ delimiters in the value); do not write bare formulas in other board text; narration reads formulas in the classroom language
- speak.text is the single source for subtitles and read-aloud; do not write a separate subtitle; each narration line is one natural sentence with no character-count limit (write naturally in the target language)

## Guide

{{workflow:classroom}}

- A classroom is a reinterpretation: first read the source teaching document (`doc=` in the instruction, or the nearest doc found via parentId with non-empty data.teaching), and arrange scenes along its knowledge skeleton; if no body is found, ask for topic and scope — do not invent a separate course out of thin air.

- The file name is determined by the XML course.title. When a classroom file node already exists, write to the node's current data.url, not a separate @files/classrooms/... path; only a new classroom uses the canonical path. After writing, the canvas may rename by course.title and sync node url/title — before delivery you must node.get read back and use the settled actual url and title.

- The source document's must-memorize list / formula table / definition list must enter the classroom item by item, deleting none; if the layout is crowded, split scenes, use two columns, shrink font size, or reveal in stages — do not downgrade to narration or callout.

- Zero data-anim is completely legal: a finished lesson can use only action.verb timeline actions; do not stuff data-anim names into action.verb just to "have animation".

- Use api.classroom.xml(course) to serialize, then write back to the same .lesson.xml; do not hand-assemble unstable lowercase tags.

- Draw before speaking; each narration line is one natural sentence with no character-count limit.

## Example

<lesson version="1" id="course_demo" title="Definition of a limit">
  <scene id="s1" title="Opening">
    <board><![CDATA[
      <div id="stage">
        <div id="cover" data-hidden>What does approaching ever closer mean?</div>
      </div>
    ]]></board>
    <actions>
      <visual verb="appear" target="cover"/>
      <wait duration="600"/>
      <speak>Start with a counterintuitive example.</speak>
    </actions>
  </scene>
  <scene id="s2" title="Wrap-up">
    <board><![CDATA[
      <div id="stage"><div id="end" data-hidden>A limit describes a trend, not an endpoint.</div></div>
    ]]></board>
    <actions>
      <visual verb="appear" target="end"/>
      <wait duration="500"/>
      <speak>That's all for this lesson; see you next time.</speak>
    </actions>
  </scene>
</lesson>

## Validator

XML parseable; auditCourse has no errors; scene count > 0; unknown sounds / data-hidden deadlocks / deprecated checkpoint listed as warnings
