import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv } from "vite";

// Server routes need non-VITE_ env vars; load them into
// process.env for server-side code only. Never expose these via envDefine.
const serverEnv = loadEnv(process.env["NODE_ENV"] ?? "development", process.cwd(), "");
Object.assign(process.env, serverEnv);

const nitroPreset =
  process.env["NITRO_PRESET"] ||
  (process.env["VERCEL"] ? "vercel" : undefined) ||
  (process.env["CF_PAGES"] || process.env["CLOUDFLARE_PAGES"] ? "cloudflare-pages" : undefined) ||
  "cloudflare-module";

export default defineConfig(({ command }) => ({
  server: {
    host: "0.0.0.0",
    port: 3000,
  },
  css: {
    transformer: "lightningcss",
  },
  plugins: [
    tailwindcss(),
    tanstackStart({
      importProtection: {
        behavior: "error",
        client: {
          files: ["**/server/**"],
          specifiers: ["server-only"],
        },
      },
    }),
    ...(command === "build"
      ? [
          nitro({
            preset: nitroPreset,
            serverEntry: "./src/worker-entry.ts",
          }),
        ]
      : []),
    viteReact(),
  ],
  build: {
    chunkSizeWarningLimit: 2500,
  },
  resolve: {
    tsconfigPaths: true,
    dedupe: [
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "@tanstack/react-query",
      "@tanstack/query-core",
    ],
    alias: {
      "@": path.resolve(process.cwd(), "src"),
      // React Email requires entities v4.5.0; bypass nested newer copies.
      "entities/lib/decode.js": path.resolve(
        process.cwd(),
        "node_modules/entities/lib/decode.js",
      ),
      "entities/lib/encode.js": path.resolve(
        process.cwd(),
        "node_modules/entities/lib/encode.js",
      ),
      entities: path.resolve(process.cwd(), "node_modules/entities"),
    },
  },
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(
      process.env["VITE_SUPABASE_URL"] ||
        process.env["SUPABASE_URL"] ||
        process.env["NEXT_PUBLIC_SUPABASE_URL"] ||
        "https://bcldjdkihkoqmqamjuzz.supabase.co",
    ),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
      process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
        process.env["SUPABASE_ANON_KEY"] ||
        process.env["SUPABASE_PUBLISHABLE_KEY"] ||
        process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] ||
        "sb_publishable_VRlE4IZzNbWISqqomeZKZQ_BPNRaVaw",
    ),
    "import.meta.env.VITE_SUPABASE_PROJECT_ID": JSON.stringify(
      process.env["VITE_SUPABASE_PROJECT_ID"] ||
        process.env["SUPABASE_PROJECT_ID"] ||
        "bcldjdkihkoqmqamjuzz",
    ),
  },
}));

