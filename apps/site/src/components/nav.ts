import type { MessageKey } from '@hwdojo/shared';
import type { IconName } from './Icon.astro';

export type Section = 'home' | 'paths' | 'labs';

/** Top-level sections, shared by the sidebar and the phone tab bar so they never drift apart. */
export const sections: { id: Section; href: string; label: MessageKey; icon: IconName }[] = [
  { id: 'home', href: '/', label: 'nav.home', icon: 'home' },
  { id: 'paths', href: '/paths', label: 'nav.paths', icon: 'paths' },
  { id: 'labs', href: '/labs', label: 'nav.labs', icon: 'labs' },
];
