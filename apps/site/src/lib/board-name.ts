/** The registry prefixes some device names with their machine identifier. */
export function boardName(label: string): string {
  const name = label.replace(/^hwdojo-\S+ /, '');
  return name.charAt(0).toUpperCase() + name.slice(1);
}
