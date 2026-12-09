import { defineConfig } from "drizzle-kit";
import * as dotenv from "dotenv";

dotenv.config();

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env["DIRECT_URL"] || process.env["DATABASE_URL"]!,
  },
  extensionsFilters: ["postgis"],
  verbose: true,
  strict: true,
});
