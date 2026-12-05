export default defineNuxtRouteMiddleware(async (to) => {
  const path = bare(to.path);
  if (path === "/" || path.startsWith("/join/")) return;

  const session = useSession();
  if (!session.checked.value) await session.load();

  if (path === "/login") {
    if (session.account.value && !to.hash.startsWith("#token=")) return navigateTo(safeNext(to.query.next));
    return;
  }

  if (!session.account.value) {
    return navigateTo({ path: "/login", query: path === "/cabinet" ? {} : { next: to.fullPath } });
  }
});
