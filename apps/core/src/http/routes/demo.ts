import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { virtualNow } from "../../clock.js";
import { controlClock, fixturesOf, prepareFixtures, refreshFixtures, runState, SIM_EXPECTED, SIM_STEPS, startRun, type RunData } from "../../sim/irina.js";
import { getSeller } from "../../sellers.js";
import { courseOf } from "../auth.js";
import { unprocessable } from "../errors.js";

export async function demoRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/courses/:courseId/demo", async (request) => {
    const { course, seller } = await courseOf(request, (request.params as { courseId: string }).courseId);
    if (!course.isDemo) throw unprocessable("Машина времени есть только у демо-курса", "NOT_DEMO");
    const fixtures = (await fixturesOf(seller.id))?.data ?? null;
    const { run, planVersions } = await runState(seller.id, course.id);
    const data = (run?.data ?? null) as RunData | null;
    return {
      chargeMode: seller.chargeMode,
      clock: seller.demoClock,
      virtualNow: seller.demoClock ? virtualNow(seller.demoClock).toISOString() : null,
      fixtures: fixtures ? { pmOk: Boolean(fixtures.pmOk), pmDecline: Boolean(fixtures.pmDecline), pending: fixtures.pending ?? [] } : null,
      run: run ? { id: run.id, status: run.status, createdAt: run.createdAt, enrollmentId: data?.enrollmentId, clientId: data?.clientId, waiting: data?.waiting ?? null } : null,
      steps: SIM_STEPS.map((step) => ({ ...step, done: Boolean(data?.done.includes(step.key)) })),
      feed: data?.feed ?? [],
      planVersions,
      expected: SIM_EXPECTED,
      note: "Тестовые данные, тестовый магазин. Симулируется ход времени и смена карты клиента; платежи, чеки, возвраты и Telegram настоящие.",
    };
  });

  app.post("/api/courses/:courseId/demo/prepare", async (request) => {
    const { course, seller } = await courseOf(request, (request.params as { courseId: string }).courseId);
    if (!course.isDemo) throw unprocessable("Только для демо-курса", "NOT_DEMO");
    const fixtures = await prepareFixtures(seller, course.id).catch((error: Error) => {
      throw unprocessable(error.message, "PREPARE_FAILED");
    });
    return { pending: fixtures.pending ?? [] };
  });

  app.post("/api/courses/:courseId/demo/refresh", async (request) => {
    const { seller } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const fixtures = await refreshFixtures(seller);
    return { pmOk: Boolean(fixtures?.pmOk), pmDecline: Boolean(fixtures?.pmDecline), pending: fixtures?.pending ?? [] };
  });

  app.post("/api/courses/:courseId/demo/start", async (request) => {
    const { course, seller } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const { speed } = z.object({ speed: z.number().int().min(60).max(200_000).optional() }).parse(request.body ?? {});
    const result = await startRun(seller, course.id, speed);
    if (!result.ok) throw unprocessable(result.reason, "SIM_START");
    return result;
  });

  app.post("/api/courses/:courseId/demo/clock", async (request) => {
    const { seller } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const body = z.object({ action: z.enum(["pause", "resume", "speed", "stop"]), speed: z.number().int().min(60).max(200_000).optional() }).parse(request.body);
    await controlClock(seller, body.action, body.speed);
    const fresh = await getSeller(seller.id);
    return { clock: fresh?.demoClock ?? null, virtualNow: fresh?.demoClock ? virtualNow(fresh.demoClock).toISOString() : null };
  });
}
