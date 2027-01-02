import { mcpUrl } from "@/lib/ai-apps";
import { publicUrl } from "@/lib/util";

export const dynamic = "force-dynamic";
export const GET = () => Response.json({ resource: mcpUrl(), authorization_servers: [publicUrl()], scopes_supported: ["social"], bearer_methods_supported: ["header"], resource_name: "Synergy Social" });
