import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Vercel can disable Node's require(ESM). Bundle Admin's auth dependency
  // chain so jwks-rsa's require('jose') does not reach Node as a CJS require.
  transpilePackages: ["firebase-admin", "jwks-rsa", "jose"],
};

export default nextConfig;
