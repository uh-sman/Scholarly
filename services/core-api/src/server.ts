import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { redis } from "./common/redis";
import { accountRoutes } from "./modules/accounts/accounts.routes";
import { studySpaceRoutes } from "./modules/study-spaces/study-spaces.routes";
import { recallCardRoutes } from "./modules/recall-cards/recall-cards.routes";
import { tutorSessionRoutes } from "./modules/tutor-sessions/tutor-sessions.routes";

const app = Fastify({
  logger: {
    level: process.env["NODE_ENV"] === "production" ? "info" : "debug",
  },
  trustProxy: true,
});

async function bootstrap() {
  await app.register(helmet, {
    contentSecurityPolicy: process.env["NODE_ENV"] === "production",
  });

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

  await app.register(multipart, {
    limits: {
      fileSize: 25 * 1024 * 1024, // 25 MB
      files: 1,
    },
  });

  if (process.env["NODE_ENV"] !== "production") {
    await app.register(swagger, {
      openapi: {
        info: {
          title: "Scholarly Core API",
          version: "1.0.0",
        },
        components: {
          securitySchemes: {
            bearerAuth: {
              type: "http",
              scheme: "bearer",
              bearerFormat: "JWT",
            },
          },
        },
        security: [{ bearerAuth: [] }],
      },
    });

    await app.register(swaggerUi, {
      routePrefix: "/docs",
    });
  }

  app.get("/health", async () => ({
    status: "ok",
    service: "scholarly-core-api",
  }));

  await app.register(accountRoutes, { prefix: "/api/v1/accounts" });
  await app.register(studySpaceRoutes, { prefix: "/api/v1/study-spaces" });
  await app.register(recallCardRoutes, { prefix: "/api/v1/recall-cards" });
  await app.register(tutorSessionRoutes, { prefix: "/api/v1/tutor-sessions" });

  const port = Number(process.env["PORT"]) || 4000;
  await app.listen({ port, host: "0.0.0.0" });
}

bootstrap().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
