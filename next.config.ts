import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Kunci root ke folder ini agar Next tidak menebak dari direktori induk (mis. folder home).
  turbopack: { root: process.cwd() },
};

export default nextConfig;
