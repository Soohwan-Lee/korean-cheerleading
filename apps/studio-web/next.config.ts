import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@kc/shared-domain', '@kc/gen', '@kc/eval'],
  reactStrictMode: true,
  devIndicators: false,
  poweredByHeader: false,
  // Do not let `next dev` write AGENTS.md into the repo.
  agentRules: false,
  experimental: { agentUpgrade: false },
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
};

export default config;
