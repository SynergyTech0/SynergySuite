import { publicUrl } from "@/lib/util";

export const dynamic = "force-dynamic";
export const GET = () => {
  const at = publicUrl();
  return Response.json({
    issuer: at, authorization_endpoint: `${at}/oauth/authorize`, token_endpoint: `${at}/oauth/token`, registration_endpoint: `${at}/oauth/register`, revocation_endpoint: `${at}/oauth/revoke`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"], revocation_endpoint_auth_methods_supported: ["none"], scopes_supported: ["social"], authorization_response_iss_parameter_supported: true,
  });
};
