import { TOOLS } from '@hwdojo/bench';
import type { LabPage } from '@hwdojo/content';

export function labSearchTerms(lab: Pick<LabPage, 'title' | 'summary' | 'board' | 'tools'>, line?: string) {
  const terms = [lab.title, lab.summary, lab.board.name, lab.board.mcu, ...lab.tools.flatMap((id) => [id, TOOLS[id]?.name])];
  if (line) terms.push(line);
  return terms.join(' ');
}
