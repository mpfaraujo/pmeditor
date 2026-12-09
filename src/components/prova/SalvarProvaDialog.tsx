"use client";

import { useEffect, useState } from "react";
import type { ProvaConfig, Selection } from "@/contexts/ProvaContext";
import { createProva, updateProva, type ProvaSalva } from "@/lib/provas";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";

type SalvarProvaDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selections: Selection[];
  /** Diagramação a salvar junto (trilha /diagramar). Ausente = só a seleção. */
  config?: Partial<ProvaConfig>;
  /** Prova salva aberta: "Salvar" sobrescreve; "Salvar como nova" cria outra. */
  provaSalvaId?: number;
  nomeAtual?: string;
  onSaved?: (prova: ProvaSalva) => void;
};

export function SalvarProvaDialog({
  open,
  onOpenChange,
  selections,
  config,
  provaSalvaId,
  nomeAtual,
  onSaved,
}: SalvarProvaDialogProps) {
  const [nome, setNome] = useState("");
  const [disciplina, setDisciplina] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Prova já salva: abre com o nome atual
  useEffect(() => {
    if (open && provaSalvaId && nomeAtual) setNome(nomeAtual);
  }, [open, provaSalvaId, nomeAtual]);

  // O id/nome da prova aberta não vai para o banco dentro do config
  const configLimpo = config
    ? (({ provaSalvaId: _id, provaSalvaNome: _nome, ...resto }) => resto)(config)
    : undefined;

  const handleSalvar = async (sobrescrever: boolean) => {
    if (!nome.trim()) return;

    setLoading(true);
    setError(null);

    try {
      const prova =
        sobrescrever && provaSalvaId
          ? await updateProva({
              id: provaSalvaId,
              nome: nome.trim(),
              ...(disciplina.trim() ? { disciplina: disciplina.trim() } : {}),
              selections,
              config: configLimpo,
            })
          : await createProva({
              nome: nome.trim(),
              disciplina: disciplina.trim() || undefined,
              selections,
              config: configLimpo,
            });

      onSaved?.(prova);
      setNome("");
      setDisciplina("");
      onOpenChange(false);
    } catch (err: any) {
      setError(err.message || "Erro ao salvar prova");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Salvar Prova</DialogTitle>
          <DialogDescription>
            {provaSalvaId
              ? "Esta prova já está salva: “Salvar” substitui a versão anterior."
              : config
                ? "Salva as questões e a diagramação (ordem, colunas, quebras, ajustes)."
                : "Salve a seleção atual de questões para reutilizar depois."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label htmlFor="nome">Nome da Prova *</Label>
            <Input
              id="nome"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Ex: Prova 1 - Álgebra Linear"
              disabled={loading}
            />
          </div>

          <div>
            <Label htmlFor="disciplina">Disciplina (opcional)</Label>
            <Input
              id="disciplina"
              value={disciplina}
              onChange={(e) => setDisciplina(e.target.value)}
              placeholder="Ex: Matemática"
              disabled={loading}
            />
          </div>

          <p className="text-sm text-muted-foreground">
            {selections.length} questão(ões) será(ão) salva(s).
          </p>

          {error && (
            <p className="text-sm text-red-600">{error}</p>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            Cancelar
          </Button>
          {provaSalvaId && (
            <Button
              variant="outline"
              onClick={() => handleSalvar(false)}
              disabled={!nome.trim() || loading}
            >
              Salvar como nova
            </Button>
          )}
          <Button
            onClick={() => handleSalvar(true)}
            disabled={!nome.trim() || loading}
          >
            {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
