import { escapeHtml } from '../hw101/shell.ts';
import { profileBadges } from './badges.ts';
import type { ProfileMember } from './service.ts';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A link as shown on a profile: its host and path, without "https://" or a trailing slash. */
const shown = (href: string) => {
  const u = new URL(href);
  return `${u.host}${u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')}`;
};

/** The profile page's title, description and main content (ADR 0010). Everything a Member typed is escaped. */
export function profilePage(member: ProfileMember): { title: string; description: string; main: string } {
  const since = new Date(member.joinedAt);
  const bio = member.bio ? `<p class="bio">${member.bio.split('\n').map(escapeHtml).join('<br>')}</p>` : '';
  const links = member.links.length
    ? `<ul class="links">${member.links.map((href) => `<li><a href="${escapeHtml(href)}" rel="nofollow ugc noopener">${escapeHtml(shown(href))}</a></li>`).join('')}</ul>`
    : '';
  return {
    title: `${member.displayName} (@${member.handle}) · HW101`,
    description: member.bio ? member.bio.replace(/\s+/g, ' ').slice(0, 160) : `@${member.handle} is a member of HW101, the hardware hacking community.`,
    main: `<article class="wrap profile" data-profile="${escapeHtml(member.handle)}">
<h1>${escapeHtml(member.displayName)}</h1>
<p class="handle">@${escapeHtml(member.handle)}</p>
${profileBadges(member.badges)}${bio}${links}<p class="since">Member since ${MONTHS[since.getUTCMonth()]} ${since.getUTCFullYear()}</p>
</article>`,
  };
}
