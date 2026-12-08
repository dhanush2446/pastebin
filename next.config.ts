import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["ioredis", "@upstash/redis"],
};

export default nextConfig;
