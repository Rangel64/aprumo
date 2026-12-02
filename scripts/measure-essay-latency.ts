/**
 * Mede p50 e p95 da correção de redação no modelo escolhido (T21, KAN-52). Pensado para UMA pessoa
 * com a chave, uma vez; nunca roda em CI.
 *
 * Uso:
 *   pnpm latency:essay --dry-run     (valida corpus e config; NÃO chama o provedor)
 *   AI_PROVIDER=ai-sdk AI_ESSAY_MODEL_KEY=<chave do modelo> LATENCY_CONFIRM_SPEND=yes-latency-spend \
 *     <CHAVE_DO_PROVEDOR>=... pnpm latency:essay --confirm-spend
 *
 * Gasta dinheiro de verdade: exige a flag --confirm-spend E a env LATENCY_CONFIRM_SPEND. As chaves
 * vêm do ambiente do shell (nunca de arquivo .env, nunca impressas). Limite duro de 20 chamadas
 * sequenciais, sem laço de repetição. Grava só métricas em docs/evidencias/faixa-d/latencia-redacao.md:
 * sem chave, sem resposta do modelo e sem texto do aluno. Sem `server-only`: roda sob tsx.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createAiSdkEssayModel, readEssayAiConfig, type EssayEnv } from "../src/server/ai/factory";
import { EssayModelError, type EssayFeedbackModel } from "../src/server/ai/types";
import { buildCases, type EvalCase } from "./eval-essay";
import { STREAMING_P95_LIMIT_MS, summarizeLatency } from "./lib/latency";

export const CALLS = 20;
export const CONFIRM_ENV_VALUE = "yes-latency-spend";
const OUT_PATH = "docs/evidencias/faixa-d/latencia-redacao.md";

export interface MeasureDeps {
  createModel: (modelKey: string, env: EssayEnv) => EssayFeedbackModel;
  readJson: (path: string) => unknown;
  writeText: (path: string, text: string) => void;
  now: () => number;
  today: () => string;
  log: (line: string) => void;
}

export function renderReport(modelKey: string, date: string, okMs: number[], failures: number): string {
  const s = summarizeLatency(okMs, failures);
  const sec = (ms: number) => (ms / 1000).toFixed(1).replace(".", ",");
  return [
    "# Latência da correção de redação (T21, KAN-52)",
    "",
    `Data: ${date}. Modelo: \`${modelKey}\`. Prompt v1, mesmo adapter do app. ${s.calls} chamadas reais em sequência (5 casos fictícios do corpus D-010, em rodízio).`,
    "",
    "| Medida | Valor |",
    "|---|---|",
    `| Chamadas | ${s.calls} (${s.failures} com falha ou prazo estourado) |`,
    `| p50 | ${sec(s.p50Ms)} s |`,
    `| p95 | ${sec(s.p95Ms)} s |`,
    `| Máximo | ${sec(s.maxMs)} s |`,
    "",
    s.streamingNeeded
      ? `**p95 acima de ${STREAMING_P95_LIMIT_MS / 1000} s: relatar ao grupo antes de implementar streaming (\`streamText\` com \`Output.object\`, conforme a doc instalada).**`
      : `p95 dentro de ${STREAMING_P95_LIMIT_MS / 1000} s: streaming não é necessário (regra do plano).`,
    "",
    "Só métricas: sem chave, sem resposta do modelo e sem texto do aluno.",
    "",
  ].join("\n");
}

export async function main(args: string[], env: EssayEnv, deps: MeasureDeps): Promise<number> {
  const { log } = deps;
  try {
    const dry = args.includes("--dry-run");
    const confirmed = args.includes("--confirm-spend") && env.LATENCY_CONFIRM_SPEND === CONFIRM_ENV_VALUE;
    if (!dry && !confirmed) {
      log(
        `Recusado: gasta dinheiro de verdade. Use --dry-run, ou --confirm-spend com LATENCY_CONFIRM_SPEND=${CONFIRM_ENV_VALUE}.`,
      );
      return 2;
    }
    const cases: EvalCase[] = buildCases(
      deps.readJson("content/essays/corpus-d010.json"),
      deps.readJson("content/essay-topics.json"),
    );
    const config = readEssayAiConfig(env);
    if (config.provider !== "ai-sdk" || !config.modelKey) {
      log("Erro: defina AI_PROVIDER=ai-sdk e AI_ESSAY_MODEL_KEY (a medição só faz sentido com o modelo real).");
      return 1;
    }
    if (dry) {
      log(`Dry-run ok: ${cases.length} casos, modelo ${config.modelKey}, ${CALLS} chamadas previstas. Nada foi chamado.`);
      return 0;
    }

    const model = deps.createModel(config.modelKey, env);
    const okMs: number[] = [];
    let failures = 0;
    for (let i = 0; i < CALLS; i++) {
      const started = deps.now();
      try {
        await model.generate(cases[i % cases.length].input, { signal: AbortSignal.timeout(config.timeoutMs) });
        okMs.push(deps.now() - started);
      } catch (error) {
        failures += 1;
        // Só o código, nunca a mensagem do provedor.
        log(`Chamada ${i + 1}: falhou (${error instanceof EssayModelError ? error.code : "desconhecido"}).`);
      }
    }
    if (okMs.length === 0) {
      log("Erro: nenhuma chamada respondeu; nada foi gravado.");
      return 1;
    }
    deps.writeText(OUT_PATH, renderReport(config.modelKey, deps.today(), okMs, failures));
    log(`Medição gravada em ${OUT_PATH}.`);
    return 0;
  } catch (error) {
    log(`Erro: ${error instanceof Error ? error.message : "falha desconhecida"}`);
    return 1;
  }
}

if (process.argv[1] && /measure-essay-latency\.[cm]?[jt]s$/.test(process.argv[1])) {
  main(process.argv.slice(2), process.env, {
    createModel: (key, env) => createAiSdkEssayModel(key, env),
    readJson: (p) => JSON.parse(readFileSync(resolve(process.cwd(), p), "utf8")) as unknown,
    writeText: (p, t) => writeFileSync(resolve(process.cwd(), p), t, "utf8"),
    now: () => performance.now(),
    today: () => new Date().toISOString().slice(0, 10),
    log: (line) => console.log(line),
  }).then((code) => {
    process.exitCode = code;
  });
}
