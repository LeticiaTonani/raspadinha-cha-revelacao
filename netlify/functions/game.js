
const { connectLambda, getStore } = require("@netlify/blobs");

const lines = [
  [0,1,2],[3,4,5],[6,7,8],
  [0,3,6],[1,4,7],[2,5,8],
  [0,4,8],[2,4,6]
];

const json = (status, body) => ({
  statusCode: status,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  },
  body: JSON.stringify(body)
});

function makeBoard(gender, targetLine) {
  const target = lines[targetLine];
  const bit = gender === "boy" ? 1 : 0;

  for (let mask = 0; mask < 512; mask++) {
    if (!target.every(i => ((mask >> i) & 1) === bit)) continue;

    const matches = lines.filter(line =>
      line.every(i =>
        ((mask >> i) & 1) === ((mask >> line[0]) & 1)
      )
    );

    if (matches.length === 1) return mask;
  }

  throw new Error("Erro ao montar cartela.");
}

exports.handler = async (event) => {
  try {
    connectLambda(event);
    const store = getStore("cha-revelacao");

    if (
      event.httpMethod === "GET" &&
      event.queryStringParameters?.action === "status"
    ) {
      const cfg = await store.get("config", { type: "json" });
      return json(200, { configured: !!cfg });
    }

    if (event.httpMethod !== "POST") {
      return json(405, { error: "Método não permitido." });
    }

    const body = JSON.parse(event.body || "{}");
    const expected = process.env.ADMIN_PASSWORD;

    if (body.action === "admin-check") {
      if (!expected || body.password !== expected) {
        return json(401, { error: "Senha incorreta." });
      }
      return json(200, { ok: true });
    }

    if (body.action === "admin-set") {
      if (!expected || body.password !== expected) {
        return json(401, { error: "Senha incorreta." });
      }

      if (
        !["boy", "girl"].includes(body.gender) ||
        !Number.isInteger(body.line) ||
        body.line < 0 || body.line > 7
      ) {
        return json(400, { error: "Configuração inválida." });
      }

      const mask = makeBoard(body.gender, body.line);

      await store.setJSON("config", {
        gender: body.gender,
        line: body.line,
        mask
      });

      return json(200, { ok: true });
    }

    if (body.action === "reveal") {
      if (
        !Number.isInteger(body.index) ||
        body.index < 0 || body.index > 8
      ) {
        return json(400, { error: "Quadradinho inválido." });
      }

      if (
        typeof body.sessionId !== "string" ||
        !/^[a-f0-9-]{36}$/i.test(body.sessionId)
      ) {
        return json(400, { error: "Sessão inválida." });
      }

      const cfg = await store.get("config", { type: "json" });

      if (
        !cfg ||
        !Number.isInteger(cfg.line) ||
        !lines[cfg.line] ||
        !Number.isInteger(cfg.mask)
      ) {
        return json(409, { error: "Configuração inválida." });
      }

      const gender =
        ((cfg.mask >> body.index) & 1) === 1 ? "boy" : "girl";

      const key = "session-" + body.sessionId;

      const reveals =
        (await store.get(key, { type: "json" })) || {};

      reveals[String(body.index)] = true;

      await store.setJSON(key, reveals);

      const target = lines[cfg.line];

      const progress = target.filter(
        i => reveals[String(i)] === true
      ).length;

      const complete = progress === 3;

      return json(200, {
        gender,
        complete,
        progress,
        result: complete ? cfg.gender : null
      });
    }

    return json(400, { error: "Ação desconhecida." });

  } catch (error) {
    console.error("Erro na função:", error);
    return json(500, { error: "Erro interno do servidor." });
  }
};
