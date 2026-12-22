import { t } from '@hwdojo/shared';

export const publication = '/silicon-breach';
export const pdf = '/api/magazine/2027-01/issue.pdf';
export const signInToRead = (page: number) => '/sign-in?next=' + encodeURIComponent(publication + '?page=' + page);

const contents = [
  [6, 'camera'], [16, 'mute'], [38, 'blink'], [46, 'board'],
  [54, 'phone'], [78, 'frame'], [86, 'photo'],
] as const;

export const highlights = contents.map(([page, key]) => ({
  page,
  key,
  title: t(`magazine.${key}.title`),
  desk: t(`magazine.${key}.desk`),
  text: t(`magazine.${key}.text`),
}));
export const chapters = [{ page: 1, title: t('magazine.cover') }, ...highlights];
