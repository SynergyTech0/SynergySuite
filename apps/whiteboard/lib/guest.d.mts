export type Guest = { source: string; email: string; name: string };
export function guestFor(ticket: unknown, opts?: { env?: Record<string, string | undefined>; fetch?: typeof fetch }): Promise<Guest | null>;
export const GUEST_BOARD_SQL: string;
