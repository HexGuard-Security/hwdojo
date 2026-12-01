/** Contact-form topics, in the order the form lists them. Labels live in the message catalogue (contact.topic.<id>). */
export const CONTACT_TOPICS = ['account', 'passes', 'labs', 'privacy', 'other'] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];
export const CONTACT_MESSAGE_MAX = 5000;
