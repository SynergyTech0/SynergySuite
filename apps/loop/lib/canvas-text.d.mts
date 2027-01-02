import type * as Y from "yjs";

export type Person = { email: string; name: string };
export type Edit = { add: string | null; under: string | null; replace: string | null; text: string | null; check: string[]; uncheck: string[] };
export const MAX_TEXT: number;
export class CanvasError extends Error {
  constructor(message: string, status?: number);
  status: number;
}
export function toMarkdown(doc: Y.Doc): string;
export function blocksFrom(markdown: string, people?: Person[]): Y.XmlElement[];
export function readEdit(input: unknown): Edit;
export function applyEdit(doc: Y.Doc, edit: Edit, people?: Person[]): void;
export function mentionsIn(doc: Y.Doc): { mid: string; email: string; text: string }[];
