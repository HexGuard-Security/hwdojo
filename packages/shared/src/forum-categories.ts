/** The HW101 forum's categories (design: "The forum (day one)"), fixed here and changed only by a code change. Shared by the server and the admin. */
export interface Category {
  slug: string;
  name: string;
  blurb: string;
}

export const CATEGORIES: readonly Category[] = [
  { slug: 'start-here', name: 'Start here', blurb: 'New to HW101 or to hardware hacking? Say hello and ask where to begin.' },
  { slug: 'badges-and-villages', name: 'Badges & villages', blurb: 'Village badges, the games and puzzles in them, and what happened at the villages.' },
  { slug: 'teardowns-and-projects', name: 'Teardowns & projects', blurb: 'What you opened up, what you found inside, and what you are building.' },
  { slug: 'help', name: 'Help', blurb: 'Stuck on a board, a tool or a technique? Ask here, with what you tried.' },
  { slug: 'talks-and-write-ups', name: 'Talks & write-ups', blurb: 'Talks, slides, blog posts and papers, yours or ones worth reading.' },
  { slug: 'off-topic', name: 'Off topic', blurb: 'Everything else, kept to the Code of Conduct.' },
];

export const categoryBySlug = (slug: string) => CATEGORIES.find((c) => c.slug === slug);
