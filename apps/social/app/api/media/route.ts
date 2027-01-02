import { route } from "@/lib/api";
import { addVideo } from "@/lib/posts";
import { UserError } from "@/lib/util";

export const POST = route(async (me, req) => {
  if (!req.body) throw new UserError("Choose a video");
  return addVideo(me.email, new URL(req.url).searchParams.get("name") ?? "", req.body);
});
