/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false, // collaborative editor mounts once; strict double-mount fights the provider
  // Next 16 writes agent instruction files into the repo on every dev start; we keep our own.
  agentRules: false,
};
export default nextConfig;
