/**
 * The Board and Tool registries: closed sets defined by the platform. A Lab can
 * only name Boards and Tools listed here (the content build checks). Plain data,
 * so the content build can import it without loading any emulator.
 */
export interface BoardInfo {
  id: string;
  name: string;
  engine: 'avr8js' | 'rp2040js';
  mcu: string;
  /** Tool ids that can attach to this Board. */
  tools: string[];
}

export const BOARDS: Record<string, BoardInfo> = {
  'arduino-uno': { id: 'arduino-uno', name: 'Arduino Uno', engine: 'avr8js', mcu: 'ATmega328P', tools: [] },
};

export interface ToolInfo {
  id: string;
  name: string;
}

/** Tools arrive with "Wiring and the first Tools". */
export const TOOLS: Record<string, ToolInfo> = {};
