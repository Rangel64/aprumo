import Link from "next/link";
import { ROUTES } from "@/contracts/routes";

export default function NotFound() {
  return (
    <div className="flex flex-col items-start gap-3">
      <h1 className="font-display text-3xl font-bold text-ink">Redação não encontrada</h1>
      <p className="text-muted">Esta redação não existe ou foi removida.</p>
      <Link
        href={ROUTES.essay}
        className="font-bold text-purple-text underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-dark"
      >
        Voltar à redação
      </Link>
    </div>
  );
}
