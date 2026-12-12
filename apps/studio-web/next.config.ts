import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@kc/shared-domain'],
  reactStrictMode: true,
  poweredByHeader: false,
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
};

export default config;
