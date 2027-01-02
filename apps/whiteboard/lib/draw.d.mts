import type { SceneElement } from "./scene.mjs";

export declare class DrawError extends Error {
  status: number;
}
export type BoardItem = { id: string; type: string; text: string; x: number; y: number; w: number; h: number; color?: string; in?: string; link?: string; by: string };
export type BoardLink = { from: string | null; to: string | null; text: string; by: string; area: string | null };
export type BoardView = { areas: { area: string; title: string | null; items: BoardItem[] }[]; people: BoardItem[]; links: BoardLink[]; others: string[] };
export declare const COLORS: Record<string, [string, string]>;
export declare const TYPES: string[];
export declare const LAYOUTS: string[];
export declare function wrap(text: string, width: number, size: number): string;
export declare function draw(values: Iterable<string>, raw: unknown, who: string, now?: number): { changed: (SceneElement & { version: number })[]; area: string; added: number; updated: number; linked: number; removed: number; view: BoardView };
export declare function read(values: Iterable<string>, opts?: { area?: string }): BoardView;
