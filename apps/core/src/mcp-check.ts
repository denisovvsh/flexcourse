import { toolsList } from "./mcp.js";

const names = await toolsList(process.env.MCP_TOKEN ?? "");
if (names.length === 0) {
  console.log("Токена нет или сервер не отдал tools/list. Смотрите docs/mcp.md");
  process.exit(0);
}
console.log(names.join("\n"));
