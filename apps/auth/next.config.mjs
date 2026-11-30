/** @type {import('next').NextConfig} */
const nextConfig = {
  // Next 16 writes agent instruction files into the repo on every dev start; we keep our own.
  agentRules: false,
  serverExternalPackages: ['pg'],
};

export default nextConfig;
