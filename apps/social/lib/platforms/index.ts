import type { Platform } from "../rules";
import { facebook, instagram } from "./meta";
import { tiktok } from "./tiktok";
import type { Adapter } from "./types";
import { x } from "./x";
import { youtube } from "./youtube";

export const ADAPTERS: Record<Platform, Adapter> = { instagram, facebook, youtube, tiktok, x };
