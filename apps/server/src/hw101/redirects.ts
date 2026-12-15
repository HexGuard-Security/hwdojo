/**
 * The old GitHub Pages site's URLs (seedon198.github.io, served at hw101.me until the move), each
 * answered with a 301 to its new home. A `from` ending in "/*" covers a whole tree. Trailing
 * slashes are removed first, so "/2025/" lands here as "/2025".
 */
export const HW101_REDIRECTS: { from: string; to: string }[] = [
  { from: '/index.html', to: '/' },
  { from: '/2025', to: '/villages/seasides-2025' },
  { from: '/2025/index.html', to: '/villages/seasides-2025' },
  { from: '/2025/team.html', to: '/crew' },
  { from: '/2025/schedule.html', to: '/villages/seasides-2025' },
  { from: '/2025/swag.html', to: '/villages/seasides-2025' },
  { from: '/2025/blog.html', to: '/news' },
  { from: '/2025/static/*', to: '/villages/seasides-2025' },
  { from: '/2025/tools/*', to: '/villages/seasides-2025' },
  // Anything else the old 2025 site had. Exact entries above win.
  { from: '/2025/*', to: '/villages/seasides-2025' },
];
