export interface Problem {
  /** File the problem is in, relative to the content root. */
  file: string;
  message: string;
  severity: 'error' | 'warning';
}

export class Problems {
  readonly list: Problem[] = [];
  error(file: string, message: string): void {
    this.list.push({ file, message, severity: 'error' });
  }
  warn(file: string, message: string): void {
    this.list.push({ file, message, severity: 'warning' });
  }
  get errors(): Problem[] {
    return this.list.filter((p) => p.severity === 'error');
  }
  get warnings(): Problem[] {
    return this.list.filter((p) => p.severity === 'warning');
  }
}

export class ContentBuildError extends Error {
  readonly problems: Problem[];
  constructor(problems: Problem[]) {
    super(
      `Content build failed with ${problems.filter((p) => p.severity === 'error').length} error(s):\n` +
        problems
          .filter((p) => p.severity === 'error')
          .map((p) => `  ${p.file}: ${p.message}`)
          .join('\n'),
    );
    this.problems = problems;
  }
}
