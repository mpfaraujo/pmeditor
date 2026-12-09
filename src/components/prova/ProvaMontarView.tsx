// src/components/prova/ProvaMontarView.tsx
"use client";

import { useCallback, useMemo, useState, useEffect } from "react";
import { useProva } from "@/contexts/ProvaContext";
import { useAuth } from "@/contexts/AuthContext";
import { useRouter } from "next/navigation";
import QuestionRenderer from "@/components/Questions/QuestionRendererProva";
import { Button } from "@/components/ui/button";
import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";
import type { ReactNode } from "react";
import {
  ArrowLeft,
  Printer,
  ListOrdered,
  Settings,
  CheckSquare,
  Square,
  Save,
  RefreshCw,
  PanelLeft,
} from "lucide-react";
import DevDebugTools from "@/components/dev/DevDebugTools";
import { LogoPicker } from "@/components/editor/LogoPicker";
import { ReorderModal } from "@/components/prova/ReorderModal";
import { SalvarProvaDialog } from "@/components/prova/SalvarProvaDialog";
import QuestionHeaderSvg from "@/components/prova/QuestaoHeaderSvg";
import PaginatedA4 from "@/components/prova/PaginatedA4";
import { usePagination } from "@/hooks/usePagination";
import { ProvaLayout } from "@/components/prova/layouts/ProvaLayout";
import { ExerciseLayout } from "@/components/prova/layouts/ExerciseLayout";
import { AccessibleLayout } from "@/components/prova/layouts/AccessibleLayout";
import { QuestionData, ColumnLayout } from "@/types/layout";
import Gabarito from "@/components/prova/Gabarito";
import GabaritoDiscursivoPages from "@/components/prova/GabaritoDiscursivoPages";
import TabelaPeriodica, { type TabelaSize } from "@/components/prova/TabelaPeriodica";
import {
  gerarTiposDeProva,
  aplicarPermutacaoGabarito,
  hashQuestionId,
  type ProvaTypeConfig,
  type Alt as AltGera,
} from "@/lib/GeraTiposDeProva";
import {
  measureQuestionHeights,
  calculateFirstPageCapacity,
  calculateOtherPageCapacity,
  type LayoutItem,
  type PageLayout,
} from "@/lib/pagination";
import { blocoDaQuestao, ordenarPorBloco, temQuimica } from "@/lib/diagramar";

import { getBaseText } from "@/lib/baseTexts";
import { resolveMountedLineRefs, injectLineNumbers } from "@/lib/lineRefMeasure";
import "@/app/editor/prova/montar/prova.css";
import {
  PAGE_HEIGHT,
  SAFETY_PX,
  parseAlt,
  extractAltFromMetadata,
  extractEssayRubric,
  extractItemRubrics,
  isMCQMeta,
  isDiscursivaMeta,
  extractCorrectOptionDoc,
  safeParseDoc,
  findSetNode,
  splitSetNode,
  wrapAsQuestionDoc,
  buildBaseDoc,
  stripBaseTextFromQuestionDoc,
  buildCombinedBaseTextNode,
  buildBaseTextSections,
  injectBaseTextIntoSetDoc,
  stripBaseTextFromSetDoc,
  buildItemDoc,
  type Alt,
  type PMNode,
  type BaseTextSection,
} from "@/lib/montarBuilders";

function MountWorkspace({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return enabled ? <WorkspaceShell section="mount" title="Montagem de prova">{children}</WorkspaceShell> : <>{children}</>;
}

function collectPrintFlowDebug(phase: string) {
  if (typeof window === "undefined" || typeof document === "undefined") return null;

  const sheets = Array.from(document.querySelectorAll<HTMLElement>(".a4-sheet"));
  const parent = sheets[0]?.parentElement ?? null;
  const parentChildren = parent ? Array.from(parent.children) as HTMLElement[] : [];

  const classifySheet = (sheet: HTMLElement) => {
    const text = (sheet.textContent ?? "").replace(/\s+/g, " ").trim();
    if (sheet.querySelector(".print-measure-page")) return "print-measure-inside-sheet";
    if (text.includes("Respostas — Questões Discursivas")) return "respostas-discursivas";
    if (text.includes("GABARITO") || text.includes("QUESTÕES / RESPOSTAS")) return "gabarito-objetivo";
    if (text.includes("Tabela Periódica")) return "tabela-periodica";
    if (sheet.querySelector(".questoes-container")) return "questoes";
    return "unknown-sheet";
  };

  const computedBreaks = (el: HTMLElement) => {
    const cs = window.getComputedStyle(el);
    return {
      display: cs.display,
      visibility: cs.visibility,
      position: cs.position,
      breakBefore: cs.breakBefore,
      breakAfter: cs.breakAfter,
      pageBreakBefore: (cs as any).pageBreakBefore,
      pageBreakAfter: (cs as any).pageBreakAfter,
      height: cs.height,
      minHeight: cs.minHeight,
      overflow: cs.overflow,
    };
  };

  const flow = parentChildren
    .map((el, domIndex) => {
      const isSheet = el.classList.contains("a4-sheet");
      const isMeasureLayer = el.classList.contains("measure-layer");
      const isPrintMeasurePage = el.classList.contains("print-measure-page");
      if (!isSheet && !isMeasureLayer && !isPrintMeasurePage) return null;

      const rect = el.getBoundingClientRect();
      return {
        domIndex,
        kind: isSheet
          ? "a4-sheet"
          : isMeasureLayer
            ? "measure-layer"
            : "print-measure-page",
        sheetIndex: isSheet ? sheets.indexOf(el) : null,
        role: isSheet ? classifySheet(el) : null,
        className: el.className,
        textStart: (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120),
        computed: computedBreaks(el),
        rect: {
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          height: Math.round(rect.height),
        },
      };
    })
    .filter(Boolean);

  const sheetBreaks = sheets.map((sheet, sheetIndex) => {
    const prev = sheets[sheetIndex - 1] ?? null;
    const next = sheets[sheetIndex + 1] ?? null;
    return {
      sheetIndex,
      role: classifySheet(sheet),
      prevRole: prev ? classifySheet(prev) : null,
      nextRole: next ? classifySheet(next) : null,
      computed: computedBreaks(sheet),
    };
  });

  const doubleBreakPairs = sheetBreaks
    .slice(1)
    .map((current, i) => {
      const previous = sheetBreaks[i];
      const prevAfter = previous.computed.breakAfter || previous.computed.pageBreakAfter;
      const currentBefore = current.computed.breakBefore || current.computed.pageBreakBefore;
      const prevForcesBreak = /page|always/i.test(prevAfter ?? "");
      const currentForcesBreak = /page|always/i.test(currentBefore ?? "");
      return {
        between: [previous.sheetIndex, current.sheetIndex],
        previousRole: previous.role,
        currentRole: current.role,
        previousBreakAfter: prevAfter,
        currentBreakBefore: currentBefore,
        bothForceBreak: prevForcesBreak && currentForcesBreak,
      };
    })
    .filter((pair) => pair.bothForceBreak);

  return {
    phase,
    timestamp: new Date().toISOString(),
    printMediaMatches: window.matchMedia?.("print")?.matches ?? false,
    sheetCount: sheets.length,
    flow,
    sheetBreaks,
    doubleBreakPairs,
    expectedPolicy: {
      a4SheetBreakBefore: "page except first rendered sheet",
      a4SheetBreakAfter: "auto; should not also force page",
      printMeasurePage: "display none during print",
    },
  };
}


export type ProvaMontarVariant = "montar" | "diagramar";

export default function ProvaMontarView({
  variant = "montar",
  repaginarSinal = 0,
}: {
  variant?: ProvaMontarVariant;
  /** /diagramar: cada incremento repagina e zera os spacers (nunca mexe na ordem) */
  repaginarSinal?: number;
}) {

  const router = useRouter();
  const { user } = useAuth();
  const {
    selectedQuestions: initialQuestions,
    selections,
    setSetSelection,
    updateColumnLayout,
    provaConfig,
    updateProvaConfig,
  } = useProva();
  const columns = (provaConfig.layoutType === "acessivel" ? 1 : Number(provaConfig.columns) === 2 ? 2 : 1) as 1 | 2;

  // Lista linear de questões (sem divisão coluna1/coluna2)
  const [orderedList, setOrderedList] = useState<QuestionData[]>(() => {
    return [...initialQuestions];
  });

  // No diagramar a ordem é editada no painel (contexto), então o preview acompanha.
  useEffect(() => {
    if (variant !== "diagramar") return;
    setOrderedList([...initialQuestions]);
  }, [variant, initialQuestions]);

  // Flag: professor reordenou manualmente → desativa bin-packing
  const [manualOrder, setManualOrder] = useState(false);
  // Trilha diagramar: ordem definida pelo professor, nunca reordenada pelo bin-packing
  const ordemTravada = variant === "diagramar" || !!provaConfig.numeracaoFixa;
  // Diagramação híbrida (bloco 1 coluna + bloco 2 colunas): só com ordem travada, nunca no acessível
  const colunasMistas =
    provaConfig.layoutType !== "acessivel" && ordemTravada ? provaConfig.colunasMistas : undefined;

  const [logoUrl, setLogoUrl] = useState<string | null>(provaConfig.logoUrl);
  useEffect(() => {
    if (variant === "diagramar") setLogoUrl(provaConfig.logoUrl);
  }, [variant, provaConfig.logoUrl]);
  const [logoDialogOpen, setLogoDialogOpen] = useState(false);
  const [reorderModalOpen, setReorderModalOpen] = useState(false);
  const [salvarDialogOpen, setSalvarDialogOpen] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [devMontarDebugEnabled, setDevMontarDebugEnabled] = useState(false);
  const [lineRefRuntimeSnapshot, setLineRefRuntimeSnapshot] = useState<any | null>(null);

  // Estados para tipos de prova
  const [numTipos, setNumTipos] = useState<number>(2);
  const [tiposGerados, setTiposGerados] = useState<ProvaTypeConfig[] | null>(null);
  const [tipoAtual, setTipoAtual] = useState<number>(1);

  // Spacers arrastáveis entre questões
  // spacers: visual em tempo real (pointermove)
  // committedSpacers: dispara re-paginação (pointerup)
  const [spacers, setSpacers] = useState<Map<string, number>>(new Map());
  const [committedSpacers, setCommittedSpacers] = useState<Map<string, number>>(new Map());

  const handleSpacerChange = (key: string, h: number) =>
    setSpacers(prev => new Map(prev).set(key, h));

  const handleSpacerCommit = (key: string, h: number) =>
    setCommittedSpacers(prev => new Map(prev).set(key, h));

  // Larguras de imagens comprometidas (dispara re-paginação no pointerup)
  const [committedImageWidths, setCommittedImageWidths] = useState<Record<string, number>>(
    () => provaConfig.imageWidths ?? {}
  );
  const [hiddenBaseTextLabels, setHiddenBaseTextLabels] = useState<Set<string>>(
    () => new Set(provaConfig.hiddenBaseTextLabels ?? [])
  );
  const makeBaseTextLabelKey = (scopeKey: string, textId: string) => `${scopeKey}::${textId}`;
  const toggleBaseTextLabel = (scopeKey: string, textId: string) =>
    setHiddenBaseTextLabels(prev => {
      const next = new Set(prev);
      const key = makeBaseTextLabelKey(scopeKey, textId);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  const handleImageResizeCommit = (id: string, width: number) =>
    setCommittedImageWidths(prev => ({ ...prev, [id]: width }));

  const committedImageWidthsKey = useMemo(() =>
    JSON.stringify(committedImageWidths),
    [committedImageWidths]
  );

  // Larguras (%) das caixas de dados — chave: `${questionId}:${boxKey}`
  const [committedDataBoxWidths, setCommittedDataBoxWidths] = useState<Record<string, number>>(
    () => provaConfig.dataBoxWidths ?? {}
  );
  const makeDataBoxWidthCommit = (questionId: string) => (key: string, width: number) =>
    setCommittedDataBoxWidths(prev => ({ ...prev, [`${questionId}:${key}`]: width }));
  const getDataBoxWidthProp = (questionId: string): Record<string, number> =>
    Object.fromEntries(
      Object.entries(committedDataBoxWidths)
        .filter(([k]) => k.startsWith(`${questionId}:`))
        .map(([k, v]) => [k.slice(questionId.length + 1), v])
    );

  // Versão manual de re-paginação (imagem resize não re-pagina automaticamente)
  const [repaginateVersion, setRepaginateVersion] = useState(0);
  useEffect(() => {
    if (!repaginarSinal) return;
    setSpacers(new Map());
    setCommittedSpacers(new Map());
    setRepaginateVersion((v) => v + 1);
  }, [repaginarSinal]);

  // Questões com opções em linha (oneparchoices)
  const [inlineOptionsSet, setInlineOptionsSet] = useState<Set<string>>(
    () => new Set(provaConfig.inlineOptions ?? [])
  );

  // Converter em discursiva / espaço para resposta: sem estado local, os
  // controles (só no diagramar) escrevem direto no contexto.
  const semAlternativasSet = useMemo(
    () => new Set(provaConfig.semAlternativas ?? []),
    [provaConfig.semAlternativas]
  );
  const toggleSemAlternativas = (id: string) => {
    const ligando = !semAlternativasSet.has(id);
    if (
      ligando &&
      !window.confirm(
        "Converter esta questão em discursiva (sem alternativas)?\n\nConfira se o enunciado não faz referência às alternativas."
      )
    ) return;
    const next = new Set(semAlternativasSet);
    if (ligando) next.add(id);
    else next.delete(id);
    updateProvaConfig({ semAlternativas: [...next] });
  };
  const espacosResposta = provaConfig.espacosResposta ?? {};
  const setEspacoResposta = (id: string, cm: number) => {
    const next = { ...(provaConfig.espacosResposta ?? {}) };
    if (cm > 0) next[id] = cm;
    else delete next[id];
    updateProvaConfig({ espacosResposta: next });
  };

  // Espelha no contexto os ajustes feitos no preview, para sobreviverem à troca
  // de página (/diagramar → /montar). Chaves são ids, não índices.
  useEffect(() => {
    updateProvaConfig({
      inlineOptions: [...inlineOptionsSet],
      dataBoxWidths: committedDataBoxWidths,
      hiddenBaseTextLabels: [...hiddenBaseTextLabels],
      imageWidths: committedImageWidths,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inlineOptionsSet, committedDataBoxWidths, hiddenBaseTextLabels, committedImageWidths]);

  // Cache de textos base (baseTextId → conteúdo PMNode)
  const [baseTextCache, setBaseTextCache] = useState<Map<string, PMNode>>(new Map());

  // Carrega textos base de questões individuais com baseTextIds[] (ou baseTextId legado)
  useEffect(() => {
    const ids = new Set<string>();
    for (const q of orderedList as any[]) {
      const meta = q?.metadata ?? {};
      const btIds: string[] = Array.isArray(meta.baseTextIds)
        ? meta.baseTextIds
        : (meta.baseTextId ? [meta.baseTextId] : []);
      for (const id of btIds) if (id && typeof id === "string") ids.add(id);
    }
    // Busca apenas os que ainda não estão no cache
    const missing = [...ids].filter(id => !baseTextCache.has(id));
    if (missing.length === 0) return;

    Promise.all(
      missing.map(id => getBaseText(id).then(bt => ({ id, bt })))
    ).then(results => {
      setBaseTextCache(prev => {
        const next = new Map(prev);
        for (const { id, bt } of results) {
          if (bt?.content) next.set(id, bt as any);
        }
        return next;
      });
    });
  }, [orderedList]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tabela Periódica (persistente no ProvaConfig; editável no /montar e no /diagramar)
  const isQuimica = useMemo(() => temQuimica(orderedList as any[]), [orderedList]);
  const showTabelaPeriodica = isQuimica && !!provaConfig.tabelaPeriodica;
  const tabelaPeriodicaSize: TabelaSize = provaConfig.tabelaPeriodica?.size ?? "a4-landscape";
  const setTabelaPeriodicaSize = (size: TabelaSize) => updateProvaConfig({ tabelaPeriodica: { size } });

  const handleToggleInlineOptions = (id: string) => {
    setInlineOptionsSet(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    // Não dispara repaginação automática — usuário pressiona Repaginar quando quiser
  };

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // ReorderModal: professor aplicou ordem manual
  const handleReorderApply = (reordered: QuestionData[]) => {
    const originalById = new Map<string, QuestionData>();
    (orderedList as any[]).forEach((q) => {
      const id = q?.metadata?.id;
      if (id) originalById.set(id, q);
    });

    const nextOrdered: QuestionData[] = [];
    const seen = new Set<string>();

    (reordered as any[]).forEach((q) => {
      if ((q as any)?.__setBase) return;

      const setParentId = (q as any)?.__set?.parentId;
      if (setParentId && originalById.has(setParentId)) {
        if (!seen.has(setParentId)) {
          nextOrdered.push(originalById.get(setParentId)!);
          seen.add(setParentId);
        }
        return;
      }

      const id = q?.metadata?.id;
      if (id && originalById.has(id) && !seen.has(id)) {
        nextOrdered.push(originalById.get(id)!);
        seen.add(id);
      }
    });

    setOrderedList(nextOrdered);
    setManualOrder(true);
    // Mantém compatibilidade com updateColumnLayout do contexto
    updateColumnLayout({
      coluna1: nextOrdered,
      coluna2: [],
    });
  };

  // ReorderModal: professor resetou → volta pro algoritmo
  const handleReorderReset = () => {
    setOrderedList([...initialQuestions]);
    setManualOrder(false);
    updateColumnLayout({
      coluna1: initialQuestions,
      coluna2: [],
    });
  };

  const setPontuacao = (questionId: string, texto: string) => {
    const valor = texto.trim();
    const atual = provaConfig.pontuacoes ?? {};
    if ((atual[questionId] ?? "") === valor) return;
    const next = { ...atual };
    if (valor) next[questionId] = valor;
    else delete next[questionId];
    updateProvaConfig({ pontuacoes: next });
  };

  const handlePrint = () => {
    window.print();
  };

  const handleEditarConfiguracao = () => {
    router.push("/editor/prova/selecionar-layout");
  };

  // Handlers de tipos de prova
  const handleGerarTipos = () => {
    // Usa hash do googleId do usuário como seed base
    // Visitantes (não logados) usam seed 0
    const userSeed = user?.googleId ? hashQuestionId(user.googleId) : 0;

    // Usa expandedQuestions (itens individuais) para que cada question_item de um
    // set_questions receba sua própria permutação. Com orderedList, getLetrasOpcoes
    // encontraria as opções de TODOS os itens do conjunto numa única chamada.
    // Filtra setBase (sem opções) para não distorcer a contagem de balanceamento.
    // Convertidas em discursiva também ficam fora (sem alternativas para permutar).
    const questoesParaTipos = (expandedQuestions as any[]).filter(
      (q: any) => !q.__setBase && !semAlternativasSet.has(q?.metadata?.id)
    );
    const tipos = gerarTiposDeProva(questoesParaTipos, numTipos, userSeed);
    setTiposGerados(tipos);
    setTipoAtual(1);
  };

  const handleReiniciarTipos = () => {
    setTiposGerados(null);
    setTipoAtual(1);
  };

  // orderedQuestions agora vem da lista linear
  const orderedQuestions = useMemo(() => {
    return colunasMistas ? ordenarPorBloco(orderedList as any[], colunasMistas) : [...orderedList];
  }, [orderedList, colunasMistas]);

  // Modo misto: questões do bloco que abre a prova (A) e do que vem depois (B).
  // Se um dos blocos ficar vazio, vira passe único com as colunas do bloco restante.
  const particao = useMemo(() => {
    const vazio: QuestionData[] = [];
    if (!colunasMistas) return { listaA: orderedQuestions, listaB: vazio, colunasA: columns };
    const qs = orderedQuestions as any[];
    const outro: 1 | 2 = colunasMistas.primeiro === 1 ? 2 : 1;
    const ehA = (q: any) => blocoDaQuestao(qs, colunasMistas, q?.metadata?.id) === colunasMistas.primeiro;
    const a = qs.filter(ehA) as QuestionData[];
    const b = qs.filter((q) => !ehA(q)) as QuestionData[];
    if (!b.length) return { listaA: a, listaB: vazio, colunasA: colunasMistas.primeiro };
    if (!a.length) return { listaA: b, listaB: vazio, colunasA: outro };
    return { listaA: a, listaB: b, colunasA: colunasMistas.primeiro };
  }, [orderedQuestions, colunasMistas, columns]);
  const { listaA, listaB } = particao;


  // Expansão (sets → base + itens, agrupamento por texto base). Roda por bloco no modo misto:
  // equivale a expandir tudo junto porque nenhum grupo de texto base atravessa blocos.
  const expandir = useCallback((lista: QuestionData[]) => {
    const out: any[] = [];
    const qs = lista as any[];
    const processed = new Set<number>();

    for (let i = 0; i < qs.length; i++) {
      if (processed.has(i)) continue;

      const q = qs[i];
      const id = q?.metadata?.id;
      if (!id) continue;

      // baseTextIds[] com fallback para legado baseTextId
      const metaQ = q?.metadata ?? {};
      const btIds: string[] = Array.isArray(metaQ.baseTextIds)
        ? metaQ.baseTextIds.filter((id: any) => typeof id === "string" && id !== "")
        : (metaQ.baseTextId ? [metaQ.baseTextId] : []);
      const btKey = btIds.join(","); // chave canônica de agrupamento
      const isIndividual = !findSetNode(safeParseDoc(q?.content));

      // ── Questões individuais com baseTextIds ─────────────────────────────────
      if (btKey && isIndividual) {
        // Coleta TODAS as questões com mesmo conjunto de textos base
        const group: number[] = [i];
        for (let j = i + 1; j < qs.length; j++) {
          if (processed.has(j)) continue;
          const next = qs[j];
          const nextMeta = next?.metadata ?? {};
          const nextBtIds: string[] = Array.isArray(nextMeta.baseTextIds)
            ? nextMeta.baseTextIds.filter((id: any) => typeof id === "string" && id !== "")
            : (nextMeta.baseTextId ? [nextMeta.baseTextId] : []);
          const nextIsIndividual = !findSetNode(safeParseDoc(next?.content));
          if (nextBtIds.join(",") === btKey && nextIsIndividual) group.push(j);
        }

        group.forEach(idx => processed.add(idx));

        // Verifica se TODOS os textos base já estão no cache
        const allLoaded = btIds.every(id => baseTextCache.has(id));

        if (allLoaded) {
          const baseTextNode = buildCombinedBaseTextNode(btIds, baseTextCache);
          const baseTextSections = buildBaseTextSections(btIds, baseTextCache);

          if (baseTextNode && group.length >= 2) {
            // 2+ questões: __setBase separado com banner + questões individuais
            const baseDoc: PMNode = {
              type: "doc",
              content: [{ type: "question", content: [baseTextNode] }],
            };
            out.push({
              ...qs[group[0]],
              metadata: { ...(qs[group[0]]?.metadata ?? {}), id: `${btKey}#base` },
              content: baseDoc,
              __setBase: {
                parentId: btKey,
                headerText: `Use o texto a seguir para responder às próximas ${group.length} questões.`,
                textSections: baseTextSections,
              },
            });
            for (const idx of group) {
              const strippedDoc = stripBaseTextFromQuestionDoc(qs[idx]?.content);
              out.push({
                ...qs[idx],
                content: strippedDoc ?? qs[idx]?.content,
                __set: { parentId: btKey },
              });
            }
          } else if (baseTextNode) {
            // 1 questão: base_text dentro do doc → atômico
            const q0 = qs[group[0]];
            const doc0 = stripBaseTextFromQuestionDoc(q0?.content) ?? safeParseDoc(q0?.content);
            const newDoc: PMNode = {
              type: "doc",
              content: (doc0?.content ?? []).map((n) => {
                if (n.type !== "question") return n;
                return { ...n, content: [baseTextNode, ...(n.content ?? [])] };
              }),
            };
            out.push({ ...q0, content: newDoc, __baseTextSections: baseTextSections });
          } else {
            for (const idx of group) out.push(qs[idx]);
          }
        } else {
          // Cache ainda não carregou — passa sem texto base, memo re-executa quando chegar
          for (const idx of group) out.push(qs[idx]);
        }
        continue;
      }

      const doc = safeParseDoc(q.content);
      const setNode = findSetNode(doc);
      const { baseText, items, groups } = splitSetNode(setNode);

      const sel = selections.find((s) => s.id === id);

      if (!sel || sel.kind === "question") {
        out.push(q);
        continue;
      }

      const tipoMeta = (q.metadata as any)?.tipo ?? "";
      const isEssaySet = tipoMeta.toLowerCase().includes("discursiva") ||
        (!tipoMeta && !items.some((it) => (it.content ?? []).some((n) => n?.type === "options")));

      const baseDoc = buildBaseDoc(baseText);
      const selectedIdxs = Array.isArray(sel.itemIndexes) ? sel.itemIndexes : [];
      const validIdxs = selectedIdxs
        .filter((n) => Number.isInteger(n) && n >= 0 && n < items.length)
        .sort((a, b) => a - b);

      if (btKey && isEssaySet) {
        const group: number[] = [i];
        for (let j = i + 1; j < qs.length; j++) {
          if (processed.has(j)) continue;
          const next = qs[j];
          const nextId = next?.metadata?.id;
          if (!nextId) continue;
          const nextSel = selections.find((s) => s.id === nextId);
          if (!nextSel || nextSel.kind !== "set") continue;
          const nextMeta = next?.metadata ?? {};
          const nextBtIds: string[] = Array.isArray(nextMeta.baseTextIds)
            ? nextMeta.baseTextIds.filter((id: any) => typeof id === "string" && id !== "")
            : (nextMeta.baseTextId ? [nextMeta.baseTextId] : []);
          if (nextBtIds.join(",") !== btKey) continue;

          const nextDoc = safeParseDoc(next?.content);
          const nextSetNode = findSetNode(nextDoc);
          const { items: nextItems } = splitSetNode(nextSetNode);
          const nextTipoMeta = (next.metadata as any)?.tipo ?? "";
          const nextIsEssaySet = nextTipoMeta.toLowerCase().includes("discursiva") ||
            (!nextTipoMeta && !nextItems.some((it) => (it.content ?? []).some((n) => n?.type === "options")));
          if (!nextIsEssaySet) continue;

          group.push(j);
        }

        if (group.length >= 2) {
          group.forEach((idx) => processed.add(idx));

          const allLoaded = btIds.every((id) => baseTextCache.has(id));
          if (!allLoaded) {
            for (const idx of group) out.push(qs[idx]);
            continue;
          }

          const baseTextNode = buildCombinedBaseTextNode(btIds, baseTextCache);
          const baseTextSections = buildBaseTextSections(btIds, baseTextCache);
          const sharedBaseDoc = buildBaseDoc(baseTextNode);

          if (sharedBaseDoc) {
            out.push({
              ...qs[group[0]],
              metadata: { ...(qs[group[0]]?.metadata ?? {}), id: `${btKey}#base` },
              content: sharedBaseDoc,
              __setBase: {
                parentId: btKey,
                headerText: `Use o texto a seguir para responder às próximas ${group.length} questões.`,
                textSections: baseTextSections,
              },
            });
          }

          for (const idx of group) {
            const groupedQuestion = qs[idx];
            const strippedDoc = stripBaseTextFromSetDoc(groupedQuestion?.content);
            out.push({
              ...groupedQuestion,
              content: strippedDoc ?? groupedQuestion?.content,
              __set: { parentId: btKey },
            });
          }
          continue;
        }
      }

      if (isEssaySet) {
        // Conjuntos discursivos: unidade atômica
        // Se o base_text foi removido do doc pela migração mas existe no cache,
        // reinjeta dentro do set_questions para o renderer funcionar como antes
        const essayMeta = q.metadata as any;
        const essayBtIds: string[] = Array.isArray(essayMeta?.baseTextIds)
          ? essayMeta.baseTextIds.filter((id: any) => typeof id === "string" && id !== "")
          : (essayMeta?.baseTextId ? [essayMeta.baseTextId] : []);
        if (!baseText && essayBtIds.length > 0) {
          const allEssayLoaded = essayBtIds.every((id: string) => baseTextCache.has(id));
          if (allEssayLoaded) {
            const baseTextNode = buildCombinedBaseTextNode(essayBtIds, baseTextCache);
            const baseTextSections = buildBaseTextSections(essayBtIds, baseTextCache);
            const newDoc = baseTextNode ? injectBaseTextIntoSetDoc(q.content, baseTextNode) : null;
            out.push({ ...q, content: newDoc, __baseTextSections: baseTextSections });
            continue;
          }
        }
        out.push({ ...q, __baseTextSections: buildBaseTextSections(essayBtIds, baseTextCache) });
        continue;
      }

      if (validIdxs.length < 2) {
        out.push(q);
        continue;
      }

      const headerText = `Use o texto a seguir para responder às próximas ${validIdxs.length} questões.`;

      // ✅ item sintético do texto base (fragmentável)
      if (baseDoc) {
        out.push({
          ...q,
          metadata: {
            ...(q.metadata ?? {}),
            id: `${id}#base`,
            // sem gabarito
          },
          content: baseDoc,
          __setBase: {
            parentId: id,
            headerText,
          },
        });
      }

      // itens do conjunto viram questões normais (sem carregar o base junto)
      validIdxs.forEach((itemIdx) => {
        const itemNode = items[itemIdx] ?? null;
        const itemDoc = buildItemDoc(itemNode);

        if (!itemDoc) return;

        const itemMetaGabarito =
          itemNode?.attrs?.gabarito ??
          itemNode?.attrs?.answerKey ??
          itemNode?.attrs?.correct ??
          undefined;

        const synthetic = {
          ...q,
          metadata: {
            ...(q.metadata ?? {}),
            id: `${id}#${itemIdx + 1}`,
            ...(itemMetaGabarito ? { gabarito: itemMetaGabarito } : null),
          },
          content: itemDoc,
          __set: {
            parentId: id,
          },
        };

        out.push(synthetic);
      });
    }

    return out as QuestionData[];
  }, [selections, baseTextCache]);

  const expandedA = useMemo(() => expandir(listaA), [expandir, listaA]);
  const expandedB = useMemo(() => (listaB.length ? expandir(listaB) : []), [expandir, listaB]);
  const expandedQuestions = useMemo(
    () => (expandedB.length ? [...expandedA, ...expandedB] : expandedA),
    [expandedA, expandedB]
  );
  const inicioB = expandedA.length;
  const hibrido = expandedA.length > 0 && expandedB.length > 0;
  const colsA: 1 | 2 = particao.colunasA;
  const colsB: 1 | 2 = colsA === 1 ? 2 : 1;
  /** Colunas da questão de índice global `idx` (por bloco no modo misto). */
  const colunasDe = (idx: number): 1 | 2 => (hibrido && idx >= inicioB ? colsB : colsA);

  // Reset dos spacers ao mudar o conjunto de questões (IDs mudam → spacers zerados)
  const expandedQuestionsKey = useMemo(() =>
    expandedQuestions.map((q: any) => q.metadata?.id ?? "").join(","),
    [expandedQuestions]
  );
  const expandedQuestionsContentKey = useMemo(() =>
    expandedQuestions.map((q: any) => {
      const id = q?.metadata?.id ?? "";
      const kind = q?.__setBase ? "base" : q?.__set ? "item" : "single";
      const content = typeof q?.content === "string" ? q.content : JSON.stringify(q?.content ?? null);
      return `${id}:${kind}:${content}`;
    }).join("|"),
    [expandedQuestions]
  );
  useEffect(() => {
    setSpacers(new Map());
    setCommittedSpacers(new Map());
    // inlineOptionsSet e committedImageWidths não são zerados: chaves são ids e o ajuste deve sobreviver à troca de página
  }, [expandedQuestionsKey]);

  // Monta grupos explícitos de set (base + itens) pelo parentId
  const buildSetGroups = (lista: QuestionData[]) => {
    const baseMap = new Map<string, number>(); // parentId → baseIndex
    const itemMap = new Map<string, number[]>(); // parentId → itemIndexes[]

    lista.forEach((q: any, i) => {
      const baseInfo = (q as any)?.__setBase;
      if (baseInfo?.parentId) {
        baseMap.set(baseInfo.parentId, i);
        if (!itemMap.has(baseInfo.parentId)) itemMap.set(baseInfo.parentId, []);
      }
      const setInfo = (q as any)?.__set;
      if (setInfo?.parentId) {
        const arr = itemMap.get(setInfo.parentId) ?? [];
        arr.push(i);
        itemMap.set(setInfo.parentId, arr);
      }
    });

    const groups: { baseIndex: number; itemIndexes: number[] }[] = [];
    for (const [parentId, baseIndex] of baseMap) {
      groups.push({ baseIndex, itemIndexes: itemMap.get(parentId) ?? [] });
    }
    return groups;
  };
  const setGroups = useMemo(() => buildSetGroups(expandedA), [expandedA]);
  const setGroupsB = useMemo(() => buildSetGroups(expandedB), [expandedB]);

  // Preview ao vivo: mudanças visuais que alteram alturas repaginam sozinhas no diagramar
  const diagramarLayoutKey = variant === "diagramar"
    ? JSON.stringify([
        provaConfig.layoutType,
        provaConfig.headerLayout,
        provaConfig.questionHeaderVariant,
        provaConfig.titulo,
        provaConfig.instituicao,
        provaConfig.professor,
        provaConfig.turma,
        provaConfig.disciplina,
        provaConfig.data,
        provaConfig.logoUrl,
        committedImageWidthsKey,
        [...inlineOptionsSet].sort(),
        [...semAlternativasSet].sort(),
        provaConfig.espacosResposta ?? {},
        provaConfig.quebras ?? {},
      ])
    : "";

  // Quebra manual (id da questão/conjunto → próxima coluna/página). Aplica-se ao 1º
  // elemento expandido do grupo (texto base), nunca no meio de um conjunto.
  // Passe B usa índices locais (i - inicioB), como os spacers.
  const [quebrasA, quebrasB] = useMemo(() => {
    const a = new Map<number, "coluna" | "pagina">();
    const b = new Map<number, "coluna" | "pagina">();
    const quebras = ordemTravada ? provaConfig.quebras : undefined;
    if (!quebras || !Object.keys(quebras).length) return [a, b];
    const inicioGrupo = new Map<string, number>(); // parentId → 1º índice expandido
    const primeiroPorId = new Map<string, number>(); // id da seleção → 1º índice expandido
    expandedQuestions.forEach((q: any, i) => {
      const grupo = q?.__setBase?.parentId ?? q?.__set?.parentId;
      if (grupo && !inicioGrupo.has(grupo)) inicioGrupo.set(grupo, i);
      const raiz = String(q?.metadata?.id ?? "").split("#")[0];
      if (raiz && !q?.__setBase && !primeiroPorId.has(raiz)) primeiroPorId.set(raiz, i);
    });
    for (const [id, tipo] of Object.entries(quebras)) {
      let i = primeiroPorId.get(id);
      if (i === undefined) continue;
      const grupo = (expandedQuestions[i] as any)?.__set?.parentId;
      if (grupo && inicioGrupo.has(grupo)) i = inicioGrupo.get(grupo)!;
      if (hibrido && i >= inicioB) b.set(i - inicioB, tipo);
      else a.set(i, tipo);
    }
    return [a, b];
  }, [ordemTravada, provaConfig.quebras, expandedQuestions, hibrido, inicioB]);

  // Spacers têm chave global q${i}; o passe B pagina com índices locais (i - inicioB)
  const [spacersA, spacersB] = useMemo(() => {
    if (!hibrido) return [committedSpacers, new Map<string, number>()];
    const a = new Map<string, number>();
    const b = new Map<string, number>();
    for (const [k, v] of committedSpacers) {
      const i = Number(k.slice(1));
      if (i < inicioB) a.set(k, v);
      else b.set(`q${i - inicioB}`, v);
    }
    return [a, b];
  }, [committedSpacers, hibrido, inicioB]);

  // Passe A: bloco que abre a prova (ou a prova inteira fora do modo misto)
  const passeA = usePagination({
    config: {
      pageHeight: PAGE_HEIGHT,
      safetyMargin: SAFETY_PX,
      columns: colsA,
      optimizeLayout: !(manualOrder || ordemTravada),
      setGroups,
      spacers: spacersA,
      breaksBefore: quebrasA,
    },
    questionCount: expandedA.length,
    dependencies: [
      repaginateVersion,
      expandedQuestionsContentKey,
      diagramarLayoutKey,
    ],
  });

  // Passe B: segundo bloco do modo misto — sem cabeçalho, sempre linear
  const passeB = usePagination({
    enabled: hibrido,
    config: {
      pageHeight: PAGE_HEIGHT,
      safetyMargin: SAFETY_PX,
      columns: colsB,
      optimizeLayout: false,
      skipHeader: true,
      setGroups: setGroupsB,
      spacers: spacersB,
      breaksBefore: quebrasB,
    },
    questionCount: expandedB.length,
    dependencies: [
      repaginateVersion,
      expandedQuestionsContentKey,
      diagramarLayoutKey,
    ],
  });

  const refs = passeA.refs;

  const pages = useMemo<PageLayout[]>(() => {
    if (!hibrido) return passeA.pages;
    // Enquanto o passe B não terminou, mostra só A (evita páginas com índices errados)
    if (!passeB.pages.length) return passeA.pages.map((p) => ({ ...p, columns: colsA }));
    const desloca = (it: LayoutItem): LayoutItem => ({ ...it, q: it.q + inicioB });
    return [
      ...passeA.pages.map((p) => ({ ...p, columns: colsA })),
      ...passeB.pages.map((p) => ({
        ...p,
        columns: colsB,
        coluna1: p.coluna1.map(desloca),
        coluna2: p.coluna2.map(desloca),
      })),
    ];
  }, [hibrido, passeA.pages, passeB.pages, inicioB, colsA, colsB]);

  const blocosMedicao = useMemo(
    () =>
      hibrido
        ? [
            { columns: colsA, refs: passeA.refs, inicio: 0, fim: inicioB },
            { columns: colsB, refs: passeB.refs, inicio: inicioB, fim: expandedQuestions.length },
          ]
        : [{ columns: colsA, refs: passeA.refs, inicio: 0, fim: expandedQuestions.length }],
    [hibrido, colsA, colsB, passeA.refs, passeB.refs, inicioB, expandedQuestions.length]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sheets = Array.from(document.querySelectorAll<HTMLElement>(".a4-sheet"));
    if (sheets.length === 0) return;
    const root = sheets[0].parentElement as HTMLElement | null;
    if (!root) return;
    let raf1 = 0;
    let raf2 = 0;
    const timeoutId = window.setTimeout(() => {
      setLineRefRuntimeSnapshot(resolveMountedLineRefs(root) ?? null);
    }, 120);
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setLineRefRuntimeSnapshot(resolveMountedLineRefs(root) ?? null);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      window.clearTimeout(timeoutId);
    };
  }, [pages, columns, provaConfig.layoutType]);

  // Injeta numeração de linhas depois que resolveMountedLineRefs atualizou o estado
  // (useEffect separado garante que a re-render do snapshot já aconteceu)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sheets = Array.from(document.querySelectorAll<HTMLElement>(".a4-sheet"));
    if (sheets.length === 0) return;
    const root = sheets[0].parentElement as HTMLElement | null;
    if (!root) return;
    const id = requestAnimationFrame(() => {
      injectLineNumbers(root);
    });
    return () => cancelAnimationFrame(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineRefRuntimeSnapshot]);

  useEffect(() => {
    if (!devMontarDebugEnabled || typeof window === "undefined") return;

    const rawHeights = refs.measureItemsRef.current
      ? measureQuestionHeights(refs.measureItemsRef.current)
      : [];
    const questionHeights = rawHeights.map((h, i) => h + (committedSpacers.get(`q${i}`) ?? 0));
    const wrapperDebug = refs.measureItemsRef.current
      ? Array.from(refs.measureItemsRef.current.querySelectorAll(".questao-item-wrapper")).map((wrapper, idx) => {
          const el = wrapper as HTMLElement;
          const content = el.querySelector(".questao-conteudo") as HTMLElement | null;
          const qTexts = content
            ? Array.from(content.querySelectorAll(".question-text")) as HTMLElement[]
            : [];
          const qOptions = content?.querySelector(".question-options") as HTMLElement | null;
          const questionTextBlocks = qTexts.map((qt, textIdx) => ({
            textIdx,
            children: Array.from(qt.children).map((child, childIdx) => {
              const childEl = child as HTMLElement;
              const rect = childEl.getBoundingClientRect();
              return {
                childIdx,
                tagName: childEl.tagName,
                top: Math.ceil(rect.top),
                bottom: Math.ceil(rect.bottom),
                height: Math.ceil(rect.height),
                text: (childEl.textContent ?? "").trim().slice(0, 80),
              };
            }),
          }));
          return {
            idx,
            offsetHeight: el.offsetHeight,
            scrollHeight: el.scrollHeight,
            rectHeight: Math.ceil(el.getBoundingClientRect().height),
            contentHeight: content ? Math.ceil(content.getBoundingClientRect().height) : null,
            questionTextCount: qTexts.length,
            questionTextChildrenCounts: qTexts.map((qt) => qt.children.length),
            questionTextBlocks,
            hasQuestionOptions: !!qOptions,
            questionOptionsChildrenCount: qOptions ? qOptions.children.length : 0,
          };
        })
      : [];
    const firstPageCapacity =
      refs.measureFirstPageRef.current && refs.measureFirstQuestoesRef.current
        ? calculateFirstPageCapacity(
            refs.measureFirstPageRef.current,
            refs.measureFirstQuestoesRef.current,
            PAGE_HEIGHT,
            SAFETY_PX
          )
        : null;
    const otherPageCapacity =
      refs.measureOtherPageRef.current && refs.measureOtherQuestoesRef.current
        ? calculateOtherPageCapacity(
            refs.measureOtherPageRef.current,
            refs.measureOtherQuestoesRef.current,
            PAGE_HEIGHT,
            SAFETY_PX
          )
        : null;
    const renderedPagesDebug = Array.from(
      document.querySelectorAll(".a4-sheet .prova-page")
    )
      .map((pageEl, pageIndex) => {
        const page = pageEl as HTMLElement;
        const questionsContainer = page.querySelector(".questoes-container") as HTMLElement | null;
        const footer = page.querySelector(".prova-footer") as HTMLElement | null;
        if (!questionsContainer || !footer || !questionsContainer.querySelector(".questao-item-wrapper")) {
          return null;
        }

        const pageRect = page.getBoundingClientRect();
        const footerRect = footer.getBoundingClientRect();
        const containerRect = questionsContainer.getBoundingClientRect();
        const footerTop = Math.ceil(footerRect.top - pageRect.top);

        const columnsDebug = Array.from(
          questionsContainer.querySelectorAll(":scope > .coluna")
        ).map((colEl, colIndex) => {
          const col = colEl as HTMLElement;
          const colRect = col.getBoundingClientRect();
          const items = Array.from(col.querySelectorAll(":scope > .questao-item-wrapper")).map((itemEl, itemIndex) => {
            const item = itemEl as HTMLElement;
            const itemRect = item.getBoundingClientRect();
            const header = item.querySelector(".questao-header-linha") as HTMLElement | null;
            const bottom = Math.ceil(itemRect.bottom - pageRect.top);
            const overflowPastFooter = Math.max(0, bottom - footerTop);
            return {
              itemIndex,
              qIndex: item.dataset.qIndex ? Number(item.dataset.qIndex) : null,
              qId: item.dataset.qId ?? null,
              isSetBase: item.dataset.isSetBase === "1",
              fragKind: item.dataset.fragKind ?? null,
              fragFrom: item.dataset.fragFrom ? Number(item.dataset.fragFrom) : null,
              fragTo: item.dataset.fragTo ? Number(item.dataset.fragTo) : null,
              fragFirst: item.dataset.fragFirst === "1",
              hasQuestionHeader: !!header,
              questionHeaderText: header ? (header.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80) : null,
              top: Math.ceil(itemRect.top - pageRect.top),
              bottom,
              height: Math.ceil(itemRect.height),
              overflowPastFooter,
            };
          });

          return {
            colIndex,
            top: Math.ceil(colRect.top - pageRect.top),
            bottom: Math.ceil(colRect.bottom - pageRect.top),
            itemCount: items.length,
            maxOverflowPastFooter: items.reduce(
              (max, item) => Math.max(max, item.overflowPastFooter),
              0
            ),
            items,
          };
        });

        return {
          pageIndex,
          footerTop,
          footerHeight: Math.ceil(footerRect.height),
          containerTop: Math.ceil(containerRect.top - pageRect.top),
          containerBottom: Math.ceil(containerRect.bottom - pageRect.top),
          columns: columnsDebug,
        };
      })
      .filter(Boolean);

    const lineRefDebug = {
      measure: Array.from(
        document.querySelectorAll<HTMLElement>(".measure-layer .questao-item-wrapper[data-q-id]")
      ).map((wrapper) => ({
        qId: wrapper.dataset.qId ?? "",
        parentId: wrapper.dataset.setParentId ?? null,
        isSetBase: wrapper.dataset.isSetBase === "1",
        anchorCount: wrapper.querySelectorAll("[data-anchor-id]").length,
        anchorIds: Array.from(wrapper.querySelectorAll<HTMLElement>("[data-anchor-id]"))
          .map((el) => el.dataset.anchorId ?? "")
          .filter(Boolean),
        lineScopeCount: wrapper.querySelectorAll("[data-line-scope]").length,
      })),
      visible: Array.from(
        document.querySelectorAll<HTMLElement>(".a4-sheet .questao-item-wrapper[data-q-id]")
      ).map((wrapper) => ({
        qId: wrapper.dataset.qId ?? "",
        parentId: wrapper.dataset.setParentId ?? null,
        isSetBase: wrapper.dataset.isSetBase === "1",
        lineRefCount: wrapper.querySelectorAll("[data-line-ref]").length,
        lineRefs: Array.from(wrapper.querySelectorAll<HTMLElement>("[data-line-ref]")).map((el) => ({
          anchorId: el.dataset.lineRef ?? "",
          text: (el.textContent ?? "").trim(),
        })),
      })),
    };

    const payload = {
      firstPageCapacity,
      otherPageCapacity,
      rawHeights,
      questionHeights,
      wrapperDebug,
      renderedPagesDebug,
      lineRefDebug,
      lineRefRuntimeDebug: lineRefRuntimeSnapshot,
      selections: selections.map((s: any) => ({
        kind: s.kind,
        id: s.id,
        itemIndexes: Array.isArray(s.itemIndexes) ? [...s.itemIndexes] : undefined,
      })),
      expandedQuestions: expandedQuestions.map((q: any, idx) => ({
        idx,
        id: q?.metadata?.id ?? "",
        tipo: q?.metadata?.tipo ?? "",
        isSetBase: !!q?.__setBase,
        isSetItem: !!q?.__set,
        parentId: q?.__setBase?.parentId ?? q?.__set?.parentId ?? null,
        baseTextSections: q?.__setBase?.textSections ?? q?.__baseTextSections ?? [],
      })),
      setGroups,
      pages: pages.map((p: any, pageIndex: number) => ({
        pageIndex,
        coluna1: (p.coluna1 ?? []).map((it: any) =>
          typeof it === "number"
            ? { kind: "number", q: it }
            : { kind: it.kind, q: it.q, first: it.first, from: it.from, to: it.to, textBlockCount: it.textBlockCount, assertiveListFrag: it.assertiveListFrag }
        ),
        coluna2: (p.coluna2 ?? []).map((it: any) =>
          typeof it === "number"
            ? { kind: "number", q: it }
            : { kind: it.kind, q: it.q, first: it.first, from: it.from, to: it.to, textBlockCount: it.textBlockCount, assertiveListFrag: it.assertiveListFrag }
        ),
      })),
      // Últimos cálculos de paginação com as alturas que o cálculo REALMENTE usou
      // (rawHeights acima é medido de novo no export e pode divergir)
      paginationCalcs: Array.isArray((window as any).__PMEDITOR_PAGINATION_CALCS__)
        ? (window as any).__PMEDITOR_PAGINATION_CALCS__
        : [],
      paginationTrace: Array.isArray((window as any).__PMEDITOR_PAGINATION_DEBUG_TRACE__)
        ? (window as any).__PMEDITOR_PAGINATION_DEBUG_TRACE__
        : [],
      assertiveDebug: Array.isArray((window as any).__PMEDITOR_ASSERTIVE_DEBUG__)
        ? (window as any).__PMEDITOR_ASSERTIVE_DEBUG__
        : [],
      printFlowDebug: collectPrintFlowDebug("montar-debug-snapshot"),
      printFlowRuntimeDebug: (window as any).__PMEDITOR_PRINT_FLOW_DEBUG__ ?? null,
    };

    (window as any).__PMEDITOR_MONTAR_DEBUG__ = payload;
    console.log("[montar-debug]", payload);
  }, [devMontarDebugEnabled, selections, expandedQuestions, setGroups, pages, refs, committedSpacers, lineRefRuntimeSnapshot]);

  useEffect(() => {
    if (!devMontarDebugEnabled || typeof window === "undefined") return;

    const capture = (phase: string) => {
      const snapshot = collectPrintFlowDebug(phase);
      (window as any).__PMEDITOR_PRINT_FLOW_DEBUG__ = snapshot;
      const current = (window as any).__PMEDITOR_MONTAR_DEBUG__;
      if (current && typeof current === "object") {
        current.printFlowRuntimeDebug = snapshot;
      }
      console.log("[print-flow-debug]", snapshot);
    };

    const handleBeforePrint = () => capture("beforeprint");
    const handleAfterPrint = () => capture("afterprint");

    window.addEventListener("beforeprint", handleBeforePrint);
    window.addEventListener("afterprint", handleAfterPrint);
    capture("debug-enabled");

    return () => {
      window.removeEventListener("beforeprint", handleBeforePrint);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, [devMontarDebugEnabled, pages, provaConfig.showGabarito]);

  // Mapa: índice original (q) → número impresso (1-based, ignorando setBase)
  // Padrão: ordem real de aparição nos pages (após bin-packing).
  // numeracaoFixa=true: ordem de expandedQuestions (não muda com rearranjo de paginação).
  const printNumberMap = useMemo(() => {
    const map = new Map<number, number>();
    let counter = 0;

    if (provaConfig.numeracaoFixa) {
      expandedQuestions.forEach((q: any, idx: number) => {
        const isBase = !!(q as any)?.__setBase;
        if (isBase) {
          map.set(idx, -1);
        } else {
          counter++;
          map.set(idx, counter);
        }
      });
      return map;
    }

    for (const p of pages) {
      for (const col of [(p as any).coluna1, (p as any).coluna2]) {
        for (const it of (col ?? [])) {
          const q = (it as any).q;
          if (q === undefined || map.has(q)) continue;

          const isBase = !!(expandedQuestions[q] as any)?.__setBase;
          if (isBase) {
            map.set(q, -1); // setBase não tem número
          } else {
            counter++;
            map.set(q, counter);
          }
        }
      }
    }

    return map;
  }, [pages, expandedQuestions, provaConfig.numeracaoFixa]);

  const respostas = useMemo(() => {
    const out: Record<number, Alt> = {};
    expandedQuestions.forEach((q: any, idx) => {
      if ((q as any)?.__setBase) return;
      if (semAlternativasSet.has((q as any)?.metadata?.id)) return; // convertida em discursiva
      const alt = extractAltFromMetadata((q as any)?.metadata);
      const printNum = printNumberMap.get(idx);
      if (alt && printNum && printNum > 0) out[printNum] = alt;
    });
    return out;
  }, [expandedQuestions, printNumberMap, semAlternativasSet]);

  // Mapa de printNum → questão (correto mesmo com set_questions expandidos)
  const questoesPorNumero = useMemo(() => {
    const map: Record<number, any> = {};
    expandedQuestions.forEach((q: any, idx) => {
      const printNum = printNumberMap.get(idx);
      if (printNum && printNum > 0) map[printNum] = q;
    });
    return map;
  }, [expandedQuestions, printNumberMap]);

  // Respostas permutadas conforme tipo de prova selecionado
  const respostasPermutadas = useMemo(() => {
    if (!tiposGerados || tipoAtual === 1) return respostas;

    const tipoConfig = tiposGerados[tipoAtual - 1];
    if (!tipoConfig) return respostas;

    return aplicarPermutacaoGabarito(respostas, tipoConfig.permutations, questoesPorNumero);
  }, [respostas, tiposGerados, tipoAtual, questoesPorNumero]);

  const respostasDiscursivas = useMemo(() => {
    const out: Record<number, any[]> = {};
    expandedQuestions.forEach((q: any, idx) => {
      if ((q as any)?.__setBase) return;
      const printNum = printNumberMap.get(idx);
      if (!printNum || printNum <= 0) return;

      // Objetiva convertida em discursiva: resposta esperada = alternativa correta
      if (semAlternativasSet.has((q as any)?.metadata?.id)) {
        const doc = extractCorrectOptionDoc((q as any)?.content, extractAltFromMetadata((q as any)?.metadata));
        if (doc) out[printNum] = [doc];
        return;
      }

      // Questão simples com rubric no metadata
      const rubric = extractEssayRubric((q as any)?.metadata);
      if (rubric) {
        out[printNum] = [rubric];
        return;
      }

      // Set_questions: rubrics nos question_items
      const itemRubrics = extractItemRubrics((q as any)?.content);
      if (itemRubrics.length > 0) {
        out[printNum] = itemRubrics;
      }
    });
    return out;
  }, [expandedQuestions, printNumberMap, semAlternativasSet]);

  const totalQuestoes = expandedQuestions.filter((q: any) => !(q as any)?.__setBase).length;

  const renderQuestion = (
    question: QuestionData | undefined,
    globalIndex: number,
    frag?: Extract<LayoutItem, { kind: "frag" }>
  ) => {
    if (!question) return null;
    const printedIndex = (printNumberMap.get(globalIndex) ?? 1) - 1;
    // Modo misto: colunas (e layout canônico das line refs) dependem do bloco da questão
    const colunasQuestao = colunasDe(globalIndex);
    const layoutKey = (provaConfig.layoutType === "acessivel" ? "acessivel" : colunasQuestao === 2 ? "2col" : "1col") as "2col" | "1col" | "acessivel";


    const isSetBase = !!(question as any).__setBase;
    const setBaseMeta = (question as any).__setBase as
      | { parentId: string; headerText: string; textSections?: BaseTextSection[] }
      | undefined;
    const baseTextSectionsMeta = ((question as any).__baseTextSections ?? []) as BaseTextSection[];
    const baseKey = (question as any).metadata?.id ?? printedIndex;

    const isSetItem = !!(question as any).__set; // questão filha — botão fica só no __setBase
    const setParentId = setBaseMeta?.parentId ?? (question as any).__set?.parentId ?? null;

    // Seções de texto para toggles individuais
    const textSections: BaseTextSection[] = isSetBase
      ? (setBaseMeta?.textSections ?? [])
      : baseTextSectionsMeta;

    const labelScopeKey = isSetBase
      ? setBaseMeta?.parentId ?? String(baseKey)
      : String((question as any).metadata?.id ?? baseKey);

    const baseTextSectionsForRender = textSections.map((section) => ({
      ...section,
      hidden: hiddenBaseTextLabels.has(makeBaseTextLabelKey(labelScopeKey, section.id)),
    }));

    const canToggleBaseTextSections = textSections.length > 0 && !isSetItem;
    const handleToggleBaseTextSection = canToggleBaseTextSections
      ? (textId: string) => toggleBaseTextLabel(labelScopeKey, textId)
      : undefined;

    const fragKey =
      frag?.kind === "frag"
        ? `${baseKey}__frag_${frag.from}_${frag.to}_${frag.first ? 1 : 0}`
        : `${baseKey}`;

    // Buscar permutação para esta questão
    const questionId = (question as any).metadata?.id;
    const pontosTexto = questionId ? provaConfig.pontuacoes?.[questionId] ?? "" : "";
    const permutation = tiposGerados && questionId
      ? tiposGerados[tipoAtual - 1]?.permutations.find(p => p.questionId === questionId)?.permutation ?? null
      : null;

    // Mesclar lineMaps de todos os textos base associados a esta questão
    const questionLineMap = (() => {
      const btIds: string[] = (() => {
        const meta = (question as any).metadata ?? {};
        if (Array.isArray(meta.baseTextIds)) return meta.baseTextIds;
        if (meta.baseTextId) return [meta.baseTextId];
        // Para setBase, pegar IDs das textSections
        return textSections.map((s) => s.id);
      })();
      if (btIds.length === 0) return null;
      const merged = { "2col": {} as Record<string, number>, "1col": {} as Record<string, number>, "acessivel": {} as Record<string, number> };
      for (const btId of btIds) {
        const bt = baseTextCache.get(btId) as any;
        const lm = bt?.lineMap;
        if (!lm) continue;
        for (const key of ["2col", "1col", "acessivel"] as const) {
          if (lm[key]) Object.assign(merged[key], lm[key]);
        }
      }
      return merged;
    })();

    // Calcula quais blocos/opções renderizar (TypeScript, não CSS!)
    const fragmentRender = (() => {
      if (!frag) return undefined;

      const N = frag.textBlockCount;
      const { from, to } = frag;

      const alf = frag.assertiveListFrag;

      if (N != null && (from > N || to > N)) {
        // Opções foram expandidas: índices abrangem .question-text (1..N) + .question-options > * (N+1..)
        const textFrom = Math.max(from, 1);
        const textTo = Math.min(to, N);
        const hasText = textFrom <= N;

        const optFrom = Math.max(from - N, 1);
        const optTo = to - N;
        const hasOpts = optTo >= 1;

        return {
          textBlocks: hasText ? Array.from({ length: textTo - textFrom + 1 }, (_, i) => textFrom + i) : [],
          options: hasOpts ? Array.from({ length: optTo - optFrom + 1 }, (_, i) => optFrom + i) : [],
          assertiveListFrag: alf,
        };
      } else if (N != null) {
        // Blocos de texto apenas (sem opções neste fragmento): texto base, discursiva, etc.
        return {
          textBlocks: Array.from({ length: to - from + 1 }, (_, i) => from + i),
          options: [],
          assertiveListFrag: alf,
        };
      } else {
        // N indefinido: no primeiro fragmento renderiza tudo; nos seguintes usa from/to como índices de texto
        if (frag.first) {
          return alf ? { assertiveListFrag: alf } : undefined;
        } else {
          return {
            textBlocks: Array.from({ length: to - from + 1 }, (_, i) => from + i),
            options: [],
            assertiveListFrag: alf,
          };
        }
      }
    })();

    return (
      <div
        key={fragKey}
        className="questao-item-wrapper allow-break"
        data-q-index={globalIndex}
        data-q-id={questionId ?? ""}
        data-set-parent-id={setParentId ?? undefined}
        data-is-set-base={isSetBase ? "1" : "0"}
        data-frag-kind={frag?.kind ?? "full"}
        data-frag-from={frag?.from}
        data-frag-to={frag?.to}
        data-frag-first={frag?.first ? "1" : "0"}
        data-frag-info={frag ? `from=${frag.from} to=${frag.to} N=${frag.textBlockCount ?? 'none'} first=${frag.first}` : undefined}
      >
        {/* ✅ item do texto base: banner + conteúdo, sem cabeçalho de questão */}
{isSetBase ? (
  <div className="mb-3 space-y-2">
    {( !frag || frag.first ) && setBaseMeta?.headerText && (
      <div className="text-sm font-semibold print:block">{setBaseMeta.headerText}</div>
    )}

    <div
      className="
        questao-conteudo
        [&_p]:!m-0
        [&_p]:!p-0
        [&_img]:!my-0
      "
    >
      <QuestionRenderer content={(question as any).content} fragmentRender={fragmentRender} permutation={permutation} imageWidthProp={committedImageWidths} onImageResizeCommit={handleImageResizeCommit} dataBoxWidthProp={questionId ? getDataBoxWidthProp(questionId) : {}} onDataBoxWidthCommit={questionId ? makeDataBoxWidthCommit(questionId) : undefined} inlineOptions={inlineOptionsSet.has(questionId ?? "")} onToggleInlineOptions={questionId ? () => handleToggleInlineOptions(questionId) : undefined} baseTextSections={baseTextSectionsForRender} onToggleBaseTextSection={handleToggleBaseTextSection} lineMap={questionLineMap} layoutKey={layoutKey} />
    </div>
  </div>
) : (
          <div className="questao-item">
            {/* Diagramar: controles da questão. Altura zero no fluxo (não entra na
                medição) e fora da impressão. */}
            {variant === "diagramar" && questionId && (!frag || frag.first) && (() => {
              const meta = (question as any).metadata;
              const ehMCQ = isMCQMeta(meta);
              const convertida = semAlternativasSet.has(questionId);
              const podeEspaco = (isDiscursivaMeta(meta) || convertida) && !espacosResposta[questionId];
              if (!ehMCQ && !podeEspaco) return null;
              return (
                <div className="relative h-0 print:hidden no-print">
                  <div className="absolute right-0 -top-4 z-10 flex gap-1">
                    {podeEspaco && (
                      <button
                        type="button"
                        onClick={() => setEspacoResposta(questionId, 4)}
                        className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-200"
                        title="Insere um retângulo para a resposta (ajustável)"
                      >
                        + Espaço p/ resposta
                      </button>
                    )}
                    {ehMCQ && (
                      <button
                        type="button"
                        onClick={() => toggleSemAlternativas(questionId)}
                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                          convertida ? "bg-primary text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                        title="Remove as alternativas só nesta prova"
                      >
                        {convertida ? "Discursiva ✓" : "Tornar discursiva"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
            {(!frag || frag.first) && (
              <div className="questao-header-linha">
                {provaConfig.layoutType === "acessivel" ? (
                  <div className="accessible-question-number">
                    QUESTÃO {printedIndex + 1}
                  </div>
                ) : (
                  <QuestionHeaderSvg
                    numero={printedIndex + 1}
                    totalMm={colunasQuestao === 2 ? 85 : 180}
                    boxMm={28}
                    variant={provaConfig.questionHeaderVariant ?? 0}
                  />
                )}
                {/* key remonta o span quando o valor muda: evita o React duplicar texto em contentEditable */}
                <span
                  key={`pts-${pontosTexto}`}
                  contentEditable
                  suppressContentEditableWarning
                  className="pontos-editavel"
                  onBlur={
                    variant === "diagramar" && questionId
                      ? (e) => setPontuacao(questionId, e.currentTarget.textContent ?? "")
                      : undefined
                  }
                >
                  {pontosTexto}
                </span>
              </div>
            )}

            <div
              className="
                questao-conteudo
                [&_p]:!m-0
                [&_p]:!p-0
                [&_img]:!my-0
              "
            >
              <QuestionRenderer content={(question as any).content} fragmentRender={fragmentRender} permutation={permutation} imageWidthProp={committedImageWidths} onImageResizeCommit={handleImageResizeCommit} dataBoxWidthProp={questionId ? getDataBoxWidthProp(questionId) : {}} onDataBoxWidthCommit={questionId ? makeDataBoxWidthCommit(questionId) : undefined} inlineOptions={inlineOptionsSet.has(questionId ?? "")} onToggleInlineOptions={questionId ? () => handleToggleInlineOptions(questionId) : undefined} baseTextSections={baseTextSectionsForRender} onToggleBaseTextSection={handleToggleBaseTextSection} lineMap={questionLineMap} layoutKey={layoutKey} semAlternativas={semAlternativasSet.has(questionId ?? "")} espacoRespostaCm={questionId && (isDiscursivaMeta((question as any).metadata) || semAlternativasSet.has(questionId)) ? espacosResposta[questionId] : undefined} onEspacoRespostaCommit={variant === "diagramar" && questionId ? (cm) => setEspacoResposta(questionId, cm) : undefined} />
            </div>
          </div>
        )}
      </div>
    );
  };

  const LayoutComponent =
    provaConfig.layoutType === "acessivel" ? AccessibleLayout :
    provaConfig.layoutType === "exercicio" ? ExerciseLayout : ProvaLayout;
    const logoPlaceholder = provaConfig.logoPlaceholder;

  // Evita hidratação incompatível - só renderiza após montar no cliente
  if (!isMounted) {
    return null;
  }

  // Estado vazio
  if (initialQuestions.length === 0) {
    return (
      <MountWorkspace enabled={variant === "montar"}>
      <div className="workspace-mount-empty">
        <h1>Prepare sua prova</h1>
        <p className="text-muted-foreground mb-4">Selecione questões no banco para começar a montagem.</p>
        <Button onClick={() => router.push("/editor/questoes?from=montar")}>
          Voltar para seleção
        </Button>
      </div>
      </MountWorkspace>
    );
  }

  return (
    <MountWorkspace enabled={variant === "montar"}>
      <div className={variant === "montar" ? "workspace-mount-stage" : undefined}>
      <PaginatedA4 className={variant === "montar" ? "SEU_WRAPPER_ATUAL_DO_A4 workspace-mount-canvas" : "SEU_WRAPPER_ATUAL_DO_A4"}>
        {variant === "montar" && (<>
        <div className="workspace-mount-controls print:hidden" aria-label="Ferramentas da montagem">
          <h1>Montagem da prova</h1>
          <p>{expandedQuestions.length} questões / {pages.length} páginas</p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => router.push("/editor/questoes?from=montar")} className="bg-white hover:bg-slate-50">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Voltar
            </Button>

            <Button variant="outline" onClick={handleEditarConfiguracao} className="bg-white hover:bg-slate-50">
              <Settings className="h-4 w-4 mr-2" />
              Configuração
            </Button>

            <Button variant="outline" onClick={() => router.push("/editor/prova/diagramar")} className="bg-white hover:bg-slate-50">
              <PanelLeft className="h-4 w-4 mr-2" />
              Diagramar
            </Button>
          </div>

          <div className="flex flex-wrap gap-2">

            {isQuimica && (
              <div className="flex items-center gap-1 px-2 py-1 bg-emerald-50 border border-emerald-200 rounded-md">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    updateProvaConfig({ tabelaPeriodica: showTabelaPeriodica ? null : { size: tabelaPeriodicaSize } })
                  }
                  className={`h-6 text-xs px-2 ${showTabelaPeriodica ? "bg-emerald-200" : ""}`}
                >
                  {showTabelaPeriodica ? <CheckSquare className="h-3 w-3 mr-1" /> : <Square className="h-3 w-3 mr-1" />}
                  Tab. Periódica
                </Button>
                {showTabelaPeriodica && (
                  <select
                    value={tabelaPeriodicaSize}
                    onChange={(e) => setTabelaPeriodicaSize(e.target.value as TabelaSize)}
                    className="px-1.5 py-0.5 border rounded text-xs"
                  >
                    <option value="a4-landscape">A4 paisagem</option>
                    <option value="meia-folha">Meia folha</option>
                  </select>
                )}
              </div>
            )}

            <Button
              variant="outline"
              onClick={() => updateProvaConfig({ showGabarito: !provaConfig.showGabarito })}
              className="bg-white hover:bg-slate-50"
            >
              {provaConfig.showGabarito ? (
                <CheckSquare className="h-4 w-4 mr-2" />
              ) : (
                <Square className="h-4 w-4 mr-2" />
              )}
              Gabarito
            </Button>

            <Button variant="outline" onClick={() => setReorderModalOpen(true)} className="bg-white hover:bg-slate-50">
              <ListOrdered className="h-4 w-4 mr-2" />
              Reordenar
              {manualOrder && (
                <span className="ml-1 text-[9px] text-slate-500">(manual)</span>
              )}
            </Button>

            <Button
              variant="outline"
              onClick={() => setSalvarDialogOpen(true)}
              disabled={initialQuestions.length === 0}
              className="bg-white hover:bg-slate-50"
            >
              <Save className="h-4 w-4 mr-2" />
              Salvar Prova
            </Button>

            {/* Tipos de prova */}
            <div className="flex items-center gap-2 px-3 py-1.5 bg-purple-50 border border-purple-200 rounded-md">
              {!tiposGerados && (
                <>
                  <label className="text-xs font-medium text-purple-700">Gerar</label>
                  <input
                    type="number"
                    min={2}
                    max={6}
                    value={numTipos}
                    onChange={(e) => setNumTipos(parseInt(e.target.value) || 2)}
                    className="w-12 px-1.5 py-0.5 border rounded text-center text-xs"
                  />
                  <span className="text-xs text-purple-700">tipos</span>
                  <Button onClick={handleGerarTipos} variant="ghost" size="sm" className="h-6 text-xs px-2">
                    OK
                  </Button>
                </>
              )}

              {tiposGerados && (
                <>
                  <select
                    value={tipoAtual}
                    onChange={(e) => setTipoAtual(parseInt(e.target.value))}
                    className="px-2 py-0.5 border rounded text-xs font-medium"
                  >
                    {Array.from({ length: numTipos }, (_, i) => i + 1).map(n => (
                      <option key={n} value={n}>
                        Tipo {n} {n === 1 ? "(Original)" : ""}
                      </option>
                    ))}
                  </select>
                  <Button onClick={handleReiniciarTipos} variant="ghost" size="sm" className="h-6 text-xs px-2">
                    Reiniciar
                  </Button>
                </>
              )}
            </div>

            <Button
              variant="outline"
              onClick={() => setRepaginateVersion(v => v + 1)}
              className="bg-blue-50 hover:bg-blue-100 border-blue-300 text-blue-700"
              title="Re-paginar"
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              Repaginar
            </Button>

            <DevDebugTools
              enabled={devMontarDebugEnabled}
              onEnabledChange={setDevMontarDebugEnabled}
              storageKey="pmeditor:montar-debug"
              snapshotKey="__PMEDITOR_MONTAR_DEBUG__"
              filePrefix="montar-debug"
              title="Debug do montar"
            />

            <Button onClick={handlePrint} className="btn-primary">
              <Printer className="h-4 w-4 mr-2" />
              Imprimir
            </Button>
          </div>
        </div>

        <aside className="workspace-mount-sequence print:hidden" aria-label="Sequência de questões">
          <h2 className="font-semibold">Sequência</h2>
          <ol>{expandedQuestions.map((question, index) => <li key={`${question.metadata.id}-${index}`}><span className="workspace-help">Questão {index + 1}</span><p className="mt-1 font-medium">{question.metadata.assunto || question.metadata.disciplina || "Questão"}</p></li>)}</ol>
          <Button variant="outline" size="sm" className="mt-4 w-full" onClick={() => setReorderModalOpen(true)}>Reordenar</Button>
        </aside>
        </>)}

        <LayoutComponent
          pages={pages as any}
          orderedQuestions={expandedQuestions as any}
          logoUrl={logoUrl}
          logoPlaceholder={logoPlaceholder}
          onLogoClick={() => setLogoDialogOpen(true)}
          renderQuestion={renderQuestion as any}
          refs={refs}
          blocos={blocosMedicao}
          columns={colsA}
          tipoAtual={tipoAtual}
          numTipos={tiposGerados ? numTipos : undefined}
          permutations={tiposGerados?.[tipoAtual - 1]?.permutations ?? null}
          spacers={spacers}
          committedSpacers={committedSpacers}
          onSpacerChange={handleSpacerChange}
          onSpacerCommit={handleSpacerCommit}
        />

        {showTabelaPeriodica && (
          <div className={tabelaPeriodicaSize === "a4-landscape" ? "a4-sheet bg-gray-100 print:bg-white py-4 print:py-0" : "a4-sheet bg-gray-100 print:bg-white py-4 print:py-0 flex justify-center"}>
            <TabelaPeriodica size={tabelaPeriodicaSize} />
          </div>
        )}

        {provaConfig.showGabarito && totalQuestoes > 0 && (
          <>
            {Object.keys(respostasPermutadas).length > 0 && (
              <div className="a4-sheet bg-gray-100 print:bg-white py-20 print:py-0">
                <div className="prova-page mx-auto bg-white shadow-lg print:shadow-none">
                  <Gabarito
                    totalQuestoes={totalQuestoes}
                    respostas={respostasPermutadas}
                    titulo={tiposGerados ? `GABARITO - TIPO ${tipoAtual}` : "QUESTÕES / RESPOSTAS"}
                  />
                </div>
              </div>
            )}
            {Object.keys(respostasDiscursivas).length > 0 && (
              <GabaritoDiscursivoPages respostas={respostasDiscursivas} />
            )}
          </>
        )}

        <LogoPicker
          open={logoDialogOpen}
          onOpenChange={setLogoDialogOpen}
          onLogoSelect={(url) => {
            setLogoUrl(url);
            updateProvaConfig({ logoUrl: url });
          }}
        />

        <ReorderModal
          open={reorderModalOpen}
          onOpenChange={setReorderModalOpen}
          questions={expandedQuestions as any}
          onApply={handleReorderApply}
          onReset={handleReorderReset}
          isManualOrder={manualOrder}
        />

        <SalvarProvaDialog
          open={salvarDialogOpen}
          onOpenChange={setSalvarDialogOpen}
          selections={selections}
          config={provaConfig.numeracaoFixa ? provaConfig : undefined}
          provaSalvaId={provaConfig.provaSalvaId}
          nomeAtual={provaConfig.provaSalvaNome}
          onSaved={(prova) => {
            setSalvarDialogOpen(false);
            updateProvaConfig({ provaSalvaId: prova.id, provaSalvaNome: prova.nome });
          }}
        />
      </PaginatedA4>
      </div>
    </MountWorkspace>
  );
}
