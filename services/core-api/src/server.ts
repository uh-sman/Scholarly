import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import { redis } from "./common/redis";
import { accountRoutes } from "./modules/accounts/accounts.routes";

const app = Fastify({
  logger: {
    level: process.env["NODE_ENV"] === "production" ? "info" : "debug",
  },
  trustProxy: true, // Required behind Google Cloud Load Balancer
});

async function bootstrap() {
  await app.register(helmet);
  await app.register(cors, {
    origin:
      process.env["NODE_ENV"] === "production"
        ? ["https://scholarly.ng"]
        : true,
    credentials: true,
  });

  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: "1 minute",
    redis,
  });

  await app.register(jwt, {
    secret: process.env["JWT_SECRET"]!,
    sign: { expiresIn: "7d" },
  });

  // Health check for Google Cloud Run
  app.get("/health", async () => ({
    status: "ok",
    service: "scholarly-core-api",
  }));

  // Modular API routes
  await app.register(accountRoutes, { prefix: "/api/v1/accounts" });

  const port = Number(process.env["PORT"]) || 4000;
  await app.listen({ port, host: "0.0.0.0" });
}

bootstrap().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
