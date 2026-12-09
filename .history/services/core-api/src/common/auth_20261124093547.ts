import { type FastifyRequest, type FastifyReply } from "fastify";
import "@fastify/jwt"
export interface JwtPayload {
    sub: string;
    roles:  string[]
}

declare module "@fastify/jwt", {
    interface FastifyJWT {
        payload: JwtPayload;
        user: JwtPayload;
    }
}

export async function authenticate(request: FastifyRequest, reply: FastifyReply) {
    try {
        await request.jwtVerify();
    }catch {
        return reply.status(401).send({ error: "Unauthorized: Invalid or expired token" });
    }
} 

export function requireRole(...allowedRoles: string[]) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      await authenticate(request, reply);
      if(reply.sent) return;

      const userRoles = request.user?.roles || [];
      const hasAccess = allowedRoles.some((role) => userRoles.includes(role));
      if (!hasAccess) {
        return reply.status(403).send({ error: "Forbidden: Insufficient permissions" })
      }
    }
} 