import type { ArticlePage } from '@hwdojo/content';
import { t } from '@hwdojo/shared';
import photos from './article-photos.json' with { type: 'json' };

export const topics = ['bench', 'instruments', 'firmware', 'devices', 'reporting', 'general'] as const;
export type Topic = (typeof topics)[number];
export function articleTopic(article: ArticlePage): Topic {
  const topic = photos.find((p) => p.slug === article.slug)?.topic;
  return topics.find((value) => value === topic) ?? 'general';
}
/** One colour per topic (styles/covers.css). There are four, so the two smallest topics share. */
export const topicColour: Record<Topic, string> = {
  bench: 'lime', instruments: 'cyan', firmware: 'pink', devices: 'green', reporting: 'cyan', general: 'lime',
};
/** The coloured ending of the headline, where half the words would break it badly. */
export const articleAccent = (article: ArticlePage) => photos.find((p) => p.slug === article.slug)?.accent;
export const topicName = (topic: Topic) => t(`articles.topic.${topic}`);

// Only replace the original diagram. Changing or removing the cover in the CMS takes precedence.
export function articlePhoto(article: ArticlePage) {
  return photos.find((p) => p.slug === article.slug && article.coverHtml?.includes(`/${p.source}.svg`));
}
