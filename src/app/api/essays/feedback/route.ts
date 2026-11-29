import { NextResponse } from "next/server";
import { ERROR_HTTP_STATUS, type AppError, type ErrorCode } from "@/contracts/errors";
import { EssayFeedbackRequestSchema } from "@/contracts/essay";
import { createClient } from "@/lib/supabase/server";
import { ESSAY_MESSAGES, runEssayFeedback } from "@/server/ai/essay-feedback-service";

export const dynamic = "force-dynamic";
// O serviço limita a chamada ao modelo pelo tempo que resta (REQUEST_BUDGET_MS).
export const maxDuration = 60;

const MSG = {
  unauthenticated: "Entre na sua conta para continuar.",
  validation: "Não foi possível ler o envio. Recarregue a página e tente de novo.",
} as const;

/** Retorno da redação pelas 5 competências (US-042, US-043). Corpo de erro: `{ error: AppError }`. */
export async function POST(request: Request) {
  const startedAt = performance.now();
  const requestId = crypto.randomUUID();
  const headers = { "Cache-Control": "no-store", "x-request-id": requestId };
  const failure = (error: AppError) =>
    NextResponse.json({ error }, { status: ERROR_HTTP_STATUS[error.code], headers });
  const reject = (code: ErrorCode, message: string) => failure({ code, message });

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return reject("UNAUTHENTICATED", MSG.unauthenticated);

    // Só JSON: formulário de outro site não envia este tipo sem preflight.
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return reject("VALIDATION", MSG.validation);
    }
    const body: unknown = await request.json().catch(() => null);
    const parsed = EssayFeedbackRequestSchema.safeParse(body);
    if (!parsed.success) return reject("VALIDATION", MSG.validation);

    const result = await runEssayFeedback({
      userId: user.id,
      request: parsed.data,
      requestId,
      startedAt,
    });
    if (!result.ok) return failure(result.error);
    return NextResponse.json(result.data, { headers });
  } catch {
    console.error(`[essay-feedback] requestId=${requestId} etapa=rota code=INTERNAL`);
    return reject("INTERNAL", ESSAY_MESSAGES.internal);
  }
}
