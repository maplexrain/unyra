/**
 * AIQA syntax guide for the teaching Agent (used in system prompts and onboarding guidance).
 */
export const AIQA_SYNTAX_GUIDE = `AI inline Q&A check block: use three backticks + aiqa to insert an inline interactive check component into a teaching document (like an oral quiz, comprehension check, or stage assessment).
- Syntax:
\`\`\`aiqa
- system: You are an experienced computer architecture teacher. Here assess the student's understanding of virtual memory and paging; you may ask in sequence about virtual address translation, TLB hit rate, and page faults, limited to core memory-management concepts.
- question: Briefly describe how a virtual address is translated to a physical address.
\`\`\`
- Syntax notes:
  · system: the AI examiner's system prompt, defining the questioning role, assessment goal, knowledge scope, and step-by-step guidance strategy;
  · question: the AI's fixed opening question, displayed directly on the first line of the document card to prompt the learner to answer.
- Interaction: rendered by default as a square-cornered card (no rounded corners) with the opening question and an input box below; after the learner submits, an independent AI examiner chat area activates with bubbles for multi-turn targeted Q&A, and "Answer again" can reset the context at any time.
- When to use: proactively insert this component after explaining key core concepts, common pitfalls, or stage derivations to check the learner's mastery and blind spots.`
