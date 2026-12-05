import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "./http/server.js";
import { makeSeller, resetDb, startStubs, stopStubs } from "./test/harness.js";

let app: FastifyInstance;
const headers = { "x-requested-with": "flexcourse" };

beforeAll(async () => {
  await startStubs();
  app = await buildServer();
});
afterAll(async () => {
  await app.close();
  await stopStubs();
});
beforeEach(resetDb);

async function login(token: string): Promise<string> {
  const response = await app.inject({ method: "POST", url: "/api/auth/login", headers, payload: { token } });
  return String(response.headers["set-cookie"]).split(";")[0]!;
}

describe("приглашение клиента в свой кабинет", () => {
  it("ссылка одноразовая, новый клиент получает свой токен и не видит чужих продавцов", async () => {
    const owner = await makeSeller({ accountToken: "owner-login-token" });
    const cookie = await login("owner-login-token");

    const created = await app.inject({ method: "POST", url: "/api/invites", headers: { ...headers, cookie }, payload: { name: "Студия йоги «Лотос»" } });
    expect(created.statusCode).toBe(200);
    const code = (created.json() as { link: string }).link.split("/join/")[1]!;

    const preview = await app.inject({ method: "GET", url: `/api/join/${code}` });
    expect(preview.json()).toMatchObject({ name: "Студия йоги «Лотос»" });

    const joined = await app.inject({ method: "POST", url: `/api/join/${code}`, headers, payload: { name: "Марина Левина" } });
    expect(joined.statusCode).toBe(200);
    const { token } = joined.json() as { token: string };
    const guestCookie = String(joined.headers["set-cookie"]).split(";")[0]!;
    expect((await app.inject({ method: "GET", url: "/api/me", headers: { cookie: guestCookie } })).json()).toMatchObject({ name: "Марина Левина" });
    expect((await app.inject({ method: "GET", url: "/api/sellers", headers: { cookie: guestCookie } })).json()).toEqual([]);
    expect((await app.inject({ method: "GET", url: `/api/sellers/${owner.seller.id}`, headers: { cookie: guestCookie } })).statusCode).toBe(404);
    expect(await login(token)).toMatch(/^sid=/);

    expect((await app.inject({ method: "POST", url: `/api/join/${code}`, headers, payload: { name: "Второй" } })).statusCode).toBe(410);
    expect((await app.inject({ method: "GET", url: `/api/join/${code}` })).statusCode).toBe(410);
    expect((await app.inject({ method: "GET", url: "/api/join/not-a-real-invite-code-123456" })).statusCode).toBe(410);

    const list = (await app.inject({ method: "GET", url: "/api/invites", headers: { cookie } })).json() as { status: string }[];
    expect(list.map((row) => row.status)).toEqual(["used"]);
  });

  it("создать приглашение без входа нельзя", async () => {
    expect((await app.inject({ method: "POST", url: "/api/invites", headers, payload: { name: "Кто-то" } })).statusCode).toBe(401);
  });
});
