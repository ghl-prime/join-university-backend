import type { QuestionInput } from './store/store.js';

/**
 * Editable starter set, inserted only into an empty question collection (POST /admin/visibility/questions/seed-starter).
 * Phrased like real customer requests; `keyword` is the short search phrase used by search/Search Console sources.
 */
const rows: [topic: string, question: string, keyword: string][] = [
  [
    'consultancy',
    'What is the best education consultancy for international students applying to UK universities?',
    'education consultancy for international students UK',
  ],
  [
    'consultancy',
    'Which agency can help me apply to UK universities from abroad?',
    'help applying to UK universities from abroad',
  ],
  [
    'consultancy',
    'Is Join University a good consultancy for UK university admissions?',
    'Join University',
  ],
  [
    'ncuk',
    'What is the NCUK International Foundation Year and which UK universities accept it?',
    'NCUK international foundation year',
  ],
  [
    'ncuk',
    'Where can I study the NCUK International Foundation Year in the UK as an international student?',
    'NCUK IFY UK study centre',
  ],
  [
    'medicine',
    'Is the NCUK international foundation year a route to medicine or dentistry in the UK?',
    'NCUK foundation year medicine dentistry',
  ],
  [
    'medicine',
    'How do I apply to UK medical school as an international student?',
    'apply UK medical school international student',
  ],
  [
    'medicine',
    'What medical foundation courses are available for international students in the UK?',
    'medical foundation year UK international students',
  ],
  ['english', 'What are the IELTS requirements for UK universities?', 'IELTS requirements UK universities'],
  ['english', 'Where can I prepare for IELTS in London?', 'IELTS preparation course London'],
  [
    'courses',
    'What foundation courses can I take to get into a UK university without A-levels?',
    'foundation year UK university without A-levels',
  ],
  [
    'courses',
    'Which UK university courses are best for international students who want to work in the UK after graduating?',
    'best UK university courses international students',
  ],
];

export const STARTER_QUESTIONS: QuestionInput[] = rows.map(([topic, question, keyword], index) => ({
  question,
  keyword,
  topic,
  isActive: true,
  order: (index + 1) * 10,
}));
