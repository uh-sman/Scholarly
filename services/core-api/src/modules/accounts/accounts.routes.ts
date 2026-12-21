import { type FastifyInstance } from "fastify";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db } from "../../db";
import { users, profiles, safeUserColumns } from "../../db/schema";
import { authenticate } from "../../common/auth";

const registerSchema = z
  .object({
    fullName: z.string().min(2),
    email: z.string().email().optional(),
    phone: z.string().min(10).optional(),
    password: z.string().min(8),
    role: z
      .enum(["STUDENT", "PARENT", "TEACHER", "LEARNER"])
      .default("LEARNER"),
    targetExams: z
      .array(z.enum(["UTME", "WAEC", "NECO"]))
      .default(["UTME", "WAEC"]),
  })
  .refine((data) => data.email || data.phone, {
    message: "Either email or phone number is required",
  });

const loginSchema = z.object({
  identifier: z.string().min(3), // email or phone
  password: z.string().min(1),
});

const registerJsonSchema = {
  type: "object",
  required: ["fullName", "password"],
  properties: {
    fullName: { type: "string", minLength: 2 },
    email: { type: "string", format: "email" },
    phone: { type: "string", minLength: 10 },
    password: { type: "string", minLength: 8 },
    role: {
      type: "string",
      enum: ["STUDENT", "PARENT", "TEACHER", "LEARNER"],
      default: "LEARNER",
    },
    targetExams: {
      type: "array",
      items: { type: "string", enum: ["UTME", "WAEC", "NECO"] },
      default: ["UTME", "WAEC"],
    },
  },
};

const loginJsonSchema = {
  type: "object",
  required: ["identifier", "password"],
  properties: {
    identifier: { type: "string", minLength: 3 },
    password: { type: "string", minLength: 1 },
  },
};

export async function accountRoutes(app: FastifyInstance) {
  // POST /api/v1/accounts/register
  app.post(
    "/register",
    { schema: { body: registerJsonSchema } },
    async (request, reply) => {
      const parsed = registerSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: parsed.error.flatten(),
        });
      }

      const { fullName, email, phone, password, role, targetExams } =
        parsed.data;
      const passwordHash = await bcrypt.hash(password, 12);

      try {
        const result = await db.transaction(async (tx) => {
          const [newUser] = await tx
            .insert(users)
            .values({
              email: email?.toLowerCase(),
              phone,
              passwordHash,
              roles: [role],
            })
            .returning(safeUserColumns);

          if (!newUser) {
            throw new Error("Failed to create user");
          }

          await tx.insert(profiles).values({
            userId: newUser.id,
            fullName,
            targetExams,
          });

          return newUser;
        });

        const token = await reply.jwtSign({
          sub: result.id,
          roles: result.roles,
        });
        return reply.status(201).send({ user: result, token });
      } catch (err: any) {
        if (err?.code === "23505") {
          return reply.status(409).send({
            error: "An account with this email or phone already exists",
          });
        }
        request.log.error(err);
        return reply.status(500).send({ error: "Failed to create account" });
      }
    },
  );

  // POST /api/v1/accounts/login
  app.post(
    "/login",
    { schema: { body: loginJsonSchema } },
    async (request, reply) => {
      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid credentials format" });
      }

      const { identifier, password } = parsed.data;
      const isEmail = identifier.includes("@");

      const [user] = await db
        .select()
        .from(users)
        .where(
          isEmail
            ? eq(users.email, identifier.toLowerCase())
            : eq(users.phone, identifier),
        )
        .limit(1);

      if (
        !user ||
        !user.passwordHash ||
        !(await bcrypt.compare(password, user.passwordHash))
      ) {
        return reply
          .status(401)
          .send({ error: "Invalid email/phone or password" });
      }

      if (!user.isActive) {
        return reply.status(403).send({ error: "Account is deactivated" });
      }

      const token = await reply.jwtSign({ sub: user.id, roles: user.roles });
      const { passwordHash: _, ...safeUser } = user;

      return reply.send({ user: safeUser, token });
    },
  );

  // GET /api/v1/accounts/me
  app.get("/me", { preHandler: [authenticate] }, async (request, reply) => {
    const [row] = await db
      .select({
        user: safeUserColumns,
        profile: profiles,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.id, (request.user as { sub: string }).sub))
      .limit(1);

    if (!row) {
      return reply.status(404).send({ error: "User not found" });
    }

    return reply.send({ ...row.user, profile: row.profile });
  });
}
