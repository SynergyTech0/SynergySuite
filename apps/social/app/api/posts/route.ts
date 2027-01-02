import { body, route } from "@/lib/api";
import { createPost, listPosts } from "@/lib/posts";

export const GET = route(async (me) => ({ posts: await listPosts(me.email) }));
export const POST = route(async (me, req) => createPost(me.email, await body(req)));
