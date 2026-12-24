/** Everything the public site says, in one language. The tests compare the lists of all languages. */
export type Words = {
  /** Title of the browser tab and of the link preview in Telegram. */
  title: string;
  about: string;
  nav: { menu: string; language: string; skip: string; app: string; roles: string; start: string; questions: string; signIn: string };
  open: string;
  more: string;
  /** The six sections of the story, word for word from the design. */
  story: { title: string; line: string }[];
  help: string;
  copied: string;
  /** {spent} of {of} */
  petal: string;
  /** Clockwise from the top right, the star comes last. */
  petals: string[];
  /** One entry of the invented family: who, what. The sums are the same in every language. */
  entries: { who: string; what: string }[];
  app: { title: string; parts: { title: string; text: string; alt: string }[]; facts: { name: string; text: string }[] };
  roles: { title: string; text: string; list: { name: string; text: string }[] };
  start: { title: string; steps: { title: string; text: string }[]; create: string; have: string; install: string; installText: string; ways: { name: string; text: string }[] };
  questions: { title: string; list: { q: string; a: string }[] };
  foot: { line: string; share: string };
};
