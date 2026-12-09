// src/lib/provas.ts

import type { ProvaConfig, Selection } from "@/contexts/ProvaContext";

export interface ProvaSalva {
  id: number;
  google_id: string;
  nome: string;
  disciplina: string | null;
  selections: Selection[];
  /** Diagramação salva (null = prova antiga, só seleção) */
  config?: Partial<ProvaConfig> | null;
  created_at: string;
  updated_at: string;
}

const QUESTIONS_BASE =
  process.env.NEXT_PUBLIC_QUESTIONS_API_BASE ??
  "https://mpfaraujo.com.br/guardafiguras/api/questoes";
const BASE_URL = QUESTIONS_BASE.replace(/\/questoes\/?$/, "") + "/provas";

async function handle(res: Response) {
  const text = await res.text();

  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!res.ok || (body && body.success === false)) {
    const msg = body?.error || text || `HTTP ${res.status}`;
    const err = new Error(msg) as Error & { status?: number; body?: any };
    err.status = res.status;
    err.body = body;
    throw err;
  }

  return body ?? {};
}

function getSessionToken(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("pmeditor:session") || "";
}

export async function createProva(payload: {
  nome: string;
  disciplina?: string;
  selections: Selection[];
  config?: Partial<ProvaConfig>;
}): Promise<ProvaSalva> {
  const res = await fetch(`${BASE_URL}/create.php`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Session-Token": getSessionToken(),
    },
    body: JSON.stringify(payload),
  });
  const data = await handle(res);
  return data.prova;
}

/** Sobrescreve uma prova salva (só o dono). */
export async function updateProva(payload: {
  id: number;
  nome?: string;
  disciplina?: string;
  selections: Selection[];
  config?: Partial<ProvaConfig>;
}): Promise<ProvaSalva> {
  const res = await fetch(`${BASE_URL}/update.php`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Session-Token": getSessionToken(),
    },
    body: JSON.stringify(payload),
  });
  const data = await handle(res);
  return data.prova;
}

export async function listProvas(): Promise<ProvaSalva[]> {
  const res = await fetch(`${BASE_URL}/list.php`, {
    headers: { "X-Session-Token": getSessionToken() },
  });
  const data = await handle(res);
  return data.provas || [];
}

export async function getProva(id: number): Promise<ProvaSalva> {
  const res = await fetch(`${BASE_URL}/get.php?id=${id}`, {
    headers: { "X-Session-Token": getSessionToken() },
  });
  const data = await handle(res);
  return data.prova;
}

export async function deleteProva(id: number): Promise<void> {
  const res = await fetch(`${BASE_URL}/delete.php`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Session-Token": getSessionToken(),
    },
    body: JSON.stringify({ id }),
  });
  await handle(res);
}
