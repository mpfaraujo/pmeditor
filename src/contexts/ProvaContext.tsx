"use client";

import {
  createContext,
  useContext,
  useMemo,
  useState,
  ReactNode,
  useEffect,
} from "react";

type QuestionData = {
  metadata: any;
  content: any;
};

type ColumnLayout = {
  coluna1: QuestionData[];
  coluna2: QuestionData[];
};

type LayoutType = "prova" | "exercicio" | "acessivel";
type ColumnCount = 1 | 2;

export type ColunasMistas = {
  /** Qual bloco vem primeiro na prova */
  primeiro: 1 | 2;
  /** ids (metadata.id) das questões do bloco de 1 coluna; o resto vai para 2 colunas */
  umaColuna: string[];
};

export type ProvaConfig = {
  layoutType: LayoutType;
  columns: ColumnCount;
  logoUrl: string | null;

  // gabarito
  showGabarito: boolean;

  // campos do cabeçalho
  titulo: string;
  turma: string;
  professor: string;
  disciplina: string;
  data: string;
  instituicao: string;
  logoPlaceholder: string;


  // header layout (0..12)
  headerLayout: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
  questionHeaderVariant: 0 | 1 | 2 | 3 | 4;

  // trilha "diagramar" (aditivo; vazio = comportamento clássico)
  pontuacoes?: Record<string, string>; // questionId (expandido, ex: "abc#2") → texto livre
  rodapeMensagem?: string; // substitui "Tipo X" no rodapé central
  numeracaoFixa?: boolean; // true = numeração segue ordem de selectedQuestions, não pós-paginação
  /** Diagramação híbrida. undefined = desligado (usa `columns`). Só tem efeito com numeracaoFixa. */
  colunasMistas?: ColunasMistas;

  // Ajustes feitos no preview que precisam sobreviver à troca /diagramar → /montar
  inlineOptions?: string[]; // questionIds com alternativas em linha (oneparchoices)
  dataBoxWidths?: Record<string, number>; // `${questionId}:${boxKey}` → largura %
  hiddenBaseTextLabels?: string[]; // `${scopeKey}::${textId}` com rótulo "Texto X" oculto
  imageWidths?: Record<string, number>; // imageId → largura em px
  semAlternativas?: string[]; // questionIds (expandidos, ex.: "abc#2") convertidos em discursiva
  espacosResposta?: Record<string, number>; // questionId expandido → altura do retângulo em cm
  /** Quebra manual (/diagramar): id da questão/conjunto em selectedQuestions → começa na próxima coluna/página */
  quebras?: Record<string, "coluna" | "pagina">;
  /** Tabela periódica anexada ao fim (só faz sentido com questões de Química). null/undefined = sem */
  tabelaPeriodica?: { size: "a4-landscape" | "meia-folha" } | null;

  /** Prova salva aberta (Salvar sobrescreve). Zerado ao limpar a seleção. */
  provaSalvaId?: number;
  provaSalvaNome?: string;
};

export type Selection =
  | { kind: "question"; id: string }
  | { kind: "set"; id: string; itemIndexes: number[] }; // >= 2

type ProvaContextType = {
  // EXISTENTE (não muda)
  selectedQuestions: QuestionData[];
  addQuestion: (question: QuestionData) => void;
  removeQuestion: (id: string) => void;
  clearAll: () => void;
  isSelected: (id: string) => boolean;
  updateColumnLayout: (layout: ColumnLayout) => void;

  // NOVO (mínima interferência)
  selections: Selection[];
  selectedCount: number;
  setSetSelection: (setId: string, itemIndexes: number[]) => void;
  clearSetSelections: () => void;

  provaConfig: ProvaConfig;
  updateProvaConfig: (config: Partial<ProvaConfig>) => void;
  resetProvaConfig: () => void;
};

const defaultProvaConfig: ProvaConfig = {
  layoutType: "prova",
  columns: 2,
  logoUrl: null,
  showGabarito: false,

  titulo: "AVALIAÇÃO BIMESTRAL",
  turma: "",
  professor: "",
  disciplina: "",
  data: "",
  instituicao: "",

  headerLayout: 0,
  questionHeaderVariant: 0,
  logoPlaceholder: "",
};

const ProvaContext = createContext<ProvaContextType | undefined>(undefined);

/* ---------------- helpers (somente leitura) ---------------- */

type PMNode = {
  type: string;
  attrs?: any;
  content?: PMNode[];
};

function safeParseDoc(content: any): PMNode | null {
  try {
    const doc = typeof content === "string" ? JSON.parse(content) : content;
    if (!doc || typeof doc !== "object") return null;
    if (doc.type !== "doc") return null;
    return doc as PMNode;
  } catch {
    return null;
  }
}

function getSetItemCount(doc: PMNode | null): number {
  const setNode = doc?.content?.find((n) => n?.type === "set_questions");
  let count = 0;
  for (const child of (setNode?.content ?? [])) {
    if (child.type === "question_item") count++;
    else if (child.type === "question_group")
      count += (child.content ?? []).filter((c: any) => c?.type === "question_item").length;
  }
  return count;
}

function isSetDoc(doc: PMNode | null): boolean {
  return !!doc?.content?.some((n) => n?.type === "set_questions");
}

function normalizeHeaderLayout(v: any): ProvaConfig["headerLayout"] {
  const n = typeof v === "number" ? v : Number(v);
  if (Number.isInteger(n) && n >= 0 && n <= 12) return n as ProvaConfig["headerLayout"];
  return 0;
}

const LS_KEY = "provaConfig_v1";
const LS_QUESTIONS_KEY = "provaQuestions_v1";
const LS_SET_SELECTIONS_KEY = "provaSetSelections_v1";

/* ---------------- provider ---------------- */

export function ProvaProvider({ children }: { children: ReactNode }) {
  // EXISTENTE - agora com persistência
  const [selectedQuestions, setSelectedQuestions] = useState<QuestionData[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(LS_QUESTIONS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [provaConfig, setProvaConfig] = useState<ProvaConfig>(() => {
    if (typeof window === "undefined") return defaultProvaConfig;
    try {
      const raw = window.localStorage.getItem(LS_KEY);
      if (!raw) return defaultProvaConfig;
      const parsed = JSON.parse(raw) as Partial<ProvaConfig> | null;
      if (!parsed || typeof parsed !== "object") return defaultProvaConfig;
      return {
        ...defaultProvaConfig,
        ...parsed,
        headerLayout: normalizeHeaderLayout((parsed as any).headerLayout),
      };
    } catch {
      return defaultProvaConfig;
    }
  });

  // NOVO: guarda seleção de itens por setId - agora com persistência
  const [setSelectionsById, setSetSelectionsById] = useState<
    Record<string, number[]>
  >(() => {
    if (typeof window === "undefined") return {};
    try {
      const raw = window.localStorage.getItem(LS_SET_SELECTIONS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return typeof parsed === "object" && parsed !== null ? parsed : {};
    } catch {
      return {};
    }
  });

  // EXISTENTE + validação de limite (max 100 questões)
  const addQuestion = (question: QuestionData) => {
    setSelectedQuestions((prev) => {
      const exists = prev.find((q) => q.metadata?.id === question.metadata?.id);
      if (exists) return prev;

      const itemsToAdd = 1;
      const currentTotal = prev.length;

      // Verificar se vai ultrapassar 100
      if (currentTotal + itemsToAdd > 100) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("pmeditor:selection-limit", {
            detail: {
              currentTotal,
              itemsToAdd,
              max: 100,
              remaining: Math.max(0, 100 - currentTotal),
            },
          }));
        }
        return prev;
      }

      return [...prev, question];
    });
  };

  // EXISTENTE + limpeza do map (não afeta comportamento antigo)
  const removeQuestion = (id: string) => {
    setSelectedQuestions((prev) => prev.filter((q) => q.metadata?.id !== id));
    setSetSelectionsById((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  // EXISTENTE + limpeza do map
  const clearAll = () => {
    setSelectedQuestions([]);
    setSetSelectionsById({});
    setProvaConfig((prev) => ({ ...prev, provaSalvaId: undefined, provaSalvaNome: undefined }));
  };

  // EXISTENTE (idêntico)
  const isSelected = (id: string) => {
    return selectedQuestions.some((q) => q.metadata?.id === id);
  };

  // EXISTENTE (idêntico)
  const updateColumnLayout = (layout: ColumnLayout) => {
    setSelectedQuestions([...layout.coluna1, ...layout.coluna2]);
  };

  // NOVO: setter do subconjunto (enforce >=2 aqui)
  const setSetSelection = (setId: string, itemIndexes: number[]) => {
    const uniqSorted = Array.from(new Set(itemIndexes))
      .filter((n) => Number.isInteger(n) && n >= 0)
      .sort((a, b) => a - b);

    // regra mínima: >=2. Se não cumprir, não salva (mantém seleção anterior).
    if (uniqSorted.length < 2) return;

    setSetSelectionsById((prev) => ({ ...prev, [setId]: uniqSorted }));
  };

  // NOVO: limpar apenas set selections (útil ao carregar prova salva)
  const clearSetSelections = () => {
    setSetSelectionsById({});
  };

  // EXISTENTE (+ normalização do headerLayout)
  const updateProvaConfig = (config: Partial<ProvaConfig>) => {
    setProvaConfig((prev) => ({
      ...prev,
      ...config,
      headerLayout:
        config.headerLayout !== undefined
          ? normalizeHeaderLayout(config.headerLayout)
          : prev.headerLayout,
    }));
  };

  // EXISTENTE
  const resetProvaConfig = () => {
    setProvaConfig(defaultProvaConfig);
  };

  // persistência (localStorage)
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        LS_KEY,
        JSON.stringify({
          ...provaConfig,
          headerLayout: normalizeHeaderLayout(provaConfig.headerLayout),
        })
      );
    } catch {
      // ignore
    }
  }, [provaConfig]);

  // persistência das questões selecionadas
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        LS_QUESTIONS_KEY,
        JSON.stringify(selectedQuestions)
      );
    } catch {
      // ignore
    }
  }, [selectedQuestions]);

  // persistência das seleções de sets
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        LS_SET_SELECTIONS_KEY,
        JSON.stringify(setSelectionsById)
      );
    } catch {
      // ignore
    }
  }, [setSelectionsById]);

  // NOVO: selections derivado + respeita setSelectionsById
  const selections = useMemo<Selection[]>(() => {
    const out: Selection[] = [];

    for (const q of selectedQuestions) {
      const id = q?.metadata?.id;
      if (!id) continue;

      const doc = safeParseDoc(q.content);
      if (isSetDoc(doc)) {
        const n = getSetItemCount(doc);
        if (n >= 2) {
          const saved = setSelectionsById[id];
          const fallbackAll = Array.from({ length: n }, (_, i) => i);

          // usa saved se for válido; senão, cai em "todos"
          const chosen = Array.isArray(saved)
            ? saved.filter((i) => i >= 0 && i < n)
            : fallbackAll;

          const chosenUniq = Array.from(new Set(chosen)).sort((a, b) => a - b);

          // garante regra >=2 (se não, volta pra "todos")
          const finalIdxs =
            chosenUniq.length >= 2 ? chosenUniq : fallbackAll;

          out.push({ kind: "set", id, itemIndexes: finalIdxs });
          continue;
        }
      }

      out.push({ kind: "question", id });
    }

    return out;
  }, [selectedQuestions, setSelectionsById]);

  // Contagem da seleção principal: set_questions conta como uma questão.
  // A fragmentação continua preservada em selections.itemIndexes.
  const selectedCount = useMemo(() => {
    return selectedQuestions.length;
  }, [selectedQuestions]);

  return (
    <ProvaContext.Provider
      value={{
        selectedQuestions,
        addQuestion,
        removeQuestion,
        clearAll,
        isSelected,
        updateColumnLayout,

        selections,
        selectedCount,
        setSetSelection,
        clearSetSelections,

        provaConfig,
        updateProvaConfig,
        resetProvaConfig,
      }}
    >
      {children}
    </ProvaContext.Provider>
  );
}

export function useProva() {
  const context = useContext(ProvaContext);
  if (!context) throw new Error("useProva must be used within ProvaProvider");
  return context;
}
